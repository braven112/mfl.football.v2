/**
 * Every article's player callout is ArticlePlayerList, over the shared
 * PlayerCell and one stylesheet (Brandon, 2026-12-30: "reusing the same css
 * code instead of making up something new every time"). This fails on an
 * article surface that renders PlayerCell itself or styles player rows of its
 * own.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const astro = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.astro')).map((f) => path.join(dir, f));
const SURFACES = [
  'src/components/shared/SchefterArticlePage.astro',
  'src/pages/theleague/news/[id].astro',
  'src/pages/afl-fantasy/news/[id].astro',
  ...astro('src/components/shared/matchup-preview'),
  ...astro('src/components/shared/championship-preview'),
  ...astro('src/components/shared/combined-playoff'),
  'src/components/afl-fantasy/SeasonFinale.astro',
];

describe('article player callouts', () => {
  it('are used by the articles that list players', () => {
    const users = SURFACES.filter((f) => readFileSync(f, 'utf8').includes('<ArticlePlayerList'));
    expect(users.length).toBeGreaterThanOrEqual(3);
  });

  it.each(SURFACES)('%s lists players only through ArticlePlayerList', (file) => {
    expect(readFileSync(file, 'utf8')).not.toMatch(/<PlayerCell\b|\{\s*p\.position\s*\}/);
  });

  it('keep their styles in article-players.css alone', () => {
    const own = readdirSync('src/styles')
      .filter((f) => f.endsWith('.css') && f !== 'article-players.css')
      .filter((f) => /\.article-players(__| li|\s*>)/.test(readFileSync(path.join('src/styles', f), 'utf8')));
    expect(own).toEqual([]);
  });
});
