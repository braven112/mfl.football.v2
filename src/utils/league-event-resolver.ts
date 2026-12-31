/**
 * League Event Resolver
 *
 * Resolves league event definitions into concrete dates for a given league year,
 * then selects the "What's Next" timeline (current, next, upcoming).
 */

import type {
  DateResolution,
  LeagueEventDefinition,
  ResolvedLeagueEvent,
  WhatsNextTimeline,
  EventLink,
  LinkTemplateVars,
} from '../types/league-events';
import { THE_LEAGUE_EVENTS } from '../data/theleague/league-events';
import { LEAGUE_YEAR_OVERRIDES } from '../data/theleague/league-year-config';
import { getCurrentLeagueYear, getLaborDayForYear, getLeagueYearForSlug } from './league-year';
import { augustCutdownDay } from './august-cutdown-date.mjs';
import { nflWeekEndIsoDate, nflWeekStart } from './nfl-week-starts.mjs';
import {
  CHAMPIONSHIP_WEEK,
  PLAYOFFS_START_WEEK,
} from './fantasy-bracket.mjs';
import { getLeagueBySlug, DEFAULT_LEAGUE_SLUG } from '../config/leagues';
import aflEventsConfig from '../data/afl-fantasy/league-events.json';

const THE_LEAGUE = getLeagueBySlug(DEFAULT_LEAGUE_SLUG)!;
const AFL_LEAGUE = getLeagueBySlug('afl-fantasy')!;

/** AFL Fantasy events typed against the shared LeagueEventDefinition schema. */
export const AFL_FANTASY_EVENTS: LeagueEventDefinition[] = (aflEventsConfig as {
  events: LeagueEventDefinition[];
}).events;

/**
 * Get the Nth occurrence of a day-of-week in a given month.
 * @param year - Calendar year
 * @param month - 0-indexed month (0=Jan, 2=Mar, 7=Aug)
 * @param dayOfWeek - 0=Sun, 1=Mon, ..., 6=Sat
 * @param nth - Which occurrence (1=first, 2=second, 3=third, 4=fourth)
 */
export function getNthDayOfMonth(
  year: number,
  month: number,
  dayOfWeek: number,
  nth: number,
): Date {
  const first = new Date(year, month, 1);
  const firstDow = first.getDay();
  let diff = dayOfWeek - firstDow;
  if (diff < 0) diff += 7;
  const targetDate = 1 + diff + (nth - 1) * 7;
  return new Date(year, month, targetDate);
}

/**
 * Resolve a computed date rule to a concrete Date.
 */
/**
 * Start of NFL week `week`, shifted by `offsetDays`.
 *
 * The in-season rules below all hang off this. They used to inline
 * `LaborDay + 3 + (N-1)*7`, which assumes the season opens on the Thursday
 * after Labor Day and that no week ever moves — the NFL does both. 2026 opened
 * on Wednesday Sep 9 and shifted week 12 to Wednesday for Thanksgiving.
 * `nflWeekStart` reads the published schedule and only falls back to that
 * derivation for seasons the NFL has not released yet.
 *
 * Kept in lockstep with the identically-named helper in
 * scripts/compute-league-events.mjs, which resolves the same rule ids for
 * Roger's reminders. tests/league-event-resolver.test.ts pins the pair.
 */
function weekStart(year: number, week: number, offsetDays = 0): Date {
  const d = nflWeekStart(year, week);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays);
}

