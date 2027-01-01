/**
 * League Year Management
 *
 * Manages year transitions for MFL Football v2 application with two critical dates:
 * - Feb 14th @ 8:45 PT: New MFL league created, rosters move to new year
 * - Labor Day (first Monday in September): NFL season starts, standings/playoffs update
 *
 * This creates a "dual-year window" from Feb 14 - Labor Day where:
 * - Roster management uses currentLeagueYear (new MFL league)
 * - Season results use currentSeasonYear (previous season)
 */

import { holdForMfl } from '../config/mfl-open-years.mjs';
import { getLeagueBySlug, getLeagueById, DEFAULT_LEAGUE_SLUG } from '../config/leagues';

export interface LeagueYearConfig {
  /** Current MFL league year (for rosters, contracts, live data) - Updates Feb 14th */
  currentLeagueYear: number;

  /** Year for standings/playoffs (historical until Labor Day) - Updates Labor Day */
  currentSeasonYear: number;

  /** Year for draft predictor (always shows next year's draft) */
  nextDraftYear: number;

  /** Year for auction predictor (always shows next auction year's free agents) */
  nextAuctionYear: number;
}

/**
 * Calculate Labor Day for a given year
 * Labor Day is the first Monday in September
 *
 * @param year - The year to calculate Labor Day for
 * @returns Date object representing Labor Day at midnight
 */
function getLaborDay(year: number): Date {
  // Labor Day is the first Monday in September
  const septemberFirst = new Date(year, 8, 1); // Month 8 = September (0-indexed)
  const dayOfWeek = septemberFirst.getDay(); // 0 = Sunday, 1 = Monday, etc.

  // If Sept 1st is Monday (1), Labor Day is Sept 1st
  // If Sept 1st is Sunday (0), Labor Day is Sept 2nd
  // Otherwise, calculate days until next Monday
  let daysUntilMonday: number;
  if (dayOfWeek === 1) {
    daysUntilMonday = 0; // Sept 1st is already Monday
  } else if (dayOfWeek === 0) {
    daysUntilMonday = 1; // Sept 1st is Sunday, Labor Day is Sept 2nd
  } else {
    daysUntilMonday = 8 - dayOfWeek; // Days until next Monday
  }

  return new Date(year, 8, 1 + daysUntilMonday, 0, 0, 0, 0);
}

/**
 * Get test date override from URL parameter (browser only)
 * Supports `?testDate=YYYY-MM-DD` for testing different date scenarios
 *
 * @returns Date object if testDate param exists, null otherwise
 */
export function getTestDateFromUrl(): Date | null {
  if (typeof window === 'undefined') return null;
  return getTestDateFromSearchParams(new URLSearchParams(window.location.search));
}

/**
 * Server-safe variant of {@link getTestDateFromUrl}: parse a `?testDate=` value
 * from an already-resolved URLSearchParams (e.g. `Astro.url.searchParams` in an
 * SSR frontmatter, where `window` doesn't exist). Same normalization rules.
 *
 * @returns Date object if a valid `testDate` param exists, null otherwise
 */
