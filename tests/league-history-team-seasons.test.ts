/**
 * Which seasons are a team's (src/utils/league-history/team-seasons.mjs): one
 * answer for every history page. A page that picks its own seasons shows a team
 * that changed franchise ids or conferences without its earlier years
 * (Chatmaster read "Since 2010" on 2026-12-26; they started in 2004).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FULL_RUN_SEASONS, countedSeasons } from '../src/utils/league-history/all-time-board.mjs';
import { franchiseHistory, franchiseList } from '../src/utils/league-history/franchise.mjs';
import { ownerHistory } from '../src/utils/league-history/owner.mjs';
import { recordBook } from '../src/utils/league-history/records.mjs';
import { teamCareers } from '../src/utils/league-history/team-careers.mjs';
import { teamSeasons } from '../src/utils/league-history/team-seasons.mjs';
import { getLeagueBySlug } from '../src/config/leagues';

const ixOf = (slug: string) =>
  recordBook(JSON.parse(readFileSync(`${getLeagueBySlug(slug)!.dataPath}/derived/league-history.json`, 'utf8'))).ix;

it('follows Chatmaster from his first franchise id to today’s', () => {
  const seasons = teamSeasons(ixOf('afl-fantasy'), '0021');
  expect([...seasons.keys()][0]).toBe(2004);
  expect([seasons.get(2009), seasons.get(2010)]).toEqual(['0007', '0021']);
});

it('leaves an id that no longer plays with its own seasons', () => {
  const team = (h: string) => ({ n: h, h });
  const ds = { seasons: [{ y: 1, teams: { a: team('o1') } }, { y: 2, teams: { b: team('o1') } }], games: [], owners: {} };
  const ix = recordBook(ds).ix;
  expect([...teamSeasons(ix, 'a')]).toEqual([[1, 'a']]);
  expect([...teamSeasons(ix, 'b')]).toEqual([[1, 'a'], [2, 'b']]);
  expect(teamSeasons(ix, 'never').size).toBe(0);
});

// franchise-history.json picks each team's seasons from the config's ownership
// claims. The test below holds those to teamSeasons, but a record, a season count
// or a season list still has one reader.
// Shrink this list, never grow it: read teamCareers or franchiseHistory.
const CAREER_READERS = new Set([
  'src/components/shared/franchises/FranchisePage.astro', // the page before a league's history is built
  'src/components/theleague/franchises/TheLeagueFranchiseExtras.astro', // eras of the ids it lists
  'src/pages/archies/franchises/[id].astro',
  'src/pages/gumbas/franchises/[id].astro',
  'src/pages/sandbox/franchises/[id].astro',
  'src/pages/theleague/franchises/index.astro', // era anchors only
  'src/utils/franchise-eras.ts',
  'src/utils/owner-map.ts', // today's division only
]);
it('no new file reads a team career from franchise-history.json', () => {
  const readers = execFileSync('git', ['grep', '-lE', '\\byearByYear\\b|\\bfr\\??\\.career(Wins|Losses|Ties|PointsFor)', '--', 'src/pages', 'src/components', 'src/utils'], { encoding: 'utf8' })
    .trim()
    .split('\n');
  expect(readers.filter((f) => !CAREER_READERS.has(f))).toEqual([]);
});

describe.each(['theleague', 'afl-fantasy', 'archies', 'gumbas', 'sandbox'])('%s', (slug) => {
  const ix = ixOf(slug);
  const latest = ix.ds.seasons.at(-1);
  const careers = teamCareers(ix.ds).byFranchise;

  // From the rollover to the first game the newest season has no teams in it.
  it('keeps every team and its whole history before the next season starts', () => {
    const y = latest.y + 1;
    const offseason = { ...ix.ds, lastSeason: y, seasons: [...ix.ds.seasons, { y, done: 0, pw: null, teams: {} }] };
    const next = recordBook(offseason).ix;
    expect(teamCareers(offseason).byFranchise).toEqual(careers);
    expect(franchiseList(offseason)).toEqual(franchiseList(ix.ds));
    expect(franchiseList(offseason).some((f) => f.active)).toBe(true);
    for (const f of Object.keys(latest.teams)) expect(teamSeasons(next, f), f).toEqual(teamSeasons(ix, f));
  });

  it('credits trades, drafts, trophies and badges to the seasons the pages show', () => {
    const { franchises } = JSON.parse(readFileSync(`${getLeagueBySlug(slug)!.dataPath}/derived/franchise-history.json`, 'utf8'));
    for (const f of Object.keys(latest.teams)) {
      const credited = franchises[f].yearByYear
        .filter((y: any) => ix.seasonByYear.get(y.year)?.teams[y.sourceFranchiseId ?? f])
        .map((y: any) => [y.year, y.sourceFranchiseId ?? f])
        .sort((a: any, b: any) => a[0] - b[0]);
      expect(credited, `${f}: fix ownerHistory in the league config`).toEqual([...teamSeasons(ix, f)]);
    }
  });

  it('shows the same seasons on the franchise page, the owner page and the all-time teams', () => {
    for (const f of Object.keys(latest.teams)) {
      const want = [...teamSeasons(ix, f)];
      const page = franchiseHistory(ix, f, { ownerOnly: true })!;
      expect(page.seasons.map((s: any) => [s.y, s.franchiseId]), f).toEqual(want);
      // The board counts the same seasons, plus the rest of the franchise's for a short run.
      const counted = countedSeasons(ix, f);
      const all = [...teamSeasons(ix, f, { ownerOnly: false })];
      const both = new Set([...want, ...(want.length < FULL_RUN_SEASONS ? all : [])].map(String));
      expect(new Set(counted.stints.map(String)), f).toEqual(both);
      expect(counted.stints.length, f).toBe(both.size);
      // The franchises index and the AFL homepage card add up the same seasons.
      const career = careers.get(f)!;
      const sum = (k: 'w' | 'l' | 't') => page.seasons.reduce((n: number, s: any) => n + s[k], 0);
      expect([career.wins, career.losses, career.ties], f).toEqual([sum('w'), sum('l'), sum('t')]);
      expect(career.titles, f).toEqual(page.titles);
      // A season this id played that the page leaves out is one pill away.
      const missing = ix.ds.seasons.some((s: any) => s.teams[f] && !want.some(([y, slot]) => y === s.y && slot === f));
      expect(page.viewsDiffer, f).toBe(missing);
      // A best game links to its opponent's team today, never to the id's next holder.
      for (const g of [page.highs.game, page.highs.win]) {
        if (g?.opponentId) expect(ix.team(g.y, teamSeasons(ix, g.opponentId).get(g.y)).n, `${f} ${g.y}`).toBe(g.opponent);
      }
      const key = ix.entityOf(latest.y, f);
      const owner = key.includes('+') || key.startsWith('slot:') ? null : ownerHistory(ix, key);
      if (owner) {
        const alone = owner.seasons.filter((s: any) => s.holding === key).map((s: any) => [s.y, s.franchiseId]);
        // An owner who ran two teams in one season has both on the owner page.
        if (new Set(alone.map(([y]: number[]) => y)).size < alone.length) {
          expect(alone, f).toEqual(expect.arrayContaining(want));
          continue;
        }
        expect(alone, f).toEqual(want);
        if (alone.length === owner.seasons.length) expect(page.regular.record, f).toBe(owner.regular.record);
      }
    }
  });
});