function resolveComputedDate(rule: string, year: number): Date {
  switch (rule) {
    case 'labor-day':
      return getLaborDayForYear(year);

    case 'third-thursday-march':
      return getNthDayOfMonth(year, 2, 4, 3); // March, Thursday, 3rd

    case 'august-cutdown':
      return augustCutdownDay(year);

    case 'saturday-before-labor-day-weekend': {
      // AL Live Draft — Saturday a full week before Labor Day, i.e. the
      // Saturday BEFORE the Labor Day holiday weekend (not the Saturday of it).
      // Labor Day is Monday, so the Saturday of LD weekend is laborDay - 2;
      // one week earlier is laborDay - 9.
      const laborDay = getLaborDayForYear(year);
      const sat = new Date(laborDay);
      sat.setDate(sat.getDate() - 9);
      return sat;
    }

    case 'sunday-before-labor-day-weekend': {
      // NL Email Draft — the Sunday right after the AL Draft Saturday above,
      // i.e. the day before the Labor Day holiday weekend (laborDay - 8).
      const laborDay = getLaborDayForYear(year);
      const sun = new Date(laborDay);
      sun.setDate(sun.getDate() - 8);
      return sun;
    }

    case 'afl-trade-deadline': {
      // AFL Trade Deadline — the day before week 11 opens, i.e. the Wednesday
      // between weeks 10 and 11 in a normal Thursday-anchored season. Anchored
      // to week 11's real start rather than counted forward from kickoff, so a
      // moved week carries the deadline with it.
      return weekStart(year, 11, -1);
    }

    case 'afl-playoffs-start': {
      // Conference semifinals — round one of the bracket. The week number is
      // derived from the NFL's season length, which is what moved it last time
      // (see fantasy-bracket.mjs).
      return weekStart(year, PLAYOFFS_START_WEEK);
    }

    case 'afl-championship-week': {
      // AFL World Championship (MFL "AFL Super Bowl") — the week before the
      // NFL's last regular-season week. Verified against MFL's calendar:
      // 2026 → Thu Dec 31. Was Week 16 (Dec 24) — a week early.
      return weekStart(year, CHAMPIONSHIP_WEEK);
    }

    case 'nfl-kickoff':
      // The season's first game — NOT assumed to be a Thursday.
      return weekStart(year, 1);

    case 'day-before-nfl-kickoff':
      return weekStart(year, 1, -1);

    case 'friday-before-week-11':
      // TheLeague's trading deadline: the Friday of the week BEFORE week 11.
      return weekStart(year, 11, -6);

    case 'final-regular-week-last-day': {
      // The Season Finale (both leagues' "Regular Season Ends"): the LAST DAY
      // of the final regular-season week — the Monday night game's day — read
      // off the NFL's published calendar, never counted from kickoff.
      //
      // This used to be the day the bracket OPENS (week 15's first game), so
      // the hero's "Days to Week 14 finale" countdown was really counting to
      // week 15: it said "3 days" during the Monday night finale itself and
      // kept the card up through Tuesday and Wednesday, after week 14 was
      // over (Brandon, 2026-12-16: "why are we showing an outdated article
      // on Wednesday?"). The events end the same day at 23:59 (`endDate` with
      // a `time`), so the card stays up through Monday night and steps aside
      // for "Playoffs Incoming" on Tuesday.
      const [y, m, d] = nflWeekEndIsoDate(year, PLAYOFFS_START_WEEK - 1).split('-').map(Number);
      return new Date(y, m - 1, d);
    }

    case 'after-week-16':
      // TheLeague's in-season FA closes "After the conclusion of Week 16"
      // (https://www.theleague.us/rules#important-dates), which is
      // the moment championship week opens. The rule id records the
      // constitution's wording; the week itself is derived, so an NFL season
      // that grows carries the FA deadline with the bracket.
      //
      // This used to be `kickoff + 15*7 + 4` here and `kickoff + 16*7` in
      // scripts/compute-league-events.mjs — a three-day disagreement between
      // the date the calendar page showed (Mon Dec 28 2026) and the date Roger
      // announced (Thu Dec 31 2026). Dec 28 is INSIDE week 16, so the calendar
      // was closing free agency before week 16 had concluded, which is the one
      // thing the constitution's wording rules out. Both now resolve to Dec 31.
      return weekStart(year, CHAMPIONSHIP_WEEK);

    case 'playoffs-start':
      return weekStart(year, PLAYOFFS_START_WEEK);

    case 'championship-week':
      return weekStart(year, CHAMPIONSHIP_WEEK);

    case 'championship-week-last-day': {
      // Both leagues' title games run the whole NFL week, so the event ends on
      // its Monday night, which is in January. Without an end date it read
      // "Completed" at 8:45 PM on the week's opening night.
      const [y, m, d] = nflWeekEndIsoDate(year, CHAMPIONSHIP_WEEK).split('-').map(Number);
      return new Date(y, m - 1, d);
    }

    default:
      return new Date(year, 0, 1);
  }
}

