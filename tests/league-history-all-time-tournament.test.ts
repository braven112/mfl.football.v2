/**
 * The All-Time Tournament's rules: who plays whom, what a draw may do, and
 * which saved lineup a round uses.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BRACKET_SIZE,
  TOURNAMENT,
  canDraw,
  drawRound,
  firstRoundPairs,
  nextRoundPairs,
  openRoundIndex,
  seasonPairings,
  seededRandom,
  seedingTable,
  tournamentIsOn,
} from '../src/utils/league-history/all-time-tournament.mjs';
import { getLeagueBySlug } from '../src/config/leagues';
import { DEFAULT_LINEUP_SLOTS } from '../src/utils/lineup-slots';
import { loadLineupEvent } from '../src/utils/league-history/all-time-lineup-event';
import { defaultSecondChance, secondChanceGain } from '../src/utils/league-history/all-time-lineup.mjs';
import { lineupFor, loadTournament, readTournament, saveLineup, savedLineupProblem } from '../src/utils/league-history/all-time-tournament-store';

const kv = new Map<string, any>();
const redis: any = {
  hset: async (k: string, v: any) => void kv.set(k, { ...kv.get(k), ...v }),
  hgetall: async (k: string) => kv.get(k) ?? null,
  get: async (k: string) => kv.get(k) ?? null,
  mget: async (...ks: string[]) => ks.map((k) => kv.get(k) ?? null),
  set: async (k: string, v: any, o?: { nx?: boolean }) => {
    if (o?.nx && kv.has(k)) return null;
    kv.set(k, v);
    return 'OK';
  },
};
let client: any = redis;
vi.mock('../src/utils/redis-client', () => ({ getRedis: async () => client }));
beforeEach(() => {
  kv.clear();
  client = redis;
});

const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1).padStart(4, '0'));
const player = (key: string, games: number[]) => ({ key, name: key, position: 'QB', year: 2020, games, weeks: games.map((_, i) => i + 1) });

describe('schedule', () => {
  it.each([16, 24])('pairs all %i teams every week and never repeats a game', (n) => {
    const weeks = seasonPairings(ids(n), 'seed', 5);
    const seen = new Set<string>();
    for (const week of weeks) {
      expect(new Set(week.flat()).size).toBe(n);
      for (const pair of week) seen.add([...pair].sort().join('-'));
    }
    expect(seen.size).toBe((n / 2) * 5);
    expect(seasonPairings(ids(n), 'seed', 5)).toEqual(weeks);
  });

  it('opens the next unlocked round and waits for late saves before drawing', () => {
    const lock = new Date(TOURNAMENT.rounds[0].locksAt).getTime();
    expect(openRoundIndex(new Date(lock - 1))).toBe(0);
    expect(openRoundIndex(new Date(lock))).toBe(1);
    expect(canDraw(TOURNAMENT.rounds[0], new Date(lock))).toBe(false);
    expect(canDraw(TOURNAMENT.rounds[0], new Date(lock + 60_000))).toBe(true);
    expect(openRoundIndex(new Date('2027-05-01'))).toBe(-1);
  });
});

describe('the pages it takes over', () => {
  const on = (slug: string, at: string) => tournamentIsOn(getLeagueBySlug(slug)!, new Date(at));

  it('runs from the league-year rollover to a week past the final, in TheLeague only', () => {
    expect(on('theleague', '2027-02-14T20:44:00-08:00')).toBe(false);
    expect(on('theleague', '2027-02-14T20:46:00-08:00')).toBe(true);
    expect(on('theleague', '2027-04-12T12:00:00-07:00')).toBe(true);
    expect(on('theleague', '2027-04-14T12:00:00-07:00')).toBe(false);
    expect(on('afl-fantasy', '2027-03-10T12:00:00-08:00')).toBe(false);
  });

  const read = (q: string, leagueId = '13522') =>
    loadLineupEvent({
      league: getLeagueBySlug('theleague')!,
      user: { franchiseId: '0001', leagueId } as any,
      url: new URL(`https://x.test/theleague/lineup${q}`),
      cookies: { get: () => undefined } as any,
      slotLayout: DEFAULT_LINEUP_SLOTS,
    });

  it('leaves the NFL lineup alone outside its dates, and for another league’s owner', async () => {
    expect(await read('?testDate=2027-09-15')).toBeNull();
    expect(await read('?testDate=2027-03-10', '19621')).toBeNull();
  });

  it('names the club of a player who was cut or retired before the season ended', async () => {
    const t = (await loadTournament('theleague'))!;
    expect(['13138|2018', '8687|2020', '8851|2026'].map((k) => t.nflTeamOf(k.split('|')[0], Number(k.split('|')[1])))).toEqual(['KC', 'SEA', 'ATL']);
  });

  it('sets the open round, and shows a played one as the games drawn', async () => {
    const open = (await read('?testDate=2027-03-10'))!;
    expect(open).toMatchObject({ week: 4, past: false, canSubmit: false });
    expect(open.slots.map((s) => s.position)).toEqual(DEFAULT_LINEUP_SLOTS.positions);
    expect(open.slots.every((s) => open.roster.some((p) => p.id === s.playerId && p.eligibleSlots.includes(s.position)))).toBe(true);

    // Each season wears the club he played for then, not today's.
    const club = (name: string, year: number) => open.roster.find((p) => p.name === name && p.season!.year === year)!.nflTeam;
    expect(club('Tom Brady', 2021)).toBe('TB');
    expect(club('Saquon Barkley', 2018)).toBe('NYG');
    expect(club('Saquon Barkley', 2024)).toBe('PHI');

    const past = (await read('?testDate=2027-03-10&week=2'))!;
    expect(past).toMatchObject({ week: 2, past: true, canSubmit: false });
    const [card] = past.cards(() => ({ name: 'T' }));
    const mine = card.userScoreSide === 'away' ? card.awayProjTotal : card.homeProjTotal;
    expect(past.roster.reduce((n, p) => n + p.projection!, 0)).toBeCloseTo(mine, 2);
  });
});

describe('bracket', () => {
  it('sends the better seed through to a 1 against 2 final', () => {
    const table = ids(24).map((franchiseId, i) => ({ franchiseId, seed: i + 1 }));
    let pairs = firstRoundPairs(table as any)!;
    expect(pairs[0]).toEqual(['0001', '0016']);
    expect(pairs.flat()).toHaveLength(BRACKET_SIZE);
    while (pairs.length > 1) pairs = nextRoundPairs({ games: pairs.map(([a, b]: any) => ({ winner: a < b ? a : b })) } as any) as any;
    expect(pairs[0]).toEqual(['0001', '0002']);
  });

  it('seeds by wins, then points', () => {
    const table = seedingTable(['a', 'b', 'c', 'd'], [
      { games: [{ a: 'a', b: 'b', aScore: 100, bScore: 90, winner: 'a' }, { a: 'c', b: 'd', aScore: 120, bScore: 119, winner: 'c' }] },
    ]);
    expect(table.map((r: any) => r.franchiseId)).toEqual(['c', 'a', 'd', 'b']);
  });
});

describe('draw', () => {
  it('scores real games only, and the second chance keeps the better of two', () => {
    const lineupOf = () => ({ players: [player('x', [5, 30]), player('y', [10, 12])], second: 'x', chosen: true });
    const rolls = [0, 0.9, 0.9, 0.9, 0, 0];
    const { games, lineups } = drawRound({ pairs: [['a', 'b']], lineupOf, random: () => rolls.shift()! }) as any;
    expect(lineups.a.players[0]).toMatchObject({ score: 30, other: 5, week: 2 });
    expect(lineups.a.players[1]).toMatchObject({ score: 12, other: null });
    expect(games[0]).toMatchObject({ aScore: 42, winner: 'a' });
  });

  it('always has a winner, even on level scores', () => {
    const lineupOf = () => ({ players: [player('x', [7])], second: null, chosen: false });
    expect(drawRound({ pairs: [['a', 'b']], lineupOf, random: seededRandom('t') }).games[0].winner).toMatch(/^[ab]$/);
  });

  it('gives the second chance to the player it helps most', () => {
    expect(secondChanceGain([10, 10])).toBe(0);
    expect(secondChanceGain([0, 20])).toBe(5);
    expect(defaultSecondChance({ picks: ['s', 'b'], pool: [player('s', [10, 10]), player('b', [0, 20])] as any })).toBe('b');
  });
});

describe('saved lineups', () => {
  const l = (p: string) => ({ picks: [p], second: null });
  it('carries forward, and a later change never reaches a locked round', () => {
    const saved = { '0001|w1': l('old'), '0001|w3': l('new') };
    expect(lineupFor(saved, '0001', 1)).toEqual(l('old'));
    expect(lineupFor(saved, '0001', 2)).toEqual(l('new'));
    expect(lineupFor(saved, '0002', 2)).toBeNull();
  });
});

describe.each(['theleague', 'afl-fantasy'] as const)('%s', (slug) => {
  it('plays a whole practice tournament from legal default lineups', async () => {
    const t = (await loadTournament(slug))!;
    for (const { franchiseId } of t.teams) expect(savedLineupProblem(t, franchiseId, t.defaultOf(franchiseId))).toBeNull();
    const { results, open } = await readTournament(t, { now: new Date('2027-05-01'), practice: true, viewer: null });
    expect(open).toBe(-1);
    const n = t.teams.length / 2;
    expect(results.map((r) => r.games.length)).toEqual([n, n, n, n, n, 8, 4, 2, 1]);
  });
});

describe('stored rounds', () => {
  const now = new Date('2027-02-22T12:00:00-08:00');
  const real = { now, practice: false, viewer: '0001' };

  it('draws a locked round once, from the lineup saved for it', async () => {
    const t = (await loadTournament('theleague'))!;
    await saveLineup(t.slug, '0001', 'w1', t.defaultOf('0001'));
    const [a, b] = await Promise.all([readTournament(t, real), readTournament(t, real)]);
    const later = await readTournament(t, real);
    expect(a.results).toHaveLength(1);
    expect(b.results).toEqual(a.results);
    expect(later.results).toEqual(a.results);
    expect(a.results[0].lineups['0001'].chosen).toBe(true);
    expect(a.results[0].lineups['0002'].chosen).toBe(false);
  });

  it('never draws when saved lineups cannot be read, and stores no practice', async () => {
    const t = (await loadTournament('theleague'))!;
    client = { ...redis, hgetall: async () => Promise.reject(new Error('down')) };
    expect(await readTournament(t, real)).toMatchObject({ results: [], storage: false });
    client = null;
    expect(await readTournament(t, real)).toMatchObject({ results: [], storage: false });
    client = redis;
    await readTournament(t, { ...real, practice: true });
    expect(kv.size).toBe(0);
  });
});
