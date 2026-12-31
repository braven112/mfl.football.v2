/**
 * Reuse, never rebuild — docs/claude/rules/ui-patterns.md.
 *
 * The owner's goal (Brandon, 2026-12-30): the least code for the whole
 * project, so an established pattern is reused and never written again. The
 * rules here are generated from the catalog, scripts/lib/ui-patterns.mjs:
 * adding an entry there adds its test. The kits' own test is
 * tests/component-kit.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { GUARDED, KITS, ONE_COPY } from '../scripts/lib/ui-patterns.mjs';
import { copiesIn, copiesOf, frozenExceptions, measureRepeats, REPEAT_ALLOWANCE } from '../scripts/lib/ui-pattern-measures.mjs';
import baseline from './fixtures/ui-pattern-baseline.json';
import forks from './fixtures/component-kit-forks.json';

const RETIGHTEN = 'Progress. Record it: node scripts/ratchet.mjs --skip-types --write';

describe.each(ONE_COPY)('one copy: $id', (pattern) => {
  const allowed: Record<string, number> = (baseline.copies as Record<string, Record<string, number>>)[pattern.id] ?? {};
  const hits = copiesOf(pattern);
  const now: Record<string, number> = {};
  for (const { file } of hits) now[file] = (now[file] ?? 0) + 1;

  it('no file builds its own', () => {
    const over = hits
      .filter(({ file }) => now[file] > (allowed[file] ?? 0))
      .map((h) => `${h.file}:${h.line}  ${h.text}  (allowed here: ${allowed[h.file] ?? 0})`);
    expect(over, `Already built. Use ${pattern.reach}.`).toEqual([]);
  });

  it('the list of old copies only shrinks', () => {
    const slack = Object.entries(allowed).filter(([f, n]) => (now[f] ?? 0) < n).map(([f, n]) => `${f}: now ${now[f] ?? 0}, was ${n}`);
    expect(slack, RETIGHTEN).toEqual([]);
  });

  it('the shared version exists', () => {
    for (const owner of pattern.owners) expect(existsSync(owner), owner).toBe(true);
  });
});

/** One planted copy per pattern. A new catalog entry must add its own. */
const PLANTED: Record<string, string[]> = {
  ordinal: [
    "const place = (n) => n + (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');",
    'if (d === 1) return `${n}st`;\nif (d === 2) return `${n}nd`;\nif (d === 3) return `${n}rd`;',
  ],
  'escape-html': [
    "const safe = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');",
    "const MAP = { '&': '&amp;', '<': '&lt;' };",
  ],
  dollars: ["new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })"],
  'player-row': [
    '<img {...photo(player)} alt={player.name} class="x-headshot" />\n<div><span class="x-name">{player.name}</span></div>',
    '<img\n  {...photo(player)}\n  alt="" class="player-headshot"\n/>\n<div><h2>{player.name}</h2></div>',
    '<img src={p.headshot} onError={(e) => next(e)} />\n<strong className="x__name">{p.name}</strong>',
  ],
  'team-logo': ['<img class="x-row__logo" src={t.icon} alt="" width="28" />\n<span class="x-row__name">{t.name}</span>'],
  'team-initials': ["name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')"],
  'empty-state': ['<p class="news-list__empty">No news yet.</p>', '<div className="picks-empty muted">'],
};

describe('the catalog', () => {
  it('every one-copy rule catches a planted copy, and ignores one in a comment', () => {
    for (const p of ONE_COPY) {
      expect(PLANTED[p.id]?.length, `add a planted copy of "${p.id}" to PLANTED`).toBeGreaterThan(0);
      for (const text of PLANTED[p.id]) {
        expect(copiesIn(p, 'planted.ts', text), `${p.id}: ${text}`).toHaveLength(1);
        expect(copiesIn(p, 'planted.ts', `/* ${text} */`), `${p.id} in a comment`).toEqual([]);
      }
    }
  });

  it('every stylesheet and test it names exists', () => {
    for (const f of [...KITS.map((k) => k.stylesheet), ...GUARDED.map((g) => g.test)]) expect(existsSync(f), f).toBe(true);
  });
});

describe('exceptions to a kit', () => {
  it('grow only as a league’s or a page’s own version', () => {
    const now = frozenExceptions(forks);
    expect(
      now.length,
      'A new entry in tests/fixtures/component-kit-forks.json must be "Fork: <reason>" in a league folder, a route, or a …Page ' +
        'component. Otherwise wear the kit class, or rename a class that only sounds like one.',
    ).toBeLessThanOrEqual(baseline.frozenExceptions);
    expect(now.length, RETIGHTEN).toBeGreaterThanOrEqual(baseline.frozenExceptions);
  });

  it('allows a league folder, a route and a …Page component; freezes everything else', () => {
    const why = 'Fork: this league wants its own look.';
    const frozen = (file: string, reason = why) => frozenExceptions({ card: { [`${file}::x-card`]: reason } }).length;
    expect(frozen('src/components/afl/hp-sections/New.astro')).toBe(0);
    expect(frozen('src/pages/theleague/new.astro')).toBe(0);
    expect(frozen('src/components/shared/home/NewPage.astro')).toBe(0);
    expect(frozen('src/components/shared/New.astro')).toBe(1);
    expect(frozen('src/components/afl/New.astro', 'Backlog: not moved yet.')).toBe(1);
    expect(frozen('src/components/afl/New.astro', 'Not a card: just named like one.')).toBe(1);
  });
});

describe('repeated passages', () => {
  // Falling a little is not a failure, unlike the counts above: editing one of
  // two old copies makes them differ, and that is not progress worth a commit.
  const SLACK = 150;

  it('do not grow', () => {
    const { lines, repeats } = measureRepeats();
    const top = repeats.slice(0, 5).map((r) => `${r.file}:${r.line} repeats ${r.first}`);
    expect(
      lines,
      `Move the passage you copied into something shared. "node scripts/ui-patterns.mjs --scan" lists them; the longest are:\n  ${top.join('\n  ')}`,
    ).toBeLessThanOrEqual(baseline.repeatedLines + REPEAT_ALLOWANCE);
    expect(lines, RETIGHTEN).toBeGreaterThanOrEqual(baseline.repeatedLines - SLACK);
  });
});