/**
 * Get the NFL Draft date for a given year.
 * Uses the configured override if available, otherwise estimates as 4th Thursday of April.
 */
export function getNflDraftDate(year: number): Date {
  const overrides = LEAGUE_YEAR_OVERRIDES[year];
  const value = overrides?.nflDraftDate;
  if (value) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return getNthDayOfMonth(year, 3, 4, 4); // 4th Thursday of April
}

/**
 * Get the Rookie Draft start date for a given year.
 * The rookie draft starts on the Saturday after the next full week following the NFL Draft.
 */
export function getRookieDraftDate(year: number): Date {
  const nflDraft = getNflDraftDate(year);
  return applyRelativeRule('saturday-after-next-week', nflDraft);
}

/**
 * Estimate a configured date when no override exists.
 */
function estimateConfiguredDate(configKey: string, year: number): Date {
  if (configKey === 'nflDraftDate') {
    // NFL Draft is typically the last Thursday of April
    return getNthDayOfMonth(year, 3, 4, 4); // 4th Thursday of April
  }
  return new Date(year, 0, 1);
}

/**
 * Apply a relative date rule offset from a base date.
 */
function applyRelativeRule(rule: string, baseDate: Date): Date {
  const result = new Date(baseDate);
  if (rule === '1-week-after') {
    result.setDate(result.getDate() + 7);
  } else if (rule === 'saturday-after-next-week') {
    // Full week after, then Saturday (e.g., Thursday + 9 days = Saturday)
    const dayOfWeek = result.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
    const daysUntilNextSaturday = (6 - dayOfWeek + 7) % 7 + 7;
    result.setDate(result.getDate() + daysUntilNextSaturday);
  }
  return result;
}

/**
 * Resolve a DateResolution to a concrete Date for a given league year.
 */
export function resolveDateForYear(
  resolution: DateResolution,
  leagueYear: number,
  allEvents?: LeagueEventDefinition[],
): Date {
  switch (resolution.type) {
    case 'fixed': {
      const date = new Date(leagueYear, resolution.month - 1, resolution.day);
      if (resolution.time) {
        const [hours, minutes] = resolution.time.split(':').map(Number);
        date.setHours(hours, minutes, 0, 0);
      }
      return date;
    }

    case 'computed': {
      const date = resolveComputedDate(resolution.rule, leagueYear);
      if (resolution.time) {
        const [hours, minutes] = resolution.time.split(':').map(Number);
        date.setHours(hours, minutes, 0, 0);
      }
      return date;
    }

    case 'configured': {
      const overrides = LEAGUE_YEAR_OVERRIDES[leagueYear];
      const value = overrides?.[resolution.configKey as keyof typeof overrides];
      if (value) {
        // Parse as local date to avoid UTC timezone offset issues
        const [y, m, d] = value.split('-').map(Number);
        return new Date(y, m - 1, d);
      }
      return estimateConfiguredDate(resolution.configKey, leagueYear);
    }

    case 'relative': {
      const baseEvent = allEvents?.find((e) => e.id === resolution.relativeTo);
      if (baseEvent) {
        const baseDate = resolveDateForYear(baseEvent.startDate, leagueYear, allEvents);
        return applyRelativeRule(resolution.rule, baseDate);
      }
      return new Date(leagueYear, 4, 1); // fallback to May 1
    }
  }
}

/**
 * Replace template variables in event link URLs.
 */
function resolveLinks(links: EventLink[] | undefined, vars: LinkTemplateVars): EventLink[] {
  if (!links?.length) return [];
  return links.map((link) => ({
    ...link,
    url: link.url
      .replace(/\{mflHost\}/g, vars.mflHost)
      .replace(/\{prevYear\}/g, vars.prevYear)
      .replace(/\{year\}/g, vars.year)
      .replace(/\{leagueId\}/g, vars.leagueId),
  }));
}

