/**
 * The championship preview's facts, over both leagues' real 2026 results.
 * The feeds keep growing after Week 16, so every call names its week: the
 * builder only reads what had been played before it.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { recordBook } from '../src/utils/league-history/records.mjs';
import { buildChampionshipPreview, hurdle, splitOpponent, titleGame } from '../src/utils/championship-preview.mjs';
import { correctionFor, dropWrong, buildPost, buildGroupMePromo } from '../scripts/article-types/championship-preview.mjs';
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
  [THELEAGUE, '0012', '0002', ['0001', '0016', '0006']],
  [AFL, '0012', '0015', ['0002', '0022', undefined]],
])('%s 2026 title game', (slug, a, b, mattered) => {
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

  it('names the team each finalist lost to and then knocked out, and the one that split them', () => {
    const { a: pa, b: pb, split } = p.opponents;
    expect([pa.franchiseId, pb.franchiseId, split?.franchiseId]).toEqual(mattered);
    for (const h of [pa, pb]) {
      expect(h.kind).toBe('avenged');
      expect(h.games.at(-1)).toMatchObject({ result: 'W' });
      expect(h.games.at(-1).round).toBeTruthy();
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

it('says which round an earlier playoff meeting was, so nobody reads it as the title game', () => {
  const feedOf = (y: number) => read(`${(LEAGUES as any)[THELEAGUE].dataPath}/mfl-feeds/${y}/playoff-brackets.json`);
  const p: any = buildChampionshipPreview({ ...inputs(THELEAGUE, 17), feedOf });
  expect(p.series.meetings.find((m: any) => m.year === 2025 && m.playoff)).toMatchObject({ round: 1, rounds: 3 });
});

const game = (oppId: string, week: number, score: number, opp: number) => ({ oppId, week, score, opp, result: score > opp ? 'W' : 'L' });

it('falls back to the closest playoff win when no playoff opponent had beaten them', () => {
  const road = [
    { week: 15, franchiseId: 'X', score: 90, opp: 60, bracket: 'Cup', stage: 'semifinal' },
    { week: 16, franchiseId: 'Y', score: 80, opp: 79, bracket: 'Cup', stage: 'final' },
  ];
  const h: any = hurdle([game('X', 15, 90, 60), game('Y', 16, 80, 79)], road);
  expect(h).toMatchObject({ franchiseId: 'Y', kind: 'survived', games: [{ round: 'Cup' }] });
  expect(hurdle([], [])).toBeNull();
});

it('splits only on a team one beat every time and the other never did', () => {
  const season = new Map<string, any>([
    ['A', { games: [game('C', 1, 9, 1), game('D', 2, 9, 1), game('D', 3, 1, 9), game('B', 4, 9, 1)] }],
    ['B', { games: [game('C', 1, 3, 6), game('D', 2, 3, 6), game('A', 4, 1, 9)] }],
    ['C', { games: [] }],
    ['D', { games: [] }],
  ]);
  expect(splitOpponent(season, 'A', 'B')).toMatchObject({ franchiseId: 'C', a: { margin: 8 }, b: { margin: -3 } });
  expect(splitOpponent(season, 'A', 'B', ['C'])).toBeNull();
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

describe('the draft against its fact sheet', () => {
  // The first real draft, 2026-12-30: right scores, season told backwards.
  const factSheet = 'Week 17\nWeek 3 lost 104.96-114.64\nWeek 2 146.37\nSEASON LOW: 82.18 in Week 13\nWeeks 3-9\n16-4 this season';
  const good = { headline: 'h', excerpt: 'e', content: ['<p>x</p>'], history: ['Won 16-4.'], a: ['Hit 146.37 in Week 2, then won from Week 3 to Week 9.', 'Fell to 82.18 in Week 13.'], b: ['Two.'] };
  const enrichment = { preview: { a: { franchiseId: '1' }, b: { franchiseId: '2' } }, names: { 1: 'Ones', 2: 'Twos' } };

  it('passes a season told in week order from printed facts', () => {
    expect(correctionFor(good, { factSheet })).toBeNull();
    expect(correctionFor({ ...good, a: ['146.37 in Week 2 opened it.', 'Low of 82.18 in Week 13.'] }, { factSheet })).toBeNull();
    // A streak that contains the week just told is not a step back.
    expect(correctionFor({ ...good, b: ['Lost in Week 3, inside a run from Weeks 2-9.'] }, { factSheet })).toBeNull();
  });

  it('sends back a recovery that came before the low', () => {
    const wrong = { ...good, a: ['Fell to 82.18 in Week 13.', 'Bounced back with a streak from Week 3 to Week 9.'] };
    expect(correctionFor(wrong, { factSheet })).toContain('week order');
  });

  it('sends back a score, record, week or day the sheet does not print', () => {
    for (const bad of ['Won by 16.17.', 'Went 12-8.', 'Lost in Week 7 of 20, then Week 14.', 'Kickoff is Saturday.']) {
      expect(correctionFor({ ...good, history: [bad] }, { factSheet }), bad).not.toBeNull();
    }
  });

  it('cuts what is still wrong after the last rewrite', () => {
    const wrong = { ...good, headline: 'See you Saturday', content: ['<p>9.99</p>'], a: ['Low in Week 13.', 'Then Weeks 3-9.'] };
    dropWrong(wrong, { factSheet, enrichment });
    expect(wrong).toMatchObject({ headline: 'Ones vs Twos for the title', content: ['<p>Ones vs Twos for the title.</p>'], a: ['Low in Week 13.'] });
  });
});
