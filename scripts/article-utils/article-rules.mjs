/**
 * What the columns learn from their own mistakes.
 *
 * Brandon, 2026-12-30: the writer adds a rule whenever it was not following
 * the data, and every article is better than the one before. So each sentence
 * the fact check (fact-check.mjs) caught is kept, and after the column is
 * written the model turns it into a rule. A rule has two halves:
 *
 *   - `lesson`: one line every later writer and fact checker reads;
 *   - `pattern`: a regular expression code runs on every later sentence. It
 *     goes in only if `vetPattern` passes it: it must catch the bad sentence
 *     and two like it, and must match nothing in the columns already
 *     published. A rule whose pattern fails keeps its lesson.
 *
 * Rules are DATA, never code, because they are written and switched on with
 * nobody watching. data/article-facts/rules.json holds them and ledger.json
 * holds each column's score; tests/article-rules.test.ts replays every rule
 * against its own examples.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { callAnthropic } from './ai-client.mjs';
import { plain, splitSentences } from './draft-sentences.mjs';

export const FACTS_DIR = 'data/article-facts';
/** Lessons one prompt carries, most repeated first. */
const LESSONS_SHOWN = 25;
const MAX_LEDGER = 200;
const MAX_PENDING = 40;
const MAX_PATTERN = 200;
/** One pattern over every published sentence; anything slower is a runaway. */
const VET_MS = 2000;

const fileOf = (root, name) => path.join(root, FACTS_DIR, name);
async function read(root, name, fallback) {
  let raw;
  try {
    raw = await fs.readFile(fileOf(root, name), 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return fallback;
    throw err;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    // The column still runs, but nothing is saved: writing over it would lose every rule.
    console.warn(`::warning::${FACTS_DIR}/${name} cannot be read (${err.message}); this column runs without it.`);
    return { ...fallback, broken: true };
  }
}

/** @returns {Promise<{ rules: any[], pending: any[], ledger: any[], broken: boolean }>} */
export async function loadArticleRules(root) {
  const saved = await read(root, 'rules.json', { rules: [], pending: [] });
  const scores = await read(root, 'ledger.json', { articles: [] });
  return { rules: saved.rules ?? [], pending: saved.pending ?? [], ledger: scores.articles ?? [], broken: Boolean(saved.broken || scores.broken) };
}

const compile = (pattern) => new RegExp(pattern, 'i');

/** The rules a sentence breaks. `unless` is what makes it fine: a pattern the fact sheet matches. */
export function ruleHits(sentence, rules, factSheet = '') {
  return rules.filter((r) => r.pattern && compile(r.pattern).test(sentence) && !(r.unless && compile(r.unless).test(factSheet)));
}

/**
 * Whether a pattern may run on its own. Returns the reason it may not, or null.
 *
 * @param {string} pattern
 * @param {{ mustCatch: string[], published: string[], names?: string[] }} against
 *   published: every sentence already published; names: teams, which no general rule mentions
 */
export function vetPattern(pattern, { mustCatch, published, names = [] }) {
  if (typeof pattern !== 'string' || !pattern.trim()) return 'no pattern';
  if (pattern.length > MAX_PATTERN) return 'too long';
  if (mustCatch.length < 3) return 'fewer than two other examples';
  if (names.some((n) => n && pattern.toLowerCase().includes(n.toLowerCase()))) return 'names a team';
  let re;
  try {
    re = compile(pattern);
  } catch {
    return 'not a valid pattern';
  }
  if (re.test('')) return 'matches everything';
  // vm's timeout interrupts a runaway pattern; a plain .test() cannot be stopped.
  const run = (texts) => vm.runInNewContext('texts.findIndex((t) => new RegExp(p, "i").test(t))', { texts, p: pattern }, { timeout: VET_MS });
  try {
    for (const bad of mustCatch) if (run([bad]) < 0) return `does not catch "${bad}"`;
    const hit = run(published);
    if (hit >= 0) return `flags a published sentence: "${published[hit]}"`;
    // The "!" makes the match fail at the very end, which is when a bad pattern explodes.
    run(['a', ' a', 'ab ', '1', 'a1 ', ' '].map((x) => `${x.repeat(200)}!`));
  } catch {
    return 'too slow';
  }
  return null;
}

/** Every sentence in a feed's articles and the Pecking Order's issues. */
export function publishedSentences({ posts = [], issues = [] }) {
  const out = [];
  const take = (v) => {
    if (typeof v === 'string') out.push(...splitSentences(v).map(plain).filter(Boolean));
    else if (v && typeof v === 'object') Object.values(v).forEach(take);
  };
  for (const p of posts) if (p?.type === 'article') take([p.headline, p.body, p.content, p.intro, p.grades]);
  for (const i of issues) take([i.headline, i.lede, (i.rankings ?? []).map((r) => r.blurb), Object.values(i.awards ?? {}).map((a) => a?.blurb), i.finale?.stories]);
  return out;
}

const PROPOSER = `You maintain the rules for a fantasy football league's AI-written columns. A fact checker caught the sentences below in first drafts. Turn each kind of mistake into a rule that stops the next writer from making it.

For each rule:
- "misses": the numbers of the sentences it comes from. Group sentences that share a mistake.
- "same": the id of an existing rule that already covers it, or null. Prefer an existing rule; a new one must teach something new.
- "lesson": one plain sentence telling a writer what to do, true for any team, week and league. No team or player names, no numbers from the sentence.
- "pattern": a JavaScript regular expression, case-insensitive, no slashes, under 200 characters, that catches this kind of wrong sentence by its wording. Most mistakes cannot be seen in the wording alone: answer null unless a correct sentence would almost never be worded that way.
- "unless": a pattern which, when the fact sheet matches it, makes the wording fine; or null.
- "alsoCatches": with a pattern, two other invented wrong sentences it must catch, with different teams and wording.
Leave a sentence out of every rule when the checker looks mistaken or the slip teaches nothing general.

Respond with ONLY valid JSON: {"rules":[{"misses":[1],"same":null,"lesson":"...","pattern":null,"unless":null,"alsoCatches":[]}]}`;

const slug = (lesson) => lesson.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 6).join('-');