/**
 * Check if a date resolution has an explicit time set.
 * Only 'fixed' dates can have an explicit time via the `time` field.
 */
function hasExplicitTime(resolution: DateResolution): boolean {
  return resolution.type === 'fixed' && !!resolution.time;
}

/**
 * Resolve all event definitions into concrete events for a given league year.
 */
export function resolveAllEvents(
  events: LeagueEventDefinition[],
  leagueYear: number,
  referenceDate: Date,
  linkVars: LinkTemplateVars,
): ResolvedLeagueEvent[] {
  return events
    .map((def) => {
      const startDate = resolveDateForYear(def.startDate, leagueYear, events);
      let endDate: Date;
      if (def.endDate) {
        endDate = resolveDateForYear(def.endDate, leagueYear, events);
      } else {
        // Single-day events: default deadline is 8:45 PM PT on that day
        // unless the start already has an explicit time set
        endDate = new Date(startDate);
        if (!hasExplicitTime(def.startDate)) {
          endDate.setHours(20, 45, 0, 0);
        }
      }
      return resolveConcreteEvent(def, startDate, endDate, referenceDate, linkVars);
    })
    .sort(compareResolved);
}

/** Start date, then the definition's sortOrder. */
export function compareResolved(a: ResolvedLeagueEvent, b: ResolvedLeagueEvent): number {
  const timeDiff = a.startDate.getTime() - b.startDate.getTime();
  if (timeDiff !== 0) return timeDiff;
  return a.definition.sortOrder - b.definition.sortOrder;
}

/**
 * One event whose dates are already known (e.g. read from MFL's calendar feed
 * rather than derived from a rule), with the same active/past/urgent
 * bookkeeping every other event gets.
 */
export function resolveConcreteEvent(
  def: LeagueEventDefinition,
  startDate: Date,
  endDate: Date,
  referenceDate: Date,
  linkVars: LinkTemplateVars,
): ResolvedLeagueEvent {
  const now = referenceDate.getTime();
  const startMs = startDate.getTime();
  const endMs = endDate.getTime();

  const isActive = now >= startMs && now <= endMs;
  const isPast = now > endMs;
  const daysUntilStart = Math.ceil((startMs - now) / (1000 * 60 * 60 * 24));
  const startMidnight = new Date(startDate);
  startMidnight.setHours(0, 0, 0, 0);
  const refMidnight = new Date(referenceDate);
  refMidnight.setHours(0, 0, 0, 0);
  const daysUntilStartCalendar = Math.round(
    (startMidnight.getTime() - refMidnight.getTime()) / (1000 * 60 * 60 * 24),
  );
  const isUrgent =
    !isPast &&
    !isActive &&
    def.urgencyDays != null &&
    daysUntilStart <= def.urgencyDays &&
    daysUntilStart > 0;

  return {
    definition: def,
    startDate,
    endDate,
    isActive,
    isPast,
    isUrgent,
    daysUntilStart,
    daysUntilStartCalendar,
    actionLinks: resolveLinks(def.actionLinks, linkVars),
    resultLinks: resolveLinks(def.resultLinks, linkVars),
  };
}

/**
 * Select the 3 events for the "What's Next" timeline.
 *
 * Forward-looking: the timeline only ever surfaces an active event or future
 * events — never a past one. A section titled "What's Next" leading with a
 * months-old completed event reads as stale, so completed events are dropped.
 *
 * - When an event is active, it leads, followed by the next two future events.
 * - Otherwise the next three future events fill the slots.
 */
export function selectWhatsNextTimeline(
  resolvedEvents: ResolvedLeagueEvent[],
  referenceDate: Date,
  leagueYear: number,
): WhatsNextTimeline {
  const activeEvent = resolvedEvents.find((e) => e.isActive) || null;
  const futureEvents = resolvedEvents.filter((e) => !e.isPast && !e.isActive);

  const ordered = activeEvent ? [activeEvent, ...futureEvents] : futureEvents;

  const current: ResolvedLeagueEvent | null = ordered[0] || null;
  const next: ResolvedLeagueEvent | null = ordered[1] || null;
  const upcoming: ResolvedLeagueEvent | null = ordered[2] || null;

  return { current, next, upcoming, referenceDate, leagueYear };
}

