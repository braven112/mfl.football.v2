import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { openDraft, splitSentences } from '../scripts/article-utils/draft-sentences.mjs';
import { unprintedNames, playerPositions } from '../scripts/article-utils/draft-facts.mjs';
import { reviewDraft } from '../scripts/article-utils/fact-check.mjs';

/**
 * No column publishes a sentence our data does not support (Brandon,
 * 2026-12-30). The models are stand-ins here: what is pinned is what the code
 * does with their answers. docs/claude/rules/articles.md
 */
const SHEET = ['Week 16', 'Rockets beat Comets 120.55-98.10', 'QB Josh Allen scored 31.20 for Rockets', 'My pick is up to the writer'].join('\n');
const players = playerPositions({ players: { player: [
  { name: 'Allen, Josh', position: 'QB' }, { name: 'St. Brown, Amon-Ra', position: 'WR' }, { name: 'Walker III, Kenneth', position: 'RB' },
] } });
const known = { players, teams: [['Rockets'], ['Comets'], ['Meteors']] };

type Verdict = { verdict: string; lines?: number[]; why?: string };
/** A checker that answers by sentence text, and a writer with set fixes. */
function models(verdictOf: (text: string) => Verdict | null, fixes: Array<Record<string, string>> = []) {
  const seen = { checks: 0, rewrites: 0 };
  const call = async (_system: unknown, user: string) => {
    if (user.includes('THESE SENTENCES CANNOT RUN')) return { fixes: fixes[seen.rewrites++] ?? {} };
    seen.checks++;
    const column = user.slice(user.indexOf('THE COLUMN'));
    const checks = [...column.matchAll(/^(\d+) \[[^\]]*\] (.*)$/gm)]
      .map((m) => ({ n: Number(m[1]), ...(verdictOf(m[2]) ?? { verdict: '' }) }))
      .filter((c) => c.verdict);
    return { checks };
  };
  return { call: call as never, seen };
}
const fine = () => ({ verdict: 'supported', lines: [2] });
const review = (draft: unknown, m: ReturnType<typeof models>, more = {}) =>
  reviewDraft({ draft, factSheet: SHEET, system: 'voice', known, call: m.call, ...more });

describe('cutting a draft into sentences', () => {
  it('keeps names, scores and initials whole, and loses nothing', () => {
    const text = '<p>WR, Amon-Ra St. Brown had 21.4. T.J. Hockenson is No. 4! <a href="/x">See it.</a></p>';
    expect(splitSentences(text)).toHaveLength(3);
    expect(splitSentences(text).join('')).toBe(text);
  });

  it('cuts a sentence and leaves the tags and the rest of the paragraph', () => {
    const draft = { headline: 'A. B. C', games: [{ matchup: 2, paragraphs: ['First one. Second one.', 'Only this one.'] }], content: ['<p>Keep this. Lose this <a href="/x">link</a>.</p>'] };
    const doc = openDraft(draft);
    const n = (t: string) => doc.sentences().find((s) => s.text.startsWith(t))!.n;
    doc.change(n('Lose'), null);
    doc.change(n('Second'), 'Another one.');
    doc.change(n('Only'), null);
    doc.write();
    expect(draft).toEqual({ headline: 'A. B. C', games: [{ matchup: 2, paragraphs: ['First one. Another one.'] }], content: ['<p>Keep this.</p>'] });
  });
});

describe('names the sheet does not carry', () => {
  it('catches a real player, a team and a wrong position', () => {
    expect(unprintedNames('Amon-Ra St. Brown went off.', SHEET, known)).toHaveLength(1);
    expect(unprintedNames("Kenneth Walker III's day was quiet.", SHEET, known)).toHaveLength(1);
    expect(unprintedNames('The Meteors are next.', SHEET, known)).toHaveLength(1);
    expect(unprintedNames('RB, Josh Allen did it all.', SHEET, known)).toEqual(['Josh Allen plays QB, not RB']);
    expect(unprintedNames('QB, Josh Allen carried the Rockets.', SHEET, known)).toEqual([]);
  });
});

