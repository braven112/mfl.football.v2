/**
 * The all-time team competition's lineup rules
 * (src/utils/league-history/all-time-lineup.mjs): who can be started, what
 * makes a lineup legal, and that the default is the best one under the cap.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LINEUP_CAP, MIN_STARTS, defaultLineup, lineupPool, lineupProblem } from '../src/utils/league-history/all-time-lineup.mjs';
import { countedSeasons } from '../src/utils/league-history/all-time-board.mjs';
import { lineupSlots } from '../src/utils/league-history/all-time-team.mjs';
import { recordBook } from '../src/utils/league-history/records.mjs';
import { getLeagueBySlug } from '../src/config/leagues';

const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const SLOTS = lineupSlots({
  count: '4',
  position: [
    { name: 'QB', limit: '1' },
    { name: 'RB', limit: '1-2' },
    { name: 'WR', limit: '1-2' },
  ],
})!;
const season = (pid: string, position: string, year: number, avg: number, starts = 10) => ({
  key: `${pid}|${year}`, pid, year, name: pid, position, games: new Array(starts).fill(avg), avg, spread: 0, low: avg, high: avg,
});
const total = (picks: string[], pool: any[]) =>
  picks.reduce((n, k) => n + Math.round(pool.find((p) => p.key === k).avg * 10), 0) / 10;

describe('a legal lineup', () => {
  const pool = [
    season('q', 'QB', 2010, 25), season('q', 'QB', 2011, 20), season('r1', 'RB', 2010, 20), season('r1', 'RB', 2012, 15),
    season('r2', 'RB', 2010, 12), season('r3', 'RB', 2010, 9), season('w1', 'WR', 2010, 18), season('w2', 'WR', 2010, 10),
  ];
  const problem = (picks: string[], cap = 100) => lineupProblem({ picks, pool, slots: SLOTS, cap });

  it('says what is wrong', () => {
    expect(problem(['q|2010', 'r1|2010', 'w1|2010', 'r2|2010'])).toBeNull();
    expect(problem(['q|2010', 'r1|2010', 'w1|2010'])).toBe('size');
    expect(problem(['q|2010', 'r1|1999', 'w1|2010', 'r2|2010'])).toBe('unknown');
    expect(problem(['r2|2010', 'r1|2010', 'w1|2010', 'w2|2010'])).toBe('position');
    expect(problem(['q|2010', 'r1|2010', 'w1|2010', 'r1|2012'])).toBe('duplicate');
  });
  it('allows a lineup exactly at the cap and refuses a tenth over', () => {
    const picks = ['q|2010', 'r1|2010', 'w1|2010', 'r2|2010'];
    expect(problem(picks, 75)).toBeNull();
    expect(problem(picks, 74.9)).toBe('cap');
  });

  it('defaults to the best total any legal lineup reaches, at every cap', () => {
    const keys = pool.map((p) => p.key);
    for (const cap of [45, 55, 60, 66, 75, 200]) {
      let best = -1;
      for (const a of keys) for (const b of keys) for (const c of keys) for (const d of keys) {
        if (problem([a, b, c, d], cap) === null) best = Math.max(best, total([a, b, c, d], pool));
      }
      const picks = defaultLineup({ pool, slots: SLOTS, cap });
      if (best < 0) expect(picks).toBeNull();
      else {
        expect(problem(picks!, cap)).toBeNull();
        expect(total(picks!, pool)).toBe(best);
      }
    }
  });
});

describe.each(['theleague', 'afl-fantasy'] as const)('%s', (slug) => {
  const dir = getLeagueBySlug(slug)!.dataPath;
  const ix = recordBook(read(`${dir}/derived/league-history.json`)).ix;
  const players = read(`${dir}/derived/league-history-players.json`);
  const latest = ix.ds.seasons.at(-1);
  const slots = lineupSlots(read(`${dir}/mfl-feeds/${latest.y}/league.json`).league.starters)!;

  it('gives every team a legal default lineup close to the cap', () => {
    for (const franchiseId of Object.keys(latest.teams)) {
      const { years, slotOf } = countedSeasons(ix, franchiseId);
      const pool = lineupPool({ ix, players, franchiseId, years, slotOf, slots });
      expect(pool.every((p) => p.games.length >= MIN_STARTS && years.includes(p.year))).toBe(true);
      const picks = defaultLineup({ pool, slots });
      expect(picks, franchiseId).not.toBeNull();
      expect(lineupProblem({ picks: picks!, pool, slots })).toBeNull();
      expect(total(picks!, pool), franchiseId).toBeGreaterThan(LINEUP_CAP * 0.85);
    }
  });
});
