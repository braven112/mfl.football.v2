/**
 * The AFL season finale (Brandon, 2026-12-29): the last Pecking Order becomes
 * the Premier League / D-League recap, and Week 18 columns are off unless a
 * league lists them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildCompetitionFinale, finaleFacts, finaleProblems, lastPlaceNames, mergeFinaleCopy, plainFinale, unsupportedNumbers, unsupportedSpans,
} from '../scripts/lib/afl-competition-finale.mjs';
import { splitPrizes } from '../src/utils/prize-split.mjs';
import { buildGroupMeAnnouncement, seasonFinaleWeek } from '../scripts/generate-pecking-order.mjs';
import { getLeagueBySlug } from '../src/config/leagues';
import aflConfig from '../data/afl-fantasy/afl.config.json';
import { ALL_LEAGUES } from '../src/config/leagues-data.mjs';
import { schefterArticleDispatches, week18Allows } from '../src/utils/sync-cadence';
import { resolvePeckingOrderLanding, type LandingIssue } from '../src/utils/pecking-order-landing';

const P = 'Premier League';
const D = 'D-League';
const id = (n: number) => String(n).padStart(4, '0');
const ids = Array.from({ length: 24 }, (_, i) => id(i + 1));

/** 24 teams, 0001-0012 Premier; a lower id outscores a higher one every week. */
function build({ overrides, rules }: { overrides?: Record<string, string>; rules?: object } = {}) {
  return buildCompetitionFinale({
    year: 2030,
    throughWeek: 2,
    history: {
      movementRules: { autoPromote: 2, autoRelegate: 2, ...rules },
      seasons: {
        2030: { membership: Object.fromEntries(ids.map((x, i) => [x, i < 12 ? P : D])) },
        2031: { membershipOverrides: overrides },
      },
    },
    weeklyResults: { weeks: [1, 2, 3].map((week) => ({ week, scores: Object.fromEntries(ids.map((x, i) => [x, 199 - i])) })) },
    rawWeekly: [],
    configTeams: ids.map((x) => ({ franchiseId: x, name: `Club ${x}`, icon: `/${x}.png`, history: [] })),
    payouts: getLeagueBySlug('afl-fantasy')!.payouts,
    players: new Map(),
    headToHead: () => null,
  })!;
}
const idsOf = (rows: Array<{ franchiseId: string }>) => rows.map((r) => r.franchiseId);

describe('the finale snapshot', () => {
  it('pays the top four, crowns the D-League and settles who moves', () => {
    const f = build();
    expect(f.money.map((r) => [r.franchiseId, r.prize])).toEqual([['0001', 225], ['0002', 150], ['0003', 100], ['0004', 50]]);
    expect(f.dleagueChampions.map((r) => [r.franchiseId, r.prize])).toEqual([['0013', 50]]);
    expect(f.promoted.map((r) => [r.franchiseId, r.how])).toEqual([['0013', 'automatic'], ['0014', 'automatic']]);
    expect(f.relegated.map((r) => [r.franchiseId, r.how])).toEqual([['0011', 'automatic'], ['0012', 'automatic']]);
    expect(f.rename.franchiseId).toBe('0024');
    expect(f.rename.escaped.franchiseId).toBe('0023');
    expect(f.rename.weeks).toHaveLength(2); // Week 3 is past the cutoff
  });

  it('follows a commissioner correction, as next season’s recorded makeup does', () => {
    const f = build({ overrides: { '0013': D, '0015': P } });
    expect(f.promoted.map((r) => [r.franchiseId, r.how])).toEqual([['0014', 'automatic'], ['0015', 'ruling']]);
  });

  it('says who kept their place through the four-team playoff', () => {
    const swing = { premierRanks: [9, 10], dleagueRanks: [3, 4], promoteCount: 2 };
    const f = build({ rules: { swing } });
    expect(f.swing!.map((r) => [r.franchiseId, r.next])).toEqual([['0009', P], ['0010', P], ['0015', D], ['0016', D]]);
  });

  it('keeps the last-place team’s name, which is about to change', () => {
    expect(build().teams['0024']).toEqual({ name: 'Club 0024', icon: '/0024.png' });
  });

  it('shows every last-place name with the banner it wore', () => {
    const names = lastPlaceNames(aflConfig.teams, 2026);
    expect(names.length).toBeGreaterThanOrEqual(7);
    for (const n of names) expect(existsSync(`public${n.banner}`), `${n.year} ${n.name}`).toBe(true);
    expect(lastPlaceNames(aflConfig.teams, 2020).map((n) => n.year)).toEqual([2019, 2020]);
  });

  it('splits the money on a prize tie, including one for the last paid place', () => {
    const rec = (pct: number) => ({ pct });
    const records = new Map([['a', rec(0.9)], ['b', rec(0.8)], ['c', rec(0.8)], ['d', rec(0.5)], ['e', rec(0.5)]]);
    expect(splitPrizes(['a', 'b', 'c', 'd', 'e'], records, [225, 150, 100, 50]).map((r) => [r.franchiseId, r.rank, r.prize])).toEqual([
      ['a', 1, 225], ['b', 2, 125], ['c', 2, 125], ['d', 4, 25], ['e', 4, 25],
    ]);
  });
});

