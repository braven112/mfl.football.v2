/**
 * Every NFL kickoff instant the site knows, across leagues and weeks, as epoch
 * SECONDS strings, de-duplicated. Read from each league's committed
 * full-season schedule (`nflSchedule-full.json`) rather than the current-week
 * one, so a kickoff is visible however long ago MFL's own week pointer last
 * moved. Cron-generated files, read through the league-data loader.
 *
 * Shared by the two crons that time themselves to kickoffs: the pre-kickoff
 * lineup check (`api/cron/lineup-check.ts`) and auto-sub (`api/cron/auto-sub.ts`).
 */
import { listLeagueData, loadLeagueData } from './league-data';

/** The current-era (2025+) seasons the old `20{2[5-9],[3-9][0-9]}` glob matched. */
const CURRENT_ERA_FEED = /\/mfl-feeds\/20(?:2[5-9]|[3-9]\d)\//;

export async function loadAllKickoffs(): Promise<string[]> {
  const paths = listLeagueData('data/*/mfl-feeds/*/nflSchedule-full.json').filter((p) =>
    CURRENT_ERA_FEED.test(p),
  );
  const schedules = await Promise.all(paths.map((p) => loadLeagueData<any>(p).catch(() => null)));
  return [
    ...new Set(
      schedules.flatMap((data) => {
        const weeks = data?.fullNflSchedule?.nflSchedule;
        if (!Array.isArray(weeks)) return [];
        return weeks.flatMap((w: any) => {
          const matchups = Array.isArray(w?.matchup) ? w.matchup : w?.matchup ? [w.matchup] : [];
          return matchups.map((g: any) => g?.kickoff).filter(Boolean);
        });
      }),
    ),
  ].map(String);
}
