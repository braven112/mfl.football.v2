/**
 * AFL playoff seeding across divisions follows the constitution's Wild Card
 * chain (conference record, Power Rank, points, All-Play, VP, points
 * allowed), not MFL's single standingsSort list, which puts head-to-head and
 * division record first for every tie (Brandon, 2026-12-07).
 * See getConferenceStandings / orderAcrossDivisions in src/utils/standings.ts.
 *
 * The teeth: the real first-round games. Seeds 1v4 and 2v3 within each
 * conference are on the schedule, so a seeding is right when both of its
 * pairings were actually played.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { getConferenceStandings } from '../src/utils/standings';
import { extractSeasonStructure, applySeasonStructure } from '../src/utils/afl-structure';
import aflConfig from '../data/afl-fantasy/afl.config.json';

const FEEDS = path.join(process.cwd(), 'data', 'afl-fantasy', 'mfl-feeds');
const toArr = <T,>(x: T | T[] | undefined): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
const read = (year: number, file: string) => {
  const p = path.join(FEEDS, String(year), file);
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null;
};

function seedsFor(year: number) {
  const league = read(year, 'league.json');
  const rows = toArr<any>(read(year, 'standings.json')?.leagueStandings?.franchise);
  const config = applySeasonStructure(aflConfig as any, extractSeasonStructure(league));
  const out: Record<string, string[]> = {};
  for (const code of ['00', '01']) {
    out[code] = getConferenceStandings(rows, config as any, code, { preserveFeedOrder: true })
      .allTeams.slice(0, 4)
      .map((t) => t.id);
  }
  return { league, out };
}

function firstRoundPairs(year: number, league: any): Set<string> {
  const week = Number(league.league.lastRegularSeasonWeek) + 1;
  const sched = toArr<any>(read(year, 'schedule.json')?.schedule?.weeklySchedule);
  const games = toArr<any>(sched.find((w) => Number(w.week) === week)?.matchup);
  return new Set(games.map((m) => toArr<any>(m.franchise).map((f) => f.id).sort().join('-')));
}

const pair = (a: string, b: string) => [a, b].sort().join('-');

describe('AFL cross-division seeding (Wild Card chain)', () => {
  // Every season where the Wild Card chain and MFL's raw order disagree on a
  // pairing; in each, the games followed the Wild Card chain.
  const CASES: Array<[number, string]> = [
    [2013, '01'],
    [2020, '00'],
    [2020, '01'],
    [2023, '01'],
    [2024, '00'],
  ];

  it.each(CASES)('%i conference %s seeds match the real first-round games', (year, code) => {
    const { league, out } = seedsFor(year);
    const [s1, s2, s3, s4] = out[code];
    const pairs = firstRoundPairs(year, league);
    expect(pairs.has(pair(s1, s4)), `${year} ${code}: 1v4`).toBe(true);
    expect(pairs.has(pair(s2, s3)), `${year} ${code}: 2v3`).toBe(true);
  });

  it('2026: Smokane FC (12-3 in the AL) is the 1 seed over Harambe (11-4), whom MFL lists first on head-to-head', () => {
    const { out } = seedsFor(2026);
    // Frozen to the committed feed as of Week 13; skip once the season moves on.
    const rows = toArr<any>(read(2026, 'standings.json')?.leagueStandings?.franchise);
    const smokane = rows.find((r) => r.id === '0001');
    const harambe = rows.find((r) => r.id === '0008');
    if (smokane?.h2hwlt !== '12-4-0' || harambe?.h2hwlt !== '12-4-0') return;
    expect(out['00'].slice(0, 2)).toEqual(['0001', '0008']);
  });

  it('keeps MFL\'s order inside a division (the division chain, head-to-head first)', () => {
    // 2026 AL wild cards: Ditka and Drunk Indians, both 9-7 in the North;
    // Ditka swept the series, and MFL lists Ditka first.
    const { out } = seedsFor(2026);
    const rows = toArr<any>(read(2026, 'standings.json')?.leagueStandings?.franchise);
    if (rows.find((r) => r.id === '0004')?.h2hwlt !== '9-7-0') return;
    expect(out['00'][3]).toBe('0004');
  });
});
