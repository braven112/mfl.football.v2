/**
 * Pull core MFL feeds (rosters, players, salary adjustments, draft results, transactions)
 * and write them into data/<league>/mfl-feeds/<year>/.
 *
 * Caching strategy:
 * - Current year: Fetches daily (data changes throughout season)
 * - Historical years: Caches indefinitely once standings.json exists (static data)
 *   Use --force flag to override and refetch historical data
 * - --refresh-live (the 5-minute cron's mode): refetch the cheap "live" feed
 *   set every run (rosters, transactions, standings, brackets, …) but the
 *   heavy daily-only set (players.json ~1.4 MB, the 17-call weeklyResults
 *   loop, nflSchedule, assets) only on the first run of each day. Unlike
 *   --force it never bypasses the historical-year cache.
 *
 * All feed writes go through writeJsonIfChanged (scripts/lib/canonical-json.mjs):
 * MFL returns arrays in nondeterministic order, so a byte-diff is meaningless —
 * files are only rewritten (and therefore only committed) when the payload
 * actually changed. This is what keeps the 5-minute cron from growing .git.
 *
 * Usage:
 *   node scripts/fetch-mfl-feeds.js [--force|--refresh-live]
 *
 * Env variables:
 *   MFL_LEAGUE_ID (required) - e.g., 13522
 *   MFL_YEAR (optional) - defaults to current year
 *   MFL_WEEK (optional) - defaults to 'YTD'
 *   MFL_HOST (optional) - defaults to https://api.myfantasyleague.com
 *   MFL_USER_ID (optional) - MFL login cookie, sent ONLY on feeds marked
 *     `cookie: true` (today: calendar). Owner-gated exports that reject an
 *     APIKEY need this; without it those feeds do not sync.
 *   MFL_APIKEY (optional) - MFL API key for authenticated requests (used for assets endpoint)
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalizeWeeklyResults } from './lib/normalize-weekly-results.mjs';
import { fetchWithRetry } from './lib/fetch-retry.mjs';
import { mflFetch } from './lib/mfl-api.mjs';
import { getNonEmpty } from './lib/env.mjs';
import { getLeagueById, DEFAULT_LEAGUE_SLUG } from '../src/config/leagues-data.mjs';
import { holdForMfl } from '../src/config/mfl-open-years.mjs';
import { BRACKET_INDEX_PATH, isRealBracketFeed, recordBracketLeague } from '../src/utils/playoff-bracket-index.mjs';
import { writeJsonIfChanged, jsonEquivalent } from './lib/canonical-json.mjs';
import { stripScheduleSpreads } from './lib/mfl-schedule-feed.mjs';
import { isSeasonWindowOpen } from '../src/utils/pecking-order-season-window.mjs';
import { isKeeperWindowDate } from './lib/retention-policy.mjs';
import { reduceWeekScores, weekOfScores, weekMergeDecision } from '../src/utils/player-week-scores.mjs';

/**
 * Calculate Labor Day for a given year (first Monday in September)
 */
const getLaborDay = (year) => {
  const septemberFirst = new Date(year, 8, 1); // Month 8 = September (0-indexed)
  const dayOfWeek = septemberFirst.getDay(); // 0 = Sunday, 1 = Monday, etc.

  let daysUntilMonday;
  if (dayOfWeek === 1) {
    daysUntilMonday = 0; // Sept 1st is already Monday
  } else if (dayOfWeek === 0) {
    daysUntilMonday = 1; // Sept 1st is Sunday, Labor Day is Sept 2nd
  } else {
    daysUntilMonday = 8 - dayOfWeek; // Days until next Monday
  }

  return new Date(year, 8, 1 + daysUntilMonday, 0, 0, 0, 0);
};

/**
 * Calculate base year automatically based on current date
 * Base year = last completed NFL season (same logic as league-year.ts)
 *
 * Logic:
 * - If today is before Labor Day: base year = previous calendar year
 * - If today is after Labor Day: base year = current calendar year
 */
// Base (pivot) year is ALWAYS the previous calendar year — the Feb 14 / Labor
// Day cutoff checks below are what advance it. A base that itself advanced at
// Labor Day would be +1'd twice from Labor Day through Dec 31 (the script
// would fetch next year's empty feeds all season). Mirrors
// src/utils/league-year.ts; see tests/league-year-rollover.test.ts.
const calculateBaseYear = (date) => date.getFullYear() - 1;

/**
 * Get years to fetch based on current date and league calendar
 * Returns { currentLeagueYear, currentSeasonYear, yearsToFetch }
 */
const getYearsToFetch = () => {
  const now = new Date();

  // Priority: explicit env var > auto-calculate based on Labor Day
  const envYear = getNonEmpty(process.env.PUBLIC_BASE_YEAR) ||
    getNonEmpty(process.env.MFL_YEAR) ||
    getNonEmpty(process.env.MFL_SEASON);

  // Env pin only pushes the base year forward — a stale pin must not drag the
  // calculation back after Jan 1 (mirrors src/utils/league-year.ts).
  const autoBaseYear = calculateBaseYear(now);
  const parsedEnvYear = envYear ? parseInt(envYear, 10) : NaN;
  const baseYear = Number.isFinite(parsedEnvYear)
    ? Math.max(parsedEnvYear, autoBaseYear)
    : autoBaseYear;

  // Feb 14th @ 8:45 PM PT cutoff (Feb 15 04:45 UTC in PST)
  const febCutoff = new Date(Date.UTC(now.getFullYear(), 1, 15, 4, 45, 0, 0));

  // Labor Day cutoff (first Monday in September)
  const laborDay = getLaborDay(now.getFullYear());

  let currentLeagueYear = baseYear;
  let currentSeasonYear = baseYear;

  // After Feb 14th @ 8:45 PT, league year advances once MFL has opened the new league
  if (now >= febCutoff) {
    // A forward env pin is a manual override, so it is not held.
    currentLeagueYear = baseYear > autoBaseYear ? baseYear + 1 : holdForMfl(getLeagueById(leagueId)?.slug, baseYear + 1, now);
  }

  // After Labor Day, season year advances (standings/playoffs show new season)
  if (now >= laborDay) {
    currentSeasonYear = baseYear + 1;
  }

  // During Feb 14 - Labor Day window, fetch BOTH years
  const yearsToFetch = currentLeagueYear === currentSeasonYear
    ? [currentLeagueYear]
    : [currentLeagueYear, currentSeasonYear];

  // The year MFL is running this league in right now, whatever year an env var
  // asks this run to fetch. NOT the calendar year: see isHistoricalDataCached.
  const liveLeagueYear = now >= febCutoff
    ? holdForMfl(getLeagueById(leagueId)?.slug, autoBaseYear + 1, now)
    : autoBaseYear;

  return {
    liveLeagueYear,
    currentLeagueYear,
    currentSeasonYear,
    yearsToFetch: [...new Set(yearsToFetch)], // Remove duplicates
  };
};

const leagueId = getNonEmpty(process.env.MFL_LEAGUE_ID);
if (!leagueId) {
  console.error('Missing MFL_LEAGUE_ID env var');
  process.exit(1);
}
const leagueKey = getNonEmpty(process.env.MFL_LEAGUE_SLUG) || leagueId;

// Determine league name for output directory
// MFL_LEAGUE_NAME env var or default based on league ID
const leagueName = getNonEmpty(process.env.MFL_LEAGUE_NAME) || getLeagueById(leagueId)?.slug || DEFAULT_LEAGUE_SLUG;

// Determine which year(s) to fetch based on league calendar
// If MFL_YEAR is explicitly set, use that (manual override)
// Otherwise, use intelligent year logic based on current date
const manualYear = getNonEmpty(process.env.MFL_YEAR) || getNonEmpty(process.env.MFL_SEASON);
const yearConfig = getYearsToFetch();

// Use manual year if provided, otherwise use currentLeagueYear
const year = manualYear || yearConfig.currentLeagueYear.toString();

