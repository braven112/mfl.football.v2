import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  enumerateFinalWeek, playoffScenarios, seedsGivenPicks, scenarioStatus, seedLabel, termText,
} from '../src/utils/playoff-scenarios.mjs';
import { seedSeason, orderAcrossQueues } from '../src/utils/playoff-odds.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';

const fixture = (slug: string) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/playoff-scenarios', `${slug}-2026-w14.json`), 'utf8'));

/** Every outcome's picks, as {game index → winner}. */
const picksOf = (games: Array<{ a: string; b: string }>, o: number) =>
  Object.fromEntries(games.map((g, k) => [k, (o >> k) & 1 ? g.a : g.b]));

const seedsOfMask = (mask: number) => {
  const out: number[] = [];
  for (let s = 0; s < 32; s++) if (mask & (1 << s)) out.push(s);
  return out;
};

describe('playoff scenarios — the written conditions are the enumeration', () => {
  for (const slug of ['afl-fantasy', 'theleague']) {
    it(`${slug}: every outcome's seeds, read back from the minimized terms, match the full table`, () => {
      const { input } = fixture(slug);
      const e = enumerateFinalWeek(input)!;
      const sc = playoffScenarios(input)!;
      expect(e.approx).toBe(false);
      const byId = new Map(sc.teams.map((t: any) => [t.franchiseId, t]));
      for (let o = 0; o < 1 << e.games.length; o++) {
        const picks = picksOf(e.games, o);
        e.teams.forEach((t: any, i: number) => {
          expect(seedsGivenPicks(byId.get(t.id), picks)).toEqual(seedsOfMask(e.table[o * e.n + i]));
        });
      }
    });
  }

  it('answers the question that started it: Get Off My Ditka and Drunk Indians both win', () => {
    const { input, names } = fixture('afl-fantasy');
    const sc = playoffScenarios(input)!;
    const id = (name: string) => Object.keys(names).find((k) => names[k].toLowerCase() === name.toLowerCase())!;
    const ditka = id('Get off my Ditka');
    const indians = id('Drunk Indians');
    const picks: Record<number, string> = {};
    sc.games.forEach((g: any, k: number) => {
      if (g.a === ditka || g.b === ditka) picks[k] = ditka;
      if (g.a === indians || g.b === indians) picks[k] = indians;
    });
    const team = (fid: string) => sc.teams.find((t: any) => t.franchiseId === fid);
    // Same division, both 10-7: head-to-head inside the division decides it, no points needed.
    expect(seedsGivenPicks(team(ditka), picks)).toEqual([4]);
    expect(seedsGivenPicks(team(indians), picks)).toEqual([0]);
  });

  it('names a game that changes nobody as having no effect', () => {
    const { input } = fixture('afl-fantasy');
    const sc = playoffScenarios(input)!;
    expect(sc.games.some((g: any) => g.affects.length === 0)).toBe(true);
    expect(sc.games.some((g: any) => g.affects.length > 0)).toBe(true);
  });

  it('only runs in the final week', () => {
    const { input } = fixture('afl-fantasy');
    const twoWeeks = { ...input, remaining: [...input.remaining, { ...input.remaining[0], week: input.remaining[0].week + 1 }] };
    expect(playoffScenarios(twoWeeks)).toBeNull();
    expect(playoffScenarios({ ...input, remaining: [] })).toBeNull();
  });

  it("TheLeague's play-in seeds (8 and 9) are scenarios too, and never count as in the field", () => {
    const { input } = fixture('theleague');
    const sc = playoffScenarios(input)!;
    const meta = sc.groups[''];
    expect(meta).toEqual({ field: 7, byes: 1, playIn: 2 });
    const seeds = new Set(sc.teams.flatMap((t: any) => t.results.flatMap((r: any) => r.seeds)));
    expect(Math.max(...seeds)).toBe(9);
    const playInOnly = sc.teams.find((t: any) => t.results.every((r: any) => r.seeds.every((s: number) => s >= 8)));
    if (playInOnly) expect(scenarioStatus(playInOnly, meta)).toBe('play-in');
  });
});

