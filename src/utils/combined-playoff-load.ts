/**
 * Reads everything a combined-score playoff view needs (registry
 * `combinedPlayoff`, Archie's): the frozen field, each started playoff week's
 * scores from MFL, and the regular-season averages for projections. Shared by
 * the Playoff Standings page and the homepage's playoff race, so both show the
 * same numbers. The math is ./combined-playoff.ts; this file is only the reads.
 */
import type { LeagueDefinition } from '../config/leagues';
import { getCurrentSeasonYear } from './league-year';
import { loadLeagueData } from './league-data';
import { nflWeekStartInstant } from './nfl-week-starts.mjs';
import { loadLiveScoringPayload } from './live-scoring-source';
import { readLeagueWeekLive } from './playoff-live-read';
import {
  buildCombinedPlayoff,
  playoffWeekStates,
  type CombinedPlayoffView,
  type FrozenField,
  type PlayoffWeekState,
  type WeekRead,
} from './combined-playoff';

export interface CombinedPlayoffData {
  year: number;
  weeks: number[];
  weekState: Record<number, PlayoffWeekState>;
  /** Null until the field is frozen after the qualifying week. */
  field: FrozenField | null;
  view: CombinedPlayoffView | null;
  /** False when any started week's scores could not be read from MFL. */
  readOk: boolean;
  /** Regular-season points per week, per franchise. */
  seasonAverage: Record<string, number>;
  /** The first playoff week's first kickoff. */
  kickoff: Date;
}

/** Null when the league has no combined playoff (or no MAD seeding). */
export async function loadCombinedPlayoff(league: LeagueDefinition, now: Date): Promise<CombinedPlayoffData | null> {
  const rules = league.combinedPlayoff;
  const seeding = league.standingsSeeding;
  if (!rules || !seeding) return null;

  const year = getCurrentSeasonYear();
  // Through the league-data loader, never a glob (that bundles it into the function).
  const field = await loadLeagueData<FrozenField>(`src/data/playoff-fields/${league.slug}-${year}.json`).catch(() => null);

  const weeks = rules.weeks;
  const weekState = playoffWeekStates(weeks, now, (w) => nflWeekStartInstant(year, w));

  // Scores for every week that has started: the live week with projections,
  // finished weeks with their final points.
  const scores: Record<number, Record<string, WeekRead>> = {};
  let readOk = true;
  if (field) {
    await Promise.all(
      weeks
        .filter((w) => weekState[w] !== 'upcoming')
        .map(async (w) => {
          if (weekState[w] === 'live') {
            const read = await readLeagueWeekLive(league, year, w).catch(() => ({ ok: false, teams: {} }));
            if (!read.ok) readOk = false;
            scores[w] = Object.fromEntries(
              Object.entries(read.teams).map(([id, t]) => [
                id,
                // No starters read = we can't say the team is done, so leave it unknown.
                { points: t.live, projected: t.live + t.remaining, playersLeft: t.starters > 0 ? t.playersLeft : undefined },
              ]),
            );
          } else {
            const payload = await loadLiveScoringPayload({ leagueId: league.id, year, week: w });
            if (!payload.ok) readOk = false;
            scores[w] = Object.fromEntries(Object.entries(payload.scores ?? {}).map(([id, p]) => [id, { points: Number(p) || 0 }]));
          }
        }),
    );
  }

  // Regular-season points per week (weeks with a score), for projecting the
  // weeks not played yet.
  const weekly = await loadLeagueData<{ weeks?: Array<{ week: number; scores: Record<string, number> }> }>(
    `${league.dataPath}/mfl-feeds/${year}/weekly-results.json`,
  );
  const sums = new Map<string, { total: number; n: number }>();
  for (const wk of weekly?.weeks ?? []) {
    if (wk.week > rules.qualifiersAfterWeek) continue;
    for (const [id, pts] of Object.entries(wk.scores ?? {})) {
      if (!pts) continue;
      const s = sums.get(id) ?? { total: 0, n: 0 };
      s.total += Number(pts);
      s.n += 1;
      sums.set(id, s);
    }
  }
  const seasonAverage = Object.fromEntries([...sums].map(([id, s]) => [id, s.n ? s.total / s.n : 0]));

  const view = field
    ? buildCombinedPlayoff({ field, seeding, weeks, weekState, scores, seasonAverage, prizes: rules.prizes })
    : null;

  return { year, weeks, weekState, field, view, readOk, seasonAverage, kickoff: nflWeekStartInstant(year, weeks[0]) };
}