/**
 * Get all resolved events for both current and next league year, merged and sorted.
 * This is the shared base for both getWhatsNextTimeline and getWhatsNextTimelineExcluding.
 */
function getMergedResolvedEvents(
  referenceDate?: Date,
  linkVars?: LinkTemplateVars,
): { allResolved: ResolvedLeagueEvent[]; now: Date; leagueYear: number } {
  const now = referenceDate || new Date();
  const leagueYear = getCurrentLeagueYear(now);
  const nextLeagueYear = leagueYear + 1;

  const makeVars = (year: number): LinkTemplateVars =>
    linkVars || {
      mflHost: THE_LEAGUE.mflHost,
      year: year.toString(),
      prevYear: (year - 1).toString(),
      leagueId: THE_LEAGUE.id,
    };

  // Resolve both current and next league year events
  const currentYearEvents = resolveAllEvents(THE_LEAGUE_EVENTS, leagueYear, now, makeVars(leagueYear));
  const nextYearEvents = resolveAllEvents(THE_LEAGUE_EVENTS, nextLeagueYear, now, makeVars(nextLeagueYear));

  // Deduplicate: if an event ID exists in both years with the same start date,
  // keep only the current year's version (it has the correct MFL year in links).
  const currentYearIds = new Set(
    currentYearEvents.map((e) => `${e.definition.id}:${e.startDate.getTime()}`),
  );
  const dedupedNextYear = nextYearEvents.filter(
    (e) => !currentYearIds.has(`${e.definition.id}:${e.startDate.getTime()}`),
  );

  // Merge and re-sort by start date, then sortOrder
  const allResolved = [...currentYearEvents, ...dedupedNextYear].sort((a, b) => {
    const timeDiff = a.startDate.getTime() - b.startDate.getTime();
    if (timeDiff !== 0) return timeDiff;
    return a.definition.sortOrder - b.definition.sortOrder;
  });

  return { allResolved, now, leagueYear };
}

/**
 * Main entry point: get the "What's Next" timeline for TheLeague.
 *
 * Resolves events for both the current and next league year so that
 * the transition period (e.g., Feb 14 before the 8:45 PM cutoff) still
 * shows upcoming events from the new year.
 */
export function getWhatsNextTimeline(
  referenceDate?: Date,
  linkVars?: LinkTemplateVars,
): WhatsNextTimeline {
  const { allResolved, now, leagueYear } = getMergedResolvedEvents(referenceDate, linkVars);
  return selectWhatsNextTimeline(allResolved, now, leagueYear);
}

/**
 * Get the "What's Next" timeline but exclude a specific event by ID.
 * Used when the hero banner is already promoting that event, so the
 * What's Next section can show different content and avoid duplication.
 */
export function getWhatsNextTimelineExcluding(
  excludeEventId: string,
  referenceDate?: Date,
  linkVars?: LinkTemplateVars,
): WhatsNextTimeline {
  const { allResolved, now, leagueYear } = getMergedResolvedEvents(referenceDate, linkVars);
  const filtered = allResolved.filter((e) => e.definition.id !== excludeEventId);
  return selectWhatsNextTimeline(filtered, now, leagueYear);
}

/**
 * Get all resolved league events for a specific or current league year.
 * Used by the full calendar page.
 *
 * @param options.leagueYear - Explicit league year (defaults to current)
 * @param options.referenceDate - Date for active/past/urgent computation
 * @param options.linkVars - Template vars for link URLs
 */