describe('the fact check', () => {
  it('leaves a true column alone', async () => {
    const draft = { headline: 'Rockets win', content: ['<p>Rockets beat Comets 120.55-98.10. Boom.</p>'] };
    const m = models((t) => (t === 'Boom.' ? { verdict: 'opinion' } : fine()));
    const before = structuredClone(draft);
    expect(await review(draft, m)).toMatchObject({ sentences: 3, wrong: 0, cut: 0 });
    expect(draft).toEqual(before);
    expect(m.seen.rewrites).toBe(0);
  });

  it('sends only the wrong sentence back, and publishes the fixed one', async () => {
    const draft = { headline: 'Rockets win', content: ['<p>Rockets won their fifth straight. Boom.</p>'] };
    const m = models((t) => (/fifth/.test(t) ? { verdict: 'wrong', why: 'no streak on the sheet' } : fine()), [{ 2: 'Rockets beat Comets by 22.' }]);
    const r = await review(draft, m);
    expect(draft.content).toEqual(['<p>Rockets beat Comets by 22. Boom.</p>']);
    expect(r).toMatchObject({ wrong: 1, cut: 0, misses: [{ text: 'Rockets won their fifth straight.', outcome: 'rewritten' }] });
  });

  it('cuts a sentence that is still wrong after its rewrites', async () => {
    const draft = { headline: 'Rockets win', content: ['<p>Rockets won their fifth straight. Boom.</p>'] };
    const m = models((t) => (/straight/.test(t) ? { verdict: 'wrong', why: 'no' } : fine()), [{ 2: 'Six straight now.' }, { 2: 'Seven straight now.' }]);
    expect(await review(draft, m)).toMatchObject({ wrong: 1, cut: 1 });
    expect(draft.content).toEqual(['<p>Boom.</p>']);
  });

  it('does not take the checker at its word: a line that is not there supports nothing', async () => {
    const draft = { headline: 'Rockets win', content: ['<p>Comets quit.</p>'] };
    const m = models((t) => (/quit/.test(t) ? { verdict: 'supported', lines: [99] } : fine()));
    expect((await review(draft, m)).cut).toBe(1);
  });

  it('treats a sentence the checker skipped as unproven', async () => {
    const draft = { headline: 'Rockets win', content: ['<p>Comets quit.</p>'] };
    const m = models((t) => (/quit/.test(t) ? null : fine()));
    expect((await review(draft, m)).cut).toBe(1);
  });

  it('catches a wrong score without the checker, and leaves a predicted one', async () => {
    const draft = { headline: 'Rockets win', games: [{ paragraphs: ['Rockets scored 144.20 points.', 'My pick: Rockets, 98-91.'] }] };
    const r = await review(draft, models(fine));
    expect(r.misses.map((m: { text: string }) => m.text)).toEqual(['Rockets scored 144.20 points.']);
    expect(draft.games[0].paragraphs).toEqual(['My pick: Rockets, 98-91.']);
  });

  it('does not let a column through when the checker cannot run', async () => {
    const call = (async () => { throw new Error('overloaded'); }) as never;
    await expect(reviewDraft({ draft: { headline: 'Rockets win' }, factSheet: SHEET, system: '', call })).rejects.toThrow('overloaded');
  });

  it('rewords last edition\'s line but never cuts it', async () => {
    const previous = 'Nobody in this league plays the late window better than they do.';
    const draft = { headline: 'Rockets win', content: [previous] };
    const r = await review(draft, models(() => ({ verdict: 'opinion' })), { previous });
    expect(r).toMatchObject({ wrong: 0, repeats: 1, cut: 0 });
    expect(draft.content).toEqual([previous]);
  });
});

describe('every column goes through it', () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

  it('the weekly runner checks the draft before it builds the post', () => {
    const src = read('scripts/schefter-weekly-articles.mjs');
    expect(src.indexOf('await reviewDraft(')).toBeGreaterThan(0);
    expect(src.indexOf('await reviewDraft(')).toBeLessThan(src.indexOf('mod.buildPost(aiOutput'));
  });

  it('the Pecking Order and its season finale do too', () => {
    expect(read('scripts/generate-pecking-order.mjs').match(/await reviewDraft\(/g)).toHaveLength(2);
  });

  it('no column is told to claim a source it does not have', () => {
    const base = read('scripts/article-utils/ai-client.mjs');
    expect(base).toContain('NO INVENTED SOURCES');
    expect(base).not.toMatch(/- (?:Use )?"I'm told/);
  });
});
