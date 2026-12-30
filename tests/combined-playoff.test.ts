import { describe, expect, it } from 'vitest';
import { ordinal } from '../src/utils/ordinal.mjs';
import { buildCombinedPlayoff, playoffWeekStates, type FrozenField } from '../src/utils/combined-playoff';

// Two divisions of four: 2 leaders + 2 runners-up + 2 wild cards = 6 in.
const field: FrozenField = {
  year: 2026,
  frozenAfterWeek: 14,
  rows: [
    { id: 'a1', division: 'A' },
    { id: 'b1', division: 'B' },
    { id: 'a2', division: 'A' },
    { id: 'b2', division: 'B' },
    { id: 'a3', division: 'A' },
    { id: 'b3', division: 'B' },
    { id: 'a4', division: 'A' },
    { id: 'b4', division: 'B' },
  ],
};
const seeding = { kind: 'mad' as const, divisionLeaders: 2, runnersUp: 2, wildCards: 2 };
const weeks = [15, 16, 17];
const prizes = [300, 200, 100];
const avg = { a1: 100, b1: 100, a2: 100, b2: 100, a3: 100, b3: 140, a4: 100, b4: 100 };

describe('buildCombinedPlayoff', () => {
  it('seeds the field from the frozen order and leaves the rest out', () => {
    const view = buildCombinedPlayoff({
      field, seeding, weeks, prizes, seasonAverage: avg,
      weekState: { 15: 'upcoming', 16: 'upcoming', 17: 'upcoming' },
      scores: {},
    });
    expect(view.started).toBe(false);
    expect(view.rows.map((r) => r.id)).toEqual(['a1', 'b1', 'a2', 'b2', 'a3', 'b3']);
    expect(view.rows.map((r) => r.tier)).toEqual(['leader', 'leader', 'runnerUp', 'runnerUp', 'wildCard', 'wildCard']);
    expect(view.rows.every((r) => r.prize === 0 && r.total === 0)).toBe(true);
  });

  it('adds every week, ranks by total then seed, and pays the top places', () => {
    const view = buildCombinedPlayoff({
      field, seeding, weeks, prizes, seasonAverage: avg,
      weekState: { 15: 'final', 16: 'live', 17: 'upcoming' },
      scores: {
        15: { a1: { points: 100 }, b1: { points: 90 }, a2: { points: 120 }, b2: { points: 80 }, a3: { points: 50 }, b3: { points: 110 } },
        16: {
          a1: { points: 50, projected: 120, playersLeft: 3 },
          b1: { points: 100, projected: 100, playersLeft: 0 },
          a2: { points: 10, projected: 60, playersLeft: 2 },
          b2: { points: 120, projected: 130, playersLeft: 1 },
          a3: { points: 200, projected: 200, playersLeft: 0 },
          b3: { points: 80, projected: 90, playersLeft: 1 },
        },
      },
    });
    expect(view.currentWeek).toBe(16);
    // totals: a1 150, b1 190, a2 130, b2 200, a3 250, b3 190 → b1 beats b3 on seed.
    expect(view.rows.map((r) => [r.id, r.total, r.rank])).toEqual([
      ['a3', 250, 1], ['b2', 200, 2], ['b1', 190, 3], ['b3', 190, 4], ['a1', 150, 5], ['a2', 130, 6],
    ]);
    expect(view.rows.map((r) => r.prize)).toEqual([300, 200, 100, 0, 0, 0]);
    expect(view.moneyLine).toBe(190);
    // moves since Week 15 (a2 1st, b3 2nd, a1 3rd, b1 4th, b2 5th, a3 6th).
    expect(Object.fromEntries(view.rows.map((r) => [r.id, r.move]))).toEqual({ a3: 5, b2: 3, b1: 1, b3: -2, a1: -2, a2: -5 });
    // projected: wk15 + this week's projection + season average for Week 17.
    const a1 = view.rows.find((r) => r.id === 'a1')!;
    expect(a1.projectedTotal).toBe(100 + 120 + 100);
    expect(a1.playersLeft).toBe(3);
    expect(a1.weekPoints).toEqual([100, 50, null]);
  });

  it('never projects a live week below what is already scored', () => {
    const view = buildCombinedPlayoff({
      field, seeding, weeks: [15], prizes, seasonAverage: avg,
      weekState: { 15: 'live' },
      scores: { 15: { a1: { points: 90, projected: 70 } } },
    });
    expect(view.rows.find((r) => r.id === 'a1')!.projectedTotal).toBe(90);
  });
});

describe('playoffWeekStates', () => {
  const start = (w: number) => new Date(Date.UTC(2026, 11, 17 + (w - 15) * 7));
  it('is upcoming before kickoff, live during the week, final once the next starts', () => {
    expect(playoffWeekStates([15, 16], new Date(Date.UTC(2026, 11, 16)), start)).toEqual({ 15: 'upcoming', 16: 'upcoming' });
    expect(playoffWeekStates([15, 16], new Date(Date.UTC(2026, 11, 20)), start)).toEqual({ 15: 'live', 16: 'upcoming' });
    expect(playoffWeekStates([15, 16], new Date(Date.UTC(2026, 11, 25)), start)).toEqual({ 15: 'final', 16: 'live' });
  });
});

describe('ordinal', () => {
  it('names places', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 30].map(ordinal)).toEqual([
      '1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '30th',
    ]);
  });
});