// Log dual-year window info
if (!manualYear && yearConfig.yearsToFetch.length > 1) {
  console.log(`📅 Dual-year window detected (Feb 14 - Labor Day):`);
  console.log(`   League Year: ${yearConfig.currentLeagueYear} (rosters, contracts)`);
  console.log(`   Season Year: ${yearConfig.currentSeasonYear} (standings, playoffs)`);
  console.log(`   Fetching: ${year}`);
  console.log(`   Note: Run with MFL_YEAR=${yearConfig.currentSeasonYear} to fetch the other year if needed`);
}

// Only include a week param when explicitly provided; otherwise let MFL serve latest/YTD.
const week = getNonEmpty(process.env.MFL_WEEK) || null;
const host = getNonEmpty(process.env.MFL_HOST) || 'https://api.myfantasyleague.com';
/**
 * MFL's API gateway, NOT the per-league www## host and NOT overridable by
 * MFL_HOST. A handful of exports (`nflSchedule&W=ALL`, `nflByeWeeks`) are
 * rejected by the league hosts with `Invalid request. This API request must go
 * to api.myfantasyleague.com` — served at HTTP 200, the usual MFL trap.
 * scripts/fetch-nfl-week-starts.mjs hardcodes the same host for the same call.
 */
const API_HOST = 'https://api.myfantasyleague.com';
const mflUserId = getNonEmpty(process.env.MFL_USER_ID);
// Accept both spellings — the roster-sync workflow exports MFL_API_KEY while
// this script historically read MFL_APIKEY, so the key silently never applied.
const mflApiKey = getNonEmpty(process.env.MFL_APIKEY) || getNonEmpty(process.env.MFL_API_KEY);

const outDir = path.join('data', leagueName, 'mfl-feeds', year);
fs.mkdirSync(outDir, { recursive: true });
const metaFile = path.join(outDir, 'fetch.meta.json');
const rosterHistoryDir = path.join(outDir, 'roster-history');
const force = process.argv.includes('--force');
const refreshLive = process.argv.includes('--refresh-live');

// Keys excluded from change detection: they advance every fetch even when the
// payload is identical (playoff-brackets.lastFetched).
// `generatedAt` is stamped by our own transforms (injuries) on every run, so
// it must not count as a change — it was committing injuries.json, and with it
// a production build, on nearly every sync whose payload had not moved.
const VOLATILE_FEED_KEYS = ['lastFetched', 'generatedAt'];

const isFreshToday = () => {
  if (!fs.existsSync(metaFile)) return false;
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const last = new Date(meta.lastFetched);
    const now = new Date();
    return (
      last.getFullYear() === now.getFullYear() &&
      last.getMonth() === now.getMonth() &&
      last.getDate() === now.getDate()
    );
  } catch (_err) {
    return false;
  }
};

const isHistoricalDataCached = () => {
  // Historical means older than the league MFL is running now. Asked of the
  // calendar, every sync from New Year's Day to the league rollover skipped the
  // season still being played (2027-01-01; tests/new-year-clock.test.ts).
  const fetchYear = parseInt(year, 10);

  if (fetchYear >= yearConfig.liveLeagueYear) {
    return false; // Current or future year - always fetch
  }

  // Historical year - check if standings.json exists and is valid
  const standingsFile = path.join(outDir, 'standings.json');
  if (!fs.existsSync(standingsFile)) {
    return false; // File doesn't exist, need to fetch
  }

  try {
    const data = JSON.parse(fs.readFileSync(standingsFile, 'utf8'));
    // Check if standings data looks valid
    return data && data.leagueStandings && Array.isArray(data.leagueStandings.franchise);
  } catch (_err) {
    return false; // Invalid data, need to refetch
  }
};

const isPlayoffDataFresh = () => {
  const playoffFile = path.join(outDir, 'playoff-brackets.json');

  if (!fs.existsSync(playoffFile)) {
    return false; // File doesn't exist, need to fetch
  }

  try {
    const data = JSON.parse(fs.readFileSync(playoffFile, 'utf8'));

    // Check if we have a lastFetched timestamp
    if (!data.lastFetched) {
      return false; // No timestamp, need to fetch
    }

    const lastFetched = new Date(data.lastFetched);
    const now = new Date();
    const hoursSinceLastFetch = (now - lastFetched) / (1000 * 60 * 60);

    // Consider fresh if fetched within last hour
    return hoursSinceLastFetch < 1;
  } catch (err) {
    console.warn('Error checking playoff data freshness:', err.message);
    return false; // Error reading file, need to fetch
  }
};

const withWeek = (baseUrl) => (week ? `${baseUrl}&W=${week}` : baseUrl);

const withAuth = (baseUrl) => {
  // Add authentication to requests that require it (e.g., assets)
  if (mflApiKey) {
    return `${baseUrl}&APIKEY=${encodeURIComponent(mflApiKey)}`;
  }
  return baseUrl;
};

/**
 * Cookies for the exports MFL gates on a logged-in OWNER rather than on an
 * APIKEY. `APIKEY` is NOT interchangeable: the AFL's calendar export answers an
 * APIKEY request with `API requires logged in user in league ID 19621 - Please
 * be sure to pass the proper MFL_USER_ID cookie or APIKEY parameter`, and
 * TheLeague's answers `API Key Validation Failed` — the same key that works
 * fine for tradeBait. That is why calendar.json had never synced for either
 * league and the waiver window read "unknown" all season.
 *
 * Applied ONLY to feeds that opt in with `cookie: true`. Sending it on every
 * export would be a privacy regression, not just noise: a commissioner cookie
 * adds ~20 fields to each franchise on `TYPE=league` — `email`, `address`,
 * `phone`, `cell`, `lastVisit` — and this script COMMITS what it fetches. See
 * docs/claude/insights/domains/mfl-api.md (2026-08-30, `lastVisit`).
 */
const authCookies = () => (mflUserId ? { MFL_USER_ID: mflUserId } : null);

const parseTradeBait = (data) => {
  // Handle MFL trade bait API response
  // Structure: { tradeBaits: { tradeBait: [ { willGiveUp: "id1,id2,id3", ... }, ... ] } }
  // NOTE: MFL returns a single object (not an array) when only one franchise has trade bait
  const playerIds = new Set();

  if (typeof data === 'object' && data !== null) {
    let tradeBaitArray = data?.tradeBaits?.tradeBait;
    // MFL returns a single object when only one franchise has trade bait — normalize to array
    if (tradeBaitArray && !Array.isArray(tradeBaitArray)) {
      tradeBaitArray = [tradeBaitArray];
    }
    if (Array.isArray(tradeBaitArray)) {
      tradeBaitArray.forEach((item) => {
        if (item.willGiveUp) {
          // willGiveUp can be a comma-separated string of player IDs
          const ids = typeof item.willGiveUp === 'string'
            ? item.willGiveUp.split(',').map(id => id.trim())
            : [item.willGiveUp];

          ids.forEach((id) => {
            // Valid MFL player IDs are 4+ digits (reject IDs like 0522 which are formatting errors)
            if (id && /^\d{4,}$/.test(id)) {
              playerIds.add(id);
            }
          });
        }
      });
    }
  }

  return Array.from(playerIds);
};

// Per-franchise trade bait, same shape scripts/fetch-trade-bait.mjs writes.
// The flat tradeBait.json can't attribute a flag to a franchise, which
// matters in AFL where both conferences roster the same NFL player pool —
// a flat id set would show the player as "on the block" for two teams when
// only one flagged him.
const parseTradeBaitByFranchise = (data) => {
  const byFranchise = {};
  let tradeBaitArray = data?.tradeBaits?.tradeBait;
  if (tradeBaitArray && !Array.isArray(tradeBaitArray)) {
    tradeBaitArray = [tradeBaitArray];
  }
  if (!Array.isArray(tradeBaitArray)) return byFranchise;

  for (const item of tradeBaitArray) {
    const franchiseId = String(
      item?.franchise_id ?? item?.franchiseId ?? item?.franchise ?? '',
    ).trim();
    if (!franchiseId) continue;

    const rawIds = typeof item?.willGiveUp === 'string'
      ? item.willGiveUp.split(',').map((id) => id.trim())
      : item?.willGiveUp != null ? [String(item.willGiveUp)] : [];

    byFranchise[franchiseId] = {
      playerIds: rawIds.filter((id) => /^\d{4,}$/.test(id)),
      willGiveUpComment: typeof item?.willGiveUpComments === 'string'
        ? item.willGiveUpComments.trim()
        : '',
      willTakeComment: typeof item?.willTakeComments === 'string'
        ? item.willTakeComments.trim()
        : '',
    };
  }
  return byFranchise;
};

