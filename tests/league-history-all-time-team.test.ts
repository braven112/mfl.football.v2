/**
 * The franchise all-time team (src/utils/league-history/all-time-team.mjs):
 * the lineup comes from MFL's own `starters` setting, every spot takes the
 * best player who has not already been used, fixed spots before flex, and the
 * three switches (career/season, starts/all points, regular/with playoffs)
 * count exactly the weeks they say. Synthetic cases pin the rules; the
 * committed data pins that both leagues' real files produce a full lineup.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allTimeTeam, lineupSlots, variantKey } from '../src/utils/league-history/all-time-team.mjs';
import { recordBook } from '../src/utils/league-history/records.mjs';

const STARTERS = {
  count: '9',
  position: [
    { name: 'QB', limit: '1' },
    { name: 'RB', limit: '1-4' },
    { name: 'WR', limit: '1-4' },
    { name: 'TE', limit: '1-4' },
    { name: 'PK', limit: '1' },
    { name: 'Def', limit: '1' },
  ],
};

describe('lineupSlots', () => {
  it("reads the AFL / TheLeague lineup: six fixed spots and three RB/WR/TE flex, K and DEF listed last", () => {
    const slots = lineupSlots(STARTERS)!;
    expect(slots.map((s) => s.label)).toEqual(['QB', 'RB', 'WR', 'TE', 'Flex', 'Flex', 'Flex', 'K', 'DEF']);
    expect(slots[6].positions).toEqual(['RB', 'WR', 'TE']);
  });

  it('gives a position with a minimum of two two spots, and no flex when the minimums fill the count', () => {
    const slots = lineupSlots({ count: '3', position: [{ name: 'QB', limit: '1' }, { name: 'WR', limit: '2' }] })!;
    expect(slots.map((s) => s.key)).toEqual(['QB', 'WR1', 'WR2']);
  });

  it('is null with no setting', () => {
    expect(lineupSlots(undefined)).toBeNull();
  });
});

// A two-team, two-season league: 2020 weeks 1-2 regular, week 3 playoffs for
// both; 2021 week 1 regular. Team A is 0001.
const ds = {
  owners: {},
  seasons: [
    { y: 2020, done: 1, pw: 3, teams: { '0001': { n: 'A', h: 'o1', r: 'C' }, '0002': { n: 'B', h: 'o2', r: 'R' } } },
    { y: 2021, done: 1, pw: 3, teams: { '0001': { n: 'A', h: 'o1', r: 'M' }, '0002': { n: 'B', h: 'o2', r: 'M' } } },
  ],
  games: [
    [2020, 1, '0001', 100, '0002', 90, 0],
    [2020, 2, '0001', 100, '0002', 90, 0],
    [2020, 3, '0001', 100, '0002', 90, 1],
    [2021, 1, '0001', 100, '0002', 90, 0],
  ],
};
const players = {
  players: {
    '1': ['Qb One', 'QB'],
    '2': ['Qb Two', 'QB'],
    '3': ['Wr Star', 'WR'],
    '4': ['Wr Bench', 'WR'],
    '5': ['Old Back', 'XX'],
  },
  // [year, week, franchise, player, score, flags(1 = started)]
  weeks: [
    [2020, 1, '0001', '1', 20, 1],
    [2020, 2, '0001', '1', 20, 1],
    [2020, 3, '0001', '2', 50, 1], // playoffs only
    [2021, 1, '0001', '2', 25, 1],
    [2020, 1, '0001', '3', 30, 1],
    [2020, 2, '0001', '4', 45, 0], // bench
    [2020, 1, '0001', '5', 12, 1],
    [2020, 1, '0002', '3', 99, 1], // the other team
  ],
};
const ix = recordBook(ds).ix;
const SLOTS = lineupSlots({
  count: '3',
  position: [{ name: 'QB', limit: '1' }, { name: 'RB', limit: '0-2' }, { name: 'WR', limit: '1-2' }],
})!;
const team = (years = [2020, 2021]): Record<string, any[]> =>
  allTimeTeam({ ix, players: players as any, franchiseId: '0001', years, slots: SLOTS, positionOf: (pid) => (pid === '5' ? 'RB' : null) });
const names = (lineup: any[]) => lineup.map((e) => e.player?.name ?? null);

describe('allTimeTeam', () => {
  it('career, starts only, regular season: sums each player over his seasons with this franchise', () => {
    const t = team()[variantKey('career', 'starts', 'regular')];
    expect(names(t)).toEqual(['Qb One', 'Wr Star', 'Old Back']);
    expect(t[0].player.points).toBe(40);
    expect(t[1].player.points).toBe(30); // the other team's 99 never counts
  });

  it('playoffs only counts playoff weeks and nothing else', () => {
    const t = team()[variantKey('career', 'starts', 'playoffs')];
    expect(t[0].player).toMatchObject({ name: 'Qb Two', points: 50, firstYear: 2020, lastYear: 2020, weeks: 1 });
    expect(t[1].player).toBeNull(); // no receiver started a playoff week
  });

  it('all points counts bench weeks; starts only does not', () => {
    expect(team()[variantKey('career', 'all', 'regular')][1].player).toMatchObject({ name: 'Wr Bench', points: 45 });
    expect(names(team()[variantKey('career', 'starts', 'regular')])).not.toContain('Wr Bench');
  });

  it('best season ranks single seasons, and a player fills one spot only', () => {
    const t = team()[variantKey('season', 'starts', 'regular')];
    expect(t[0].player).toMatchObject({ name: 'Qb One', year: 2020, points: 40 });
    expect(new Set(t.filter((e) => e.player).map((e) => e.player.pid)).size).toBe(t.filter((e) => e.player).length);
  });

  it('a player MFL relabeled XX takes his real position from the fallback', () => {
    expect(team()[variantKey('career', 'starts', 'regular')][2].player.position).toBe('RB');
  });

  it('per game ranks by average, with a minimum of games so one big week cannot win', () => {
    const t = team()[variantKey('career', 'starts', 'regular', 'avg')];
    // Qb Two: 25 in 1 start; Qb One: 20 a start over 2. The minimum here is
    // half the most games anyone played (1), so the better average wins.
    expect(t[0].player).toMatchObject({ name: 'Qb Two', avg: 25 });
  });

  it("covers only the view's seasons", () => {
    const t = team([2021])[variantKey('career', 'starts', 'regular')];
    expect(t[0].player).toMatchObject({ name: 'Qb Two', points: 25 });
    expect(t[1].player).toBeNull();
  });
});

describe('the committed data', () => {
  for (const slug of ['theleague', 'afl-fantasy']) {
    it(`${slug}: franchise 0001's career lineup fills all nine spots with nine different players`, () => {
      const read = (p: string) => JSON.parse(readFileSync(`data/${slug}/${p}`, 'utf8'));
      const history = read('derived/league-history.json');
      const settings = read(`mfl-feeds/${history.lastSeason}/league.json`);
      const slots = lineupSlots((settings.league ?? settings).starters)!;
      const t = allTimeTeam({
        ix: recordBook(history).ix,
        players: read('derived/league-history-players.json'),
        franchiseId: '0001',
        years: history.seasons.map((s: any) => s.y),
        slots,
      })[variantKey('career', 'starts', 'regular')];
      expect(t).toHaveLength(9);
      expect(t.every((e) => e.player && e.player.points > 0)).toBe(true);
      expect(new Set(t.map((e) => e.player!.pid)).size).toBe(9);
      // Per game: everyone has at least a season of games (MIN_GAMES_FOR_AVERAGE).
      const avg = allTimeTeam({
        ix: recordBook(history).ix,
        players: read('derived/league-history-players.json'),
        franchiseId: '0001',
        years: history.seasons.map((s: any) => s.y),
        slots,
      })[variantKey('career', 'starts', 'regular', 'avg')];
      expect(avg.every((e) => e.player && e.player.weeks >= 16)).toBe(true);
      // Each wears the NFL club he played for here, not where he ended up.
      expect(t.filter((e) => e.player!.nflTeam).length).toBeGreaterThanOrEqual(8);
    });
  }
});
