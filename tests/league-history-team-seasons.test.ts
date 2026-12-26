/**
 * Which seasons are a team's (src/utils/league-history/team-seasons.mjs): one
 * answer for every history page. A page that picks its own seasons shows a team
 * that changed franchise ids or conferences without its earlier years
 * (Chatmaster read "Since 2010" on 2026-12-26; they started in 2004).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countedSeasons } from '../src/utils/league-history/all-time-board.mjs';
import { franchiseHistory } from '../src/utils/league-history/franchise.mjs';
import { ownerHistory } from '../src/utils/league-history/owner.mjs';
import { recordBook } from '../src/utils/league-history/records.mjs';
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

describe.each(['theleague', 'afl-fantasy', 'archies', 'gumbas'])('%s', (slug) => {
  const ix = ixOf(slug);
  const latest = ix.ds.seasons.at(-1);

  it('shows the same seasons on the franchise page, the owner page and the all-time teams', () => {
    for (const f of Object.keys(latest.teams)) {
      const want = [...teamSeasons(ix, f)];
      const page = franchiseHistory(ix, f, { ownerOnly: true })!;
      expect(page.seasons.map((s: any) => [s.y, s.franchiseId]), f).toEqual(want);
      // The board counts the seasons of the page it links to, all owners' for a short run.
      const counted = countedSeasons(ix, f);
      const linked = franchiseHistory(ix, f, { ownerOnly: !counted.wholeFranchise })!;
      expect(counted.years.map((y: number) => [y, counted.slotOf(y)]), f).toEqual(linked.seasons.map((s: any) => [s.y, s.franchiseId]));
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