describe('the finale copy', () => {
  const f = build();
  const facts = finaleFacts(f, 'AFL');

  it('has a plain version that passes its own check', () => {
    expect([...finaleProblems(plainFinale(f), f, facts)]).toEqual([]);
  });

  it('rejects an invented number and a missing team, and only that part falls back', () => {
    expect(unsupportedNumbers('won $225 and 9999 hearts', facts)).toEqual([9999]);
    const plain = plainFinale(f);
    const ai = { ...plain, headline: 'A real headline', stories: { ...plain.stories, up: ['Somebody goes up.'], down: ['Club 0011 and Club 0012 lost by 777.'] } };
    const problems = finaleProblems(ai, f, facts);
    expect([...problems.keys()]).toEqual(['up', 'down']);
    const merged = mergeFinaleCopy(ai, problems, f);
    expect(merged.headline).toBe('A real headline');
    expect(merged.stories.up).toEqual(plain.stories.up);
  });

  it('lets the money story name the champion alone, since the page lists all four', () => {
    const built = build();
    const ai = plainFinale(built);
    ai.stories.money = [`${built.teams[built.money[0].franchiseId].name} won it.`];
    expect(finaleProblems(ai, built, finaleFacts(built, 'AFL')).has('money')).toBe(false);
  });

  it('rejects a stretch of years the facts do not print', () => {
    const sheet = 'earlier Premier League titles: 2020 (most recent 6 seasons ago); competition by season: D-League 2018 to 2019 (2 seasons), then Premier League 2020 to 2025 (6 seasons)';
    expect(unsupportedSpans('Won it in 2020. Two bad years later, they are last.', sheet)).toEqual(['Two bad years later']);
    expect(unsupportedSpans('Six years ago they won it, then spent six seasons up there.', sheet)).toEqual([]);
    expect(unsupportedSpans('Four years running.', sheet)).toEqual(['Four years']);
    expect(unsupportedSpans('In the 2020 season they led four times this season.', sheet)).toEqual([]);
  });

  it('prints how long ago a title was and every move between competitions', () => {
    const built = build();
    const past = { ...built, rename: { ...built.rename, premierTitles: [built.year - 6], spells: [
      { competition: 'Premier League', from: built.year - 6, to: built.year - 1 },
      { competition: 'D-League', from: built.year, to: built.year },
    ] } };
    expect(built.rename.spells.at(-1)).toMatchObject({ competition: 'D-League', to: built.year });
    const sheet = finaleFacts(past, 'AFL');
    expect(sheet).toContain('most recent 6 seasons ago');
    expect(sheet).toContain(`Premier League ${built.year - 6} to ${built.year - 1} (6 seasons), then D-League ${built.year} (1 season)`);
  });

  it('rejects HTML, since the page prints every field as text', () => {
    expect([...finaleProblems({ ...plainFinale(f), lede: '<p>Club 0001 won.</p>' }, f, facts).keys()]).toEqual(['lede']);
  });

  it('announces in one sentence that ends in the link', () => {
    const text = buildGroupMeAnnouncement({ year: 2030, week: 17, finale: f }, new Map(), ALL_LEAGUES.find((l) => l.slug === 'afl-fantasy'));
    expect(text).toContain('Club 0001 on top');
    expect(text).toMatch(/Club 0024 must change its name ▸ https:\/\/\S+\/pecking-order\/2030\/17$/);
  });
});

