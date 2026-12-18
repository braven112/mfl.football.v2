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
import type { MadSeeding, MadTier } from './mad-standings';
// The math lives in plain JS so the article scripts share it (one implementation).
import * as core from './combined-playoff-core.mjs';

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

export function buildCombinedPlayoff(input: CombinedPlayoffInput): CombinedPlayoffView {
  return core.buildCombinedPlayoff(input) as CombinedPlayoffView;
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
  return core.playoffWeekStates(weeks, now, weekStart);
}

/** "1st", "2nd", "11th", "23rd". */
export function ordinal(n: number): string {
  return core.ordinal(n);
}
