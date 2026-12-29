/**
 * The championship preview's facts, over both leagues' real 2026 results.
 * The feeds keep growing after Week 16, so every call names its week: the
 * builder only reads what had been played before it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { recordBook } from '../src/utils/league-history/records.mjs';
import { buildChampionshipPreview, commonOpponents, titleGame } from '../src/utils/championship-preview.mjs';
import { correctionFor, buildPost, buildGroupMePromo } from '../scripts/article-types/championship-preview.mjs';
import { findForeignLeagueNamesInPost } from '../src/utils/league-name-guard.mjs';
import { leaguesFor } from '../scripts/lib/league-jobs.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';

const [THELEAGUE, AFL] = Object.values(LEAGUES).filter((l: any) => l.schedulePolicy).map((l: any) => l.slug);
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const inputs = (slug: string, week: number): any => {
  const root = (LEAGUES as any)[slug].dataPath;
  const dir = `${root}/mfl-feeds/2026`;
  return {
    leagueSlug: slug,
    feed: read(`${dir}/playoff-brackets.json`),
    weeklyResults: read(`${dir}/weekly-results.json`),
    weeklyResultsRaw: read(`${dir}/weekly-results-raw.json`),
    ix: recordBook(read(`${root}/derived/league-history.json`)).ix,
    players: new Map(),
    year: 2026,
    week,
  };
};

describe.each([
  [THELEAGUE, '0012', '0002'],
  [AFL, '0012', '0015'],
])('%s 2026 title game', (slug, a, b) => {
  const p: any = buildChampionshipPreview(inputs(slug, 17));

  it('finds the two finalists, and only in the title week', () => {
    expect([p.a.franchiseId, p.b.franchiseId]).toEqual([a, b]);
    expect(titleGame(inputs(slug, 16))).toBeNull();
    expect(titleGame(inputs(slug, 18))).toBeNull();
  });

  it('marks the real season high and low, one score per week', () => {
    for (const t of [p.a, p.b]) {
      const scores = t.review.weeks.map((w: any) => w.score);
      expect(t.review.weeks.map((w: any) => w.week)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
      expect(t.review.high.score).toBe(Math.max(...scores));
      expect(t.review.low.score).toBe(Math.min(...scores));
    }
  });

  it('counts every meeting in the series', () => {
    expect(p.series.meetings).toHaveLength(p.series.aWins + p.series.bWins + p.series.ties);
  });
});

it('calls a title-week game that was not the final a placement game', () => {
  const p: any = buildChampionshipPreview(inputs(AFL, 17));
  expect(p.series.meetings.find((m: any) => m.year === 2023).bracket).toBe('Placement game');
  expect(p.a.titleGames).toEqual([]);
});

it('compares only opponents both teams played, never their own meetings', () => {
  const g = (oppId: string, score: number, opp: number) => ({ oppId, week: 1, score, opp, result: score > opp ? 'W' : 'L' });
  const season = new Map([
    ['A', { games: [g('B', 9, 1), g('C', 10, 5), g('D', 1, 2)] }],
    ['B', { games: [g('A', 1, 9), g('C', 3, 6)] }],
  ]);
  const c: any = commonOpponents(season, 'A', 'B');
  expect(c.rows.map((r: any) => r.franchiseId)).toEqual(['C']);
  expect([c.a.margin, c.b.margin]).toEqual([5, -3]);
});

it('runs for the head-to-head leagues only', () => {
  expect(leaguesFor('article:championship-preview').map((l: any) => l.slug)).toEqual([THELEAGUE, AFL]);
});

describe('the post', () => {
  const preview: any = { a: { franchiseId: '0001' }, b: { franchiseId: '0002' } };
  const draft = { headline: 'h', excerpt: 'e', content: ['<p>x</p>'], history: ['<b>One.</b>'], a: ['Two.'], b: ['Three.'] };
  const enrichment = { preview, names: { '0001': 'Ones', '0002': 'Twos' } };

  it('sends back a draft with a section missing', () => {
    expect(correctionFor(draft)).toBeNull();
    expect(correctionFor({ ...draft, b: [] })).toContain('"b"');
  });

  it('carries the write-ups as plain text, inside the league-name check', () => {
    const post = buildPost({ ...draft, a: ['Best in TheLeague.'] }, enrichment, 'x', { league: AFL });
    expect(post.championship.stories.history).toEqual(['One.']);
    expect(findForeignLeagueNamesInPost(post, AFL)).not.toEqual([]);
  });

  it('ends the chat line with the bare link', () => {
    const post = buildPost(draft, enrichment, 'sf_x', { league: AFL });
    expect(buildGroupMePromo(post, enrichment, { league: AFL })).toMatch(/\/news\/sf_x$/);
  });
});
