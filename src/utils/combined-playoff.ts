/**
 * A combined-score playoff (registry `combinedPlayoff`, Archie's): the
 * qualifiers add up their scores over the playoff weeks and the highest total
 * wins. No brackets, no head-to-head, nobody eliminated.
 *
 * PURE. The route reads MFL (the frozen field, each week's live scoring) and
 * hands the numbers here; everything the page shows is derived in this file
 * so it can be tested without MFL.
 *
 *  - The field is seeded by `madSeeds` from the FROZEN standings order
 *    (src/data/playoff-fields/, scripts/freeze-playoff-field.mjs), never the
 *    live standings: MFL keeps adding the playoff weeks' games to those.
 *  - The order is total points, then seed. The rule book names no tiebreaker,
 *    so a tie is shown as a tie (same total) and only listed by seed.
 *  - Projections are labelled as projections: this week's live projection
 *    plus the team's own regular-season average for every week not yet played.
 */
import { madSeeds, type MadSeeding, type MadTier } from './mad-standings';

export type PlayoffWeekState = 'final' | 'live' | 'upcoming';

export interface FrozenField {
  year: number;
  frozenAfterWeek: number;
  rows: Array<{ id: string; division: string; vp?: number; record?: string }>;
}

export interface WeekRead {
  /** Points scored so far (final once the week is over). */
  points: number;
  /** Projected full-week points (live weeks). Absent → `points`. */
  projected?: number;
  /** Starters whose NFL game has not finished (live weeks). */
  playersLeft?: number;
}

export interface CombinedPlayoffInput {
  field: FrozenField;
  seeding: MadSeeding;
  weeks: number[];
  /** Each playoff week's state, by week number. */
  weekState: Record<number, PlayoffWeekState>;
  /** Scores per week per franchise. A week not read yet is absent. */
  scores: Record<number, Record<string, WeekRead>>;
  /** Regular-season points per week, per franchise (for projecting unplayed weeks). */
  seasonAverage: Record<string, number>;
  prizes: number[];
}

export interface CombinedPlayoffRow {
  id: string;
  seed: number;
  tier: Exclude<MadTier, 'field'>;
  vp?: number;
  record?: string;
  /** Points per playoff week, in `weeks` order; null = not played yet. */
  weekPoints: Array<number | null>;
  total: number;
  rank: number;
  /** Places gained (+) or lost (-) since the last completed week; null in the first week. */
  move: number | null;
  /** Starters still to play in the live week; null = no lineup read for this team (never shown as "Done"). */
  playersLeft: number | null;
  projectedTotal: number;
  projectedRank: number;
  /** Dollars if the season ended now, else 0. */
  prize: number;
}

