/**
 * When The Gauntlet means something (Brandon, 2026-12-11).
 *
 * The Gauntlet grades the schedule a team has LEFT. With one regular-season
 * week to go it can only grade a single game, which just spotlights that
 * game, so the Wednesday column and the Saturday preview's Gauntlet strips
 * (and the race board's "Sked" rank, which is the same number) are skipped
 * once fewer than MIN_GAUNTLET_WEEKS regular-season weeks remain. That also
 * keeps it off for the whole postseason.
 *
 * One rule for every league: the last regular-season week comes from the
 * league's own MFL export (`lastRegularSeasonWeek`), never a constant.
 */

/** Fewest regular-season weeks left, counting `week` itself, to run The Gauntlet. */
export const MIN_GAUNTLET_WEEKS = 2;

/** `lastRegularSeasonWeek` from an MFL league export (`{ league: {...} }` or the bare inner object). */
export function lastRegularSeasonWeekOf(leagueJson) {
  const n = Number.parseInt(leagueJson?.league?.lastRegularSeasonWeek ?? leagueJson?.lastRegularSeasonWeek, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Regular-season weeks left from `week` (inclusive) through `lastRegularWeek`. */
export function regularSeasonWeeksLeft(week, lastRegularWeek) {
  return Math.max(0, lastRegularWeek - week + 1);
}

/**
 * Should The Gauntlet run for the week starting at `week`?
 * An unknown last regular week (null/undefined) does not switch it off:
 * a missing export must not silently drop a column mid-season.
 */
export function gauntletApplies(week, lastRegularWeek) {
  if (!Number.isFinite(week)) return true;
  if (lastRegularWeek == null || !Number.isFinite(lastRegularWeek)) return true;
  return regularSeasonWeeksLeft(week, lastRegularWeek) >= MIN_GAUNTLET_WEEKS;
}

/**
 * A Gauntlet issue the homepage must not promote: one for a week the column
 * no longer runs (Brandon, 2026-12-11 — the final-week issue posted before the
 * skip shipped, and the hero kept leading with it). Any other post: false.
 */
export function isOffWindowGauntletPost(post, lastRegularWeek) {
  const week = Number(post?.scheduleStrength?.week);
  if (!Number.isFinite(week)) return false;
  return !gauntletApplies(week, lastRegularWeek);
}

/**
 * Does this league still run The Gauntlet at all? A registry `articleTypes`
 * list without 'schedule-strength' means it was turned off (Archie's,
 * Brandon 2026-12-18), and turning it off must also take the issues already
 * published off every surface, not just stop new ones. No list = every type.
 */
export function leagueRunsGauntlet(league) {
  return !Array.isArray(league?.articleTypes) || league.articleTypes.includes('schedule-strength');
}
