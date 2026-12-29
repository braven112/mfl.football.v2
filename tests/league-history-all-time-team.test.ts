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
import { getLeagueBySlug } from '../src/config/leagues';
import { combinedPlayoffWeekKeys } from '../src/utils/combined-playoff-core.mjs';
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

  it("reads a ranged count at its top (Archie's 1-9), with each position's limit on the flex", () => {
    const slots = lineupSlots({
      count: '1-9',
      position: [
        { name: 'QB', limit: '1-2' },
        { name: 'RB', limit: '1-5' },
        { name: 'WR', limit: '1-5' },
        { name: 'TE', limit: '1-5' },
        { name: 'Def', limit: '1' },
      ],
    })!;
    expect(slots.map((s) => s.label)).toEqual(['QB', 'RB', 'WR', 'TE', 'Flex', 'Flex', 'Flex', 'Flex', 'DEF']);
    expect(slots[4].max).toMatchObject({ QB: 2, RB: 5 });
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

describe("Archie's combined-score playoff", () => {
  const league = getLeagueBySlug('archies')!;
  const field = JSON.parse(readFileSync('src/data/playoff-fields/archies-2026.json', 'utf8'));
  const past = JSON.parse(readFileSync('src/data/playoff-fields/archies-past.json', 'utf8'));
  const keys = (franchiseId: string, years: number[], fields: Record<number, any> = { 2026: field }) =>
    [...combinedPlayoffWeekKeys({ rules: league.combinedPlayoff, seeding: league.standingsSeeding, fields, past, franchiseId, years })];

  it('counts Weeks 15-17 for exactly the 30 qualifiers from 2026 on', () => {
    const inField = field.rows.filter((r: any) => keys(r.id, [2026]).length);
    expect(inField).toHaveLength(30);
    expect(keys(inField[0].id, [2026])).toEqual(['2026|15', '2026|16', '2026|17']);
  });

  it("before 2026 counts only the championship tier, not the lower tiers", () => {
    // Tier A in 2025: the top 3 of each of 8 divisions (0044 won its division; 0043 was 9th in its own).
    expect(keys('0044', [2025])).toEqual(['2025|15', '2025|16', '2025|17']);
    expect(keys('0043', [2025])).toEqual([]);
    // 2021 was a bracket: a division winner sat out Week 15.
    expect(keys('0017', [2021])).toEqual(['2021|16', '2021|17']);
  });

  it("past fields match the league's own listed finishers and the 2025 bylaws", () => {
    const read = (y: number, f: string) => JSON.parse(readFileSync(`data/archies/mfl-feeds/${y}/${f}.json`, 'utf8'));
    const sizes = Object.fromEntries(Object.entries<any>(past.seasons).map(([y, s]) => [y, new Set(Object.values<string[]>(s.weeks).flat()).size]));
    expect(sizes).toEqual({ 2021: 16, 2022: 12, 2023: 20, 2024: 20, 2025: 24 });
    // The finishers MFL's league page lists, best combined Weeks 15-17 total first.
    const finishers: Record<number, string[]> = {
      2022: ['Mavericks', 'Rhinos', 'Regulators', 'Mafia', 'Eagles'],
      2023: ['Mavericks', 'Waves', 'Pitbulls', 'Tigers', 'Pandas'],
      2024: ['Stingers', 'Kraken', 'Snake Eyes', 'Fox'],
    };
    for (const [y, names] of Object.entries(finishers)) {
      const nameOf = new Map(read(+y, 'league').league.franchises.franchise.map((f: any) => [f.id, f.name.trim()]));
      const weeks = read(+y, 'weekly-results').weeks.filter((w: any) => [15, 16, 17].includes(Number(w.week)));
      const total = (id: string) => weeks.reduce((s: number, w: any) => s + Number(w.scores[id] ?? 0), 0);
      const order = [...past.seasons[y].weeks[15]].sort((a, b) => total(b) - total(a)).map((id) => nameOf.get(id));
      expect(order.slice(0, names.length)).toEqual(names);
    }
    // 2025: no Week 15 pairing crosses the top tier.
    const tier = new Set(past.seasons[2025].weeks[15]);
    const wk15 = read(2025, 'schedule').schedule.weeklySchedule.find((w: any) => Number(w.week) === 15).matchup;
    expect(wk15.every((m: any) => tier.has(m.franchise[0].id) === tier.has(m.franchise[1].id))).toBe(true);
  });

  it('counts nothing for a season whose field was never frozen, or a league without the format', () => {
    expect(keys(field.rows[0].id, [2027])).toEqual([]);
    expect(combinedPlayoffWeekKeys({ rules: undefined, seeding: undefined, fields: {}, past: null, franchiseId: '0001', years: [2025] }).size).toBe(0);
  });

  it('fills a playoffs only lineup from those weeks, leaves the regular season alone, and starts at most two QBs', () => {
    const read = (p: string) => JSON.parse(readFileSync(`data/archies/${p}`, 'utf8'));
    const history = read('derived/league-history.json');
    const players = read('derived/league-history-players.json');
    const settings = read(`mfl-feeds/${history.lastSeason}/league.json`);
    const input = {
      ix: recordBook(history).ix,
      players,
      franchiseId: '0044',
      years: [2025],
      slots: lineupSlots((settings.league ?? settings).starters)!,
    };
    const keysSet = (f: string, years: number[]) => new Set<string>(keys(f, years));
    const before = allTimeTeam(input);
    const after = allTimeTeam({ ...input, playoffWeeksOf: keysSet });
    const regular = variantKey('career', 'starts', 'regular');
    const playoffs = variantKey('career', 'starts', 'playoffs');
    expect(before[playoffs].every((e) => !e.player)).toBe(true);
    expect(after[playoffs][0].player).not.toBeNull();
    expect(after[playoffs].every((e) => !e.player || e.player.weeks <= 3)).toBe(true);
    expect(after[regular]).toEqual(before[regular]);
    expect(after[regular].filter((e) => e.player?.position === 'QB').length).toBeLessThanOrEqual(2);
  });
});

describe('two counted teams in one season', () => {
  it('adds both, and counts a week both had the same player once', () => {
    const ix = { teamGames: ['0001', '0002'].flatMap((f) => [1, 2, 3].map((wk) => ({ f, y: 2023, wk, kind: 'regular' }))) };
    const players = {
      players: { 1: ['QB One', 'QB'] },
      weeks: [
        [2023, 1, '0001', '1', 10, 1],
        [2023, 1, '0002', '1', 10, 1],
        [2023, 2, '0001', '1', 20, 0],
        [2023, 2, '0002', '1', 20, 1],
        [2023, 3, '0003', '1', 99, 1],
      ],
    };
    const slots = lineupSlots({ count: '1', position: [{ name: 'QB', limit: '1' }] })!;
    const team = allTimeTeam({ ix, players: players as any, franchiseId: '0001', years: [2023], stints: [[2023, '0001'], [2023, '0002']], slots });
    expect(team[variantKey('career', 'starts', 'regular')][0].player).toMatchObject({ weeks: 2, points: 30 });
  });
});

describe('a spot nobody has enough games for', () => {
  it('goes to the player who filled it most, not to a one-start average', () => {
    const weeks = Array.from({ length: 20 }, (_, i) => i + 1);
    const ix = { teamGames: weeks.map((wk) => ({ f: '0001', y: 2020, wk, kind: 'regular' })) };
    const rows = [
      ...weeks.map((wk) => [2020, wk, '0001', '1', 20, 1]),
      ...weeks.slice(0, 5).map((wk) => [2020, wk, '0001', '2', 8, 1]),
      [2020, 6, '0001', '3', 29.5, 1],
    ];
    const players = { players: { 1: ['QB One', 'QB'], 2: ['Regular Defense', 'Def'], 3: ['One-Week Defense', 'Def'] }, weeks: rows };
    const slots = lineupSlots({ count: '2', position: [{ name: 'QB', limit: '1' }, { name: 'Def', limit: '1' }] })!;
    const teams = allTimeTeam({ ix, players: players as any, franchiseId: '0001', years: [2020], slots });
    const def = (key: string) => teams[key].find((e: any) => e.slot.key === 'DEF')!.player!.name;
    expect(def(variantKey('career', 'starts', 'regular', 'avg'))).toBe('Regular Defense');
    expect(def(variantKey('career', 'starts', 'regular', 'total'))).toBe('Regular Defense');
  });
});