export interface CombinedPlayoffView {
  rows: CombinedPlayoffRow[];
  /** The week being played (or the last one, once all are final). */
  currentWeek: number | null;
  started: boolean;
  complete: boolean;
  /** 4th place's total now (the last paid place), and its projected total. */
  moneyLine: number;
  moneyLineProjected: number;
  paidPlaces: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function rankBy(rows: Array<{ id: string; seed: number }>, value: (id: string) => number): Map<string, number> {
  const sorted = [...rows].sort((a, b) => value(b.id) - value(a.id) || a.seed - b.seed);
  return new Map(sorted.map((r, i) => [r.id, i + 1]));
}

export function buildCombinedPlayoff(input: CombinedPlayoffInput): CombinedPlayoffView {
  const { field, seeding, weeks, weekState, scores, seasonAverage, prizes } = input;
  const divisionOf = new Map(field.rows.map((r) => [r.id, r.division]));
  const meta = new Map(field.rows.map((r) => [r.id, r]));
  const seeds = madSeeds(field.rows, (id) => divisionOf.get(id), seeding).filter((s) => s.tier !== 'field');

  const started = weeks.some((w) => weekState[w] !== 'upcoming');
  const complete = weeks.every((w) => weekState[w] === 'final');
  const currentWeek =
    weeks.find((w) => weekState[w] === 'live') ??
    [...weeks].reverse().find((w) => weekState[w] === 'final') ??
    null;
  const lastFinal = [...weeks].reverse().find((w) => weekState[w] === 'final' && w !== currentWeek) ?? null;

  const pointsIn = (w: number, id: string): number | null =>
    weekState[w] === 'upcoming' ? null : (scores[w]?.[id]?.points ?? 0);

  const totalThrough = (id: string, lastWeek: number) =>
    weeks.filter((w) => w <= lastWeek).reduce((s, w) => s + (pointsIn(w, id) ?? 0), 0);

  const base = seeds.map((s) => {
    const weekPoints = weeks.map((w) => {
      const p = pointsIn(w, s.id);
      return p === null ? null : round2(p);
    });
    const total = round2(weekPoints.reduce<number>((a, p) => a + (p ?? 0), 0));
    const projectedTotal = round2(
      weeks.reduce((sum, w) => {
        const state = weekState[w];
        if (state === 'final') return sum + (scores[w]?.[s.id]?.points ?? 0);
        if (state === 'live') {
          const read = scores[w]?.[s.id];
          return sum + Math.max(read?.projected ?? read?.points ?? 0, read?.points ?? 0);
        }
        return sum + (seasonAverage[s.id] ?? 0);
      }, 0),
    );
    const playersLeft = currentWeek && weekState[currentWeek] === 'live' ? (scores[currentWeek]?.[s.id]?.playersLeft ?? null) : 0;
    return { ...s, tier: s.tier as Exclude<MadTier, 'field'>, weekPoints, total, projectedTotal, playersLeft };
  });

  const totals = new Map(base.map((r) => [r.id, r.total]));
  const rank = rankBy(base, (id) => totals.get(id)!);
  const projected = new Map(base.map((r) => [r.id, r.projectedTotal]));
  const projectedRank = rankBy(base, (id) => projected.get(id)!);
  const prevRank = lastFinal === null ? null : rankBy(base, (id) => totalThrough(id, lastFinal));

  const rows: CombinedPlayoffRow[] = base
    .map((r) => ({
      id: r.id,
      seed: r.seed,
      tier: r.tier,
      vp: meta.get(r.id)?.vp,
      record: meta.get(r.id)?.record,
      weekPoints: r.weekPoints,
      total: r.total,
      rank: rank.get(r.id)!,
      move: prevRank ? prevRank.get(r.id)! - rank.get(r.id)! : null,
      playersLeft: r.playersLeft,
      projectedTotal: r.projectedTotal,
      projectedRank: projectedRank.get(r.id)!,
      prize: started ? (prizes[rank.get(r.id)! - 1] ?? 0) : 0,
    }))
    .sort((a, b) => a.rank - b.rank);

  const paidPlaces = prizes.length;
  const byProjected = [...rows].sort((a, b) => a.projectedRank - b.projectedRank);
  return {
    rows,
    currentWeek,
    started,
    complete,
    moneyLine: rows[paidPlaces - 1]?.total ?? 0,
    moneyLineProjected: byProjected[paidPlaces - 1]?.projectedTotal ?? 0,
    paidPlaces,
  };
}

/**
 * Each playoff week's state at `now`: final once the NEXT NFL week has
 * started, live once its own first kickoff has passed, else upcoming.
 * `weekStart(week)` is the week's first kickoff (nflWeekStartInstant).
 */
export function playoffWeekStates(
  weeks: number[],
  now: Date,
  weekStart: (week: number) => Date,
): Record<number, PlayoffWeekState> {
  const out: Record<number, PlayoffWeekState> = {};
  for (const w of weeks) {
    if (now >= weekStart(w + 1)) out[w] = 'final';
    else if (now >= weekStart(w)) out[w] = 'live';
    else out[w] = 'upcoming';
  }
  return out;
}

/** "1st", "2nd", "11th", "23rd". */
export function ordinal(n: number): string {
  const v = n % 100;
  const s = ['th', 'st', 'nd', 'rd'];
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