const writeTradeBaitByFranchise = (data, flatIds) => {
  const file = path.join(outDir, 'tradeBait-by-franchise.json');
  const franchises = parseTradeBaitByFranchise(data);

  // Guard: zero franchises while the flat list has ids means the response
  // carried entries we failed to attribute — don't clobber a good snapshot
  // with `franchises: {}` (pages prefer this file over the flat list, so an
  // empty-but-valid file silently disables the flat fallback). MFL APIKEYs
  // are league-scoped, so a key that matches one league can leave the other
  // league's fetch effectively unauthenticated.
  if (Object.keys(franchises).length === 0 && Array.isArray(flatIds) && flatIds.length > 0) {
    console.warn(`Skipping tradeBait-by-franchise write — 0 franchises parsed but flat list has ${flatIds.length} id(s); keeping previous snapshot.`);
    return;
  }

  const payload = {
    fetchedAt: Date.now(),
    franchises,
  };
  // `fetchedAt` changes every run; an unchanged trade block must not commit.
  if (writeJsonIfChanged(file, payload, { ignoreKeys: ['fetchedAt'] })) {
    console.log(`Saved tradeBait-by-franchise -> ${file}`);
  } else {
    console.log(`Unchanged tradeBait-by-franchise; leaving ${file} untouched.`);
  }
};

// Mirrors normalizeInjuryStatus in scripts/fetch-live-lineups.mjs and
// the TypeScript client at src/utils/mfl-matchup-api.ts. Keep these in
// sync if you change one.
const normalizeInjuryStatus = (status) => {
  if (!status) return 'Healthy';
  const normalized = String(status).toLowerCase().trim();
  if (normalized.startsWith('ir-') || normalized.startsWith('ir ')) return 'IR';
  switch (normalized) {
    case 'out':
    case 'o':
      return 'Out';
    case 'doubtful':
    case 'd':
      return 'Doubtful';
    case 'questionable':
    case 'q':
      return 'Questionable';
    case 'ir':
    case 'injured reserve':
      return 'IR';
    case 'suspended':
      return 'Suspended';
    case 'retired':
      return 'Retired';
    case 'holdout':
      return 'Holdout';
    default:
      return 'Healthy';
  }
};

