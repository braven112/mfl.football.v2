import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { teamHistories, teamHistoryLine } from '../src/utils/league-history/team-history.mjs';
import { buildFactSheet } from '../scripts/article-editions/combined-playoff-wrap.mjs';

/** A tiny dataset: one owner moves franchise slots between seasons. */
const ds = {
  firstSeason: 2024,
  lastSeason: 2025,
  owners: {},
  seasons: [
    { y: 2024, done: 0, pw: null, teams: {
      '0001': { n: 'Kings', h: 'own:a', r: 'C' },
      '0002': { n: 'Jets', h: 'own:b', r: 'M' },
    } },
    { y: 2025, done: 0, pw: null, teams: {
      // Owner a now runs slot 0002 (renumbered), owner c is new in 0001.
      '0002': { n: 'Kings', h: 'own:a', r: 'M' },
      '0001': { n: 'Pumas', h: 'own:c', r: 'M' },
    } },
  ],
  games: [
    // [year, week, winner, wScore, loser, lScore, isPlayoff]
    [2024, 1, '0001', 150, '0002', 100, 0],
    [2024, 2, '0002', 120, '0001', 110, 0],
    // Week 15 is filler: neither its "win" nor its points count.
    [2024, 15, '0001', 300, '0002', 90, 0],
    [2025, 1, '0002', 140, '0001', 130, 0],
  ],
};

describe('team history for columns', () => {
  it('follows the owner across renumbered slots and skips filler-week wins', () => {
    const h = teamHistories(ds, { lastWeek: 14 });
    const kings = h.teams.get('0002')!; // 2025's slot for owner a
    expect(kings.holding).toBe('own:a');
    expect(kings.since).toBe(2024);
    expect(kings.seasons).toBe(2);
    expect(kings.record).toEqual({ wins: 2, losses: 1, ties: 0 });
    expect(kings.titles).toEqual([2024]);
    expect(kings.bestWeek).toEqual({ points: 150, year: 2024, week: 1 });
    expect(kings.holdsLeagueRecord).toBe(true);
    expect(h.leagueRecordWeek).toMatchObject({ points: 150, name: 'Kings' });
    expect(h.titlesOnRecord).toBe(true);
    const pumas = h.teams.get('0001')!;
    expect(pumas.seasons).toBe(1);
    expect(pumas.pastSeasons).toEqual([]);
  });

  it('counts every week when no last week is given', () => {
    const kings = teamHistories(ds).teams.get('0002')!;
    expect(kings.record).toEqual({ wins: 3, losses: 1, ties: 0 });
    expect(kings.bestWeek).toEqual({ points: 300, year: 2024, week: 15 });
  });

  it('writes one line a column can quote', () => {
    const h = teamHistories(ds, { lastWeek: 14 });
    const line = teamHistoryLine(h.teams.get('0002'), { currentYear: 2025, realThroughWeek: 14 })!;
    expect(line).toMatch(/In the league since 2024 \(2nd season\)/);
    expect(line).toMatch(/all-time record 2-1 \(regular season, Weeks 1-14/);
    expect(line).toMatch(/league champion 2024/);
    // Playoff weeks are not counted here, so the line may not claim "ever" for them.
    expect(line).toMatch(/best regular-season week ever 150\.00 \(Week 1, 2024\), the league's regular-season record/);
    expect(teamHistoryLine(h.teams.get('0002'), { currentYear: 2025 })).toMatch(/best week ever 150\.00 \(Week 1, 2024\), the league's record/);
    expect(teamHistoryLine(h.teams.get('0001'), { currentYear: 2025 })).toMatch(/^First season in the league \(2025\)/);
    expect(teamHistoryLine(undefined, { currentYear: 2025 })).toBeNull();
  });

  it("puts each contender's history in Archie's playoff column", async () => {
    const root = process.cwd();
    const results = JSON.parse(readFileSync(path.join(root, 'data/archies/mfl-feeds/2026/weekly-results.json'), 'utf8'));
    const ids = Object.keys(results.weeks.find((w: any) => Number(w.week) === 14).scores);
    const weeks = results.weeks.map((w: any) => (Number(w.week) === 15 ? { ...w, scores: Object.fromEntries(ids.map((id, i) => [id, 100 + (i % 40)])) } : w));
    const sheet = await buildFactSheet({ 'weekly-results': { weeks }, players: {}, league: {} }, 15, 2026, root, { league: 'archies' });
    const text = sheet!.factSheet;
    expect(text).toMatch(/LEAGUE HISTORY: records go back to 2021/);
    // No champions entered yet: the column must not call anyone title-less.
    expect(text).toMatch(/Past champions are not on record yet/);
    expect(text.match(/^ {2}History: /gm)?.length).toBeGreaterThanOrEqual(6);
  });
});
