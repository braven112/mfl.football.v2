import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { bracketTitlePicture, peckingOrderPlayoffs, rankPlayoffTeamsFirst } from '../src/utils/pecking-order-playoffs.mjs';
import { generatePeckingOrder, buildGroupMeAnnouncement, championAlreadyNamed } from '../scripts/generate-pecking-order.mjs';
import { buildFactSheet, claimsLiveTitleHunt } from '../scripts/lib/pecking-order-ai.mjs';
import { getCompletedWeek } from '../scripts/article-utils/week-resolver.mjs';
import { correctRankClaims } from '../src/utils/pecking-order-claims.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';
import { leagueNavAllows } from '../src/utils/nav-utils';
import { leaguesFor } from '../scripts/lib/league-jobs.mjs';

/**
 * Brandon, 2026-12-22: from the issue before the playoffs, teams still playing
 * for the title rank first; the group shrinks as they lose; the champion ends
 * #1; everyone else follows by the normal formula. Checked against the 2025
 * season, which is complete in both bracket leagues.
 */
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const L = LEAGUES as Record<string, any>;
const feedOf = (slug: string, year: number) => ({
  feed: read(`${L[slug].dataPath}/mfl-feeds/${year}/playoff-brackets.json`),
  weeklyResults: read(`${L[slug].dataPath}/mfl-feeds/${year}/weekly-results.json`),
});
const order = (issue: any) => issue.rankings.map((r: any) => r.franchiseId);
const issueFor = async (slug: string, year: number, week: number) => (await generatePeckingOrder({ league: L[slug], year, week })).issue as any;

/** Best composite first: the normal formula, whatever the groups did. */
const byFormula = (rows: any[]) => rows.every((r, i) => i === 0 || rows[i - 1].metrics.composite >= r.metrics.composite);