describe('cross-division seeding follows the constitution', () => {
  it("the Wild Card chain skips head-to-head: a cross-division tie goes to conference record", () => {
    // Two divisions of two, one wild card. A (div 1) and C (div 2) tie for it;
    // A beat C head to head, but C has the better conference record.
    const team = (id: string, division: string, wins: number) => ({ id, division, conference: '00', wins, losses: 10 - wins, ties: 0, pf: 1000, vp: 0, ix: 0 });
    const teams = [team('B', '1', 9), team('A', '1', 6), team('D', '2', 9), team('C', '2', 6)].map((t, ix) => ({ ...t, ix }));
    const n = teams.length;
    const st: any = {
      n,
      pa: new Float64Array(n), divW: new Float64Array(n), divG: new Float64Array(n),
      confW: Float64Array.from([5, 2, 5, 4]), confG: Float64Array.from([8, 8, 8, 8]),
      apW: new Float64Array(n), apG: new Float64Array(n),
      h2hW: new Float32Array(n * n), h2hG: new Float32Array(n * n),
    };
    st.h2hW[1 * n + 3] = 1; st.h2hG[1 * n + 3] = 1; st.h2hG[3 * n + 1] = 1; // A beat C
    const base = { groupBy: 'conference', divisionPlaces: 1, wildCards: 1, byes: 0, tiebreakers: ['PCT', 'H2H', 'DIVPCT', 'CONFPCT', 'PTS'] };
    const mfl = seedSeason(teams, base, st);
    expect(mfl.get('A')?.seed).toBe(3); // MFL's one chain: head-to-head
    const constitution = seedSeason(teams, { ...base, crossDivisionChain: ['PCT', 'CONFPCT', 'PTS'] }, st);
    expect(constitution.get('C')?.seed).toBe(3);
    expect(constitution.has('A')).toBe(false);
  });

  it('ties are broken within divisions first: only each division\'s best remaining team is compared', () => {
    const rankByName = (m: any[]) => m.slice().sort((a, b) => (a.id < b.id ? -1 : 1));
    const order = orderAcrossQueues([[{ id: 'b' }, { id: 'a' }], [{ id: 'c' }]], [], rankByName);
    // 'a' sorts first but sits behind 'b' in its own division.
    expect(order.map((t: any) => t.id)).toEqual(['b', 'a', 'c']);
  });

  it('both full leagues declare their constitution Wild Card chain', () => {
    expect(LEAGUES.theleague.playoffOdds.crossDivisionChain?.[1]).toBe('ALL_PLAY_PCT');
    expect(LEAGUES['afl-fantasy'].playoffOdds.crossDivisionChain).not.toContain('H2H');
    expect(LEAGUES['afl-fantasy'].playoffOdds.crossDivisionChain?.[1]).toBe('CONFPCT');
  });
});

describe('scenario wording', () => {
  const games = [{ a: '1', b: '2' }, { a: '3', b: '4' }];
  const nameOf = (id: string) => ({ 1: 'Ditka', 2: 'Fullybaked', 3: 'Indians', 4: 'Dangsters' } as any)[id];
  it('puts the team\'s own result first, then what it needs elsewhere', () => {
    expect(termText([[0, '1'], [1, '4']], '1', games, nameOf)).toBe('with a win, if Dangsters beats Indians');
    expect(termText([[1, '3']], '1', games, nameOf)).toBe('if Indians beats Dangsters');
    expect(termText([[0, '2']], '1', games, nameOf)).toBe('with a loss');
    expect(termText([], '1', games, nameOf)).toBe('no matter what');
  });
  it('labels seeds, the bye, the play-in and a points tiebreak', () => {
    const meta = { field: 7, byes: 1, playIn: 2 };
    expect(seedLabel([1], meta)).toBe('#1 seed (bye)');
    expect(seedLabel([8], meta)).toBe('play-in (#8)');
    expect(seedLabel([0], meta)).toBe('out');
    expect(seedLabel([2, 3], meta)).toBe('#2 seed or #3 seed (points decide)');
    expect(seedLabel([0, 4], meta)).toBe('#4 seed or out (points decide)');
  });
});
