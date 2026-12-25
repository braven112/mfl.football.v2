/**
 * League History — the all-time team leaderboard: every active franchise's
 * all-time team (all-time-team.mjs) side by side, best lineup first
 * (Brandon, 2026-12-25: "compare the best all time teams so we are all
 * competing against each other").
 *
 * A lineup's score is its players added up: points per game by default,
 * because career totals mostly rank who has been in the league longest.
 *
 * Whose seasons count: the current owner's run, the franchise page's own
 * default. An owner with fewer than FULL_RUN_SEASONS seasons is given the
 * franchise's whole history instead (Brandon, 2026-12-25: owners with less
 * than 5 years "need more history to make the competition fair"). Whole, not
 * topped up to five: five seasons still left the newest owners at the bottom.
 *
 * Pure: no I/O. The page passes the files in.
 */
import { franchiseHistory, franchiseList } from './franchise.mjs';
import { ALL_TIME_MODES, ALL_TIME_POINTS, ALL_TIME_RATES, ALL_TIME_WEEKS, allTimeTeam, variantKey } from './all-time-team.mjs';

/** Seasons an owner needs for the all-time team to be theirs alone. */
export const FULL_RUN_SEASONS = 5;

/**
 * The seasons that count for a team: its owner's run, or every season of the
 * franchise when the owner has fewer than FULL_RUN_SEASONS.
 */
export function countedSeasons(ix, franchiseId) {
  const run = franchiseHistory(ix, franchiseId, { ownerOnly: true }).seasons.map((s) => s.y);
  const all = ix.ds.seasons.filter((s) => s.teams[franchiseId]).map((s) => s.y);
  const wholeFranchise = run.length < FULL_RUN_SEASONS && all.length > run.length;
  return { years: wholeFranchise ? all : run, wholeFranchise, ownerSeasons: run.length };
}

/** The four switches: URL parameter, its values, and the one the board opens on. */
export const BOARD_SWITCHES = [
  { param: 'rate', values: ALL_TIME_RATES, initial: 'avg' },
  { param: 'mode', values: ALL_TIME_MODES, initial: 'career' },
  { param: 'points', values: ALL_TIME_POINTS, initial: 'starts' },
  { param: 'weeks', values: ALL_TIME_WEEKS, initial: 'regular' },
];

/** The switches a URL asks for; anything unknown reads as the opening view. */
export function boardView(searchParams) {
  return Object.fromEntries(
    BOARD_SWITCHES.map(({ param, values, initial }) => {
      const asked = searchParams.get(param);
      return [param, values.includes(asked) ? asked : initial];
    }),
  );
}

/** The query string for a view, leaving out every switch at its opening value. */
export function boardQuery(view) {
  const q = new URLSearchParams();
  for (const { param, initial } of BOARD_SWITCHES) if (view[param] !== initial) q.set(param, view[param]);
  const s = q.toString();
  return s ? `?${s}` : '';
}

/**
 * The board for one view.
 *
 * @param {{
 *   ix: any,
 *   players: any,
 *   slots: any[],
 *   view: { mode: string, points: string, weeks: string, rate: string },
 *   positionOf?: (pid: string) => string | null | undefined,
 *   playoffWeeksOf?: (franchiseId: string, years: number[]) => Set<string>,
 * }} input playoffWeeksOf: see allTimeTeam's `playoffWeeks`.
 * @returns {Array<{
 *   franchiseId: string, name: string, icon: string | null, rank: number | null, score: number, behind: number,
 *   lineup: Array<{ slot: { key: string, label: string }, player: any }>,
 *   wholeFranchise: boolean, ownerSeasons: number, seasons: number, firstYear: number, lastYear: number,
 * }>} best first; a team with nobody to field has no rank and comes last.
 */
export function allTimeBoard({ ix, players, slots, view, positionOf, playoffWeeksOf = () => new Set() }) {
  if (!players?.weeks || !slots?.length) return [];
  // Each franchise reads only its own rows, not the league's.
  const weeksOf = new Map();
  for (const row of players.weeks) {
    const own = weeksOf.get(row[2]);
    if (own) own.push(row);
    else weeksOf.set(row[2], [row]);
  }
  const key = variantKey(view.mode, view.points, view.weeks, view.rate);
  const value = view.rate === 'avg' ? 'avg' : 'points';
  const rows = franchiseList(ix.ds)
    .filter((f) => f.active)
    .map(({ franchiseId, name, icon }) => {
      const { years, wholeFranchise, ownerSeasons } = countedSeasons(ix, franchiseId);
      const lineup =
        allTimeTeam({
          ix,
          players: { ...players, weeks: weeksOf.get(franchiseId) ?? [] },
          franchiseId,
          years,
          slots,
          positionOf,
          playoffWeeks: playoffWeeksOf(franchiseId, years),
        })[key] ?? [];
      const score = Math.round(lineup.reduce((n, e) => n + (e.player?.[value] ?? 0), 0) * 100) / 100;
      return {
        franchiseId,
        name,
        icon,
        rank: null,
        score,
        behind: 0,
        lineup,
        wholeFranchise,
        ownerSeasons,
        seasons: years.length,
        firstYear: years[0],
        lastYear: years.at(-1),
      };
    })
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const top = rows[0]?.score ?? 0;
  rows.forEach((r, i) => {
    if (r.score <= 0) return;
    // Equal scores share a rank.
    r.rank = i > 0 && rows[i - 1].score === r.score ? rows[i - 1].rank : i + 1;
    r.behind = Math.round((top - r.score) * 100) / 100;
  });
  return rows;
}
