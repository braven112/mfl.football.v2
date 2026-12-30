import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadArticleRules, recordReview, ruleHits, scoreLine, vetPattern, writeRules, writerNotes } from '../scripts/article-utils/article-rules.mjs';

/** The rules the columns write for themselves. docs/claude/rules/articles.md */
const { rules } = JSON.parse(readFileSync(new URL('../data/article-facts/rules.json', import.meta.url), 'utf8'));
const against = { mustCatch: ['They won nine straight games.', 'He won two straight.', 'A run of six straight.'], published: ['They beat the Comets.'], names: ['Comets'] };

describe('the saved rules', () => {
  it('each has its own id, a lesson and the sentence it came from', () => {
    expect(new Set(rules.map((r: any) => r.id)).size).toBe(rules.length);
    for (const r of rules) expect([r.lesson, r.example?.text, r.example?.why].every(Boolean), r.id).toBe(true);
  });

  it.each<any>(rules.filter((r: any) => r.pattern))('$id catches its own examples', (r) => {
    expect(r.alsoCatches.length).toBeGreaterThanOrEqual(2);
    for (const bad of [r.example.text, ...r.alsoCatches]) expect(ruleHits(bad, [r]), bad).toHaveLength(1);
  });
});

describe('letting a pattern switch itself on', () => {
  it('passes one that catches its examples and nothing published', () => {
    expect(vetPattern('\\bstraight\\b', against)).toBeNull();
  });

  it.each([
    ['misses an example', '\\bnine straight\\b', /does not catch/],
    ['flags a published sentence', 'straight|beat', /flags a published sentence/],
    ['names a team', 'comets|straight', /names a team/],
    ['is broken', '(straight', /not a valid pattern/],
    ['matches everything', '.*', /matches everything/],
    ['never finishes', '(a+)+$|straight', /too slow/],
  ])('refuses one that %s', (_label, pattern, why) => {
    expect(vetPattern(pattern, against)).toMatch(why);
  });

  it('keeps the lesson of a rule whose pattern was refused, and counts a repeat of an old one', async () => {
    const mine: any[] = [{ id: 'old', lesson: 'Old lesson.', seen: 1, example: { text: 'x', why: 'y' } }];
    const pending = [{ text: 'They won nine straight games.', why: 'they won four' }, { text: 'z', why: 'same as before' }];
    const call = (async () => ({ rules: [
      { misses: [1], same: null, lesson: 'Count a streak from the games on the sheet.', pattern: '(straight', alsoCatches: ['a', 'b'] },
      { misses: [2], same: 'old', lesson: 'ignored' },
      { misses: [], same: null, lesson: 'From nothing.' },
    ] })) as never;
    const { added } = await writeRules({ rules: mine, pending, published: [], names: [], today: '2026-12-30', call });
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ lesson: 'Count a streak from the games on the sheet.', seen: 1 });
    expect(added[0].pattern).toBeUndefined();
    expect(mine[0].seen).toBe(2);
  });
});

describe('the next column', () => {
  const entry = { id: 'b', league: 'theleague', type: 'pecking-order', sentences: 40, wrong: 2, cut: 0, repeats: 1, misses: [{ text: 'Bad line.', why: 'not on the sheet' }] };

  it('reads every lesson and its own last mistakes', () => {
    const notes = writerNotes({ rules, ledger: [entry] }, { league: 'theleague', type: 'pecking-order', id: 'c' });
    expect(notes).toContain(rules[0].lesson);
    expect(notes).toContain('"Bad line." (not on the sheet)');
    expect(writerNotes({ rules, ledger: [entry] }, { league: 'archies', type: 'pecking-order', id: 'c' })).not.toContain('Bad line.');
  });

  it('is scored against the last one', () => {
    expect(scoreLine({ ...entry, wrong: 1 }, entry)).toContain('97.5% of the first draft was right (up from 95%)');
    // A checker that never answered must not score as a perfect draft.
    expect(scoreLine({ ...entry, unread: 12 }, entry)).toContain('not scored');
  });

  it('saves its score, and keeps its mistakes when no rule could be written', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'facts-'));
    const call = (async () => { throw new Error('down'); }) as never;
    const { misses, ...rest } = entry;
    const args = { id: 'b', league: 'theleague', type: 'pecking-order', review: { ...rest, misses }, published: [], names: [], call };
    await recordReview(root, args);
    await recordReview(root, { ...args, dryRun: true });
    const saved = await loadArticleRules(root);
    expect(saved.ledger).toHaveLength(1);
    expect(saved.pending).toEqual([{ text: 'Bad line.', why: 'not on the sheet', from: 'b' }]);
  });
});