export function getTestDateFromSearchParams(params: URLSearchParams): Date | null {
  const testDate = params.get('testDate');
  if (!testDate) return null;

  // Date-only strings (YYYY-MM-DD) parse as UTC midnight, which is the
  // previous evening in PT — that lands on the wrong side of PT-anchored
  // rollover cutoffs (e.g. ?testDate=2026-06-01 would read as May 31 5pm PT,
  // before AFL's June 1 flip). Normalize to local midday so the intended
  // calendar day is unambiguous in any timezone. Date+time inputs pass through.
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(testDate);
  const parsed = new Date(isDateOnly ? `${testDate}T12:00:00` : testDate);
  return isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Calculate the base (pivot) year automatically based on current date.
 *
 * The base year is ALWAYS the previous calendar year, because getLeagueYear's
 * cutoff checks (Feb 14 for league year, Labor Day for season year) are what
 * advance it to the current calendar year. A base year that itself advanced at
 * Labor Day would get +1'd twice from Labor Day through Dec 31 — that exact
 * double-advance shipped here until July 2026 and made the unpinned path
 * compute season 2027 during the 2026 season. tests/league-year-rollover.test.ts
 * locks the timeline in.
 */
function calculateBaseYear(date: Date): number {
  return date.getFullYear() - 1;
}

/**
 * Determines which MFL year to use based on current date and league calendar
 *
 * @param referenceDate - Optional date for testing (defaults to now, or URL testDate param)
 * @returns LeagueYearConfig with appropriate years for different contexts
 */
/**
 * Read a year pin from whichever env this module is running in.
 *
 * Vite exposes `.env` files ONLY on `import.meta.env`, which does not exist
 * under plain node — and `import.meta.env.X` there is a TypeError, not
 * undefined. That crashed `scripts/accounting-carry-over.ts`, the first node
 * script to import this module: TheLeague resolved its league year through
 * here and threw, while the AFL took the rollover path and did not.
 *
 * `process.env` is the node half. In the app both are populated —
 * astro.config.ts hydrates `process.env` from `.env` at startup — so this
 * changes nothing there and simply makes the module safe to import from a
 * script. Pinned by tests/league-year-rollover.test.ts.
 */
function readEnvPin(key: 'PUBLIC_BASE_YEAR' | 'PUBLIC_MFL_YEAR'): string | undefined {
  const viteEnv =
    typeof import.meta !== 'undefined'
      ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
      : undefined;
  const fromVite = viteEnv?.[key];
  if (fromVite) return fromVite;
  return typeof process !== 'undefined' ? process.env?.[key] : undefined;
}

export function getLeagueYear(referenceDate?: Date): LeagueYearConfig {
  return leagueYearConfig(DEFAULT_LEAGUE_SLUG, referenceDate);
}

/** The Feb 14 clock for one league, held until MFL has opened ITS new season. */
function leagueYearConfig(slug: string, referenceDate?: Date): LeagueYearConfig {
  // Priority: explicit param > URL testDate param > current date
  const date = referenceDate || getTestDateFromUrl() || new Date();

  // Get base year - either from env var (for manual override) or auto-calculate.
  // The env pin can only push the base year FORWARD, never hold it back: a
  // stale pin (e.g. PUBLIC_BASE_YEAR=2025 left over into calendar 2027) would
  // otherwise regress every year calculation on Jan 1, because the Feb/Labor
  // Day cutoffs are computed in the current calendar year while the base stays
  // frozen. Clamping to the auto-calculated floor makes rollovers self-healing
  // with no manual env bump required.
  const envBaseYear = readEnvPin('PUBLIC_BASE_YEAR') || readEnvPin('PUBLIC_MFL_YEAR');
  const autoBaseYear = calculateBaseYear(date);
  const parsedEnvYear = envBaseYear ? parseInt(envBaseYear, 10) : NaN;
  const baseYear = Number.isFinite(parsedEnvYear)
    ? Math.max(parsedEnvYear, autoBaseYear)
    : autoBaseYear;

  // Feb 14th @ 8:45 PM PT cutoff
  // PT timezone: PST (UTC-8) in winter, PDT (UTC-7) in summer
  // Feb 14th is always PST, so 8:45 PM PST = 4:45 AM UTC on Feb 15th
  const febCutoff = new Date(Date.UTC(date.getFullYear(), 1, 15, 4, 45, 0, 0)); // Feb 15 04:45 UTC = Feb 14 20:45 PST

  // Labor Day cutoff (first Monday in September)
  const laborDay = getLaborDay(date.getFullYear());

  let currentLeagueYear = baseYear;
  let currentSeasonYear = baseYear;

  // After Feb 14th @ 8:45 PT, league year advances (rosters move to new MFL league)
  // once MFL has opened it (src/config/mfl-open-years.mjs)
  if (date >= febCutoff) {
    // A forward env pin is a manual override, so it is not held.
    currentLeagueYear = baseYear > autoBaseYear ? baseYear + 1 : holdForMfl(slug, baseYear + 1, date);
  }

  // After Labor Day, season year advances (standings/playoffs show new season)
  if (date >= laborDay) {
    currentSeasonYear = baseYear + 1;
  }

  return {
    currentLeagueYear,
    currentSeasonYear,
    nextDraftYear: currentSeasonYear + 1, // Draft is always for next year
    nextAuctionYear: currentLeagueYear + 1, // Auction is always for next year's free agents
  };
}

/**
 * Get current league year for roster/contract management
 * Updates: Feb 14th @ 8:45 PT
 *
 * Use this for: Rosters, Contracts, Salary Cap, Trade Analysis, Matchup Previews
 *
 * @param referenceDate - Optional date for testing
 * @returns Current league year (e.g., 2026 after Feb 14, 2026)
 */
export function getCurrentLeagueYear(referenceDate?: Date): number {
  return getLeagueYear(referenceDate).currentLeagueYear;
}

/**
 * Get current season year for standings/playoffs
 * Updates: Labor Day (first Monday in September)
 *
 * Use this for: Standings, Playoffs, MVP Tracking, Season Results, Draft Order
 *
 * @param referenceDate - Optional date for testing
 * @returns Current season year (e.g., 2025 until Labor Day 2026)
 */
export function getCurrentSeasonYear(referenceDate?: Date): number {
  return getLeagueYear(referenceDate).currentSeasonYear;
}

/**
 * Get next draft year (always currentSeasonYear + 1)
 * Draft order is based on the current/most recent completed season
 *
 * Use this for: Draft Predictor pages
 *
 * @param referenceDate - Optional date for testing
 * @returns Next draft year (e.g., 2026 before Labor Day, 2027 after)
 */
export function getNextDraftYear(referenceDate?: Date): number {
  return getLeagueYear(referenceDate).nextDraftYear;
}

/**
 * Get next auction year (always currentLeagueYear + 1)
 * Auction predictions are for the upcoming auction (next Feb)
 *
 * Use this for: Auction Predictor page
 *
 * @param referenceDate - Optional date for testing
 * @returns Next auction year (e.g., 2026 before Feb 14, 2027 after)
 */
export function getNextAuctionYear(referenceDate?: Date): number {
  return getLeagueYear(referenceDate).nextAuctionYear;
}

/**
 * Get Labor Day date for a given year (exposed for testing/display purposes)
 *
 * @param year - The year to calculate Labor Day for
 * @returns Date object representing Labor Day
 */
export function getLaborDayForYear(year: number): Date {
  return getLaborDay(year);
}

/**
 * Get the current AFL MFL league year.
 *
 * AFL rolls over on its own date (June 1) — NOT TheLeague's Feb 14 — because
 * the new AFL season isn't created on MFL until late spring. The rollover date
 * lives in the league registry (leagues-data.mjs → afl-fantasy.leagueYearRollover).
 *
 * On/after June 1 (PT) this returns the new calendar year once MFL has opened
 * the new league, and the old one until then. Honors the `?testDate=YYYY-MM-DD` URL override like the other
 * year helpers.
 *
 * @param referenceDate - Optional date for testing
 * @returns AFL league year (e.g. 2025 until June 1 2026, then 2026)
 */
export function getAflLeagueYear(referenceDate?: Date): number {
  return getLeagueYearForSlug('afl-fantasy', referenceDate);
}

/**
 * The league year for a caller already holding a LeagueDefinition: its own
 * rollover date, or TheLeague's Feb 14 without one, held until MFL has opened
 * the new season for that league.
 *
 * @param referenceDate - Optional date for testing
 */
export function getLeagueYearForLeague(
  league: { slug: string; leagueYearRollover?: { month: number; day: number } },
  referenceDate?: Date
): number {
  const rollover = league.leagueYearRollover;
  if (!rollover) return leagueYearConfig(league.slug, referenceDate).currentLeagueYear;

  const date = referenceDate || getTestDateFromUrl() || new Date();
  const calendarYear = date.getFullYear();

  // Midnight PT on the rollover date. Assumes the rollover falls in PDT
  // (UTC-7) — true for any spring/summer date like AFL's June 1.
  const cutoff = new Date(Date.UTC(calendarYear, rollover.month - 1, rollover.day, 7, 0, 0, 0));

  return date >= cutoff ? holdForMfl(league.slug, calendarYear, date) : calendarYear - 1;
}

/**
 * Get the current MFL league year for a league identified by its MFL id.
 *
 * API routes have no league path segment — their league identity comes from
 * the session JWT's leagueId — and each league runs its own rollover clock
 * (AFL June 1, TheLeague Feb 14). Every MFL read/write in an API route must
 * use this so the display path and the import path agree on the year; mixing
 * clocks makes trades visible-but-unactionable between Feb 14 and June 1.
 *
 * @param leagueId - MFL numeric league id (e.g. from user.leagueId)
 * @param referenceDate - Optional date for testing
 */
export function getLeagueYearForMflId(leagueId: string, referenceDate?: Date): number {
  // Delegate to the slug-keyed helper so both dispatchers share one
  // registry-driven rollover lookup — a third league with its own
  // leagueYearRollover gets the right clock through either entry point.
  return getLeagueYearForSlug(getLeagueById(leagueId)?.slug ?? DEFAULT_LEAGUE_SLUG, referenceDate);
}

/**
 * Get the current MFL league year for a league identified by its canonical
 * registry slug (e.g. 'theleague' | 'afl-fantasy'). Slug-keyed sibling of
 * {@link getLeagueYearForMflId} for callers that already have the slug
 * (route merges resolving league from `user.leagueId` via the registry, thin
 * per-league wrapper routes, etc.) instead of the raw MFL id. Every league's
 * rollover clock is read from `leagues-data.mjs` — a league without a
 * `leagueYearRollover` entry uses TheLeague's Feb 14 clock.
 *
 * @param slug - Canonical league slug
 * @param referenceDate - Optional date for testing
 */
export function getLeagueYearForSlug(slug: string, referenceDate?: Date): number {
  return getLeagueYearForLeague(getLeagueBySlug(slug) ?? { slug: DEFAULT_LEAGUE_SLUG }, referenceDate);
}

/**
 * The season a league's STANDINGS show by default: the league's own new-season
 * date, read from the registry (getLeagueYearForSlug) — TheLeague after Feb 14
 * at 8:45 PM PT, the AFL on June 1. From that moment the new season shows, at
 * 0-0 until Week 1, and the standings, homepage and competitions all turn over
 * together (Brandon, 2026-11-24: "all leagues should always use their start of
 * season date to show the new standings"). It is NOT getCurrentSeasonYear's
 * Labor Day clock, which kept last season's table up for months after the
 * league itself had moved on.
 */
export function getStandingsSeasonYear(slug: string, referenceDate?: Date): number {
  return getLeagueYearForSlug(slug, referenceDate);
}