const endpoints = [
  {
    key: 'rosters',
    url: withWeek(`${host}/${year}/export?TYPE=rosters&L=${leagueId}&JSON=1`),
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'players',
    url: `${host}/${year}/export?TYPE=players&DETAILS=1&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    // League-agnostic NFL game schedule for the current week (W omitted =
    // MFL's current week; week 1 during the preseason). Carries kickoff
    // timestamps per matchup — powers "earliest game of the week" hero
    // casting (kickoff-game headliner).
    key: 'nflSchedule',
    url: `${host}/${year}/export?TYPE=nflSchedule&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    // The SAME export with W=ALL: every week of the season at once, under
    // `fullNflSchedule.nflSchedule[]`. It is a strict superset of the
    // current-week feed above (same kickoff/score/rank fields), but the two
    // are kept as separate files on purpose — a pile of consumers read the
    // live `nflSchedule.matchup` shape (kickoff hero, app badge, game-day
    // alerts, Sunday Ticket) and tests/afl-hero-casting.test.ts pins that
    // nflSchedule.json tracks the CURRENT week.
    //
    // Why it has to exist at all: outside the season MFL answers a W-less
    // nflSchedule request with the FULL schedule, and from week 1 onward it
    // answers with the current week only. Every consumer that needs all 18
    // weeks therefore worked all offseason and silently lost its schedule the
    // day the season opened — which is how PlayerDetailsModal's Season Results
    // table came to render all 17 weeks as "Bye" with 0.00 points.
    //
    // API_HOST, not `host`: the per-league www## hosts reject W=ALL with
    // `Invalid request. This API request must go to api.myfantasyleague.com`
    // at HTTP 200. writeOut's error-payload guard keeps that off disk.
    key: 'nflSchedule-full',
    url: `${API_HOST}/${year}/export?TYPE=nflSchedule&W=ALL&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'salaryAdjustments',
    url: `${host}/${year}/export?TYPE=salaryAdjustments&L=${leagueId}&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'draftResults',
    url: `${host}/${year}/export?TYPE=draftResults&L=${leagueId}&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'auctionResults',
    url: `${host}/${year}/export?TYPE=auctionResults&L=${leagueId}&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'transactions',
    url: withWeek(`${host}/${year}/export?TYPE=transactions&L=${leagueId}&JSON=1`),
    parser: (t) => JSON.parse(t),
  },
  {
    // MFL's TYPE=injuries is league-agnostic (no L= param). Returns the live
    // NFL injury report keyed by player. Transformed here into the same
    // shape rosters.astro previously consumed from live-injury-data-week-*.json
    // (an artifact of the old fetch-live-lineups.mjs script that only ran
    // in-season): `{ generatedAt, year, injuredPlayers, injuries: { [id]: { injuryStatus, injuryBodyPart, expectedReturn } } }`.
    // Status values normalized so the badge rendering ('Q' / 'O' / 'IR' / etc.)
    // matches what owners see on MFL itself.
    key: 'injuries',
    url: `${host}/${year}/export?TYPE=injuries&JSON=1`,
    parser: (t) => {
      const raw = JSON.parse(t);
      const list = Array.isArray(raw?.injuries?.injury)
        ? raw.injuries.injury
        : raw?.injuries?.injury
          ? [raw.injuries.injury]
          : [];
      const injuries = {};
      let injuredPlayers = 0;
      for (const inj of list) {
        if (!inj?.id || !inj?.status) continue;
        injuredPlayers++;
        injuries[inj.id] = {
          injuryStatus: normalizeInjuryStatus(inj.status),
          injuryBodyPart: inj.details || '',
          expectedReturn: inj.exp_return || '',
        };
      }
      return {
        generatedAt: new Date().toISOString(),
        year: parseInt(year, 10),
        injuredPlayers,
        injuries,
      };
    },
  },
  {
    key: 'calendar',
    // The calendar export is owner-gated — unauthenticated requests get
    // `API requires logged in user in league ID <id>`. It carries the
    // WAIVER_UNLOCK / WAIVER_LOCK / WAIVER_BBID / WAIVER_REVERSE events that
    // say WHEN the waiver window is open versus first-come-first-served, which
    // is the only source of truth for that (currentWaiverType is the league's
    // system, not the current state). Syncing it keeps the site's window in
    // step with MFL instead of re-deriving the schedule from the constitution.
    //
    // `cookie: true`, and NO withAuth — the two are not additive here. MFL
    // validates the APIKEY first and refuses on it before the cookie is ever
    // considered: with both attached (run 33657199368, 2026-09-02) TheLeague
    // answered `API Key Validation Failed` for a key that works fine on
    // tradeBait in the same run, and the AFL answered `API requires logged in
    // user in league ID 19621 - Please be sure to pass the proper MFL_USER_ID
    // cookie or APIKEY parameter`. calendar.json had NEVER synced for either
    // league, so the waiver window read "unknown" permanently and every claim
    // went out as a queued request even during an FCFS window. Set MFL_USER_ID
    // in the workflow or the file stays unwritten (loudly — the parser throws).
    url: `${host}/${year}/export?TYPE=calendar&L=${leagueId}&JSON=1`,
    cookie: true,
    parser: (t) => {
      try {
        const data = JSON.parse(t);
        if (data?.error) {
          // An auth failure returns HTTP 200 with an error body. THROW rather
          // than return: writeOut() is called unconditionally on whatever the
          // parser returns, so returning null/[] here would overwrite a good
          // calendar and the waiver window would read as "unknown" all season.
          // The caller's catch logs and skips the write, leaving the last good
          // copy in place (CLAUDE.md: never overwrite a committed feed with an
          // error payload).
          throw new Error(`calendar export: ${data.error.$t ?? JSON.stringify(data.error)}`);
        }
        const raw = data?.calendar?.event;
        return Array.isArray(raw) ? raw : raw ? [raw] : [];
      } catch (err) {
        // Same reasoning — never return a value that would clobber the file.
        throw new Error(`Failed to parse calendar JSON: ${err.message}`);
      }
    },
  },
  {
    key: 'tradeBait',
    // withAuth: MFL's tradeBait export is owner-gated for private leagues
    // (AFL) — unauthenticated requests get 200 with an empty payload, which
    // is why AFL's tradeBait.json synced as [] while owners had players
    // flagged. Public leagues (TheLeague) ignore the extra param.
    url: withAuth(`${host}/${year}/export?TYPE=tradeBait&L=${leagueId}&JSON=1`),
    parser: (t) => {
      try {
        const data = JSON.parse(t);
        const flat = parseTradeBait(data);
        // Side effect: persist the franchise-attributed shape alongside the
        // flat list, so UIs can show WHO flagged a player (see
        // parseTradeBaitByFranchise above for why the flat list isn't enough).
        writeTradeBaitByFranchise(data, flat);
        return flat;
      } catch (err) {
        console.error('Failed to parse tradeBait JSON:', err.message);
        return [];
      }
    },
  },
  {
    key: 'league',
    url: `${host}/${year}/export?TYPE=league&L=${leagueId}&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    // The league's scoring rules, as configured on MFL. Ask Roger falls back
    // to these (with league.json's roster, waiver and lineup settings) where a
    // league's written rulebook is silent or absent (src/utils/mfl-settings-digest.ts).
    // Public, and it changes rarely — daily-only.
    key: 'rules',
    url: `${host}/${year}/export?TYPE=rules&L=${leagueId}&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    // ALL=1 returns every standings column regardless of what that league-YEAR
    // had configured for display. Current years already return the full set, so
    // this is a no-op for the routine sync; it matters for archive years pulled
    // via the MFL_YEAR override, which otherwise come back trimmed (see
    // docs/claude/insights/domains/mfl-api.md). Harmless either way — extra
    // columns are ignored and enrichTeamStanding defaults anything missing.
    // ALL=1 does NOT change row order, which matters now that AFL division
    // titles are read straight off it (src/utils/standings.ts).
    key: 'standings',
    url: withWeek(`${host}/${year}/export?TYPE=standings&L=${leagueId}&JSON=1&ALL=1`),
    parser: (t) => JSON.parse(t),
  },
  {
    // Full-season H2H pairings. Historically only the backfill script wrote
    // schedule.json, so current-year copies existed only for leagues that had
    // been backfilled (AFL 2026 had none). Schedule-strength depends on it.
    key: 'schedule',
    url: `${host}/${year}/export?TYPE=schedule&L=${leagueId}&JSON=1`,
    // Projected spreads move every run and nothing reads them.
    parser: (t) => stripScheduleSpreads(JSON.parse(t)),
  },
  {
    key: 'weekly-results',
    url: null, // handled separately per-week
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'playoff-brackets',
    url: null, // handled separately - fetches metadata + individual brackets
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'assets',
    url: withAuth(`${host}/${year}/export?TYPE=assets&L=${leagueId}&JSON=1`),
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'futureDraftPicks',
    url: withAuth(`${host}/${year}/export?TYPE=futureDraftPicks&L=${leagueId}&JSON=1`),
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'projectedScores',
    url: withWeek(`${host}/${year}/export?TYPE=projectedScores&L=${leagueId}&JSON=1`),
    parser: (t) => JSON.parse(t),
  },
  // IS_KEEPER takes league-type LETTER codes — numeric or omitted values are
  // silently ignored and return the unfiltered aggregate. Production verdict
  // (2026-07-21): N (redraft) is accepted; D (dynasty) is REJECTED with
  // "Invalid value for IS_KEEPER" — the writeOut error-payload guard keeps
  // that from overwriting the committed feed while the correct dynasty code
  // awaits live verification. Keep these in lockstep with
  // scripts/fetch-adp.mjs: this duplicate fetch runs every 5 min via
  // roster-sync and overwrites the same committed files, so a fix applied
  // only there is reverted here.
  {
    key: 'adp-redraft',
    url: `${host}/${year}/export?TYPE=adp&IS_PPR=1&IS_KEEPER=N&IS_MOCK=0&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'adp-dynasty',
    url: `${host}/${year}/export?TYPE=adp&IS_PPR=1&IS_KEEPER=D&IS_MOCK=0&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    key: 'playerScores',
    url: `${host}/${year}/export?TYPE=playerScores&L=${leagueId}&JSON=1`,
    parser: (t) => JSON.parse(t),
  },
  {
    // Season-to-date scores for EVERY player, not just rostered ones.
    // `weekly-results-raw` records points only for the weeks a player sat on
    // somebody's roster, so the free-agent pool is structurally invisible in
    // it — which is what left the Free Agents pages' points column a wall of
    // dashes. W=YTD is the only full-pool source (see
    // docs/claude/insights/domains/mfl-api.md, 2026-08-10); the plain
    // `playerScores` feed above is ONE week, not a season total.
    //
    // Verified live 2026-09-15 (the entry above was written while the param
    // was still unprobed): both leagues answer with real season totals, free
    // agents included.
    key: 'playerScores-ytd',
    url: `${host}/${year}/export?TYPE=playerScores&L=${leagueId}&W=YTD&JSON=1`,
    // Two things to refuse, both of which arrive as HTTP 200. A rejected
    // param comes back as an error body (the IS_KEEPER=D incident), and a
    // season with no games yet comes back as a SINGLE BLANK ROW
    // (`{ id: '', score: '' }`) — which a plain row COUNT accepts, and which
    // is exactly what got committed over both leagues in the offseason.
    // Require at least one row with a real id and a POSITIVE score.
    //
    // Deliberately stricter than `parseYtdPlayerScores`, which keeps every
    // finite score including 0. That asymmetry is the protection: the reader
    // is describing a payload we already trust, while this is deciding whether
    // to overwrite a good committed feed with a fresh one. A payload of all
    // zeroes is what a season looks like BEFORE it has been played, so
    // accepting it here would let the preseason quietly flatten a real feed.
    // Do not "fix" the mismatch by relaxing this side.
    parser: (t) => {
      const data = JSON.parse(t);
      const rows = data?.playerScores?.playerScore;
      const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
      const scored = list.filter((r) => r?.id && parseFloat(r.score) > 0).length;
      if (scored === 0) throw new Error('playerScores W=YTD returned no scored rows — refusing to overwrite');
      return data;
    },
  },
];

// Redact the APIKEY from anything logged — workflow logs are visible to
// anyone with repo read access.
const redactUrl = (url) => String(url).replace(/APIKEY=[^&]+/, 'APIKEY=***');

/**
 * @param {string} url
 * @param {boolean} [withCookie] Send the owner session cookie (feeds marked
 *   `cookie: true`). Routed through `mflFetch`, NOT a bare `fetch`: Node's
 *   undici DROPS the Cookie header on MFL's `api.` → `www4x.` cross-origin
 *   redirect, so a plain `fetch` with a Cookie header reads back
 *   "API requires logged in user" and looks exactly like a bad credential.
 *   That is the trap src/utils/mfl-fetch.ts exists for, and this walked into
 *   it once already.
 */
