/** How TheLeague's calendar page splits events across its Upcoming, Past and All views. */
import type { ResolvedLeagueEvent } from '../types/league-events';
import { getAllResolvedEvents, getCalendarPageYear } from './league-event-resolver';

/** An event this close to starting earns a large card. */
const SOON_DAYS = 7;
const MAX_LARGE = 3;
/** Wins a tie when several events start the same day. */
const TITLE_GAME = 'league-championship';

export interface YearGroup {
  year: number;
  events: ResolvedLeagueEvent[];
}

export interface UpcomingView {
  /** Happening now or starting within a week; always at least the next event. */
  large: ResolvedLeagueEvent[];
  /** Happening now, but past the large-card limit. */
  alsoNow: ResolvedLeagueEvent[];
  later: YearGroup[];
}

function byYear(events: ResolvedLeagueEvent[]): YearGroup[] {
  const groups: YearGroup[] = [];
  for (const event of events) {
    const year = event.startDate.getFullYear();
    const last = groups.at(-1);
    if (last?.year === year) last.events.push(event);
    else groups.push({ year, events: [event] });
  }
  return groups;
}

function eventsForYears(from: number, to: number, now: Date): ResolvedLeagueEvent[] {
  const years = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  return years.flatMap((leagueYear) => getAllResolvedEvents({ leagueYear, referenceDate: now }));
}

export function getUpcomingView(now: Date): UpcomingView {
  // December also lists next year, so the page never runs out of events.
  const lastYear = now.getFullYear() + (now.getMonth() === 11 ? 1 : 0);
  const titleGameFirst = (e: ResolvedLeagueEvent) => (e.definition.id === TITLE_GAME ? 0 : 1);
  const open = eventsForYears(getCalendarPageYear(now), lastYear, now)
    .filter((e) => !e.isPast)
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime() || titleGameFirst(a) - titleGameFirst(b));

  const pressing = open.filter((e) => e.isActive || e.daysUntilStartCalendar <= SOON_DAYS);
  const large = (pressing.length ? pressing : open.slice(0, 1)).slice(0, MAX_LARGE);
  const rest = open.filter((e) => !large.includes(e));
  return {
    large,
    alsoNow: rest.filter((e) => e.isActive),
    later: byYear(rest.filter((e) => !e.isActive)),
  };
}

/** Finished events, newest first, back through the previous year. */
export function getPastView(now: Date): YearGroup[] {
  const past = eventsForYears(getCalendarPageYear(now) - 1, now.getFullYear(), now).filter((e) => e.isPast);
  return byYear(past.reverse());
}
