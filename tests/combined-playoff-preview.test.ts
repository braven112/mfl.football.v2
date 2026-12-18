import { describe, expect, it } from 'vitest';
import {
  attachTeamStories,
  buildGroupMePromo,
  buildPost,
  correctionFor,
  editionApplies,
  guardSeason,
  relatedLinks,
  validate,
} from '../scripts/article-editions/combined-playoff-preview.mjs';

describe('combined-playoff Saturday preview (Archie\'s)', () => {
  it('owns the Saturday preview only past the qualifying week, through the last Skins week', () => {
    expect(editionApplies('archies', 14)).toBe(false);
    expect(editionApplies('archies', 15)).toBe(true);
    expect(editionApplies('archies', 17)).toBe(true);
    expect(editionApplies('archies', 18)).toBe(true);
    expect(editionApplies('archies', 19)).toBe(false);
    expect(guardSeason(16, 2026, new Date(), { league: 'archies' })).toBe(true);
  });

  it('never applies to a head-to-head league', () => {
    for (const league of ['theleague', 'afl-fantasy']) {
      for (let w = 1; w <= 18; w++) expect(editionApplies(league, w)).toBe(false);
    }
  });

  it('points at the Playoff Standings page first', () => {
    const links = relatedLinks(null, { league: 'archies' });
    expect(links[0]).toMatchObject({ primary: true, href: '/archies/playoff-standings' });
  });

  it('puts each write-up on its team card, as plain text', () => {
    const v = attachTeamStories({ contenders: [{ franchiseId: '0001' }, { franchiseId: '0002' }] } as any, [
      { team: 2, paragraphs: ['<b>Two</b> back.'] },
      { team: 9, paragraphs: ['No card.'] },
    ]);
    expect(v.contenders[0].story).toBeUndefined();
    expect(v.contenders[1].story).toEqual(['Two back.']);
  });

  it('asks for a rewrite when the copy reads like a head-to-head game', () => {
    expect(correctionFor({ content: ['<p>The Tigers are matched up against the Jockeys.</p>'], teams: [] })).toMatch(/no head-to-head/);
    expect(correctionFor({ content: ['<p>Tigers lead.</p>'], teams: [{ team: 1, paragraphs: ['Chickens head-to-head with the Tigers.'] }] })).toMatch(/no head-to-head/);
    expect(correctionFor({ content: ['<p>Nobody is projected to beat the bar.</p>'], teams: [] })).toBeNull();
  });

  it('requires the opener and the team write-ups', () => {
    expect(validate({ headline: 'h', excerpt: 'e', content: [], teams: [] })).toHaveLength(2);
    expect(validate({ headline: 'h', excerpt: 'e', content: ['<p>x</p>'], teams: [{ team: 1, paragraphs: ['x'] }] })).toEqual([]);
  });

  it('builds the post with the race snapshot and a one-line chat promo', () => {
    const visuals = {
      edition: 'playoffs', week: 15, weeks: [15, 16, 17], prizes: [2000, 1500, 1000, 500], moneyLine: 10, moneyLineProjected: 400,
      rows: [{ id: '0014', seed: 1, tier: 'leader', rank: 1, move: null, total: 45, weekPoints: [45, null, null], projectedTotal: 455, projectedRank: 1, prize: 2000, left: 8 }],
      contenders: [{ franchiseId: '0014' }],
      skins: { week: 15, bar: 223.99, pot: 1000, carriedIn: 0, lastWeek: 18, overNow: [], contenders: [], recent: [] },
    };
    const post = buildPost(
      { headline: 'H', excerpt: 'E', content: ['<p>a</p>'], teams: [{ team: 1, paragraphs: ['Leads.'] }], skins: ['Bar is high.'] },
      { visuals, names: { '0014': 'Tigers' } },
      'sf_2026_matchup_preview_w15',
      { league: 'archies' },
    );
    expect(post.link).toBe('/archies/news/sf_2026_matchup_preview_w15');
    expect(post.playoffRace.contenders[0].story).toEqual(['Leads.']);
    expect(post.playoffRace.skins.story).toEqual(['Bar is high.']);
    const promo = buildGroupMePromo(post, { visuals, names: { '0014': 'Tigers' } }, { league: 'archies' });
    expect(promo).toMatch(/Tigers lead the race at 45\.00, plus a \$1,000 Skins pot ▸ https:\/\//);
    expect(promo).not.toMatch(/\.$/);
  });
});
