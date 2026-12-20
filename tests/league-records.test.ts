import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { newLeagueRecords, recordText, buildRecordPost } from '../scripts/lib/league-records.mjs';
import { finalThroughWeek, recordLeagues, recordClaimKey } from '../scripts/post-league-records.mjs';
import { milestoneLeagues, milestoneIdsFor } from '../scripts/post-owner-milestones.mjs';
import { milestoneBody } from '../scripts/lib/owner-milestones.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';

const ds = {
  firstSeason: 2025,
  lastSeason: 2026,
  seasons: [
    { y: 2025, teams: { '0001': { n: 'Kings', h: 'a' }, '0002': { n: 'Jets', h: 'b' } } },
    { y: 2026, teams: { '0001': { n: 'Kings', h: 'a' }, '0002': { n: 'Jets', h: 'b' } } },
  ],
  games: [[2025, 3, '0001', 200, '0002', 150, 0]],
};
const nameOf = (id: string) => ({ '0001': 'Kings', '0002': 'Jets' } as Record<string, string>)[id] ?? id;
const skins = { startBar: 165, pots: [{ throughWeek: 18, amount: 1000 }], lastWeek: 18 };

describe('league records', () => {
  it('announces a single-week score that beats every earlier week', () => {
    const weeklyResults = { weeks: [
      { week: 1, scores: { '0001': 150, '0002': 120 } },
      { week: 2, scores: { '0001': 130, '0002': 210.5 } },
    ] };
    const out = newLeagueRecords({ ds, year: 2026, weeklyResults, finalThroughWeek: 2, nameOf });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'high-week', week: 2, franchiseIds: ['0002'], key: 'high-week:2026-2:0002' });
    expect(out[0].body).toMatch(/scored 210\.50 in Week 2.*since records began in 2025.*old mark: 200\.00 by Kings \(Week 3, 2025\)/);
    expect(recordText(out[0], 'https://x.test/history/record-book')).toMatch(/^LEAGUE RECORD: Jets set the league record/);
  });

  it('never judges a week that is not final, and ignores filler weeks', () => {
    const weeklyResults = { weeks: [{ week: 15, scores: { '0001': 300 } }] };
    expect(newLeagueRecords({ ds, year: 2026, weeklyResults, finalThroughWeek: 14, nameOf })).toEqual([]);
    expect(newLeagueRecords({ ds, year: 2026, weeklyResults, finalThroughWeek: 15, nameOf, realThroughWeek: 14 })).toEqual([]);
  });

  it('announces the biggest Skins payout of the season', () => {
    const weeklyResults = { weeks: [
      { week: 1, scores: { '0001': 170, '0002': 168 } }, // two split $1,000: $500 each
      { week: 2, scores: { '0001': 100, '0002': 100 } }, // nobody over 170: carry, bar back to 165
      { week: 3, scores: { '0001': 190, '0002': 100 } }, // Kings alone: $2,000
    ] };
    const out = newLeagueRecords({ ds, year: 2026, weeklyResults, finalThroughWeek: 3, nameOf, skinsRules: skins, realThroughWeek: 0 });
    const s = out.find((r) => r.kind === 'skins-payout')!;
    expect(s).toMatchObject({ week: 3, franchiseIds: ['0001'] });
    expect(s.body).toMatch(/Kings cleared the 165\.00 bar in Week 3 alone and takes \$2,000.*previous high: \$500/);
    expect(recordText(s)).toMatch(/^SEASON RECORD:/);
    const post = buildRecordPost({ league: { navSlug: 'archies' }, record: s, now: new Date('2026-12-22T00:00:00Z') });
    expect(post.id).toBe('sf_record_archies_skins_payout_2026_3');
    expect(post.milestone.tier).toBe('season');
  });

  it('calls a week final only after its Monday night game', () => {
    const wr = { weeks: [{ week: 15, scores: { '0001': 100 } }, { week: 16, scores: {} }] };
    // 2026 Week 15 ends Monday Dec 21 (PT).
    expect(finalThroughWeek(2026, wr, new Date('2026-12-21T20:00:00Z'))).toBe(0);
    expect(finalThroughWeek(2026, wr, new Date('2026-12-22T20:00:00Z'))).toBe(15);
  });
});

describe("Archie's history posts", () => {
  it('posts records and win milestones only, and counts real games through Week 14', () => {
    expect(recordLeagues().map((l: any) => l.slug)).toEqual(['archies']);
    expect(milestoneLeagues().map((l: any) => l.slug)).toContain('archies');
    expect([...milestoneIdsFor(LEAGUES.archies)!]).toEqual(['wins-100', 'wins-200', 'wins-300']);
    expect(milestoneIdsFor(LEAGUES.theleague)).toBeNull();
    expect((LEAGUES.archies as any).realGamesThroughWeek).toBe(14);
    expect(recordClaimKey('archies', 'k')).toBe('chat:archies:record:k');
    const baseline = JSON.parse(readFileSync(path.join(process.cwd(), 'src/data/owner-milestones-baseline.json'), 'utf8'));
    expect(Array.isArray(baseline.archies)).toBe(true);
  });

  it('names the team when the league has no owner names, and can leave playoffs out', () => {
    const owner = { displayName: null, yearStart: 2021, identities: [{ name: 'Assassins', yearEnd: 2026 }], totals: { wins: 100, losses: 70 }, tenures: [{ seasons: [2021, 2022, 2023, 2024, 2025, 2026] }] };
    const body = milestoneBody({ owner, milestone: { id: 'wins-100', stat: 'wins', at: 100 }, withPlayoffs: false });
    expect(body).toMatch(/^Assassins, in the league since 2021, is 100-70 all time/);
    expect(body).not.toMatch(/playoff|null/);
  });
});