describe('bracket leagues, a whole postseason', () => {
  it.each([
    ['afl-fantasy', { 14: 8, 15: 4, 16: 2, 17: 1 }, '0015'],
    ['theleague', { 14: 7, 15: 4, 16: 2, 17: 1 }, '0010'],
  ] as const)('%s shrinks to its champion', async (slug, sizes, champion) => {
    let last: string[] | null = null;
    for (const [week, size] of Object.entries(sizes)) {
      const issue = await issueFor(slug, 2025, Number(week));
      const top = order(issue).slice(0, size);
      expect([...top].sort()).toEqual([...issue.playoffs.teams].sort());
      expect(issue.playoffs.teams).toHaveLength(size);
      if (last) for (const id of top) expect(last).toContain(id);
      last = top;
      expect(byFormula(issue.rankings.slice(size))).toBe(true);
      expect(byFormula(issue.rankings.slice(issue.playoffs.byes.length, size))).toBe(true);
      expect(issue.rankings.map((r: any) => r.rank)).toEqual(issue.rankings.map((_: any, i: number) => i + 1));
    }
    const final = await issueFor(slug, 2025, 17);
    expect(order(final)[0]).toBe(champion);
    expect(final.playoffs).toMatchObject({ stage: 'final', champion });
    // The AFL's last issue is its own finale; the order underneath still crowns the champion.
    expect(final.headline).toMatch(final.finale ? /Premier League/ : /champions/);
  });

  it('leaves the regular season alone', async () => {
    const issue = await issueFor('afl-fantasy', 2026, 13);
    expect(issue.playoffs).toBeUndefined();
    expect(byFormula(issue.rankings)).toBe(true);
  });

  it('puts the team with the first-round bye on top to start, and only to start', async () => {
    expect((await issueFor('theleague', 2025, 14)).playoffs.byes).toEqual(['0009']);
    expect(order(await issueFor('theleague', 2025, 14))[0]).toBe('0009');
    expect((await issueFor('theleague', 2025, 15)).playoffs.byes).toEqual([]);
  });

  it('several byes lead in seed order', () => {
    const rows = ['a', 'b', 'c', 'd'].map((fid, i) => ({ fid, rank: i + 1 }));
    const playoffs: any = { teams: ['b', 'c', 'd'], byes: ['d', 'c'], ordered: false };
    expect(rankPlayoffTeamsFirst(rows, playoffs).map((r) => r.fid)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('never counts the NIT or the Toilet Bowl as alive', () => {
    for (const slug of ['afl-fantasy', 'theleague']) {
      const args = { leagueSlug: slug, week: 14, ...feedOf(slug, 2026) };
      expect(bracketTitlePicture(args)!.field).toHaveLength(slug === 'theleague' ? 7 : 8);
    }
  });

  it('reads a missing bracket score from the weekly results', () => {
    const { feed, weeklyResults } = feedOf('theleague', 2026);
    const blank = structuredClone(feed);
    for (const g of blank.brackets['1'].playoffBracket.playoffRound[0].playoffGame) g.home.points = g.away.points = '';
    const alive = (f: any) => bracketTitlePicture({ leagueSlug: 'theleague', feed: f, weeklyResults, week: 15 })!.alive.sort();
    expect(alive(blank)).toEqual(alive(feed));
    expect(alive(feed)).toEqual(['0002', '0012', '0013', '0016']);
  });

  it('uses the seeded field when MFL has not put teams in the bracket', () => {
    const { feed, weeklyResults } = feedOf('theleague', 2026);
    const empty = JSON.parse(JSON.stringify(feed), (k, v) => (k === 'franchise_id' ? undefined : v));
    const base = { league: L.theleague, feed: empty, weeklyResults, week: 14 };
    expect(peckingOrderPlayoffs(base)).toBeNull();
    expect(peckingOrderPlayoffs({ ...base, seeded: { field: ['0016', '0013'], byes: ['0016'] } })).toMatchObject({ stage: 'field', teams: ['0016', '0013'], byes: ['0016'] });
  });
});

describe("Archie's: combined points, nobody eliminated", () => {
  it('ranks the 30 playoff teams first by playoff points, and writes up all 30', async () => {
    const issue = await issueFor('archies', 2026, 15);
    const { teams, points } = issue.playoffs;
    expect(teams).toHaveLength(30);
    expect(order(issue).slice(0, 30)).toEqual(teams);
    const totals = teams.map((id: string) => points[id]);
    expect(totals).toEqual([...totals].sort((a: number, b: number) => b - a));
    expect(issue.topN).toBe(30);
    expect(byFormula(issue.rankings.slice(30))).toBe(true);
  });

  it('ignores the filler head-to-head games after Week 14', async () => {
    const issue = await issueFor('archies', 2026, 15);
    for (const row of issue.standings.divisions.flatMap((d: any) => d.teams)) expect(row.wins + row.losses + row.ties).toBe(28);
    expect(issue.awards).toMatchObject({ heaterOfWeek: null, coolerOfWeek: null, matchupOfWeek: null });
    for (const r of issue.rankings.slice(0, 30)) expect(r.blurb).not.toMatch(/streak|over their last/);
  });

  it('crowns the highest total after the last playoff week', () => {
    const { weeklyResults } = { weeklyResults: read('data/archies/mfl-feeds/2026/weekly-results.json') };
    const week15 = weeklyResults.weeks.find((w: any) => w.week === 15).scores;
    const done = { weeks: [15, 16, 17].map((week) => ({ week, scores: week15 })) };
    const p = peckingOrderPlayoffs({ league: L.archies, weeklyResults: done, week: 17, frozenField: read('src/data/playoff-fields/archies-2026.json') })!;
    expect(p).toMatchObject({ stage: 'final', champion: p.teams[0] });
  });

  it('is published and in the menu', () => {
    expect(leaguesFor('pecking-order').map((l: any) => l.slug)).toContain('archies');
    expect(leagueNavAllows(L.archies, '/pecking-order')).toBe(true);
  });

  it('a week with a BYE filler side still counts as complete', () => {
    const scores = { '0001': 100, '0002': 90, BYE: 0 };
    expect(getCompletedWeek({ weeks: [{ week: 15, scores }] }, 2)).toBe(15);
    expect(getCompletedWeek({ weeks: [{ week: 15, scores: { ...scores, '0002': 0 } }] }, 2)).toBe(0);
  });
});

describe('the writer', () => {
  it('gets each team\'s playoff status, and only in the playoffs', async () => {
    const { issue, teams } = await generatePeckingOrder({ league: L['afl-fantasy'], year: 2026, week: 15 });
    const sheet = buildFactSheet({ issue, teams });
    expect(sheet.match(/playoff status: in the title hunt/g)).toHaveLength(4);
    expect(sheet.match(/playoff status: out of the title hunt/g)).toHaveLength(20);
    const { playoffs, ...regular } = issue as any;
    expect(buildFactSheet({ issue: regular, teams })).not.toMatch(/playoff/i);
  });

  it('may not keep an eliminated team in the hunt', () => {
    const playoffs = { teams: ['0001'], champion: null };
    expect(claimsLiveTitleHunt('a 54.7% mark keeps them in the playoff hunt.', playoffs, '0002')).toBe(true);
    expect(claimsLiveTitleHunt('They are no longer in the title hunt.', playoffs, '0002')).toBe(false);
    expect(claimsLiveTitleHunt('They are out of the title hunt.', playoffs, '0002')).toBe(false);
    expect(claimsLiveTitleHunt('They are still alive.', playoffs, '0001')).toBe(false);
  });

  it('leaves a claim about playoff points alone: it is not a three-week average', () => {
    const issue = read('data/archies/pecking-order/2026-15.json');
    const top = issue.rankings[0].franchiseId;
    const line = `They lead the league with ${issue.playoffs.points[top].toFixed(2)} combined playoff points.`;
    expect(correctRankClaims(line, top, issue.rankings)).toBe(line);
  });

  it('names the champion once: a scored week after the final writes no second issue', async () => {
    const files = (named: number) => async (p: string) =>
      p.endsWith('2025-17.json') ? { playoffs: { champion: named === 17 ? '0015' : null } } : null;
    expect(await championAlreadyNamed(L['afl-fantasy'], 2025, 18, files(17))).toBe(true);
    expect(await championAlreadyNamed(L['afl-fantasy'], 2025, 17, files(17))).toBe(false);
    expect(await championAlreadyNamed(L['afl-fantasy'], 2025, 18, files(0))).toBe(false);
  });

  it('announces the champion', async () => {
    const { issue, teams } = await generatePeckingOrder({ league: L.theleague, year: 2025, week: 17 });
    expect(buildGroupMeAnnouncement(issue, teams, L.theleague)).toContain('won it all');
  });
});
