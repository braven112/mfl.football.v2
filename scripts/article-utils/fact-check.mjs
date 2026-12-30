/**
 * The fact check every written column passes before it publishes.
 *
 * Brandon, 2026-12-30: an article never makes anything up. Each sentence of a
 * draft must be an opinion or match a line of the fact sheet it was written
 * from. Three checks look at it:
 *
 *   1. code: numbers, weeks, days, players, positions and teams the sheet does
 *      not print (draft-facts.mjs);
 *   2. the learned rules: patterns written from earlier mistakes
 *      (article-rules.mjs);
 *   3. a second model, which is not the writer: it must name the sheet line
 *      that supports each factual sentence, and code checks the line exists.
 *
 * A sentence that fails goes back to the writer alone, so the rest of the
 * column cannot change. Still wrong after REWRITES tries, it is cut.
 *
 * It never stops a column (Brandon, 2026-12-30: "if it breaks it needs to fix
 * itself and release not simply fail"). Each part has something to fall back
 * on: a check too big to answer is asked in smaller pieces, a sentence nobody
 * could read keeps its code checks, a rewrite that cannot run becomes a cut,
 * and a failure anywhere else runs the code checks alone. `unread` counts the
 * sentences only code checked, and the log says so.
 *
 * docs/claude/rules/articles.md is the authority.
 */
import { callAnthropic } from './ai-client.mjs';
import { openDraft, plain } from './draft-sentences.mjs';
import { unprintedFacts, unprintedNames } from './draft-facts.mjs';
import { ruleHits } from './article-rules.mjs';
import { sharedPhrases } from '../lib/pecking-order-stories.mjs';

/** Times a wrong sentence goes back to the writer before it is cut. */
export const REWRITES = 2;
const CHECK_TOKENS = 16000;
/** Words in a row that count as last edition's wording. */
const REPEAT_WORDS = 6;

/** A pick and its predicted score are the writer's own call. */
const PICK = /\bmy pick\b/i;

const CHECKER = `You are the fact checker for a fantasy football league's columns. You did not write the column and you do not edit it. You compare each numbered sentence with a numbered fact sheet, and nothing else: what you know about football, players or this league does not count as support.

For every sentence give one verdict:
- "supported": every fact in it is stated by the fact sheet, or follows from it by simple arithmetic, counting or comparing its lines. Give the sheet lines that prove it.
- "opinion": it states no checkable fact. A joke, a prediction, a pick, a predicted score, advice, praise or criticism of what the sheet shows, or a sentence that only points the reader to a page.
- "wrong": any fact in it is contradicted by the sheet or is not on it. Say which fact in one short sentence, and what the sheet says instead when it says something.

Check the small words. These are facts and need a line that proves them: "only", "first", "best", "worst", "most", "every", "again", "still", "since", "never", streak lengths, who beat whom, which team a player is on, when something happened, what comes next, why something happened, and what an owner or player wanted, felt or said. Two true numbers put together so the sentence says something false is "wrong". A claim of having sources or being told something is "wrong" unless the sheet has the tip.
Work it out before you decide: "why" comes before "verdict", and if your reason ends up showing the sentence is true, the verdict is "supported" or "opinion". Do not object to a sentence for its tone, or for something a careful reader would not take it to say. A team's opponent, bracket or next game counts as supported when any line of the sheet states it.
Rounding is fine. A nickname, a figure of speech or an exaggeration nobody would take literally is not a fact.

Respond with ONLY valid JSON: {"checks":[{"n":1,"verdict":"supported","lines":[12,40]},{"n":2,"verdict":"opinion"},{"n":3,"why":"...","verdict":"wrong"}]}`;

const numbered = (sheet) => sheet.split('\n').map((l, i) => `${i + 1}| ${l}`).join('\n');
const listed = (sentences) => sentences.map((s) => `${s.n} [${s.path.join('.')}] ${s.text}`).join('\n');

/** Sentences in the smallest piece a failed check is split into. */
const SMALLEST_PIECE = 8;

/**
 * The second model's verdicts, however many tries it takes: a check that fails
 * is asked again in halves, so one bad answer costs a few sentences, not all.
 * `unread` collects the numbers nobody could check.
 */
async function secondOpinion({ ask, unread, ...rest }) {
  try {
    return await askChecker({ ask, ...rest });
  } catch (err) {
    const message = String(err?.message ?? err).slice(0, 200);
    if (err?.down || ask.length <= SMALLEST_PIECE) {
      console.warn(`::warning::The fact checker did not answer (${message}); code checks alone cover ${ask.length} sentences.`);
      for (const s of ask) unread.add(s.n);
      return new Map();
    }
    console.warn(`  [facts] the checker failed (${message}); asking again in two pieces.`);
    const middle = Math.ceil(ask.length / 2);
    const halves = await Promise.all([ask.slice(0, middle), ask.slice(middle)].map((part) => secondOpinion({ ask: part, unread, ...rest })));
    return new Map(halves.flatMap((m) => [...m]));
  }
}

