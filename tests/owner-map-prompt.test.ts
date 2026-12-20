/**
 * Who is nudged to set their Owner Map city (Brandon, 2026-12-19): any owner
 * whose team's city the OWNER has not chosen. A commissioner-placed city still
 * asks (to confirm), and a commissioner saving their OWN team counts as the
 * owner, or they would be nudged forever.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ownerMapPromptState } from '../src/utils/owner-map-prompt';

describe('ownerMapPromptState', () => {
  it('asks a team with no city to pick one', () => {
    expect(ownerMapPromptState(null)).toBe('pick');
    expect(ownerMapPromptState(undefined)).toBe('pick');
  });
  it('asks a team the commissioner placed to confirm', () => {
    expect(ownerMapPromptState({ setBy: 'commissioner' })).toBe('confirm');
  });
  it('leaves a team whose owner chose its city alone', () => {
    expect(ownerMapPromptState({ setBy: 'owner' })).toBeNull();
  });
});

describe('hometown API', () => {
  const api = readFileSync('src/pages/api/owner-map/hometown.ts', 'utf8');
  it("records a save of the caller's own team as the owner's, even for a commissioner", () => {
    expect(api).toMatch(/const setBy = ownTeam \? 'owner' : 'commissioner'/);
  });
});

describe('where the nudge shows', () => {
  it.each(['theleague', 'afl-fantasy'])('%s homepage and articles carry it', (slug) => {
    expect(readFileSync(`src/pages/${slug}/index.astro`, 'utf8')).toContain('<OwnerMapCityPrompt');
    expect(readFileSync(`src/pages/${slug}/news/[id].astro`, 'utf8')).toContain('<OwnerMapArticleLink');
  });
});

describe('Canadian provinces (Brandon, 2026-12-19)', () => {
  it('every province and territory is a place, like a US state', async () => {
    const { placeFromText } = await import('../src/utils/owner-hometowns');
    for (const name of ['Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador', 'Nova Scotia', 'Ontario', 'Prince Edward Island', 'Quebec', 'Saskatchewan', 'Northwest Territories', 'Nunavut', 'Yukon']) {
      const bare = placeFromText(name);
      expect(bare?.[1], name).toBe('Canada');
      expect(bare?.[4], name).toBe('state');
      expect(placeFromText(`${name}, Canada`), name).toEqual(bare);
    }
  });
});

describe('Owner Map: platform admins can load hometowns in any league', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  it('both hometown APIs resolve the league through the platform-admin helper', () => {
    expect(read('src/pages/api/owner-map/hometown-import.ts')).toMatch(/resolveAdministeredLeague\(/);
    const one = read('src/pages/api/owner-map/hometown.ts');
    expect(one).toMatch(/isPlatformAdmin\(user\)/);
    expect(one).toMatch(/resolveAdministeredLeague\(/);
    expect(one).toMatch(/franchiseIdForLeague\(user, league\.id\)/);
  });
  it.each(['theleague', 'afl-fantasy', 'archies', 'sandbox'])('%s Owner Map lets a platform admin in and edit all', (slug) => {
    const src = read(`src/pages/${slug}/owner-map.astro`);
    expect(src).toMatch(/isPlatformAdmin\(user\)/);
    expect(src).toMatch(/canEditAll=\{admin \|\|/);
  });
});
