/**
 * Lightweight trade-bait-only fetch for prebuild.
 * Pulls the tradeBait endpoint from MFL and writes it to
 * data/<league>/mfl-feeds/<year>/tradeBait.json.
 *
 * Usage:
 *   MFL_LEAGUE_ID=13522 MFL_LEAGUE_SLUG=theleague node scripts/fetch-trade-bait.mjs
 *
 * Env variables:
 *   MFL_LEAGUE_ID (required)
 *   MFL_LEAGUE_SLUG (optional, defaults to 'theleague')
 *   MFL_YEAR (optional, auto-detects based on league calendar)
 *   MFL_HOST (optional, defaults to https://api.myfantasyleague.com)
 */
import fs from 'node:fs';
import path from 'node:path';
import { getNonEmpty } from './lib/env.mjs';
import { getLeagueById, DEFAULT_LEAGUE_SLUG } from '../src/config/leagues-data.mjs';
import { holdForMfl } from '../src/config/mfl-open-years.mjs';

// Base (pivot) year is ALWAYS the previous calendar year — the Feb 14 cutoff
// below advances it. A base that advanced at Labor Day would be +1'd twice
// from Labor Day through Dec 31. Mirrors src/utils/league-year.ts.
const calculateBaseYear = (date) => date.getFullYear() - 1;

const leagueId = getNonEmpty(process.env.MFL_LEAGUE_ID);
if (!leagueId) {
  console.error('Missing MFL_LEAGUE_ID env var');
  process.exit(1);
}

const leagueName = getNonEmpty(process.env.MFL_LEAGUE_SLUG) ||
  getLeagueById(leagueId)?.slug ||
  DEFAULT_LEAGUE_SLUG;
const host = getNonEmpty(process.env.MFL_HOST) || 'https://api.myfantasyleague.com';

// Determine year (same logic as fetch-mfl-feeds.mjs)
const now = new Date();
const manualYear = getNonEmpty(process.env.MFL_YEAR) || getNonEmpty(process.env.MFL_SEASON);
const febCutoff = new Date(Date.UTC(now.getFullYear(), 1, 15, 4, 45, 0, 0));
// A manual MFL_YEAR is the target year itself — never run it through the
// cutoff math (the old code +1'd the override past Feb 14).
const baseYear = calculateBaseYear(now);
const year = manualYear || String(now >= febCutoff ? holdForMfl(getLeagueById(leagueId)?.slug, baseYear + 1, now) : baseYear);

const outDir = path.join('data', leagueName, 'mfl-feeds', year);
fs.mkdirSync(outDir, { recursive: true });

const extractPlayerIds = (willGiveUp) => {
  if (!willGiveUp) return [];
  const ids = typeof willGiveUp === 'string'
    ? willGiveUp.split(',').map((id) => id.trim())
    : [String(willGiveUp)];
  return ids.filter((id) => id && /^\d{4,}$/.test(id));
};

/**
 * Parse the MFL tradeBait response into two shapes:
 *   - flat: unique player-id array (legacy; UI consumes this)
 *   - byFranchise: { [franchiseId]: { playerIds, willGiveUpComment, willTakeComment } }
 *     Fresh shape needed by the Schefter trade-bait detector so it can
 *     diff per-franchise activity instead of league-wide aggregates.
 */
const parseTradeBait = (data) => {
  const playerIds = new Set();
  const byFranchise = {};
  if (typeof data !== 'object' || data === null) {
    return { flat: [], byFranchise };
  }
  let tradeBaitArray = data?.tradeBaits?.tradeBait;
  if (tradeBaitArray && !Array.isArray(tradeBaitArray)) {
    tradeBaitArray = [tradeBaitArray];
  }
  if (!Array.isArray(tradeBaitArray)) return { flat: [], byFranchise };

  for (const item of tradeBaitArray) {
    const ids = extractPlayerIds(item?.willGiveUp);
    ids.forEach((id) => playerIds.add(id));

    // MFL uses `franchise_id` on tradeBait entries. Fall back to other
    // common capitalizations just in case the API changes.
    const franchiseId = String(
      item?.franchise_id ?? item?.franchiseId ?? item?.franchise ?? '',
    ).trim();
    if (!franchiseId) continue;

    byFranchise[franchiseId] = {
      playerIds: ids,
      willGiveUpComment: typeof item?.willGiveUpComments === 'string'
        ? item.willGiveUpComments.trim()
        : '',
      willTakeComment: typeof item?.willTakeComments === 'string'
        ? item.willTakeComments.trim()
        : '',
    };
  }
  return { flat: Array.from(playerIds), byFranchise };
};

// APIKEY authenticates the request — MFL's tradeBait export is owner-gated
// for private leagues (AFL returns an empty payload without it). Public
// leagues (TheLeague) ignore the extra param.
const apiKey = getNonEmpty(process.env.MFL_APIKEY) || getNonEmpty(process.env.MFL_API_KEY);
const url = `${host}/${year}/export?TYPE=tradeBait&L=${leagueId}&JSON=1` +
  (apiKey ? `&APIKEY=${encodeURIComponent(apiKey)}` : '');
// Redact the APIKEY from logs — workflow logs are visible to anyone with
// repo read access.
const redactedUrl = url.replace(/APIKEY=[^&]+/, 'APIKEY=***');
console.log(`Fetching trade bait for ${leagueName} ${year} from ${redactedUrl}`);

try {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  const { flat, byFranchise } = parseTradeBait(JSON.parse(text));
  const file = path.join(outDir, 'tradeBait.json');
  fs.writeFileSync(file, JSON.stringify(flat, null, 2), 'utf8');
  console.log(`Saved ${flat.length} trade bait player(s) -> ${file}`);

  const byFranchiseFile = path.join(outDir, 'tradeBait-by-franchise.json');
  const byFranchisePayload = {
    fetchedAt: Date.now(),
    franchises: byFranchise,
  };
  fs.writeFileSync(byFranchiseFile, JSON.stringify(byFranchisePayload, null, 2), 'utf8');
  const franchiseCount = Object.keys(byFranchise).length;
  console.log(`Saved per-franchise trade bait (${franchiseCount} franchise(s)) -> ${byFranchiseFile}`);
} catch (err) {
  console.error(`Failed to fetch trade bait: ${err.message}`);
  // Don't fail the build — trade bait is non-critical
  process.exit(0);
}