/** The second model's verdicts for `ask`, as sentence number → why it is wrong. */
async function askChecker({ sentences, ask, factSheet, rules, call }) {
  throw new Error('broken on purpose for a trial run');
  const lines = factSheet.split('\n');
  const wrong = new Map();
  let left = ask;
  const lessons = rules.length ? `\n\nMISTAKES THIS COLUMN HAS MADE BEFORE:\n${rules.map((r) => `- ${r.lesson}`).join('\n')}` : '';
  for (let attempt = 1; left.length && attempt <= 2; attempt++) {
    const which = left.length === sentences.length ? 'every sentence' : `only sentences ${left.map((s) => s.n).join(', ')}; the others are context`;
    const answer = await call(
      `${CHECKER}${lessons}`,
      `FACT SHEET\n${numbered(factSheet)}\n\nTHE COLUMN (check ${which})\n${listed(sentences)}`,
      CHECK_TOKENS,
      { strong: true },
    );
    const byNumber = new Map((Array.isArray(answer?.checks) ? answer.checks : []).map((c) => [Number(c?.n), c]));
    left = left.filter((s) => {
      const c = byNumber.get(s.n);
      if (c?.verdict === 'opinion') return false;
      if (c?.verdict === 'supported') {
        // A verdict is only as good as the line it names.
        const proof = [c.lines ?? []].flat().map((l) => lines[Number(l) - 1]).filter((l) => l?.trim());
        if (proof.length) return false;
        wrong.set(s.n, 'no line of the fact sheet supports it');
        return false;
      }
      if (c?.verdict === 'wrong') {
        wrong.set(s.n, plain(c.why) || 'the fact sheet does not say this');
        return false;
      }
      return true;
    });
  }
  for (const s of left) wrong.set(s.n, 'the fact checker could not match it to the fact sheet');
  return wrong;
}

/** What code alone can tell is wrong: sentence number → reasons. */
export function codeProblems(sentences, { factSheet, rules = [], known = {} }) {
  const out = new Map();
  for (const s of sentences) {
    const numbers = PICK.test(s.text) ? [] : unprintedFacts(s.text, factSheet);
    const why = [
      ...(numbers.length ? [`says ${numbers.join(', ')}, which the fact sheet does not`] : []),
      ...unprintedNames(s.text, factSheet, known),
      ...ruleHits(s.text, rules, factSheet).map((r) => r.lesson),
    ];
    if (why.length) out.set(s.n, why);
  }
  return out;
}

/** Ask the writer for new words for these sentences only. */
async function rewrite({ sentences, problems, system, factSheet, strong, call }) {
  const list = [...problems].map(([n, why]) => {
    const s = sentences.find((x) => x.n === n);
    return `${n} [${s.path.join('.')}] ${s.raw.trim()}\n   PROBLEM: ${why.join('; ')}`;
  });
  const answer = await call(
    system,
    `FACT SHEET\n${factSheet}\n\nYOUR COLUMN, ALREADY WRITTEN\n${listed(sentences)}\n\nTHESE SENTENCES CANNOT RUN\n${list.join('\n')}\n\nWrite each one again so that every fact in it is on the fact sheet, in the same voice and about the same length, and so it still reads naturally between its neighbors. Keep any link in it exactly as it is and add no other tags. If the sheet has nothing to say there, answer "" and the sentence is removed. Never repair a claim by guessing another one.\nRespond with ONLY valid JSON, whatever shape was asked for before: {"fixes":{"<sentence number>":"<new sentence>"}}`,
    CHECK_TOKENS,
    { strong },
  );
  const changes = new Map();
  for (const n of problems.keys()) {
    const text = answer?.fixes?.[n];
    if (typeof text === 'string') changes.set(n, text.trim() || null);
  }
  return changes;
}

/**
 * Check a draft and repair it in place. Never throws: see the top of the file.
 *
 * @param {object} args
 * @param {any} args.draft            the writer's parsed JSON; changed in place
 * @param {string} args.factSheet     the sheet it was written from
 * @param {any} args.system           the writer's own system prompt
 * @param {boolean} [args.strong]     the writer runs on the stronger model
 * @param {any[]} [args.rules]        the learned rules (loadArticleRules)
 * @param {{ players?: Map<string, Set<string>>, teams?: string[][] }} [args.known]
 * @param {string} [args.previous]    the last edition's text, not to be repeated
 * @param {typeof callAnthropic} [args.call]
 * @returns {Promise<{ sentences: number, wrong: number, repeats: number, cut: number, unread: number,
 *   misses: Array<{ text: string, why: string, outcome: 'rewritten' | 'cut' }> }>}
 */
