/**
 * Who is nudged to set their Owner Map city (Brandon, 2026-12-19): any owner
 * whose team's city the OWNER has not chosen. A commissioner-placed city still
 * asks (to confirm), and a commissioner saving their OWN team counts as the
 * owner, or they would be nudged forever.
 */
import { readFileSync } from 'node:fs';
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
    expect(api).toMatch(/const setBy = user\.franchiseId === franchiseId \? 'owner' : 'commissioner'/);
  });
});

describe('where the nudge shows', () => {
  it.each(['theleague', 'afl-fantasy'])('%s homepage and articles carry it', (slug) => {
    expect(readFileSync(`src/pages/${slug}/index.astro`, 'utf8')).toContain('<OwnerMapCityPrompt');
    expect(readFileSync(`src/pages/${slug}/news/[id].astro`, 'utf8')).toContain('<OwnerMapArticleLink');
  });
});
