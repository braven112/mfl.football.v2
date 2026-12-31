/**
 * A player's photo has ONE source: the player map (`getPlayerMap(year)`,
 * src/utils/player-map.ts), drawn by the shared PlayerCell (Brandon,
 * 2026-12-30: "always use the correct photo … reuse the same code each time").
 *
 * A page that builds its own photo URL from whatever id it has shows MFL's
 * archive photos: right player, former team's uniform. So new code may not
 * write a photo URL or call the URL builders; it reads `headshot` off the
 * player map and passes it to PlayerCell.
 *
 * The baseline lists the files that did this before the rule. It only shrinks:
 * a new file fails, a file that adds a photo fails, and a file that was cleaned
 * up must have its count lowered here.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import baseline from './fixtures/player-photo-baseline.json';

/** The code that IS the shared path: the URL builders, the map, the cells. */
const OWNERS = new Set([
  'src/constants/roster-constants.ts',
  'src/utils/player-map.ts',
  'src/utils/player-photo.ts',
  'src/utils/player-cell-html.ts',
  'src/components/shared/PlayerCell.astro',
  'src/components/shared/PlayerCell.tsx',
]);

const PHOTO = /player_photos|espncdn\.com\/i\/headshots\/|\b(?:getPlayerImageUrl|getPlayerHeadshot|getCollegeHeadshot)\(/g;

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.posix.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'generated' ? [] : files(p);
    return /\.(astro|tsx?|mjs|js)$/.test(e.name) ? [p] : [];
  });

/** Comment LINES only: a `/*` inside a string or a glob must not hide the code after it. */
const code = (f: string) => {
  let inBlock = false;
  return readFileSync(f, 'utf8')
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (inBlock) {
        if (t.includes('*/')) inBlock = false;
        return false;
      }
      if (t.startsWith('//')) return false;
      if (/^\{?\/\*/.test(t)) {
        inBlock = !t.includes('*/');
        return false;
      }
      return true;
    })
    .join('\n');
};

function countPhotoSources(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const f of files('src')) {
    if (OWNERS.has(f)) continue;
    const n = code(f).match(PHOTO)?.length ?? 0;
    if (n) found[f] = n;
  }
  return found;
}

describe('player photos come from one place', () => {
  const now = countPhotoSources();
  const allowed = baseline as Record<string, number>;

  it('no file builds a player photo of its own', () => {
    const over = Object.entries(now).filter(([f, n]) => n > (allowed[f] ?? 0)).map(([f, n]) => `${f}: ${n} (allowed ${allowed[f] ?? 0})`);
    expect(over, 'Read `headshot` from getPlayerMap(year) (src/utils/player-map.ts) and pass it to <PlayerCell>. In an article use <ArticlePlayerList>.').toEqual([]);
  });

  it('the list of old exceptions only shrinks', () => {
    const slack = Object.entries(allowed).filter(([f, n]) => (now[f] ?? 0) < n).map(([f, n]) => `${f}: now ${now[f] ?? 0}, baseline says ${n}`);
    expect(slack, 'Good: lower these counts in tests/fixtures/player-photo-baseline.json.').toEqual([]);
  });

  // An MFL id alone draws the archive photo.
  it('every server-rendered PlayerCell is given the photo or the ESPN id', () => {
    const bare = files('src')
      .filter((f) => f.endsWith('.astro') && !OWNERS.has(f))
      .flatMap((f) => [...code(f).matchAll(/<PlayerCell\b[\s\S]*?\/?>(?=\s)/g)].map((m) => [f, m[0]] as const))
      .filter(([, tag]) => !/\bheadshot\b|\bplayerData=|\bespnId=|\bisLogoAvatar\b|\bposition="DEF"|\{\.\.\./.test(tag))
      .map(([f, tag]) => `${f}: ${tag.replace(/\s+/g, ' ').slice(0, 160)}`);
    expect(bare).toEqual([]);
  });
});