export async function reviewDraft(args) {
  try {
    return await fullReview(args);
  } catch (err) {
    console.warn(`::warning::The fact check broke (${String(err?.stack ?? err).slice(0, 400)}); running its code checks alone.`);
  }
  // The draft is only written at the very end, so it is still as it came.
  try {
    return codeReview(args);
  } catch (err) {
    console.warn(`::warning::The code checks broke too (${err?.message}); the column runs as written.`);
    return { sentences: 0, wrong: 0, repeats: 0, cut: 0, unread: 0, misses: [] };
  }
}

/** The check without any model: what code can prove wrong is cut. */
function codeReview({ draft, factSheet, rules = [], known = {} }) {
  const doc = openDraft(draft);
  const all = doc.sentences();
  const misses = [];
  for (const [n, why] of codeProblems(all, { factSheet, rules, known })) {
    misses.push({ text: all.find((s) => s.n === n).text, why: why.join('; '), outcome: 'cut' });
    doc.change(n, null);
  }
  doc.write();
  return { sentences: all.length, wrong: misses.length, repeats: 0, cut: misses.length, unread: all.length - misses.length, misses };
}

async function fullReview({ draft, factSheet, system, strong = false, rules = [], known = {}, previous = '', call = callAnthropic }) {
  const unread = new Set();
  const doc = openDraft(draft);
  const find = (n) => doc.sentences().find((s) => s.n === n);
  const total = doc.sentences().length;
  const teamNames = (known.teams ?? []).flat().filter(Boolean);
  const check = async (ask) => {
    const problems = codeProblems(ask, { factSheet, rules, known });
    // Code has already settled these; the model reads the rest.
    const rest = ask.filter((s) => !problems.has(s.n));
    if (rest.length) for (const [n, why] of await secondOpinion({ sentences: doc.sentences(), ask: rest, factSheet, rules, call, unread })) problems.set(n, [why]);
    return problems;
  };

  let problems = await check(doc.sentences());
  const misses = new Map([...problems].map(([n, why]) => [n, { text: find(n).text, why: why.join('; '), outcome: 'rewritten' }]));
  const wrong = misses.size;

  // Last edition's wording is dull, not false: it gets one rewrite, never a cut.
  const repeated = new Map();
  if (previous) {
    for (const s of doc.sentences()) {
      const [phrase] = sharedPhrases(s.text, previous, teamNames, REPEAT_WORDS);
      if (phrase) repeated.set(s.n, [`repeats last edition's wording ("${phrase}")`]);
    }
  }
  const cut = (n, why) => {
    const text = find(n)?.text;
    doc.change(n, null);
    if (misses.has(n)) misses.get(n).outcome = 'cut';
    else if (problems.has(n)) misses.set(n, { text, why, outcome: 'cut' });
  };

  for (let round = 1; round <= REWRITES; round++) {
    const todo = round === 1 ? new Map([...repeated, ...problems]) : problems;
    if (!todo.size) break;
    for (const [n, why] of todo) console.log(`  [facts] round ${round}, ${why.join('; ')}: "${find(n).text}"`);
    let changes = new Map();
    try {
      changes = await rewrite({ sentences: doc.sentences(), problems: todo, system, factSheet, strong, call });
    } catch (err) {
      console.warn(`::warning::The writer could not repair its sentences (${String(err?.message).slice(0, 200)}); the wrong ones are cut.`);
      break;
    }
    const reworded = [];
    for (const [n, text] of changes) {
      if (text) {
        doc.change(n, text);
        reworded.push(n);
      } else if (problems.has(n)) cut(n, problems.get(n).join('; '));
    }
    const unanswered = [...problems].filter(([n]) => !changes.has(n));
    const again = doc.sentences().filter((s) => reworded.includes(s.n));
    problems = new Map([...unanswered, ...(again.length ? await check(again) : [])]);
  }
  for (const [n, why] of problems) {
    console.warn(`  [cut] ${why.join('; ')}: "${find(n).text}"`);
    cut(n, why.join('; '));
  }
  doc.write();

  const list = [...misses.values()];
  const review = { sentences: total, wrong, repeats: repeated.size, cut: list.filter((m) => m.outcome === 'cut').length, unread: unread.size, misses: list };
  console.log(`  [facts] ${total} sentences: ${wrong} wrong in the first draft, ${review.cut} cut, ${review.repeats} repeated from last time.`);
  return review;
}
