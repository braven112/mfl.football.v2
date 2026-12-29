import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildTeamStories, findProblems, unsupportedNumbers, scoreClaimErrors } from '../scripts/lib/pecking-order-stories.mjs';
import { recapProblems, restoreNameArticle } from '../scripts/lib/pecking-order-ai.mjs';
import { buildPairings } from '../scripts/lib/pecking-order-math.mjs';
import { generatePeckingOrder } from '../scripts/generate-pecking-order.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';

/**
 * Brandon, 2026-12-29: every recap is unique and about its team. Run against
 * the 2025 season, which is complete.
 */
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const L = LEAGUES as Record<string, any>;

async function storiesFor(slug: string, week: number) {
  const dir = `${L[slug].dataPath}/mfl-feeds/2025`;
  const { issue, teams } = (await generatePeckingOrder({ league: L[slug], year: 2025, week })) as any;
  const rawWeekly = read(`${dir}/weekly-results-raw.json`);
  const weeklyResults = read(`${dir}/weekly-results.json`);
  return {
    issue,
    teams,
    stories: buildTeamStories({
      rankings: issue.rankings, teams, pairings: buildPairings(read(`${dir}/schedule.json`), rawWeekly) as any,
      weeklyResults, rawWeekly, players: read(`${dir}/players.json`).players.player,
      feed: read(`${dir}/playoff-brackets.json`), playoffs: issue.playoffs, previous: null, leagueSlug: slug, week,
    }) as Map<string, any>,
  };
}

describe('team stories', () => {
  it.each([['afl-fantasy'], ['theleague']])('%s: no angle covers more than its share', async (slug) => {
    for (const week of [15, 16]) {
      const { stories, issue } = await storiesFor(slug, week);
      expect(stories.size).toBe(issue.rankings.length);
      const counts = new Map<string, number>();
      for (const s of stories.values()) counts.set(s.angle, (counts.get(s.angle) ?? 0) + 1);
      expect(Math.max(...counts.values())).toBeLessThanOrEqual(Math.max(2, Math.ceil(stories.size / 8)));
    }
  });

  it('dates a title run to the week it ended, and only for a team that had one', async () => {
    const { stories, issue } = await storiesFor('afl-fantasy', 16);
    const ended = [...stories.values()].flatMap((s) => s.facts).filter((f: string) => f.includes('That game ended their title run'));
    // Eight started, two are left.
    expect(ended).toHaveLength(6);
    for (const fid of issue.playoffs.teams) expect(stories.get(fid)!.facts).toContainEqual(expect.stringContaining('the winner is the champion'));
  });
});

describe('the repeat check', () => {
  const names = ['Alpha Dogs', 'Beta Cats'];
  it('names the second recap that shares four words, whatever the team and the number', () => {
    const p = findProblems(new Map([
      ['1', 'Alpha Dogs fall to 9th and are done for the year.'],
      ['2', 'Beta Cats fall to 12th and are done for the year.'],
    ]), { names });
    expect([...p.keys()]).toEqual(['2']);
  });
  it('compares with last week and refuses the status line', () => {
    const p = findProblems(new Map([['1', 'Alpha Dogs left the win sitting on the bench.'], ['2', 'Beta Cats are out of the title hunt.']]), {
      names, previous: new Map([['1', 'Again the win sitting on the bench for Alpha Dogs.']]),
    });
    expect(p.get('1')![0]).toMatch(/last week/);
    expect(p.get('2')![0]).toMatch(/heading/);
  });
  it('passes two recaps that say different things', () => {
    expect(findProblems(new Map([['1', 'Alpha Dogs blew it late.'], ['2', 'A quiet, tidy win for Beta Cats.']]), { names }).size).toBe(0);
  });
  it('stops a running joke and a box score', () => {
    const joke = ['Check the lineup page.', 'Somebody open that lineup page!', 'The lineup page exists.'];
    expect([...findProblems(new Map(joke.map((t, i) => [String(i), t])), { names }).keys()]).toEqual(['2']);
    expect(findProblems(new Map([['1', 'Won 120 to 90 with 27 and 25 from two backs.']]), { names }).get('1')![0]).toMatch(/box score/);
  });
  it('accepts a rounded number and refuses an invented one', () => {
    expect(unsupportedNumbers('Won 150 to 112, by 41.', '150.24 to 112.03 (margin 41.57)')).toEqual([]);
    expect(unsupportedNumbers('Scored 163.', '150.24')).toEqual(['163']);
  });
});

