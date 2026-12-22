import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildFactSheet,
  buildGroupMePromo,
  buildPost,
  config,
  editionApplies,
} from '../scripts/article-editions/combined-playoff-wrap.mjs';

const root = process.cwd();
const results = JSON.parse(readFileSync(path.join(root, 'data/archies/mfl-feeds/2026/weekly-results.json'), 'utf8'));

/** The real Weeks 1-14 plus invented final scores for the given playoff weeks. */
function withFinals(finals: Record<number, (id: string, i: number) => number>) {
  const ids = Object.keys(results.weeks.find((w: any) => Number(w.week) === 14).scores);
  return {
    weeks: results.weeks.map((w: any) => {
      const f = finals[Number(w.week)];
      return f ? { ...w, scores: Object.fromEntries(ids.map((id, i) => [id, f(id, i)])) } : w;
    }),
  };
}

const build = (weeklyResults: unknown, week: number) =>
  buildFactSheet({ 'weekly-results': weeklyResults, players: {}, league: {} }, week, 2026, root, { league: 'archies' });

describe('combined-playoff Wednesday wrap-up (Archie\'s)', () => {
  it('covers each finished week from the first playoff week through the last Skins week', () => {
    expect(editionApplies('archies', 14)).toBe(false);
    expect(editionApplies('archies', 15)).toBe(true);
    expect(editionApplies('archies', 18)).toBe(true);
    expect(editionApplies('archies', 19)).toBe(false);
    expect(editionApplies('theleague', 15)).toBe(false);
    expect(config.id(2026, 15)).toBe('sf_2026_playoff_wrap_w15');
    expect(config.previewsUpcomingWeek).toBe(false);
  });

  it('refuses to write before the week\'s final scores are in', async () => {
    // The feed is cron-synced, so blank Week 15 rather than rely on when this runs.
    const unplayed = { weeks: results.weeks.map((w: any) => (Number(w.week) === 15 ? { ...w, scores: {} } : w)) };
    expect(await build(unplayed, 15)).toBeNull();
  });

  it('reports the finished week as final, with the Skins result and next week\'s bar', async () => {
    // One team far over the 165 bar (the Week 14 high reset it, so pick a big number).
    const sheet = await build(withFinals({ 15: (_id, i) => (i === 0 ? 400 : 100 + (i % 40)) }), 15);
    expect(sheet).not.toBeNull();
    const text = sheet!.factSheet;
    expect(text).toMatch(/^WEEK 15 PLAYOFF WRAP/);
    expect(text).toMatch(/THE RACE after Week 15/);
    expect(text).toMatch(/WEEK 15'S BEST/);
    expect(text).toMatch(/WEEK 15 RESULT \(final\)/);
    expect(text).toMatch(/One team cleared it and takes the whole pot/);
    expect(text).toMatch(/NEXT WEEK \(Week 16\): the bar is 400\.00/);
    expect(text).not.toMatch(/THE WEEK SO FAR/);
    const v: any = sheet!.enrichment.visuals;
    expect(v.edition).toBe('wrap');
    expect(v.skins.result).toBe(true);
    expect(v.skins.overNow).toHaveLength(1);
    expect(v.skins.next).toMatchObject({ week: 16, bar: 400 });
    expect(v.contenders.map((c: any) => c.franchiseId)).toEqual(v.rows.slice(0, 6).map((r: any) => r.id));
  });

  it('after the last playoff week it reports the final results while Skins goes on', async () => {
    const f = (_id: string, i: number) => 100 + (i % 50);
    const sheet = await build(withFinals({ 15: f, 16: f, 17: f }), 17);
    const text = sheet!.factSheet;
    expect(text).toMatch(/^WEEK 17 PLAYOFFS FINAL/);
    expect(text).toMatch(/Skins game still has Week 18 to play/);
    expect(text).toMatch(/FINAL PLAYOFF RESULTS/);
    expect(sheet!.enrichment.visuals.edition).toBe('final');
  });

  it('labels the post and the chat line by what the week settled', () => {
    const visuals = {
      edition: 'wrap', week: 15, weeks: [15, 16, 17], prizes: [2000, 1500, 1000, 500], moneyLine: 300, moneyLineProjected: 900,
      rows: [{ id: '0014', seed: 1, tier: 'leader', rank: 1, move: 2, total: 180, weekPoints: [180, null, null], projectedTotal: 500, projectedRank: 1, prize: 2000, left: null }],
      contenders: [{ franchiseId: '0014' }],
      skins: { week: 15, bar: 223.99, pot: 1000, carriedIn: 0, lastWeek: 18, result: true, next: { week: 16, bar: 165, pot: 2000 }, overNow: [], contenders: [], recent: [] },
    };
    const post = buildPost({ headline: 'H', excerpt: 'E', content: ['<p>a</p>'], teams: [] }, { visuals, names: {} }, 'sf_2026_playoff_wrap_w15', { league: 'archies' });
    expect(post.linkLabel).toBe('Read the playoff wrap');
    const promo = buildGroupMePromo(post, { visuals, names: { '0014': 'Tigers' } }, { league: 'archies' });
    expect(promo).toMatch(/Week 15 wrap: Tigers lead the playoff race at 180\.00; Skins: nobody cleared 223\.99, \$1,000 carries over ▸ https:\/\//);
  });
});
