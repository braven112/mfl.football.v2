import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findOverflowingBoxes, indexClasses, sharedWideClasses } from '../scripts/lib/box-model.mjs';
import { walkFiles } from './helpers/scan-guard';

/**
 * Full width stays inside its box.
 *
 * "Open the Owner Map" at the foot of every article ran out of its card on a
 * phone (2026-12-31): the link was 100% wide, and its padding was added on top
 * because the site has no global `border-box`. Anything full width with side
 * padding or a border must say `box-sizing: border-box`.
 * Rule: docs/claude/rules/theming-and-assets.md § "Full width stays inside its box".
 *
 * Not flagged: classes written only on <button>, <select> or <table>, which
 * the browser already draws as border-box. No allowlist: the fix is one line
 * and is always right. Not seen: inline styles, and padding that comes from a
 * page's own class in another file; scripts/launch-check.mjs measures real
 * pages at phone width for those.
 */
const SHARED = ['cta', 'badge', 'card', 'modal', 'pill', 'table', 'tabs'].map((n) => `src/styles/${n}.css`);
const read = (file: string) => readFileSync(file, 'utf8');
const names = (css: string, html = '', shared: string[] = []) =>
  findOverflowingBoxes('x.css', css, indexClasses([html]), shared).map((h: { name: string }) => h.name);

describe('box model guard', () => {
  it('everything full width with side padding or a border is border-box', () => {
    const markup = indexClasses(walkFiles({ roots: ['src'], extensions: ['.astro', '.tsx', '.jsx', '.ts', '.js', '.mjs'] }).map(read));
    const shared = SHARED.flatMap((f) => sharedWideClasses(f, read(f)));
    const hits = walkFiles({ roots: ['src'], extensions: ['.css', '.astro'] }).flatMap((f) => findOverflowingBoxes(f, read(f), markup, shared));
    expect(
      hits.map((h: { file: string; line: number; name: string }) => `${h.file}:${h.line} ${h.name}`),
      'These run out of their box: add `box-sizing: border-box;` next to the width',
    ).toEqual([]);
  });

  it('the shared button is border-box, so any class may make it full width', () => {
    expect(sharedWideClasses('src/styles/cta.css', read('src/styles/cta.css'))).toEqual([]);
  });

  it('catches the shapes that overflow', () => {
    expect(names('.a { width: 100%; padding: 0 1rem; }')).toEqual(['.a']);
    expect(names('.a { border: 1px solid red; } @media (max-width: 600px) { .a { flex-basis: 100%; } }')).toEqual(['.a']);
    expect(names('.a { flex: 0 0 100%; padding-inline: 8px; }')).toEqual(['.a']);
    // The bug that shipped: the padding came from the shared class beside it.
    expect(names('.a { width: 100%; }', '<a class="cta a" href="/x">Go</a>', ['cta'])).toEqual(['.a']);
  });

  it('leaves alone what cannot overflow', () => {
    expect(names('.a { width: 100%; padding: 1rem; box-sizing: border-box; }')).toEqual([]);
    expect(names('.a { width: 100%; padding: 1rem 0; border: 0; }')).toEqual([]);
    expect(names('.a { width: 100%; } .a::before { padding: 1rem; }')).toEqual([]);
    expect(names('.a { width: 100%; padding: 1rem; }', '<button class="a">Go</button>')).toEqual([]);
  });

  it('reads the <style> of an Astro file and reports the file line', () => {
    const src = '---\n// a <style> note\n---\n<p>x</p>\n<style>\n  .a {\n    width: 100%;\n    padding: 1rem;\n  }\n</style>\n';
    expect(findOverflowingBoxes('x.astro', src)).toEqual([{ file: 'x.astro', line: 7, name: '.a' }]);
  });
});
