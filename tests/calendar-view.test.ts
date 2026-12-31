import { describe, expect, it } from 'vitest';
import { getPastView, getUpcomingView } from '../src/utils/calendar-view';

const ids = (events: { definition: { id: string } }[]) => events.map((e) => e.definition.id);

describe('getUpcomingView', () => {
  it('puts the championship first on its opening day and lists next year in December', () => {
    const view = getUpcomingView(new Date(2026, 11, 31, 10));
    expect(view.large[0].definition.id).toBe('league-championship');
    expect(view.later.at(-1)!.year).toBe(2027);
  });

  it('shows one to three large cards and every open event exactly once, all year', () => {
    for (let day = 0; day < 365; day++) {
      const now = new Date(2027, 0, 1 + day, 12);
      const { large, alsoNow, later } = getUpcomingView(now);
      const rest = later.flatMap((g) => g.events);
      expect(large.length, now.toDateString()).toBeGreaterThanOrEqual(1);
      expect(large.length).toBeLessThanOrEqual(3);
      const all = [...large, ...alsoNow, ...rest];
      expect(all.some((e) => e.isPast)).toBe(false);
      expect(new Set(all.map((e) => `${e.definition.id} ${e.startDate.getFullYear()}`)).size).toBe(all.length);
      if (large.length < 3) {
        expect(alsoNow).toEqual([]);
        expect(rest.every((e) => e.daysUntilStartCalendar > 7)).toBe(true);
      }
    }
  });

  it('keeps last season\'s championship up on January 2', () => {
    expect(ids(getUpcomingView(new Date(2027, 0, 2, 10)).large)).toContain('league-championship');
  });
});

describe('getPastView', () => {
  it('lists finished events newest first, back through the previous year', () => {
    const groups = getPastView(new Date(2027, 1, 20, 12));
    expect(groups.map((g) => g.year)).toEqual([2027, 2026]);
    const starts = groups.flatMap((g) => g.events).map((e) => e.startDate.getTime());
    expect(starts).toEqual([...starts].sort((a, b) => b - a));
  });
});
