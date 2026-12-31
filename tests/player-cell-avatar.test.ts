import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Draft Results once drew a bare <img src={p.headshot}>: an MFL photo 404s
// once a player retires, and a defense has none, so every pre-2011 board
// showed broken images. It draws the shared row now, which carries both rules.
const cell = readFileSync('src/components/shared/PlayerCell.astro', 'utf8');
const results = readFileSync('src/components/shared/draft-results/DraftResultsPage.astro', 'utf8');

describe('player row avatars', () => {
  it('Draft Results draws the shared row', () => {
    expect(results).toMatch(/<PlayerCell\b/);
  });

  it('a photo falls back when it fails, and a defense shows its club logo', () => {
    expect(cell).toMatch(/onerror=\{avatarIsLogo \? NFL_LOGO_ONERROR : buildHeadshotOnerror\(/);
    expect(cell).toMatch(/avatarSrc = isDef && teamLogoUrl \? teamLogoUrl : resolvedHeadshot/);
  });
});