describe('the finished column', () => {
  const teams = new Map([['0001', { name: 'A Bruin Pegs Me', nameMedium: 'Bruin Pegs Me' }]]) as any;
  it('restores the article in a name without doubling it', () => {
    expect(restoreNameArticle('Bruin Pegs Me lost. A Bruin Pegs Me cried.', teams)).toBe('A Bruin Pegs Me lost. A Bruin Pegs Me cried.');
  });
  it('sends back a missing recap and a number the team never had', () => {
    const rows = [{ franchiseId: '0001', rank: 3, metrics: {}, factsForBlurb: {} }];
    const stories = new Map([['0001', { facts: ['This week: beat X, 120.00 to 90.00.'] }]]);
    expect(recapProblems({ blurbs: {}, rows, teams, stories } as any).get('0001')).toContain('empty');
    expect(recapProblems({ blurbs: { '0001': 'A Bruin Pegs Me put up 120.' }, rows, teams, stories } as any).size).toBe(0);
    expect(recapProblems({ blurbs: { '0001': 'A Bruin Pegs Me put up 177.' }, rows, teams, stories } as any).size).toBe(1);
  });
});

describe('the plain recap', () => {
  it('never prints a win and a loss as the same score', async () => {
    const { stories } = await storiesFor('afl-fantasy', 16);
    for (const s of stories.values()) {
      const m = s.plain?.match(/^(beat|lost to) .*?, ([\d.]+) to ([\d.]+)\./);
      if (m) expect(m[2]).not.toBe(m[3]);
    }
  });
  it('covers both games of a doubleheader', async () => {
    const { stories } = await storiesFor('afl-fantasy', 13);
    expect([...stories.values()].some((s) => /, and (?:beat|lost to) /.test(s.plain))).toBe(true);
  });
});

describe('score claims (from the first live Archie\'s column)', () => {
  // Phantoms, Weeks 12 to 16.
  const facts = { totals: [224.72, 155.7, 168.44, 138.32, 123.78], week: 16, move: 0 };
  it.each([
    'Phantoms have now fallen three weeks running.',
    'Phantoms have been sliding since Week 12.',
    'This week completes a five-game downward drift.',
    'Phantoms had the second-best score in the league the last two weeks.',
    'Phantoms climbed out of the cellar.',
    'It was their best score in five weeks.',
  ])('refuses %s', (t) => expect(scoreClaimErrors(t, facts)).toHaveLength(1));
  it.each([
    'Phantoms have fallen two weeks in a row.',
    'Phantoms have been sliding since Week 14.',
    'It was their worst score in five weeks.',
    'It was their fifth-best score in five weeks.',
    'They dropped to ninth after climbing three straight weeks.',
    'They scored 224.72 in Week 12. They have been sliding since Week 14.',
    'Phantoms fell to 123.78 after a week that looked fine.',
  ])('passes %s', (t) => expect(scoreClaimErrors(t, facts)).toEqual([]));
});

describe('streaks count playoff games', () => {
  it('a team knocked out last week is not on a winning streak', async () => {
    // MFL's own strk stops at the end of the regular season.
    const { issue, stories } = await storiesFor('afl-fantasy', 16);
    const out = issue.rankings.filter((r: any) => stories.get(r.franchiseId)!.facts.some((f: string) => /Week 16:.*That game ended/.test(f)));
    expect(out).toHaveLength(2);
    for (const r of out) expect(r.blurb).not.toMatch(/winning streak/);
  });
});