/**
 * Turn pending misses into rules. Changes and returns `rules`.
 * @param {{ rules: any[], pending: any[], published: string[], names: string[], today: string, call?: typeof callAnthropic }} args
 */
export async function writeRules({ rules, pending, published, names, today, call = callAnthropic }) {
  if (!pending.length) return { rules, added: [] };
  const answer = await call(
    PROPOSER,
    `EXISTING RULES\n${rules.map((r) => `${r.id}: ${r.lesson}`).join('\n') || 'none'}\n\nCAUGHT SENTENCES\n${pending.map((m, i) => `${i + 1} "${m.text}"\n   WRONG BECAUSE: ${m.why}`).join('\n')}`,
    8000,
    { strong: true },
  );
  const added = [];
  for (const r of Array.isArray(answer?.rules) ? answer.rules : []) {
    const from = [r?.misses ?? []].flat().map((n) => pending[Number(n) - 1]).filter(Boolean);
    if (!from.length) continue;
    const old = rules.find((x) => x.id === r.same);
    if (old) {
      old.seen += from.length;
      continue;
    }
    const lesson = plain(r.lesson);
    if (!lesson || lesson.length > 300 || names.some((n) => n && lesson.includes(n))) continue;
    const alsoCatches = [r.alsoCatches ?? []].flat().filter((x) => typeof x === 'string' && x.trim());
    let id = slug(lesson);
    while (rules.some((x) => x.id === id)) id += '-2';
    /** @type {any} */
    const rule = { id, lesson, added: today, seen: from.length, example: from[0] };
    if (r.pattern) {
      let why = vetPattern(r.pattern, { mustCatch: [from[0].text, ...alsoCatches], published, names });
      if (!why && r.unless) {
        try {
          if (compile(r.unless).test('')) why = 'its exception always applies';
        } catch {
          why = 'its exception is not a valid pattern';
        }
      }
      if (!why) Object.assign(rule, { pattern: r.pattern, ...(r.unless ? { unless: r.unless } : {}), alsoCatches });
      else console.log(`  [rules] ${id}: kept as a lesson only (pattern ${why}).`);
    }
    rules.push(rule);
    added.push(rule);
  }
  return { rules, added };
}

/** Share of the first draft's sentences that were right, 0-100. Null when some were never fully checked. */
export const accuracy = (a) => (a?.sentences && !a.unread ? Math.round(((a.sentences - a.wrong) / a.sentences) * 1000) / 10 : null);

