/**
 * Standings Utilities
 * Handles tiebreakers, playoff seeding, and standings sorting
 */

import type { StandingsFranchise, TeamStanding, DivisionStandings, PlayoffSeeding } from '../types/standings';
// Single source of truth for the all-play accumulation, shared with the node
// tier-movement scripts (scripts/lib/afl-competition-standings.mjs). See all-play.mjs.
import { accumulateAllPlay } from './all-play.mjs';

// Weekly results type for calculating all-play from weekly data
export type WeeklyResult = {
  week: number;
  scores: Record<string, number>;
};

export type WeeklyResultsData = {
  weeks: WeeklyResult[];
};

// Calculated all-play record. `pf` (total points scored across counted weeks)
// is the constitution tiebreak for promotion/relegation; the page ignores it.
export type AllPlayRecord = {
  wins: number;
  losses: number;
  ties: number;
  pf: number;
  pct: number;
};

/**
 * Calculate all-play records from weekly results up to a cutoff week.
 * Thin typed wrapper over the shared accumulator in all-play.mjs so the live
 * standings page and the node tier-movement scripts use ONE implementation.
 * All-play: each team gets wins/losses against all other teams each week based on score.
 */
export function calculateAllPlayFromWeekly(
  weeklyResults: WeeklyResultsData,
  cutoffWeek: number
): Map<string, AllPlayRecord> {
  return accumulateAllPlay(weeklyResults, cutoffWeek) as Map<string, AllPlayRecord>;
}

// League config type (can come from either league)
type LeagueConfig = {
  leagueId?: string;
  name?: string;
  domain?: string;
  draftRounds?: number;
  keepers?: number;
  structure?: string;
  teams: Array<{
    franchiseId: string;
    name: string;
    abbrev?: string;
    aliases?: string[];
    conference?: string;
    division: string;
    competition?: string;
    icon?: string;
    banner?: string;
  }>;
  divisions?: string[];
  conferences?: Array<{
    name: string;
    code: string;
    divisions: string[];
    divisionNames?: Record<string, string>;
  }>;
  divisionToConference?: Record<string, string>;
  theme?: {
    primaryColor?: string;
    secondaryColor?: string;
    cssBundle?: string;
    jsBundle?: string;
  };
  features?: Record<string, boolean>;
  allowedLeagues?: string[];
  assetDomain?: string;
  [key: string]: any; // Allow additional properties
};

// Parse W-L-T string to get wins and losses. Defensive against the missing /
// malformed records in pre-2004 MFL feeds — a blank record parses as 0-0-0.
function parseWLT(wlt: string | undefined): { wins: number; losses: number; ties: number } {
  const [wins = 0, losses = 0, ties = 0] = (wlt ?? '').split('-').map(Number);
  return {
    wins: Number.isNaN(wins) ? 0 : wins,
    losses: Number.isNaN(losses) ? 0 : losses,
    ties: Number.isNaN(ties) ? 0 : ties,
  };
}

// Get team config info
function getTeamConfig(franchiseId: string, config: LeagueConfig) {
  return config.teams.find(t => t.franchiseId === franchiseId);
}

/**
 * Options accepted by the standings sorters.
 *
 * `preserveFeedOrder`: keep MFL's leagueStandings row order instead of
 * re-sorting locally. MFL's export rows arrive in the league's OFFICIAL final
 * order — overall record first, ties broken by the league's own configured
 * tiebreaker chain — so for leagues where MFL is the source of truth (AFL,
 * commissioner ruling 2026-08-11) the correct sort is no sort at all. The
 * first row of each division is the division winner. Default (false) keeps
 * the legacy local tiebreaker path byte-identical for existing callers.
 */
export type StandingsSortOptions = {
  preserveFeedOrder?: boolean;
  /**
   * With preserveFeedOrder: the league's Wild Card chain (registry
   * `playoffOdds.crossDivisionChain`, e.g. TheLeague's
   * PCT, ALL_PLAY_PCT, PTS, PWR, VICTORY_POINTS, OPP_PTS). Division winners,
   * and wild cards from different divisions, are ordered with it instead of
   * by feed position: MFL applies its one DIVISION chain (head-to-head first)
   * to every tie, which the constitution does not (rules doc, rule 4a).
   */
  crossDivisionChain?: readonly string[];
};