export function getAllResolvedEvents(options?: {
  leagueYear?: number;
  referenceDate?: Date;
  linkVars?: LinkTemplateVars;
}): ResolvedLeagueEvent[] {
  const now = options?.referenceDate || new Date();
  const year = options?.leagueYear || getCurrentLeagueYear(now);

  const vars: LinkTemplateVars = options?.linkVars || {
    mflHost: THE_LEAGUE.mflHost,
    year: year.toString(),
    prevYear: (year - 1).toString(),
    leagueId: THE_LEAGUE.id,
  };

  return resolveAllEvents(THE_LEAGUE_EVENTS, year, now, vars);
}

/**
 * The year TheLeague's calendar page opens on: the calendar year, except in
 * the first days of January while last year's championship is still being
 * played. Then last year stays up until its final event is over.
 */
export function getCalendarPageYear(referenceDate?: Date): number {
  const now = referenceDate || new Date();
  const lastYear = now.getFullYear() - 1;
  const stillPlaying = getAllResolvedEvents({ leagueYear: lastYear, referenceDate: now }).some((e) => !e.isPast);
  return stillPlaying ? lastYear : lastYear + 1;
}

// ── AFL Fantasy variants ─────────────────────────────────────────────────────

// BUG FIX (Phase 2): this previously hardcoded TheLeague's www49 host for AFL
// event links (leagueId was correctly 19621, but mflHost was wrong) — an
// owner clicking an AFL event action link would land on the wrong MFL host.
// Registry-derived, so it now correctly resolves to AFL's www44 host.
const AFL_LINK_VARS_DEFAULT = {
  mflHost: AFL_LEAGUE.mflHost,
  leagueId: AFL_LEAGUE.id,
};

/**
 * The AFL's league year, on the AFL's OWN clock: it rolls on June 1
 * (`leagueYearRollover` in the registry), not on TheLeague's Feb 14.
 * `getCurrentLeagueYear` is TheLeague's clock — using it here put the AFL a
 * year ahead from Feb 14 to May 31. tests/afl-event-league-year.test.ts.
 */
function aflLeagueYear(now: Date): number {
  return getLeagueYearForSlug(AFL_LEAGUE.slug, now);
}

/**
 * Get the AFL Fantasy "What's Next" timeline.
 * Spans current + next league year so the run-up to the June 1 rollover still
 * surfaces the upcoming year's events.
 */
export function getAflWhatsNextTimeline(referenceDate?: Date): WhatsNextTimeline {
  const now = referenceDate || new Date();
  const leagueYear = aflLeagueYear(now);
  const nextLeagueYear = leagueYear + 1;

  const makeVars = (year: number): LinkTemplateVars => ({
    ...AFL_LINK_VARS_DEFAULT,
    year: year.toString(),
    prevYear: (year - 1).toString(),
  });

  const currentYearEvents = resolveAllEvents(AFL_FANTASY_EVENTS, leagueYear, now, makeVars(leagueYear));
  const nextYearEvents = resolveAllEvents(AFL_FANTASY_EVENTS, nextLeagueYear, now, makeVars(nextLeagueYear));

  const currentIds = new Set(currentYearEvents.map((e) => `${e.definition.id}:${e.startDate.getTime()}`));
  const dedupedNext = nextYearEvents.filter((e) => !currentIds.has(`${e.definition.id}:${e.startDate.getTime()}`));

  const allResolved = [...currentYearEvents, ...dedupedNext].sort((a, b) => {
    const t = a.startDate.getTime() - b.startDate.getTime();
    if (t !== 0) return t;
    return a.definition.sortOrder - b.definition.sortOrder;
  });

  return selectWhatsNextTimeline(allResolved, now, leagueYear);
}

/** All resolved AFL events for the full calendar page. */
export function getAllResolvedAflEvents(options?: {
  leagueYear?: number;
  referenceDate?: Date;
}): ResolvedLeagueEvent[] {
  const now = options?.referenceDate || new Date();
  const year = options?.leagueYear || aflLeagueYear(now);
  const vars: LinkTemplateVars = {
    ...AFL_LINK_VARS_DEFAULT,
    year: year.toString(),
    prevYear: (year - 1).toString(),
  };
  return resolveAllEvents(AFL_FANTASY_EVENTS, year, now, vars);
}
