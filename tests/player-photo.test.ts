import { describe, expect, it } from 'vitest';
import {
  TEMPLATE_IDS,
  buildCutoutOnerror,
  clientPhotoTemplates,
  collegeCutout,
  headshotChain,
  resolveCutoutUrl,
  showNextHeadshot,
} from '../src/utils/player-photo';
import { buildHeadshotOnerror } from '../src/constants/roster-constants';

const nfl = (id: string) => `https://a.espncdn.com/i/headshots/nfl/players/full/${id}.png`;

describe('player photo fallbacks', () => {
  const player = { mflId: '15777', espnId: '4243389', headshot: nfl('4243389'), nflTeam: 'NYG' };

  it('walks every photo once and stops at the silhouette', () => {
    const chain = headshotChain(player);
    expect(chain).toHaveLength(4);
    const img = { src: chain[0], getAttribute: () => img.src } as unknown as HTMLImageElement;
    const seen = [img.src];
    for (let i = 0; i < 6; i++) {
      showNextHeadshot(img, player);
      seen.push(img.src);
    }
    expect(seen).toEqual([...chain, chain[3], chain[3], chain[3]]);
  });

  it('a cutout falls back to college, then hides, and is never the MFL photo', () => {
    expect(collegeCutout(nfl('12'))).toContain('/college-football/players/full/12.png');
    expect(collegeCutout(collegeCutout(nfl('12')))).toBeNull();
    expect(buildCutoutOnerror(nfl('12'))).toContain('college-football');
    expect(buildCutoutOnerror(null)).not.toContain('src');
    expect(resolveCutoutUrl({ headshot: headshotChain({ mflId: '9' })[0], espnId: '12' })).toBeNull();
    expect(resolveCutoutUrl({ position: 'DEF', espnId: '12' })).toBeNull();
  });

  it('the client templates fill in to exactly what the server builds', () => {
    const { espn } = clientPhotoTemplates('X');
    const fill = (s: string) => s.replaceAll(TEMPLATE_IDS.mfl, '15777').replaceAll(TEMPLATE_IDS.espn, '4243389');
    expect(fill(espn.src)).toBe(nfl('4243389'));
    expect(fill(espn.onerror)).toBe(buildHeadshotOnerror('15777', '4243389', undefined, 'X'));
    expect(fill(espn.cutoutOnerror)).toBe(buildCutoutOnerror(nfl('4243389')));
  });
});
