import { describe, it, expect } from 'vitest';
import {
  computeOutlook,
  expectedFinal,
  formatOdds,
  formatPair,
  roundName,
  seasonStrength,
  seasonWinProbability,
  projByTeam,
  winByTeam,
  type OutlookSpec,
} from '../src/utils/playoff-outlook';
import { winProbability } from '../src/utils/live-win-probability';

// A 4-team bracket: two semis this week (16), a final next week (17).
const spec = (over: Partial<OutlookSpec> = {}): OutlookSpec => ({
  currentWeek: 16,
  games: [
    { key: '1-1', bracketId: '1', week: 16, home: { id: 'A' }, away: { id: 'D' } },
    { key: '1-2', bracketId: '1', week: 16, home: { id: 'B' }, away: { id: 'C' } },
    {
      key: '1-3',
      bracketId: '1',
      week: 17,
      home: { from: { key: '1-1', take: 'winner' } },
      away: { from: { key: '1-2', take: 'winner' } },
    },
  ],
  strength: {
    A: { mean: 130, sd: 20 },
    B: { mean: 120, sd: 20 },
    C: { mean: 110, sd: 20 },
    D: { mean: 100, sd: 20 },
  },
  finals: { '1': '1-3' },
  ...over,
});

describe('playoff outlook', () => {
  it('title odds over every team still alive sum to 1, strongest first', () => {
    const { titleOdds } = computeOutlook(spec(), null, 5000);
    const odds = titleOdds['1'];
    const total = Object.values(odds).reduce((s, p) => s + p, 0);
    expect(total).toBeCloseTo(1, 2);
    expect(Object.keys(odds)[0]).toBe('A');
    expect(odds.A).toBeGreaterThan(odds.D);
  });

  it('a decided game is fixed: its loser has no title odds', () => {
    const s = spec();
    s.games[0] = { ...s.games[0], winnerId: 'D', loserId: 'A' };
    const { titleOdds } = computeOutlook(s, null, 4000);
    expect(titleOdds['1'].A).toBeUndefined();
    expect(titleOdds['1'].D).toBeGreaterThan(0);
  });

  it('is deterministic for the same inputs (server render and first refresh agree)', () => {
    expect(computeOutlook(spec(), null, 3000)).toEqual(computeOutlook(spec(), null, 3000));
  });

  it('a big live lead in the current week moves the win chance toward the leader', () => {
    const before = computeOutlook(spec(), null, 100).games['1-1'].homeWin!;
    const live = {
      A: { live: 20, remaining: 80, projected: 100 },
      D: { live: 110, remaining: 5, projected: 100 },
    };
    const after = computeOutlook(spec(), live, 100).games['1-1'].homeWin!;
    expect(before).toBeGreaterThan(0.5);
    expect(after).toBeLessThan(0.5);
  });

  it('only the current week carries a per-game win chance', () => {
    const { games } = computeOutlook(spec(), null, 100);
    expect(Object.keys(games).sort()).toEqual(['1-1', '1-2']);
  });

  it('a current-week game is the live matchup page\'s number, with no season blend', () => {
    const live = {
      A: { live: 10, remaining: 90, projected: 100 },
      D: { live: 0, remaining: 127.99, projected: 127.99 },
    };
    expect(expectedFinal(live.A, { mean: 120 })).toBe(100);
    expect(expectedFinal(undefined, { mean: 120 })).toBe(120);
    expect(computeOutlook(spec(), live, 10).games['1-1'].homeWin).toBe(winProbability(100, 127.99, 90 + 127.99));
  });

  it('in a final, the chance to win the game and to win it all are the same number', () => {
    // The 2026 AFL title game: three surfaces said 69, 61 and 59.
    const final: OutlookSpec = {
      currentWeek: 17,
      games: [{ key: '1-1', bracketId: '1', week: 17, home: { id: 'N' }, away: { id: 'S' } }],
      strength: { N: { mean: 149, sd: 36.7 }, S: { mean: 128, sd: 21.1 } },
      finals: { '1': '1-1' },
    };
    const live = {
      N: { live: 0, remaining: 142.06, projected: 142.06 },
      S: { live: 0, remaining: 127.99, projected: 127.99 },
    };
    for (const read of [live, null]) {
      const o = computeOutlook(final, read, 50);
      expect(o.titleOdds['1'].N).toBe(o.games['1-1'].homeWin);
      expect(winByTeam(final, o)).toEqual(o.titleOdds['1']);
    }
    const o = computeOutlook(final, live, 50);
    expect([formatOdds(o.titleOdds['1'].N), formatOdds(o.titleOdds['1'].S)]).toEqual(['59%', '41%']);
  });

  it('projected finals are live points plus what is left, and skip teams without projections', () => {
    expect(projByTeam({
      N: { live: 20, remaining: 100.5, projected: 142.06 },
      X: { live: 0, remaining: 0, projected: 0 },
    })).toEqual({ N: 120.5 });
    expect(projByTeam(null)).toEqual({});
  });

  it('season strength reads only regular-season weeks', () => {
    const feed = {
      weeks: [
        { week: 1, scores: { A: 100, B: 90 } },
        { week: 2, scores: { A: 120, B: 110 } },
        { week: 15, scores: { A: 999 } },
      ],
    };
    const s = seasonStrength(feed, 14);
    expect(s.A.mean).toBe(110);
    expect(seasonWinProbability(s.A, s.B)).toBeGreaterThan(0.5);
  });

  it('formats odds without claiming certainty that is not there', () => {
    expect(formatOdds(0.999)).toBe('>99%');
    expect(formatOdds(0.001)).toBe('<1%');
    expect(formatOdds(1)).toBe('100%');
    // The two sides of one game always add to 100.
    expect(formatPair(0.655)).toEqual(['66%', '34%']);
  });

  it('names rounds from their shape, never a week number', () => {
    const b = (counts: number[], emphasis = false) => ({ rounds: counts.map((n) => ({ games: Array(n) })), emphasis });
    expect(roundName(b([3, 2, 1], true), 0)).toBe('Wild Card');
    expect(roundName(b([3, 2, 1], true), 1)).toBe('Semifinals');
    expect(roundName(b([3, 2, 1], true), 2)).toBe('Championship');
    expect(roundName(b([1, 2, 1]), 0)).toBe('Play-in');
    expect(roundName(b([8, 4, 2, 1]), 0)).toBe('Round of 16');
    expect(roundName(b([2, 1]), 1)).toBe('Final');
  });
});
