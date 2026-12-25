/**
 * The all-time team leaderboard (src/utils/league-history/all-time-board.mjs):
 * whose seasons count for each team, how teams rank, and the URL switches.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FULL_RUN_SEASONS, allTimeBoard, boardQuery, boardView } from '../src/utils/league-history/all-time-board.mjs';
import { lineupSlots } from '../src/utils/league-history/all-time-team.mjs';
import { recordBook } from '../src/utils/league-history/records.mjs';
import { getLeagueBySlug } from '../src/config/leagues';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const OPENING = boardView(new URLSearchParams()) as any;

describe('board switches', () => {
  it('opens on career points per game, starts only, regular season', () => {
    expect(OPENING).toEqual({ rate: 'avg', mode: 'career', points: 'starts', weeks: 'regular' });
  });
  it('round-trips a view and ignores a value it does not know', () => {
    const view = { ...OPENING, rate: 'total', weeks: 'playoffs' };
    expect(boardQuery(view)).toBe('?rate=total&weeks=playoffs');
    expect(boardView(new URLSearchParams(boardQuery(view)))).toEqual(view);
    expect(boardView(new URLSearchParams('rate=nonsense'))).toEqual(OPENING);
    expect(boardQuery(OPENING)).toBe('');
  });
});

describe.each(['theleague', 'afl-fantasy'] as const)('%s board', (slug) => {
  const dir = getLeagueBySlug(slug)!.dataPath;
  const ix = recordBook(read(`${dir}/derived/league-history.json`)).ix;
  const players = read(`${dir}/derived/league-history-players.json`);
  const latest = ix.ds.seasons.at(-1);
  const slots = lineupSlots(read(`${dir}/mfl-feeds/${latest.y}/league.json`).league.starters)!;
  const rows = allTimeBoard({ ix, players, slots, view: OPENING });

  it('ranks every active team once, best lineup first', () => {
    expect(rows.map((r) => r.franchiseId).sort()).toEqual(Object.keys(latest.teams).sort());
    expect(rows.map((r) => r.score)).toEqual(rows.map((r) => r.score).sort((a, b) => b - a));
    expect(rows[0]).toMatchObject({ rank: 1, behind: 0 });
  });

  it('scores a team as its lineup added up', () => {
    for (const r of rows) {
      const sum = r.lineup.reduce((n: number, e: any) => n + (e.player?.avg ?? 0), 0);
      expect(r.score).toBeCloseTo(sum, 1);
    }
  });

  it('gives an owner short of a full run the whole franchise, and nobody else', () => {
    for (const r of rows) {
      const all = ix.ds.seasons.filter((s: any) => s.teams[r.franchiseId]).length;
      const short = r.ownerSeasons < FULL_RUN_SEASONS && all > r.ownerSeasons;
      expect(r.wholeFranchise).toBe(short);
      expect(r.seasons).toBe(short ? all : r.ownerSeasons);
    }
  });
});

it('is empty without player scores or a lineup setting', () => {
  expect(allTimeBoard({ ix: null, players: null, slots: [], view: OPENING })).toEqual([]);
});