describe('which leagues have a finale', () => {
  it('is the AFL alone, in the week its competition ends', async () => {
    const weeks = await Promise.all(ALL_LEAGUES.map(async (l) => [l.slug, await seasonFinaleWeek(l, 2026)] as const));
    expect(weeks.filter(([, w]) => w != null)).toEqual([['afl-fantasy', 17]]);
  });

  it('never uses a finale as the preseason sample', () => {
    const issues: LandingIssue<{ finale?: object }>[] = [{ year: 2026, week: 17, data: { finale: {} } }, { year: 2026, week: 16, data: {} }];
    expect(resolvePeckingOrderLanding(issues, new Date('2027-07-01T12:00:00Z')).latest?.week).toBe(16);
    expect(resolvePeckingOrderLanding(issues, new Date('2027-01-06T12:00:00Z')).latest?.week).toBe(17);
  });

  it('the AFL routes render it in place of the rankings', () => {
    for (const route of ['index.astro', '[year]/[week].astro']) {
      expect(readFileSync(`src/pages/afl-fantasy/pecking-order/${route}`, 'utf8')).toContain('<SeasonFinale slot="issue"');
    }
  });
});

describe('Week 18 columns are off by default', () => {
  const wk17 = new Date('2026-12-30T17:00:00Z');
  const wk18 = new Date('2027-01-05T15:00:00Z');

  it('runs a weekly column in Week 18 only for a league that lists it', () => {
    expect(week18Allows({}, 'pecking-order', wk17)).toBe(true);
    expect(week18Allows({}, 'pecking-order', wk18)).toBe(false);
    expect(week18Allows({ week18Articles: ['pecking-order'] }, 'pecking-order', wk18)).toBe(true);
    expect(week18Allows({ week18Articles: ['pecking-order'] }, 'matchup-preview', wk18)).toBe(false);
  });

  it('comes back for the next season, and never stops an offseason column', () => {
    expect(week18Allows({}, 'pecking-order', new Date('2027-09-21T14:00:00Z'))).toBe(true);
    expect(week18Allows({}, 'schedule-release', new Date('2027-05-14T14:00:00Z'))).toBe(true);
  });

  it('sends exactly the chosen columns between January 5 and January 11, 2027', () => {
    const sent = new Set<string>();
    for (let t = Date.parse('2027-01-05T08:00:00Z'); t < Date.parse('2027-01-12T08:00:00Z'); t += 5 * 60_000) {
      for (const d of schefterArticleDispatches(new Date(t))) sent.add(`${d.type}: ${d.leagues || 'every league'}`);
    }
    expect([...sent].sort()).toMatchInlineSnapshot(`
      [
        "cut-watch: every league",
        "matchup-preview: afl-fantasy",
        "pecking-order: theleague,afl-fantasy,archies",
        "playoff-wrap: archies",
        "schedule-release: every league",
      ]
    `);
  });
});

// A route passes `{issue.finale && <SeasonFinale slot="issue" />}`, which Astro
// counts as a filled slot even in a week with no finale. `<slot>` fallback
// content then never renders, and every regular issue came out blank.
describe('a regular issue still renders on a page that can show a finale', () => {
  it.each(['PeckingOrderLanding', 'PeckingOrderPermalink'])('%s falls back on empty slot output', (name) => {
    const src = readFileSync(new URL(`../src/components/shared/${name}.astro`, import.meta.url), 'utf8');
    expect(src).not.toMatch(/<slot name="issue"/);
    expect(src).toMatch(/slots\.render\('issue'\)\)\.trim\(\)/);
    expect(src).toMatch(/\{ownIssue \? <Fragment set:html=\{ownIssue\} \/> : <PeckingOrderIssue/);
  });
});

// Brandon, 2026-12-30: player callouts in every article use the player cell.
it('player callouts render through the shared article player list', () => {
  const page = readFileSync(new URL('../src/components/afl-fantasy/SeasonFinale.astro', import.meta.url), 'utf8');
  expect(page).toContain('<ArticlePlayerList players={rename.leaders.map(');
  expect(page).not.toMatch(/<PlayerCell\b|\{p\.label\}/);
});

// Brandon, 2026-12-30: articles reuse the same CSS instead of making up new.
it('the finale takes its type sizes from the shared article stylesheet', () => {
  const page = readFileSync(new URL('../src/components/afl-fantasy/SeasonFinale.astro', import.meta.url), 'utf8');
  const issue = readFileSync(new URL('../src/components/shared/PeckingOrderIssue.astro', import.meta.url), 'utf8');
  for (const src of [page, issue]) expect(src).toContain("styles/pecking-order.css'");
  const css = page.slice(page.indexOf('<style>'));
  // Only the chart's SVG labels, which no other article has, set their own size.
  const sized = css.split('\n').filter((l) => /font-size|font-family/.test(l) && !l.startsWith('.sf-chart__'));
  expect(sized).toEqual([]);
});
