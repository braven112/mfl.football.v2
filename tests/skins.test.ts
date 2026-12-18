import { describe, expect, it } from 'vitest';
import { basePot, skinsChase, skinsLedger } from '../src/utils/skins.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';

// Archie's 2026 rule book: bar 165; $750 Weeks 1-12, $1,000 Weeks 13-18.
const rules = { startBar: 165, pots: [{ throughWeek: 12, amount: 750 }, { throughWeek: 18, amount: 1000 }], lastWeek: 18 };

describe('skins (Archie\'s rule book)', () => {
  it('reads the pot schedule', () => {
    expect(basePot(rules, 1)).toBe(750);
    expect(basePot(rules, 12)).toBe(750);
    expect(basePot(rules, 13)).toBe(1000);
    expect(basePot(rules, 18)).toBe(1000);
  });

  it('splits among everyone over the bar, then raises the bar to the high score', () => {
    const { weeks, next } = skinsLedger(rules, [{ week: 1, scores: { a: 170, b: 200, c: 150 } }]);
    expect(weeks[0]).toMatchObject({ bar: 165, pot: 750, payoutEach: 375, carriedOut: 0 });
    expect(weeks[0].winners.map((w) => w.franchiseId)).toEqual(['b', 'a']);
    expect(next).toEqual({ week: 2, bar: 200, pot: 750, carriedIn: 0 });
  });

  it('carries the pot and drops the bar back to 165 when nobody clears it', () => {
    const { weeks, next } = skinsLedger(rules, [
      { week: 1, scores: { a: 210, b: 150 } },
      { week: 2, scores: { a: 205, b: 190 } },
    ]);
    expect(weeks[1]).toMatchObject({ bar: 210, winners: [], carriedOut: 750 });
    expect(next).toEqual({ week: 3, bar: 165, pot: 1500, carriedIn: 750 });
  });

  it('must clear the bar, not tie it', () => {
    const { weeks } = skinsLedger(rules, [{ week: 1, scores: { a: 165, b: 120 } }]);
    expect(weeks[0].winners).toEqual([]);
  });

  it('sends money still carried after the last week to the Boss Bowl (leftover)', () => {
    const short = { ...rules, lastWeek: 1 };
    const r = skinsLedger(short, [{ week: 1, scores: { a: 100 } }]);
    expect(r.next).toBeNull();
    expect(r.leftover).toBe(750);
  });

  it('stops at the first week with no scores (the chain cannot skip one)', () => {
    const r = skinsLedger(rules, [{ week: 1, scores: { a: 170 } }, { week: 3, scores: { a: 300 } }]);
    expect(r.weeks.map((w) => w.week)).toEqual([1]);
    expect(r.next?.week).toBe(2);
  });

  it('lists who is over now and who projects over', () => {
    const chase = skinsChase({ week: 15, bar: 200, pot: 1000 }, {
      a: { score: 210, projFinal: 230 },
      b: { score: 150, projFinal: 205 },
      c: { score: 90, projFinal: null },
    });
    expect(chase.overNow.map((r) => r.franchiseId)).toEqual(['a']);
    expect(chase.projectedOverCount).toBe(2);
    expect(chase.contenders[0].franchiseId).toBe('a');
  });

  it('is configured for Archie\'s from the rule book', () => {
    expect(LEAGUES.archies.skins).toEqual(rules);
  });
});