// Comparator that restores the original feed order of the input rows. A team
// missing from the input (shouldn't happen — the rows ARE the input) sorts to
// the end rather than winning a comparison against a real row.
function feedOrderComparator(franchises: StandingsFranchise[]) {
  const index = new Map(franchises.map((f, i) => [f.id, i]));
  return (a: TeamStanding, b: TeamStanding) =>
    (index.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (index.get(b.id) ?? Number.MAX_SAFE_INTEGER);
}

// Division tiebreaker sequence for the default (legacy) path.
//
// It approximates TheLeague's chain (overall record → division record →
// all-play → PF → PWR → VP → PA) but is NOT either league's real chain:
//   - It cannot do step 1, head-to-head. The standings feed's h2h* columns only
//     echo the overall record, so a true season-series comparison is impossible
//     from this input. That step decided at least one real division title
//     (2015 Central — see scripts/compute-franchise-history.mjs).
//   - Against the AFL's chain it is further off: no conference% step, and
//     all-play is promoted above PWR/PF.
//
// Its "Most Points Allowed" step DOES follow the 2026-08-11 ruling (more points
// allowed ranks higher) — see the step itself below. It has never triggered in
// 76 division-seasons.
//
// Both leagues now bypass it entirely via `preserveFeedOrder` — MFL applies the
// constitution's tiebreakers itself and its row order is authoritative. This
// function has NO remaining production callers; it survives only for the tests
// that pin its behavior (tests/division-champions.test.ts,
// tests/afl-structure.test.ts). Prefer `preserveFeedOrder` for anything new.
function divisionTiebreaker(teams: TeamStanding[]): TeamStanding[] {
  if (teams.length <= 1) return teams;

  const sorted = [...teams];

  // Sort by overall record first (h2h - wins, then losses)
  sorted.sort((a, b) => {
    // First tiebreaker: overall record (h2h)
    const aOverall = parseWLT(a.h2hwlt);
    const bOverall = parseWLT(b.h2hwlt);

    if (aOverall.wins !== bOverall.wins) return bOverall.wins - aOverall.wins;
    if (aOverall.losses !== bOverall.losses) return aOverall.losses - bOverall.losses;

    // Second tiebreaker: division record (divwlt)
    const aDiv = parseWLT(a.divwlt);
    const bDiv = parseWLT(b.divwlt);

    if (aDiv.wins !== bDiv.wins) return bDiv.wins - aDiv.wins;
    if (aDiv.losses !== bDiv.losses) return aDiv.losses - bDiv.losses;

    // Remaining tiebreaker sequence: all_play, pf, pwr, vp, pa
    const aAllPlay = parseFloat(a.all_play_pct);
    const bAllPlay = parseFloat(b.all_play_pct);
    if (aAllPlay !== bAllPlay) return bAllPlay - aAllPlay;

    const aPF = parseFloat(a.pf);
    const bPF = parseFloat(b.pf);
    if (aPF !== bPF) return bPF - aPF;

    const aPWR = parseFloat(a.pwr);
    const bPWR = parseFloat(b.pwr);
    if (aPWR !== bPWR) return bPWR - aPWR;

    const aVP = parseFloat(a.vp);
    const bVP = parseFloat(b.vp);
    if (aVP !== bVP) return bVP - aVP;

    // Most Points Allowed — the team that gave up MORE points wins this step
    // and ranks HIGHER. Commissioner ruling 2026-08-11: "most points allowed
    // should benefit the team in all leagues." Both rulebooks have always read
    // "Most Points Allowed"; this code used to prefer FEWER, punishing a team
    // that had already been unlucky. See tests/points-allowed-tiebreaker.test.ts.
    const aPA = parseFloat(a.pa);
    const bPA = parseFloat(b.pa);
    return bPA - aPA;
  });

  return sorted;
}

// Combine separate W/L/T fields into a "W-L-T" string when the combined field
// is absent (pre-2004 MFL feeds ship only the separate fields).
function normalizeWLT(combined: unknown, w: unknown, l: unknown, t: unknown): string {
  if (combined) return String(combined);
  if (w !== undefined && l !== undefined) {
    return `${w || '0'}-${l || '0'}-${t || '0'}`;
  }
  return '0-0-0';
}

// Enrich franchise data with team config info
export function enrichTeamStanding(franchise: StandingsFranchise, config: LeagueConfig): TeamStanding {
  const teamConfig = getTeamConfig(franchise.id, config);
  const raw = franchise as Record<string, any>;

  // Normalize the fields the tiebreaker comparators read. Older MFL feeds ship
  // separate W/L/T fields instead of the combined strings (2003) and omit
  // several metrics entirely (all_play/vp until ~2017, pa/pf in some years).
  // A missing metric becomes '0' — every team ties on it and the comparison
  // falls through to the next tiebreaker instead of producing NaN sorts.
  return {
    ...franchise,
    h2hwlt: normalizeWLT(raw.h2hwlt, raw.h2hw, raw.h2hl, raw.h2ht),
    divwlt: normalizeWLT(raw.divwlt, raw.divw, raw.divl, raw.divt),
    divpct: raw.divpct ?? '0',
    all_play_wlt: raw.all_play_wlt ?? '',
    all_play_pct: raw.all_play_pct ?? '0',
    pf: raw.pf ?? '0',
    pa: raw.pa ?? '0',
    pwr: raw.pwr ?? '0',
    vp: raw.vp ?? '0',
    teamName: teamConfig?.name || franchise.fname,
    division: teamConfig?.division || 'Unknown',
    teamIcon: teamConfig?.icon || '',
    teamBanner: teamConfig?.banner || '',
  };
}

// Get division standings
export function getDivisionStandings(
  franchises: StandingsFranchise[],
  config: LeagueConfig,
  opts: StandingsSortOptions = {}
): DivisionStandings[] {
  // First get league standings to get seed information
  const leagueStandings = getLeagueStandings(franchises, config, opts);
  const seedMap = new Map(leagueStandings.map(t => [t.id, t.seed]));

  // …and the CONFERENCE seed, for leagues that have conferences. The league-wide
  // seed numbers one ladder for the whole league, which is right for TheLeague
  // (4 division winners + 3 wild cards) and wrong for the AFL, whose playoff
  // field is per conference (N division winners + wild cards to 4, EACH side).
  // Read off the league ladder, the AFL's two conferences share one 1..7 scale,
  // so whichever conference's wild cards sorted lower simply falls off the end —
  // which is how the AL shipped with only one wild card badged instead of two.
  const conferenceSeedMap = new Map<string, number | undefined>();
  if (config.conferences && config.divisionToConference) {
    for (const conference of config.conferences) {
      for (const team of getConferenceStandings(franchises, config, conference.code, opts).allTeams) {
        conferenceSeedMap.set(team.id, team.conferenceSeed);
      }
    }
  }

  const divisions: { [key: string]: TeamStanding[] } = {};

  // Group by division and enrich data
  franchises.forEach(franchise => {
    const standing = enrichTeamStanding(franchise, config);
    const div = standing.division;
    // Add seed from league standings
    standing.seed = seedMap.get(standing.id);
    standing.conferenceSeed = conferenceSeedMap.get(standing.id);

    if (!divisions[div]) {
      divisions[div] = [];
    }
    divisions[div].push(standing);
  });

  // Get division order from config, or use sorted keys
  const divisionOrder = config.divisions || Object.keys(divisions).sort();

  return divisionOrder
    .filter(div => divisions[div])
    .map(div => ({
      name: div,
      // Grouping preserved the feed's row order, which IS the official
      // division ranking when preserveFeedOrder is set — render as-is.
      teams: opts.preserveFeedOrder ? divisions[div] : divisionTiebreaker(divisions[div]),
    }));
}

// Get league standings (all teams sorted by playoff seeding)
export function getLeagueStandings(
  franchises: StandingsFranchise[],
  config: LeagueConfig,
  opts: StandingsSortOptions = {}
): TeamStanding[] {
  const standings = franchises.map(f => enrichTeamStanding(f, config));

  // Group by division
  const divisions: { [key: string]: TeamStanding[] } = {};
  standings.forEach(standing => {
    if (!divisions[standing.division]) {
      divisions[standing.division] = [];
    }
    divisions[standing.division].push(standing);
  });

  if (opts.preserveFeedOrder) {
    // MFL's row order is the official ranking: the first row of each division
    // group is that division's winner, and cross-division ordering is simply
    // the rows' original feed positions.
    const byFeed = feedOrderComparator(franchises);
    const chain = opts.crossDivisionChain;
    const across = chain?.length ? chainComparator(chain, byFeed) : null;
    const heads = Object.values(divisions).map(divTeams => divTeams[0]);
    const winners = across ? orderAcrossDivisions(heads.map((t) => [t]), byFeed, across) : heads.sort(byFeed);
    const winnerIds = new Set(winners.map(w => w.id));
    // Each division keeps MFL's order (ties inside a division are the division
    // chain's); only the best remaining team of each division is compared.
    const rest = across
      ? orderAcrossDivisions(
          Object.values(divisions).map((g) => g.filter((t) => !winnerIds.has(t.id)).sort(byFeed)),
          byFeed,
          across,
        )
      : standings.filter(team => !winnerIds.has(team.id)).sort(byFeed);
    return [
      ...winners.map((team, idx) => ({ ...team, seed: idx + 1 })),
      ...rest.map((team, idx) => ({ ...team, seed: winners.length + idx + 1 })),
    ];
  }

  // Get division winners (one per division)
  const divisionWinners = Object.values(divisions)
    .map(divTeams => divisionTiebreaker(divTeams)[0]);

  // Sort division winners by overall record, then tiebreakers
  const sortedDivWinners = divisionWinners.sort((a, b) => {
    // First sort by overall record (h2h)
    const aRecord = parseWLT(a.h2hwlt);
    const bRecord = parseWLT(b.h2hwlt);

    if (aRecord.wins !== bRecord.wins) return bRecord.wins - aRecord.wins;
    if (aRecord.losses !== bRecord.losses) return aRecord.losses - bRecord.losses;

    // Tiebreaker sequence: all-play, pf, pwr, vp, pa
    const aAllPlay = parseFloat(a.all_play_pct);
    const bAllPlay = parseFloat(b.all_play_pct);
    if (aAllPlay !== bAllPlay) return bAllPlay - aAllPlay;

    const aPF = parseFloat(a.pf);
    const bPF = parseFloat(b.pf);
    if (aPF !== bPF) return bPF - aPF;

    const aPWR = parseFloat(a.pwr);
    const bPWR = parseFloat(b.pwr);
    if (aPWR !== bPWR) return bPWR - aPWR;

    const aVP = parseFloat(a.vp);
    const bVP = parseFloat(b.vp);
    if (aVP !== bVP) return bVP - aVP;

    // Most Points Allowed — the team that gave up MORE points wins this step
    // and ranks HIGHER. Commissioner ruling 2026-08-11: "most points allowed
    // should benefit the team in all leagues." Both rulebooks have always read
    // "Most Points Allowed"; this code used to prefer FEWER, punishing a team
    // that had already been unlucky. See tests/points-allowed-tiebreaker.test.ts.
    const aPA = parseFloat(a.pa);
    const bPA = parseFloat(b.pa);
    return bPA - aPA;
  });

  // Get non-division winners and sort by overall record
  const nonDivWinners = standings.filter(
    team => !sortedDivWinners.find(dw => dw.id === team.id)
  );

  // Sort non-division winners by overall record (h2h - wins, then losses)
  const sortedNonDivWinners = nonDivWinners.sort((a, b) => {
    const aRecord = parseWLT(a.h2hwlt);
    const bRecord = parseWLT(b.h2hwlt);
    return bRecord.wins - aRecord.wins || aRecord.losses - bRecord.losses;
  });

  // Combine: division winners get the top seeds (1-N, one per division), the
  // rest follow sorted by record. N is however many divisions the config has —
  // 4 today, but 6 in the AFL's 2003-2012 layout (see afl-structure.ts).
  const league = [
    ...sortedDivWinners.map((team, idx) => ({ ...team, seed: idx + 1 })),
    ...sortedNonDivWinners.map((team, idx) => ({ ...team, seed: sortedDivWinners.length + idx + 1 })),
  ];

  return league;
}

// Get all-play standings (one combined table, no tier split).
// Optional calculatedAllPlay overrides MFL's cumulative all-play with records
// computed from weekly results (mirrors getCompetitionAllPlayStandings) — required
// for pre-2017 feeds, which carry no all_play fields at all.
export function getAllPlayStandings(
  franchises: StandingsFranchise[],
  config: LeagueConfig,
  calculatedAllPlay?: Map<string, AllPlayRecord>,
  opts: StandingsSortOptions = {}
): TeamStanding[] {
  // First get league standings to get seed information
  const leagueStandings = getLeagueStandings(franchises, config, opts);
  const seedMap = new Map(leagueStandings.map(t => [t.id, t.seed]));

  const standings = franchises.map(franchise => {
    const standing = enrichTeamStanding(franchise, config);
    // Add seed from league standings
    standing.seed = seedMap.get(standing.id);

    if (calculatedAllPlay) {
      const allPlayRecord = calculatedAllPlay.get(standing.id);
      if (allPlayRecord) {
        standing.all_play_wlt = `${allPlayRecord.wins}-${allPlayRecord.losses}-${allPlayRecord.ties}`;
        standing.all_play_pct = allPlayRecord.pct.toFixed(3);
      }
    }

    return standing;
  });

  return standings.sort((a, b) => {
    const aAllPlay = parseFloat(a.all_play_pct);
    const bAllPlay = parseFloat(b.all_play_pct);

    if (aAllPlay !== bAllPlay) return bAllPlay - aAllPlay;

    // Tiebreaker: PF, PWR, VP, PA — TheLeague's Wild Card chain
    // (All Play -> Total points -> Power Rank -> Victory Points ->
    // Most Points Allowed).
    const aPF = parseFloat(a.pf);
    const bPF = parseFloat(b.pf);
    if (aPF !== bPF) return bPF - aPF;

    const aPWR = parseFloat(a.pwr);
    const bPWR = parseFloat(b.pwr);
    if (aPWR !== bPWR) return bPWR - aPWR;

    const aVP = parseFloat(a.vp);
    const bVP = parseFloat(b.vp);
    if (aVP !== bVP) return bVP - aVP;

    // Most Points Allowed — more allowed ranks HIGHER (ruling 2026-08-11).
    const aPA = parseFloat(a.pa);
    const bPA = parseFloat(b.pa);
    return bPA - aPA;
  });
}

// Get all-play standings grouped by tier (for AFL Fantasy)
// Optional calculatedAllPlay parameter allows using week-limited all-play records
// instead of MFL's cumulative all-play data.
// Optional competitionMembership ({ franchiseId: tier }) overrides the static
// config.competition so a given season is grouped by THAT season's makeup (from
// data/afl-fantasy/competition-history.json via getCompetitionMembership), not the current
// one. Teams absent from the override fall back to config.competition.
export function getCompetitionAllPlayStandings(
  franchises: StandingsFranchise[],
  config: LeagueConfig,
  calculatedAllPlay?: Map<string, AllPlayRecord>,
  competitionMembership?: Record<string, string> | null,
  opts: StandingsSortOptions = {}
): { competition: string; teams: TeamStanding[] }[] {
  // The league's tiers, top first: the config's competitionSettings.names
  // (Premier League, D-League for the AFL).
  const declaredTiers = (config as { competitionSettings?: { names?: string[] } }).competitionSettings?.names;
  const tierOrder: string[] = declaredTiers?.length ? declaredTiers : ['Premier League', 'D-League'];

  // First get league standings to get seed information
  const leagueStandings = getLeagueStandings(franchises, config, opts);
  const seedMap = new Map(leagueStandings.map(t => [t.id, t.seed]));

  const standings = franchises.map(franchise => {
    const standing = enrichTeamStanding(franchise, config);
    // Add seed from league standings
    standing.seed = seedMap.get(standing.id);

    // Override all-play data if calculated records are provided
    if (calculatedAllPlay) {
      const allPlayRecord = calculatedAllPlay.get(standing.id);
      if (allPlayRecord) {
        standing.all_play_wlt = `${allPlayRecord.wins}-${allPlayRecord.losses}-${allPlayRecord.ties}`;
        standing.all_play_pct = allPlayRecord.pct.toFixed(3);
      }
    }

    return standing;
  });

  // Group by tier
  const tiers: { [key: string]: TeamStanding[] } = {};
  standings.forEach(team => {
    const teamConfig = getTeamConfig(team.id, config);
    // Only honor a recognized override tier; an unknown value (typo/new tier)
    // would group the team under a stray key and then get silently dropped by
    // the `tierOrder` filter below — fall back to config.competition instead.
    const overrideTier = competitionMembership?.[team.id];
    const validOverride = overrideTier && tierOrder.includes(overrideTier) ? overrideTier : undefined;
    const tier = validOverride || teamConfig?.competition || 'Unknown';
    if (!tiers[tier]) {
      tiers[tier] = [];
    }
    tiers[tier].push(team);
  });

  // Sort teams within each tier by All-Play percentage
  const sortTeamsByAllPlay = (teams: TeamStanding[]) => {
    return teams.sort((a, b) => {
      const aAllPlay = parseFloat(a.all_play_pct);
      const bAllPlay = parseFloat(b.all_play_pct);

      if (aAllPlay !== bAllPlay) return bAllPlay - aAllPlay;

      // Tiebreaker: PF, PWR, VP, PA — TheLeague's Wild Card chain
      // (All Play -> Total points -> Power Rank -> Victory Points ->
      // Most Points Allowed).
      const aPF = parseFloat(a.pf);
      const bPF = parseFloat(b.pf);
      if (aPF !== bPF) return bPF - aPF;

      const aPWR = parseFloat(a.pwr);
      const bPWR = parseFloat(b.pwr);
      if (aPWR !== bPWR) return bPWR - aPWR;

      const aVP = parseFloat(a.vp);
      const bVP = parseFloat(b.vp);
      if (aVP !== bVP) return bVP - aVP;

      // Most Points Allowed — more allowed ranks HIGHER (ruling 2026-08-11).
      const aPA = parseFloat(a.pa);
      const bPA = parseFloat(b.pa);
      return bPA - aPA;
    });
  };

  // Return tiers in the config's order (Premier League first, then D-League
  // for the AFL).
  return tierOrder
    .filter(tier => tiers[tier])
    .map(tier => ({
      competition: tier,
      teams: sortTeamsByAllPlay(tiers[tier]),
    }));
}

// ── Cross-division seeding (the constitution's Wild Card chain) ─────────────
//
// MFL lets a league set ONE tiebreaker list (`standingsSort`) and applies it to
// every tie. The AFL's is its DIVISION chain (PCT, H2H, DIVPCT, CONFPCT, PWR,
// …), which is right for ranking a division, so a division's rows stay in feed
// order. But the constitution breaks a tie between teams from DIFFERENT
// divisions with the Wild Card chain, which skips head-to-head and division
// record, and "Standard tiebreaker rules apply to playoff seeding" — so seeding
// the two division winners against each other, and the wild cards, uses it
// (Brandon, 2026-12-07). Ties are broken within divisions first: only each
// division's best remaining team is compared, the winner is placed, repeat.
// Checked against the real first-round pairings 2013-2025: this order matches
// 21 of 26 conference-seasons, MFL's raw order 17 (every season where they
// differ, the games followed this one).
function pctOf(wlt: string | undefined): number {
  const { wins, losses, ties } = parseWLT(wlt);
  const games = wins + losses + ties;
  return games > 0 ? (wins + ties * 0.5) / games : 0;
}

function num(value: unknown): number {
  const n = parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : 0;
}

/** Wild Card chain values, best first; MFL's feed position is the coin flip. */
function wildCardKey(team: TeamStanding): number[] {
  const raw = team as unknown as Record<string, unknown>;
  return [
    pctOf(team.h2hwlt), // overall record first: a tiebreaker only breaks ties
    pctOf(normalizeWLT(raw.confwlt, raw.confw, raw.confl, raw.conft)),
    num(team.pwr),
    num(team.pf),
    num(team.all_play_pct),
    num(team.vp),
    num(team.pa), // most points allowed wins the step (rules doc, rule 2)
  ];
}

function compareWildCard(
  a: TeamStanding,
  b: TeamStanding,
  byFeed: (a: TeamStanding, b: TeamStanding) => number
): number {
  const ka = wildCardKey(a);
  const kb = wildCardKey(b);
  for (let i = 0; i < ka.length; i++) {
    if (Math.abs(ka[i] - kb[i]) > 1e-9) return kb[i] - ka[i];
  }
  return byFeed(a, b);
}

/** One Wild Card chain step's value for a team, bigger is better. */
function chainStepValue(team: TeamStanding, step: string): number {
  switch (step) {
    case 'PCT': return pctOf(team.h2hwlt);
    case 'ALL_PLAY_PCT': return num(team.all_play_pct);
    case 'PTS': return num(team.pf);
    case 'PWR': return num(team.pwr);
    case 'VICTORY_POINTS': return num(team.vp);
    case 'OPP_PTS': return num(team.pa); // most points allowed wins the step
    default: return 0; // a step the feed cannot answer decides nothing
  }
}

/** Compare two teams down a registry chain; MFL's feed position is the coin flip. */
export function chainComparator(
  chain: readonly string[],
  byFeed: (a: TeamStanding, b: TeamStanding) => number
): (a: TeamStanding, b: TeamStanding) => number {
  const steps = chain[0] === 'PCT' ? chain : ['PCT', ...chain];
  return (a, b) => {
    for (const step of steps) {
      const d = chainStepValue(b, step) - chainStepValue(a, step);
      if (Math.abs(d) > 1e-9) return d;
    }
    return byFeed(a, b);
  };
}

/**
 * Orders teams from several divisions. Each queue is one division's teams in
 * that division's own (feed) order; the best head of a queue goes next.
 */
export function orderAcrossDivisions(
  queues: TeamStanding[][],
  byFeed: (a: TeamStanding, b: TeamStanding) => number,
  compare: (a: TeamStanding, b: TeamStanding) => number = (a, b) => compareWildCard(a, b, byFeed)
): TeamStanding[] {
  const pending = queues.map((q) => q.slice()).filter((q) => q.length > 0);
  const out: TeamStanding[] = [];
  while (pending.length > 0) {
    let best = 0;
    for (let i = 1; i < pending.length; i++) {
      if (compare(pending[i][0], pending[best][0]) < 0) best = i;
    }
    out.push(pending[best].shift()!);
    if (pending[best].length === 0) pending.splice(best, 1);
  }
  return out;
}

// Get conference standings (for leagues with conferences like AFL Fantasy)
export function getConferenceStandings(
  franchises: StandingsFranchise[],
  config: LeagueConfig,
  conferenceCode: string,
  opts: StandingsSortOptions = {}
) {
  if (!config.conferences || !config.divisionToConference) {
    throw new Error('League config does not have conference structure');
  }

  const conference = config.conferences.find(c => c.code === conferenceCode);
  if (!conference) {
    throw new Error(`Conference ${conferenceCode} not found`);
  }

  // Get all teams and enrich them
  const allStandings = franchises.map(f => enrichTeamStanding(f, config));

  // Filter to only teams in this conference's divisions
  const conferenceTeams = allStandings.filter(team =>
    conference.divisions.includes(team.division)
  );

  // Group by division
  const divisionGroups: { [key: string]: TeamStanding[] } = {};
  conferenceTeams.forEach(team => {
    if (!divisionGroups[team.division]) {
      divisionGroups[team.division] = [];
    }
    divisionGroups[team.division].push(team);
  });

  const byFeed = feedOrderComparator(franchises);

  // Get division winners (one per division). With preserveFeedOrder, the
  // first row of each division group (feed order) IS the official winner;
  // cross-division ordering follows the rows' original feed positions.
  const divisionWinners = Object.values(divisionGroups)
    .map(divTeams => (opts.preserveFeedOrder ? divTeams[0] : divisionTiebreaker(divTeams)[0]));

  // Sort division winners by overall record. With preserveFeedOrder, a tie
  // between them is a cross-division tie: the Wild Card chain decides.
  const sortedDivWinners = opts.preserveFeedOrder
    ? orderAcrossDivisions(divisionWinners.map((t) => [t]), byFeed)
    : divisionWinners.sort((a, b) => {
        const aRecord = parseWLT(a.h2hwlt);
        const bRecord = parseWLT(b.h2hwlt);

        if (aRecord.wins !== bRecord.wins) return bRecord.wins - aRecord.wins;
        if (aRecord.losses !== bRecord.losses) return aRecord.losses - bRecord.losses;

        // Tiebreakers
        const aAllPlay = parseFloat(a.all_play_pct);
        const bAllPlay = parseFloat(b.all_play_pct);
        if (aAllPlay !== bAllPlay) return bAllPlay - aAllPlay;

        const aPF = parseFloat(a.pf);
        const bPF = parseFloat(b.pf);
        if (aPF !== bPF) return bPF - aPF;

        return 0;
      });

  // Get non-division winners (wild card candidates)
  const wildCardCandidates = conferenceTeams.filter(
    team => !sortedDivWinners.find(dw => dw.id === team.id)
  );

  // Sort wild card candidates by overall record. With preserveFeedOrder, each
  // division keeps MFL's order and ties across divisions use the Wild Card chain.
  const sortedWildCards = opts.preserveFeedOrder
    ? orderAcrossDivisions(
        Object.values(divisionGroups).map((g) =>
          g.filter((t) => wildCardCandidates.includes(t)).sort(byFeed)
        ),
        byFeed
      )
    : wildCardCandidates.sort((a, b) => {
        const aRecord = parseWLT(a.h2hwlt);
        const bRecord = parseWLT(b.h2hwlt);

        if (aRecord.wins !== bRecord.wins) return bRecord.wins - aRecord.wins;
        if (aRecord.losses !== bRecord.losses) return aRecord.losses - bRecord.losses;

        // Tiebreakers
        const aAllPlay = parseFloat(a.all_play_pct);
        const bAllPlay = parseFloat(b.all_play_pct);
        if (aAllPlay !== bAllPlay) return bAllPlay - aAllPlay;

        const aPF = parseFloat(a.pf);
        const bPF = parseFloat(b.pf);
        if (aPF !== bPF) return bPF - aPF;

        return 0;
      });

  // Assign seeds within conference: division winners take the top seeds
  // (1..sortedDivWinners.length — 2 today, but 3 in the AFL's 2003-2012
  // six-division layout, see afl-structure.ts), wild cards fill in after.
  const conferenceStandings = [
    ...sortedDivWinners.map((team, idx) => ({ ...team, conferenceSeed: idx + 1 })),
    ...sortedWildCards.map((team, idx) => ({ ...team, conferenceSeed: sortedDivWinners.length + idx + 1 })),
  ];

  return {
    conference,
    divisionWinners: sortedDivWinners.map((team, idx) => ({ ...team, conferenceSeed: idx + 1 })),
    wildCards: sortedWildCards.slice(0, 2).map((team, idx) => ({ ...team, conferenceSeed: sortedDivWinners.length + idx + 1 })),
    allTeams: conferenceStandings,
  };
}

// Get division champions (first-place team in each division by overall record + tiebreakers)
export function getDivisionChampions(
  franchises: StandingsFranchise[],
  config: LeagueConfig,
  opts: StandingsSortOptions = {}
): Record<string, string> {
  const divStandings = getDivisionStandings(franchises, config, opts);
  const champions: Record<string, string> = {};
  for (const division of divStandings) {
    if (division.teams.length > 0) {
      champions[division.name] = division.teams[0].teamName;
    }
  }
  return champions;
}

export interface DivisionChampion {
  id: string;
  name: string;
  icon: string;
}

/**
 * Like {@link getDivisionChampions}, but returns the champion's franchise id,
 * team name, and square team icon per division — everything the branded
 * division header needs to render the defending-champion logo.
 */
export function getDivisionChampionDetails(
  franchises: StandingsFranchise[],
  config: LeagueConfig,
  opts: StandingsSortOptions = {}
): Record<string, DivisionChampion> {
  const divStandings = getDivisionStandings(franchises, config, opts);
  const champions: Record<string, DivisionChampion> = {};
  for (const division of divStandings) {
    if (division.teams.length > 0) {
      const top = division.teams[0];
      champions[division.name] = { id: top.id, name: top.teamName, icon: top.teamIcon };
    }
  }
  return champions;
}

// Determine playoff status for seeding view
export function getPlayoffSeeding(
  franchises: StandingsFranchise[],
  config: LeagueConfig,
  opts: StandingsSortOptions = {}
): PlayoffSeeding {
  const league = getLeagueStandings(franchises, config, opts);

  return {
    divisionWinners: league.filter(t => t.seed && t.seed <= 4),
    wildCards: league.filter(t => t.seed && t.seed >= 5 && t.seed <= 7),
    playInTeams: league.filter(t => t.seed && (t.seed === 8 || t.seed === 9)),
    toiletBowlTeams: league.filter(t => t.seed && t.seed >= 10),
  };
}