const fetchText = async (url, withCookie = false) => {
  const cookies = withCookie ? authCookies() : null;
  if (cookies) {
    const res = await mflFetch({ url, cookies, timeoutMs: 15_000 });
    if (!res.ok) throw new Error(`Fetch failed ${res.status} ${redactUrl(url)}`);
    return res.text();
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Fetch failed ${res.status} ${redactUrl(url)}`);
  return res.text();
};

const delay = (ms) => new Promise(res => setTimeout(res, ms));

const fetchTextWithRetry = (url, retries = 3, baseDelayMs = 1500) =>
  fetchWithRetry(url, {
    attempts: retries,
    baseDelayMs,
    parse: 'text',
    formatHttpError: (res, u) => `Fetch failed ${res.status} ${redactUrl(u)}`,
    onRetry: (err, attempt, wait) => console.warn(`Retrying ${redactUrl(url)} in ${wait}ms (${err.message})`),
  });

// True when `data` is semantically identical to the most recent existing
// roster-history snapshot (any date). Used to skip redundant offseason
// snapshots — see the rosters branch in writeOut.
const latestSnapshotEquals = (data) => {
  try {
    const files = fs
      .readdirSync(rosterHistoryDir)
      .filter((f) => /^rosters-\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    const latest = files.at(-1);
    if (!latest) return false;
    const existing = JSON.parse(fs.readFileSync(path.join(rosterHistoryDir, latest), 'utf8'));
    const next = typeof data === 'string' ? JSON.parse(data) : data;
    return jsonEquivalent(existing, next);
  } catch {
    return false;
  }
};

const writeOut = (key, data) => {
  // Error-payload guard: MFL returns HTTP 200 with an `error` body for a
  // rejected param (seen live 2026-07-21: adp-dynasty's IS_KEEPER=D →
  // "Invalid value for IS_KEEPER", which this cron then committed over both
  // leagues' good feeds and broke every ADP consumer + CI). Never overwrite
  // a committed feed with an error payload — keep the last good file and
  // warn loudly. ADP feeds additionally require actual player rows.
  const errText = typeof data === 'object' ? data?.error?.$t : undefined;
  if (errText || (key.startsWith('adp-') && !data?.adp?.player)) {
    console.warn(
      `::warning::${key} returned no usable data (${errText ?? 'no adp.player in response'}) — keeping the existing file.`,
    );
    return;
  }
  const file = path.join(outDir, `${key}.json`);
  const wrote = writeJsonIfChanged(file, data, { ignoreKeys: VOLATILE_FEED_KEYS });
  if (wrote) {
    console.log(`Saved ${key} -> ${file}`);
  } else {
    console.log(`Unchanged ${key}; leaving ${file} untouched.`);
  }

  // Archive a daily snapshot of rosters so weekly history is preserved.
  if (key === 'rosters') {
    const dateSlug = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const historyFile = path.join(rosterHistoryDir, `rosters-${dateSlug}.json`);
    if (fs.existsSync(historyFile)) {
      console.log(`Roster history already captured for ${dateSlug}; skipping archive.`);
    } else if (!isKeeperWindowDate(dateSlug) && latestSnapshotEquals(data)) {
      // Offseason rosters can sit unchanged for weeks — a byte-identical
      // ~50 KB snapshot per day per league was the roster-history dir's main
      // growth. Inside the July keeper window we ALWAYS write: those dated
      // files are the official AFL keeper record and the keeper page globs
      // them by date (see scripts/lib/retention-policy.mjs).
      console.log(`Rosters unchanged since last snapshot; skipping ${dateSlug} archive.`);
    } else {
      fs.mkdirSync(rosterHistoryDir, { recursive: true });
      fs.writeFileSync(
        historyFile,
        typeof data === 'string' ? data : JSON.stringify(data, null, 2),
        'utf8'
      );
      console.log(`Archived rosters -> ${historyFile}`);
    }
  }
};

/**
 * Generate predicted playoff brackets based on current standings
 * Uses seed-based matchups for championship and toilet bowl brackets
 */
const generatePredictedBrackets = (standingsData) => {
  // Predicted bracket metadata (matches MFL structure when no actual brackets exist)
  const playoffBrackets = {
    playoffBracket: [
      {
        startWeek: '15',
        teamsInvolved: '7',
        id: '1',
        startWeekGames: '3',
        bracketWinnerTitle: 'The League Champion',
        name: 'The League Championship',
      },
      {
        startWeek: '17',
        teamsInvolved: '2',
        name: 'The Consolation Bracket',
        startWeekGames: '1',
        bracketWinnerTitle: '3rd Place',
        id: '2',
      },
      {
        startWeek: '15',
        id: '3',
        bracketWinnerTitle: '5th Place',
        name: "The Loser's Bracket",
        startWeekGames: '1',
        teamsInvolved: '5',
      },
      {
        startWeek: '15',
        name: 'The Toilet Bowl Challenge',
        bracketWinnerTitle: 'Winner of pick 1.17',
        startWeekGames: '3',
        id: '5',
        teamsInvolved: '7',
      },
      {
        teamsInvolved: '2',
        id: '6',
        bracketWinnerTitle: 'Winner of pick 2.17',
        name: 'The Toilet Bowl Consolation',
        startWeekGames: '1',
        startWeek: '17',
      },
      {
        teamsInvolved: '4',
        id: '7',
        startWeekGames: '2',
        name: 'The Toilet Bowl Consolation 2',
        bracketWinnerTitle: 'Winner of pick 2.18',
        startWeek: '16',
      },
    ],
  };

  // Predicted bracket structures (seed-based, no actual franchise_ids assigned yet)
  const brackets = {
    '1': {
      playoffBracket: {
        bracket_id: '1',
        playoffRound: [
          {
            playoffGame: [
              { home: { seed: '2' }, game_id: '1', away: { seed: '7' } },
              { game_id: '2', home: { seed: '3' }, away: { seed: '6' } },
              { away: { seed: '5' }, game_id: '3', home: { seed: '4' } },
            ],
            week: '15',
          },
          {
            week: '16',
            playoffGame: [
              { away: { winner_of_game: '2' }, home: { winner_of_game: '1' }, game_id: '4' },
              { away: { winner_of_game: '3' }, home: { seed: '1' }, game_id: '5' },
            ],
          },
          {
            playoffGame: { away: { winner_of_game: '4' }, game_id: '6', home: { winner_of_game: '5' } },
            week: '17',
          },
        ],
      },
    },
    '2': {
      playoffBracket: {
        playoffRound: { playoffGame: { away: { loser_of_game: '4', bracket: '1' }, home: { loser_of_game: '5', bracket: '1' }, game_id: '1' }, week: '17' },
        bracket_id: '2',
      },
    },
    '3': {
      playoffBracket: {
        playoffRound: [
          { playoffGame: { game_id: '1', home: { seed: '8' }, away: { seed: '9' } }, week: '15' },
          {
            playoffGame: [
              { game_id: '2', home: { bracket: '1', loser_of_game: '3' }, away: { winner_of_game: '1' } },
              { game_id: '3', home: { loser_of_game: '2', bracket: '1' }, away: { loser_of_game: '1', bracket: '1' } },
            ],
            week: '16',
          },
          { playoffGame: { home: { winner_of_game: '3' }, game_id: '4', away: { winner_of_game: '2' } }, week: '17' },
        ],
        bracket_id: '3',
      },
    },
    '5': {
      playoffBracket: {
        bracket_id: '5',
        playoffRound: [
          {
            week: '15',
            playoffGame: [
              { game_id: '1', home: { seed: '2' }, away: { seed: '7' } },
              { away: { seed: '6' }, game_id: '2', home: { seed: '3' } },
              { away: { seed: '5' }, game_id: '3', home: { seed: '4' } },
            ],
          },
          {
            week: '16',
            playoffGame: [
              { away: { winner_of_game: '1' }, home: { seed: '1' }, game_id: '4' },
              { away: { winner_of_game: '2' }, game_id: '5', home: { winner_of_game: '3' } },
            ],
          },
          { playoffGame: { away: { winner_of_game: '4' }, game_id: '6', home: { winner_of_game: '5' } }, week: '17' },
        ],
      },
    },
    '6': {
      playoffBracket: {
        bracket_id: '6',
        playoffRound: {
          playoffGame: { away: { loser_of_game: '5', bracket: '5' }, game_id: '1', home: { bracket: '5', loser_of_game: '4' } },
          week: '17',
        },
      },
    },
    '7': {
      playoffBracket: {
        bracket_id: '7',
        playoffRound: [
          {
            week: '16',
            playoffGame: [
              { away: { loser_of_game: '2', bracket: '5' }, home: { loser_of_game: '3', bracket: '5' }, game_id: '1' },
              { away: { bracket: '5', loser_of_game: '1' }, home: { loser_of_game: '1', bracket: '3' }, game_id: '2' },
            ],
          },
          { playoffGame: { game_id: '3', home: { winner_of_game: '2' }, away: { winner_of_game: '1' } }, week: '17' },
        ],
      },
    },
  };

  return {
    playoffBrackets,
    brackets,
  };
};

const run = async () => {
  // Always fetch tradeBait + ADP (public, no auth) to get latest data every build
  const alwaysFetchKeys = new Set(['tradeBait', 'adp-redraft', 'adp-dynasty']);

  // Feeds that are expensive and only meaningfully change once a day:
  // players.json is a ~1.4 MB player-database dump, weeklyResults is a
  // 17-request loop with politeness delays, nflSchedule/assets are static
  // within a day. Under --refresh-live these fetch only on the first run of
  // the day; everything else (rosters, transactions, standings, brackets, …)
  // stays near-real-time on the 5-minute cadence. Roster/free-agent
  // freshness is unaffected — free agency is derived from rosters.
  const dailyOnlyKeys = new Set(['players', 'nflSchedule', 'nflSchedule-full', 'assets', 'rules']);

  // Check if historical data is already cached (skip to avoid rate limits).
  // --refresh-live deliberately does NOT bypass this (unlike --force).
  if (!force && isHistoricalDataCached()) {
    console.log(`📦 Historical standings data for ${year} already cached; skipping fetch to avoid rate limits.`);
    return;
  }

  const freshToday = isFreshToday();

  if (!force && !refreshLive && freshToday) {
    console.log(`Feeds already fetched today for ${year}; using cached data in ${outDir}.`);
    // Still fetch tradeBait for latest trade bait
    for (const { key, url, parser, cookie } of endpoints.filter(e => alwaysFetchKeys.has(e.key))) {
      try {
        console.log(`Fetching ${key} from ${redactUrl(url)}`);
        const text = await fetchText(url, !!cookie);
        const parsed = parser(text);
        writeOut(key, parsed);
      } catch (err) {
        console.error(`Failed ${key}:`, err.message);
      }
    }
    return;
  }

  // Intraday --refresh-live run: the daily set already fetched today — skip it.
  const skipDailyFeeds = refreshLive && !force && freshToday;
  if (skipDailyFeeds) {
    console.log(`Live refresh for ${year}: skipping daily-only feeds (${[...dailyOnlyKeys].join(', ')}, weeklyResults).`);
  }

  for (const { key, url, parser, cookie } of endpoints) {
    if (skipDailyFeeds && dailyOnlyKeys.has(key)) continue;
    // Placeholder entries (weekly-results, playoff-brackets) have no URL —
    // they're fetched by their own dedicated flows below.
    if (!url) continue;
    try {
      console.log(`Fetching ${key} from ${redactUrl(url)}`);
      const text = await fetchText(url, !!cookie);
      const parsed = parser(text);
      writeOut(key, parsed);
    } catch (err) {
      console.error(`Failed ${key}:`, err.message);
    }
  }

  if (!skipDailyFeeds) {
    // Fetch weekly results (weeks 1–17) more gently to avoid hammering MFL.
    const weeks = Array.from({ length: 17 }, (_, idx) => idx + 1);
    const weeklyResults = [];
    for (const weekNum of weeks) {
      const weekUrl = `${host}/${year}/export?TYPE=weeklyResults&L=${leagueId}&JSON=1&W=${weekNum}`;
      try {
        console.log(`Fetching weeklyResults week ${weekNum} from ${weekUrl}`);
        const text = await fetchTextWithRetry(weekUrl, 4, 2000);
        const parsed = JSON.parse(text);
        weeklyResults.push(parsed);
      } catch (err) {
        console.error(`Failed weeklyResults week ${weekNum}:`, err.message);
      }
      // Slow down between calls to be polite
      await delay(1200);
    }

    if (weeklyResults.length > 0) {
      writeOut('weekly-results-raw', weeklyResults);
      // Shared normalizer — handles both MFL payload shapes (matchup[] and the
      // older flat franchise[] used by archive-year regular seasons).
      writeOut('weekly-results', normalizeWeeklyResults(weeklyResults));
    }
  } else {
    // Live refresh of the CURRENT week only — one request, merged into the
    // committed 17-week array.
    //
    // The 17-call loop above runs once a day, which is the right cadence for
    // sixteen finished weeks and the wrong one for the week being played: MFL
    // populates a week's player scores as its games finalize, so the week that
    // just ended stayed at 0.00 points in PlayerDetailsModal's Season Results
    // table for up to a day after the fact. Week 1 2026 finalized on the
    // Monday night and the site still showed 0.00 the next afternoon.
    //
    // No week derivation here on purpose (CLAUDE.md: kickoff is not a
    // derivation) — a W-less weeklyResults request makes MFL name its own
    // current week, and we merge on the week number it reports back.
    const liveUrl = `${host}/${year}/export?TYPE=weeklyResults&L=${leagueId}&JSON=1`;
    try {
      console.log(`Fetching current-week weeklyResults from ${redactUrl(liveUrl)}`);
      const live = JSON.parse(await fetchTextWithRetry(liveUrl, 3, 1500));
      const liveWeek = Number(live?.weeklyResults?.week);
      // `!= null` is not enough: MFL's `matchup` is a bare object when a week
      // has one pairing, an array when it has several, and an EMPTY array is a
      // week it has nothing to say about. An empty array is non-null, so it
      // would sail past a null check and replace a committed week with nothing.
      const liveMatchup = live?.weeklyResults?.matchup;
      const hasMatchups = Array.isArray(liveMatchup)
        ? liveMatchup.length > 0
        : liveMatchup != null;
      let existing = [];
      try {
        existing = JSON.parse(fs.readFileSync(path.join(outDir, 'weekly-results-raw.json'), 'utf8'));
      } catch {
        existing = []; // first run for this league-year — the daily loop fills the rest
      }

      // Never let a malformed or empty payload eat a committed week — same
      // rule the playoff-bracket flow below follows.
      const committed = Array.isArray(existing)
        ? existing.find((entry) => Number(entry?.weeklyResults?.week) === liveWeek)
        : null;
      // A week already carrying scores must never be downgraded to one that
      // carries none. This runs 288×/day, so a single odd MFL response would
      // otherwise blank a finished week until the next daily loop 24h later.
      const hasScores = (payload) => /"score"\s*:/.test(JSON.stringify(payload ?? null));
      const wouldDowngrade = hasScores(committed) && !hasScores(live);

      if (!Number.isInteger(liveWeek) || !hasMatchups || !Array.isArray(existing) || wouldDowngrade) {
        console.log('Current-week weeklyResults unusable; leaving the committed weeks alone.');
      } else {
        const merged = existing.map((entry) =>
          Number(entry?.weeklyResults?.week) === liveWeek ? live : entry,
        );
        if (!merged.some((entry) => Number(entry?.weeklyResults?.week) === liveWeek)) {
          merged.push(live);
          merged.sort((a, b) => Number(a?.weeklyResults?.week) - Number(b?.weeklyResults?.week));
        }
        writeOut('weekly-results-raw', merged);
        writeOut('weekly-results', normalizeWeeklyResults(merged));
      }
    } catch (err) {
      console.error('Failed current-week weeklyResults:', err.message);
    }
  }

  // ── Per-week playerScores — the only full-pool source of weekly scores ──
  //
  // `weekly-results-raw.json` records a player's score only for weeks he sat
  // on some roster, so the free-agent pool is structurally invisible in it.
  // Measured live 2026-09-16, TheLeague week 1: 484 scoring players against
  // 394 rostered — 163 scorers on nobody's roster, a third of the pool. See
  // docs/claude/insights/domains/mfl-api.md § 2026-08-10 (which reached the
  // same conclusion from the keeper report card) and docs/plans/top-players-page.md.
  //
  // THE WEEK RANGE COMES FROM league.json, never a constant. `startWeek` /
  // `endWeek` differ per league and per year (TheLeague 2026: 1–17, with
  // lastRegularSeasonWeek 14). The weeklyResults loop above hardcodes 17 —
  // do not copy that; CLAUDE.md is explicit that an NFL week is not a
  // derivation.
  {
    const KEY = 'player-scores-weekly';
    const weeklyFile = path.join(outDir, `${KEY}.json`);

    // MFL answers an UNSCORED week with a single BLANK row at HTTP 200 —
    // {"isAvailable":"1","id":"","score":"","week":"2"} — not an error and
    // not an empty array (verified live 2026-09-16 against week 2, which had
    // not kicked off). A row with no id is not data, and committing one would
    // blank a good week. This is the same zero-row guard the removed
    // playerScores-ytd entry carried.
    const scoredRows = (payload) => {
      const list = payload?.playerScores?.playerScore;
      const rows = Array.isArray(list) ? list : list ? [list] : [];
      return rows.filter((r) => r?.id && r.score !== '' && r.score != null);
    };
    const weekOf = (payload) => Number(payload?.playerScores?.week);

    let weeks = [];
    try {
      const parsed = JSON.parse(fs.readFileSync(weeklyFile, 'utf8'));
      if (Array.isArray(parsed)) weeks = parsed;
    } catch {
      weeks = []; // first run for this league-year
    }

    // Replace a week in place, or insert it in week order. Only ever called
    // with a payload that already passed `scoredRows`, so a good committed
    // week can never be replaced by a blank one.
    const mergeWeek = (payload) => {
      const w = weekOf(payload);
      if (!Number.isInteger(w) || w < 1) return false;
      const at = weeks.findIndex((entry) => weekOf(entry) === w);
      if (at >= 0) weeks[at] = payload;
      else {
        weeks.push(payload);
        weeks.sort((a, b) => weekOf(a) - weekOf(b));
      }
      return true;
    };

    // Offseason guard. Outside the season window every week answers with the
    // blank-row payload, so the loop is 17 calls a day to learn nothing —
    // twice, across both leagues, for ~7 months. "The feed has no completed
    // week" is NOT an offseason guard (CLAUDE.md): Feb → Labor Day resolves to
    // a season whose feeds are complete by definition. `isSeasonWindowOpen` is.
    //
    // Deliberately conditioned on ALREADY HAVING the weeks: a historical
    // backfill (MFL_YEAR=2025) targets a season whose window is long closed,
    // and must still be able to build the file the first time. --force also
    // overrides, which is how you re-pull a finished season.
    const windowClosed = !isSeasonWindowOpen(Number(year)) && weeks.length > 0 && !force;
    if (windowClosed) {
      console.log(`${KEY}: ${year} is outside the season window and already has ${weeks.length} week(s); skipping the per-week loop.`);
    }

    if (!skipDailyFeeds && !windowClosed) {
      let startWeek = 1;
      let endWeek = 17;
      try {
        const lg = JSON.parse(fs.readFileSync(path.join(outDir, 'league.json'), 'utf8'));
        const s = Number(lg?.league?.startWeek);
        const e = Number(lg?.league?.endWeek);
        if (Number.isInteger(s) && s > 0) startWeek = s;
        if (Number.isInteger(e) && e >= startWeek) endWeek = e;
      } catch {
        console.warn(
          `::warning::${KEY}: could not read league.json week range; falling back to ${startWeek}-${endWeek}.`,
        );
      }

      console.log(`Fetching ${KEY} for weeks ${startWeek}-${endWeek}`);
      for (let weekNum = startWeek; weekNum <= endWeek; weekNum += 1) {
        const weekUrl = `${host}/${year}/export?TYPE=playerScores&L=${leagueId}&W=${weekNum}&JSON=1`;
        try {
          const parsed = JSON.parse(await fetchTextWithRetry(weekUrl, 4, 2000));
          const rows = scoredRows(parsed);
          if (rows.length === 0) {
            // Unplayed or unscored — expected for every week after the one in
            // progress, so this is a log line, not a warning.
            console.log(`  week ${weekNum}: no scored rows yet; leaving it out.`);
          } else if (mergeWeek(parsed)) {
            console.log(`  week ${weekNum}: ${rows.length} scored rows.`);
          }
        } catch (err) {
          console.error(`Failed ${KEY} week ${weekNum}:`, err.message);
        }
        // Same courtesy delay as the weeklyResults loop.
        await delay(1200);
      }
    } else if (skipDailyFeeds) {
      // Live refresh: no extra request. The W-less `playerScores` entry in
      // FEEDS above already ran this cycle and holds whatever week MFL calls
      // current, so merge that file rather than asking again — the same
      // reasoning as the current-week weeklyResults merge, minus the call.
      try {
        const live = JSON.parse(fs.readFileSync(path.join(outDir, 'playerScores.json'), 'utf8'));
        if (scoredRows(live).length > 0 && mergeWeek(live)) {
          console.log(`Live refresh: merged week ${weekOf(live)} into ${KEY}.`);
        }
      } catch {
        // No current-week file yet; the daily loop fills it.
      }
    }

    if (weeks.length > 0) writeOut(KEY, weeks);
  }

  // ── playerScores by week: the FULL-POOL per-week scores ──────────────────
  //
  // `weekly-results-raw` above is MFL's weeklyResults export, which lists a
  // franchise's ACTIVE LINEUP and nothing else. Practice-squad, injured-reserve
  // and free-agent players are therefore structurally absent from it — 44 of
  // TheLeague's 45 TAXI_SQUAD players had no row at all in 2026 — which is what
  // left PlayerDetailsModal's Season Results table hidden for them. This is the
  // per-week twin of the `W=YTD` full-pool feed above; see
  // src/utils/player-week-scores.mjs for the whole rationale.
  //
  // Merged, never replaced. A finished week's scores are immutable, and MFL
  // answers a week it has not played with a blank placeholder row, so the file
  // accumulates: a week that came back empty keeps whatever it already had.
  {
    const scoresFile = path.join(outDir, 'playerScores-by-week.json');
    /** @type {Record<string, Record<string, number>>} */
    let weeks = {};
    try {
      const existing = JSON.parse(fs.readFileSync(scoresFile, 'utf8'));
      if (existing?.weeks && typeof existing.weeks === 'object') weeks = existing.weeks;
    } catch {
      weeks = {}; // first run for this league-year
    }

    /**
     * Merge one week's reduced scores in, refusing the downgrade. This runs on
     * every daily pass for all 18 weeks, so an unplayed week (blank placeholder
     * row) and a transient bad response must both leave a good week alone —
     * the same rule the current-week weeklyResults merge above follows.
     *
     * Both halves of that promise live in `weekMergeDecision`: empty is
     * refused, and so is a non-empty response that lost more than
     * `WEEK_SHRINK_FLOOR` of a week we already hold. An empty week is MFL
     * saying "not played yet"; a week that shrank is MFL answering 200 with a
     * truncated body, and this file is the only record of what it truncated.
     */
    const mergeWeek = (weekNum, scores) => {
      const { accept, reason, had, count } = weekMergeDecision(weeks[String(weekNum)], scores);
      if (!accept) {
        if (reason === 'shrank') {
          // Loud, because this one is MFL answering 200 with a body that is
          // wrong rather than absent — the class the empty guard cannot see.
          console.warn(
            `::warning::playerScores week ${weekNum} returned ${count} rows vs ${had} committed — keeping the committed week.`,
          );
        } else if (had > 0) {
          console.log(`playerScores week ${weekNum} came back empty; keeping ${had} committed scores.`);
        }
        return false;
      }
      weeks[String(weekNum)] = scores;
      return true;
    };

    if (!skipDailyFeeds) {
      // Weeks 1–18. Week 18 is included because the NFL plays one (2026 ran its
      // week 18 on a Sunday) even though no league scores a fantasy week there;
      // an unplayed week costs one request and merges as a no-op.
      for (let weekNum = 1; weekNum <= 18; weekNum++) {
        const weekUrl = `${host}/${year}/export?TYPE=playerScores&L=${leagueId}&W=${weekNum}&JSON=1`;
        try {
          console.log(`Fetching playerScores week ${weekNum} from ${redactUrl(weekUrl)}`);
          const parsed = JSON.parse(await fetchTextWithRetry(weekUrl, 4, 2000));
          mergeWeek(weekNum, reduceWeekScores(parsed));
        } catch (err) {
          console.error(`Failed playerScores week ${weekNum}:`, err.message);
        }
        await delay(1200);
      }
    } else {
      // Live refresh: the current week alone, and WITHOUT a request. The
      // endpoints loop above already fetches W-less `playerScores` on every
      // run — including this one, since it is not a daily-only key — so the
      // current week is sitting in `playerScores.json` on disk. Re-requesting
      // it would be 288 identical extra calls per league per day.
      //
      // No week derivation here on purpose, same as the weeklyResults merge
      // above: a W-less request is exactly a request for MFL to name its own
      // current week, and we merge on the week it named.
      try {
        const live = JSON.parse(fs.readFileSync(path.join(outDir, 'playerScores.json'), 'utf8'));
        const liveWeek = weekOfScores(live);
        if (liveWeek == null) {
          console.log('Current-week playerScores named no usable week; leaving the committed weeks alone.');
        } else {
          mergeWeek(liveWeek, reduceWeekScores(live));
        }
      } catch (err) {
        console.error('Failed current-week playerScores:', err.message);
      }
    }

    if (Object.keys(weeks).length > 0) {
      writeOut('playerScores-by-week', { weeks });
    }
  }

  // Fetch playoff brackets (metadata + individual bracket details)
  // Cache for 1 hour to catch post-game updates
  //
  // Data-protection rules (both learned from live churn, 2026-08):
  // - A transient MFL failure (429 on the metadata call, a single bracket
  //   detail erroring) must NEVER downgrade committed real bracket data to
  //   the standings-derived predictions — the file used to flap between
  //   real and predicted on every rate-limit, a commit each way.
  // - Predicted payloads carry `predicted: true` so a later run can tell
  //   them apart from real MFL data. Legacy files without the flag are
  //   treated as real (the safe direction: never overwrite).
  const readExistingPlayoffBrackets = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(outDir, 'playoff-brackets.json'), 'utf8'));
    } catch {
      return null;
    }
  };
  const hasRealBracketData = (existing) =>
    Boolean(
      existing &&
        !existing.predicted &&
        existing.brackets &&
        Object.keys(existing.brackets).length > 0
    );
  const writePredictedBracketsIfSafe = (reason) => {
    // The prediction is TheLeague's bracket shape (7-team championship, the
    // Toilet Bowl, its weeks), so it is only ever a prediction for TheLeague.
    // Written for another league it read as that league's real playoff setup:
    // Archie's calendar announced TheLeague's playoff and championship weeks.
    // Every other league has no bracket file until MFL has real brackets, which
    // is also what keeps a package league's Playoffs page hidden until then
    // (src/utils/playoff-bracket-index.mjs).
    if (leagueName !== DEFAULT_LEAGUE_SLUG) {
      console.log(`${reason} — no predicted brackets for ${leagueName} (the prediction is ${DEFAULT_LEAGUE_SLUG}'s format).`);
      return;
    }
    const existing = readExistingPlayoffBrackets();
    if (hasRealBracketData(existing)) {
      console.log(`${reason} — keeping existing real MFL bracket data instead of predictions.`);
      return;
    }
    const standingsFile = path.join(outDir, 'standings.json');
    if (!fs.existsSync(standingsFile)) {
      console.log('No standings data available to generate predicted brackets');
      return;
    }
    try {
      const standingsData = JSON.parse(fs.readFileSync(standingsFile, 'utf8'));
      const predicted = generatePredictedBrackets(standingsData);
      predicted.predicted = true;
      predicted.lastFetched = new Date().toISOString();
      writeOut('playoff-brackets', predicted);
      console.log('Generated predicted playoff brackets based on current standings');
    } catch (err) {
      console.error('Failed to generate predicted brackets:', err.message);
    }
  };
  try {
    // --refresh-live bypasses the 1-hour cache just like --force did: during
    // live playoff games the bracket payload changes every run, and honoring
    // the cache here would lag scores by up to an hour. Skip-if-unchanged in
    // writeOut keeps the extra fetches from producing writes.
    if (isPlayoffDataFresh() && !force && !refreshLive) {
      console.log('Playoff bracket data is fresh (< 1 hour old), skipping fetch');
    } else {
      const bracketsMetaUrl = `${host}/${year}/export?TYPE=playoffBrackets&L=${leagueId}&JSON=1`;
      console.log(`Fetching playoffBrackets metadata from ${bracketsMetaUrl}`);
      const metaText = await fetchTextWithRetry(bracketsMetaUrl, 3, 1500);
      const metaData = JSON.parse(metaText);

    const bracketList = metaData?.playoffBrackets?.playoffBracket;
    const brackets = Array.isArray(bracketList) ? bracketList : bracketList ? [bracketList] : [];

    if (brackets.length > 0) {
      console.log(`Found ${brackets.length} playoff brackets from MFL - using live data`);
      const bracketDetails = {};

      // Fetch each individual bracket by ID
      for (const bracket of brackets) {
        const bracketId = String(bracket.id);
        const bracketUrl = `${host}/${year}/export?TYPE=playoffBracket&L=${leagueId}&BRACKET_ID=${bracketId}&JSON=1`;

        try {
          console.log(`Fetching playoffBracket ${bracketId} from ${bracketUrl}`);
          const bracketText = await fetchTextWithRetry(bracketUrl, 3, 1500);
          const bracketData = JSON.parse(bracketText);

          // Check if we got valid bracket data (not an error)
          if (!bracketData.error) {
            bracketDetails[bracketId] = bracketData;
          } else {
            console.warn(`Bracket ${bracketId} returned error: ${bracketData.error?.$t || 'Unknown error'}`);
          }

          // Be polite to MFL servers
          await delay(1000);
        } catch (err) {
          console.error(`Failed to fetch bracket ${bracketId}:`, err.message);
        }
      }

      // Backfill any bracket whose detail fetch failed/errored this run from
      // the existing file, so one transient miss doesn't shrink the payload
      // (bracket 6 vanishing and reappearing was a commit each way).
      const existing = readExistingPlayoffBrackets();
      if (existing?.brackets && !existing.predicted) {
        for (const bracket of brackets) {
          const bracketId = String(bracket.id);
          if (!bracketDetails[bracketId] && existing.brackets[bracketId]) {
            console.warn(`Bracket ${bracketId} missing from this fetch — keeping previous data for it.`);
            bracketDetails[bracketId] = existing.brackets[bracketId];
          }
        }
      }

      // Write consolidated playoff-brackets.json file with live MFL data + timestamp
      const consolidated = {
        playoffBrackets: metaData.playoffBrackets,
        brackets: bracketDetails,
        lastFetched: new Date().toISOString(),
      };
      writeOut('playoff-brackets', consolidated);
      console.log('Updated playoff bracket data with fresh MFL data');
      // First real brackets for this league → its Playoffs page and nav link
      // appear (src/utils/playoff-bracket-index.mjs).
      if (isRealBracketFeed(consolidated) && recordBracketLeague(process.cwd(), leagueName)) {
        console.log(`Recorded ${leagueName} in ${BRACKET_INDEX_PATH}`);
      }
    } else {
      writePredictedBracketsIfSafe('No playoff brackets from MFL yet');
    }
    }
  } catch (err) {
    console.error('Failed to fetch playoff brackets metadata:', err.message);
    writePredictedBracketsIfSafe('Playoff bracket fetch failed');
  }


  // Only stamp the meta file when the daily set actually ran: fetch.meta.json
  // is committed (it must survive CI's fresh checkouts for isFreshToday to
  // work), so stamping it on every 5-minute live refresh would mean a commit
  // per run — exactly the churn writeJsonIfChanged exists to prevent.
  if (!skipDailyFeeds) {
    fs.writeFileSync(
      metaFile,
      JSON.stringify({ lastFetched: new Date().toISOString(), leagueId, year, week }, null, 2),
      'utf8'
    );
    console.log(`Updated metadata -> ${metaFile}`);
  }
};

run();