/** The last time this league ran this column, newest first in the ledger. */
export const lastEdition = (ledger, { league, type, id }) => ledger.find((a) => a.league === league && a.type === type && a.id !== id) ?? null;

/** What the writer reads before a new edition: every lesson, and how the last one went. */
export function writerNotes({ rules, ledger }, { league, type, id }) {
  const lessons = [...rules].sort((a, b) => b.seen - a.seen).slice(0, LESSONS_SHOWN);
  const last = lastEdition(ledger, { league, type, id });
  const out = [];
  if (lessons.length) out.push(`LESSONS FROM PAST COLUMNS (each one is a mistake that was caught; do not make it again):\n${lessons.map((r) => `- ${r.lesson}`).join('\n')}`);
  if (last?.misses.length) {
    out.push(`YOUR LAST EDITION'S FIRST DRAFT HAD ${last.wrong} WRONG SENTENCE${last.wrong === 1 ? '' : 'S'}. This one should have none:\n${last.misses.slice(0, 8).map((m) => `- "${m.text}" (${m.why})`).join('\n')}`);
  }
  out.push('Every sentence is checked against the fact sheet before the column publishes. If the sheet does not say it, leave it out: a shorter column is better than a guess.');
  return `\n\n${out.join('\n\n')}`;
}

/** One line on how this edition did against the last. */
export function scoreLine(entry, last) {
  const now = accuracy(entry);
  const before = accuracy(last);
  if (now == null) return `${entry.league} ${entry.type}: not scored, because the checker did not answer and ${entry.unread} of ${entry.sentences} sentences had code checks only; ${entry.wrong} caught, ${entry.cut} cut.`;
  const versus = before == null ? 'first edition scored' : now > before ? `up from ${before}%` : now < before ? `down from ${before}%` : 'same as last time';
  return `${entry.league} ${entry.type}: ${now}% of the first draft was right (${versus}); ${entry.wrong} caught, ${entry.cut} cut, ${entry.repeats} repeated.`;
}

/**
 * Save a column's score and learn from it. Learning is best effort: a model
 * that cannot be reached leaves the misses pending for the next column, and any
 * other failure is only logged, because the column is already written by now.
 *
 * @param {string} root
 * @param {{ id: string, league: string, type: string, review: any, published: string[], names: string[], now?: Date, dryRun?: boolean, call?: typeof callAnthropic }} args
 */
export async function recordReview(root, args) {
  try {
    return await record(root, args);
  } catch (err) {
    console.warn(`::warning::Could not save this column's fact-check score (${err?.message}). The column is not affected.`);
    return null;
  }
}

async function record(root, { id, league, type, review, published, names, now = new Date(), dryRun = false, call = callAnthropic }) {
  if (!review?.sentences) return null;
  const { rules, pending, ledger, broken } = await loadArticleRules(root);
  const at = now.toISOString();
  const entry = { id, league, type, at, ...review };
  const line = scoreLine(entry, lastEdition(ledger, { league, type, id }));
  console.log(`  [score] ${line}`);

  let left = [...pending, ...review.misses.map(({ text, why }) => ({ text, why, from: id }))].slice(-MAX_PENDING);
  let added = [];
  try {
    ({ added } = await writeRules({ rules, pending: left, published, names, today: at.slice(0, 10), call }));
    left = [];
  } catch (err) {
    console.warn(`  [rules] could not write rules (${err.message}); ${left.length} mistakes wait for the next column.`);
  }
  for (const r of added) console.log(`  [rules] new ${r.pattern ? 'check' : 'lesson'}: ${r.lesson}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n${added.map((r) => `  - New ${r.pattern ? 'check' : 'lesson'}: ${r.lesson}\n`).join('')}`);
  }
  if (dryRun || broken) return { entry, added };
  const write = async (name, value) => {
    await fs.mkdir(path.join(root, FACTS_DIR), { recursive: true });
    await fs.writeFile(fileOf(root, name), `${JSON.stringify(value, null, 2)}\n`);
  };
  await write('rules.json', { rules, pending: left });
  await write('ledger.json', { articles: [entry, ...ledger.filter((a) => a.id !== id || a.league !== league)].slice(0, MAX_LEDGER) });
  return { entry, added };
}
