/**
 * League History — the all-time team leaderboard: every active franchise's
 * all-time team (all-time-team.mjs) side by side, best lineup first
 * (Brandon, 2026-12-25: "compare the best all time teams so we are all
 * competing against each other").
 *
 * A lineup's score is its players added up: points per game by default,
 * because career totals mostly rank who has been in the league longest.
 *
 * Whose seasons count: the team's own, the franchise page's default
 * (team-seasons.mjs). An owner with fewer than FULL_RUN_SEASONS seasons is given the
 * franchise's whole history instead (Brandon, 2026-12-25: owners with less
 * than 5 years "need more history to make the competition fair"). Whole, not
 * topped up to five: five seasons still left the newest owners at the bottom.
 *
 * Pure: no I/O. The page passes the files in.
 */
import { franchiseList } from './franchise.mjs';
import { teamSeasons } from './team-seasons.mjs';
import { ALL_TIME_MODES, ALL_TIME_POINTS, ALL_TIME_RATES, ALL_TIME_WEEKS, allTimeTeam, variantKey } from './all-time-team.mjs';

/** Seasons an owner needs for the all-time team to be theirs alone. */
export const FULL_RUN_SEASONS = 5;

/**
 * The seasons that count for a team: its own (team-seasons.mjs), plus every
 * other owner's at its franchise id when its owner has fewer than
 * FULL_RUN_SEASONS. An owner who came from another id then has both teams of
 * the same year (Brandon, 2026-12-26: "count those as well").
 * `stints` is `[year, franchise id]` for each, oldest first.
 */
export function countedSeasons(ix, franchiseId) {
  const own = teamSeasons(ix, franchiseId);
  const all = teamSeasons(ix, franchiseId, { ownerOnly: false });
  const others = own.size < FULL_RUN_SEASONS ? [...all].filter(([y, f]) => own.get(y) !== f) : [];
  const wholeFranchise = others.length > 0;
  const stints = [...own, ...others].sort((a, b) => a[0] - b[0]);
  return {
    stints,
    years: [...new Set(stints.map(([y]) => y))],
    wholeFranchise,
    ownerSeasons: own.size,
  };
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
 * }} input playoffWeeksOf: see allTimeTeam.
 * @returns {Array<{
 *   franchiseId: string, name: string, icon: string | null, rank: number | null, score: number, behind: number,
 *   lineup: Array<{ slot: { key: string, label: string }, player: any }>,
 *   wholeFranchise: boolean, ownerSeasons: number, seasons: number, firstYear: number, lastYear: number,
 * }>} best first; a team with nobody to field has no rank and comes last.
 */
export function allTimeBoard({ ix, players, slots, view, positionOf, playoffWeeksOf }) {
  if (!players?.weeks || !slots?.length) return [];
  // Each team reads only its own rows, not the league's.
  const weeksOf = new Map();
  for (const row of players.weeks) {
    const k = `${row[0]}|${row[2]}`;
    const own = weeksOf.get(k);
    if (own) own.push(row);
    else weeksOf.set(k, [row]);
  }
  const key = variantKey(view.mode, view.points, view.weeks, view.rate);
  const value = view.rate === 'avg' ? 'avg' : 'points';
  const rows = franchiseList(ix.ds)
    .filter((f) => f.active)
    .map(({ franchiseId, name, icon }) => {
      const { stints, years, wholeFranchise, ownerSeasons } = countedSeasons(ix, franchiseId);
      const lineup =
        allTimeTeam({
          ix,
          players: { ...players, weeks: stints.flatMap(([y, f]) => weeksOf.get(`${y}|${f}`) ?? []) },
          franchiseId,
          years,
          stints,
          slots,
          positionOf,
          playoffWeeksOf,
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
