/**
 * Buck in the group chat — the pure half.
 *
 * Brandon, 2026-12-12: when someone in the league chat asks a history question
 * or makes a checkable claim ("this has to be the first time 4 teams have done
 * XYZ"), Buck Archives looks it up and Schefter posts the answer, with nobody
 * tagging either bot. Until he says otherwise every answer is a DRAFT he
 * approves on /live/buck-chat (`mode: 'approve'` in the registry lane).
 *
 * Everything here is deterministic and network-free so it can be pinned by
 * tests: the cheap prefilter, the detector's prompt and its parser, the
 * judge's prompt and its parser, and the text the chat finally sees. The
 * runner is scripts/buck-chat-listen.ts; storage is ./store.ts.
 *
 * Two rules the prompts carry, both Brandon's:
 *   - Buck names TEAMS, never owners (2026-11-26). The detector rewrites "my
 *     team" into the sender's team name, never a person's name.
 *   - Rules questions belong to Roger and the Constitution. Buck answers from
 *     results, trades and drafts only, so a rules question is "none" here.
 */

/** Detector confidence a message must reach before Buck spends a lookup on it. */
export const MIN_CONFIDENCE = 0.75;
/** Most messages sent to the detector in one call (the rest wait for the next run). */
export const MAX_BATCH = 40;
/** Earlier messages shown to the detector as context, never classified. */
export const CONTEXT_MESSAGES = 6;
/** Drafts (Buck lookups) per league per Pacific day — the cost ceiling. */
export const MAX_DRAFTS_PER_DAY = 10;
/** Posts to the chat per league per Pacific day (Brandon: 3). */
export const MAX_POSTS_PER_DAY = 3;
/** Data-gap build sessions per Pacific day, across every league. */
export const MAX_GAPS_PER_DAY = 1;
/** A draft older than this is not posted: the chat has moved on. */
export const STALE_AFTER_MS = 12 * 60 * 60 * 1000;
/** Longest rewritten question we will hand to Buck (or a public issue). */
export const MAX_QUESTION_CHARS = 240;

/**
 * Cheap, local "could this possibly be about league history?" test, so the
 * detector is not paid to read "lol" and "nice". Deliberately loose: it only
 * throws away what cannot be a question or a claim at all.
 */
export function worthClassifying(msg) {
  if (!msg || msg.sender_type === 'bot' || msg.sender_type === 'system') return false;
  const text = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (text.length < 15) return false;
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 4) return false;
  // A bare link, maybe with a word or two around it.
  if (/^\S*https?:\/\/\S+\S*$/.test(text)) return false;
  return true;
}

/**
 * The detector's prompt. Messages go in as numbered JSON lines; the model
 * answers with one JSON array and nothing else.
 *
 * @param {{ leagueName: string, context: Array<{id:string,name:string,text:string}>,
 *           messages: Array<{id:string,name:string,text:string,team?:string|null}> }} input
 */
export function buildDetectPrompt({ leagueName, context, messages }) {
  const system = [
    `You read the ${leagueName} fantasy football league's group chat and spot messages that ask about, or make a checkable claim about, THIS LEAGUE'S OWN HISTORY.`,
    '',
    'League history = past fantasy results in this league: seasons, standings, titles, playoff runs, weekly scores, head-to-head records, streaks, records and "firsts", trades, drafts, free-agent pickups, keepers, team histories.',
    '',
    'kind:',
    '- "question": someone asks about league history ("has anyone ever started 0-5 and made the playoffs?").',
    '- "claim": someone states something checkable about league history ("this has to be the first time 4 teams scored 150 and lost", "nobody has ever won back to back", "worst trade in league history" only when it names a measurable thing).',
    '- "none": everything else. That includes real NFL stats or news, predictions about the future, this week\'s live scores, opinions and trash talk with nothing countable in them, jokes, plans, and ANY question about league rules, the constitution, deadlines or how something works (those belong to the rules bot).',
    '',
    'For a question or claim, write "question": ONE standalone question Buck the league historian can answer from the record, under 200 characters. Turn a claim into the question that tests it ("first time 4 teams scored 150 and lost in one week" -> "How many times have 4 or more teams scored 150+ points and lost in the same week?"). Replace "I", "me", "my team", "we" with the sender\'s TEAM name when it is given; never use a person\'s name.',
    '',
    'confidence: 0 to 1, how sure you are this is a genuine, answerable league-history question or claim. Sarcasm and hyperbole with nothing to count score low.',
    '',
    'Answer with ONLY a JSON array, one object per numbered message, in order: {"id": "<id>", "kind": "question"|"claim"|"none", "question": "<string or empty>", "confidence": <number>}',
  ].join('\n');

  const ctx = context.length
    ? 'Earlier messages, for context only (do not classify these):\n' +
      context.map((m) => JSON.stringify({ name: m.name, text: m.text })).join('\n') +
      '\n\n'
    : '';
  const user =
    ctx +
    'Classify these messages:\n' +
    messages
      .map((m, i) => `${i + 1}. ${JSON.stringify({ id: m.id, name: m.name, team: m.team ?? null, text: m.text })}`)
      .join('\n');
  return { system, user };
}

/** First JSON array or object in a model reply, parsed; null when there is none. */
export function extractJson(text, open = '[') {
  if (typeof text !== 'string') return null;
  const close = open === '[' ? ']' : '}';
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * The detector's reply, reduced to the hits worth a lookup: known ids only,
 * a real kind, a usable question, and enough confidence. Anything malformed
 * is dropped rather than guessed at. A lower `minConfidence` gives the tuning
 * view (near misses) of the same reply.
 *
 * @param {string} text
 * @param {string[]} knownIds
 * @param {number} [minConfidence]
 * @returns {Array<{id:string, kind:'question'|'claim', question:string, confidence:number}>}
 */
export function parseDetection(text, knownIds, minConfidence = MIN_CONFIDENCE) {
  const rows = extractJson(text, '[');
  if (!Array.isArray(rows)) return [];
  const known = new Set(knownIds);
  const out = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = String(row.id ?? '');
    if (!known.has(id)) continue;
    if (row.kind !== 'question' && row.kind !== 'claim') continue;
    const question = typeof row.question === 'string' ? row.question.trim().replace(/\s+/g, ' ') : '';
    if (question.length < 10 || question.length > MAX_QUESTION_CHARS) continue;
    const confidence = Number(row.confidence);
    if (!Number.isFinite(confidence) || confidence < minConfidence) continue;
    out.push({ id, kind: row.kind, question, confidence });
  }
  return out;
}

/**
 * The judge's prompt: did Buck's lookup actually settle it, or did he come up
 * short because the record does not hold what was asked?
 */
export function buildJudgePrompt({ question, chatText, answer, steps }) {
  const system = [
    'You check whether a league historian actually answered a question from the league record.',
    '',
    'verdict:',
    '- "answered": the answer settles the question with numbers or names from the record.',
    '- "no-data": the answer says, or clearly shows, that the record does not hold what was needed (a stat, a season, a kind of move or event that is not tracked).',
    '- "unclear": anything else (hedged, off-topic, misread question).',
    '',
    'When verdict is "no-data", "missing" names the data or ability that would be needed, in one plain sentence (for example: "Per-week bench points are not in the history dataset.").',
    'claimHolds: for a claim, true when the record confirms it, false when it refutes it, null for a question.',
    '',
    'Answer with ONLY a JSON object: {"verdict": "answered"|"no-data"|"unclear", "missing": "<string or empty>", "claimHolds": true|false|null}',
  ].join('\n');
  const user = JSON.stringify({ chatMessage: chatText, question, answer, lookups: steps ?? [] }, null, 2);
  return { system, user };
}

/** @returns {{verdict:'answered'|'no-data'|'unclear', missing:string, claimHolds:boolean|null}} */
export function parseJudge(text) {
  const obj = extractJson(text, '{');
  const verdict = obj?.verdict;
  if (verdict !== 'answered' && verdict !== 'no-data' && verdict !== 'unclear') {
    return { verdict: 'unclear', missing: '', claimHolds: null };
  }
  const missing = typeof obj.missing === 'string' ? obj.missing.trim().slice(0, 400) : '';
  const claimHolds = obj.claimHolds === true ? true : obj.claimHolds === false ? false : null;
  return { verdict, missing, claimHolds };
}

/**
 * What Schefter posts. Buck's answer goes in WORD FOR WORD (Brandon: Schefter
 * quoting Buck; Buck's text is never rewritten by a persona), with a short
 * Schefter lead-in and the link to the full answer and its chart.
 */
export function formatChatPost({ kind, claimHolds, answer, url }) {
  let lead;
  if (kind === 'claim' && claimHolds === true) lead = '🚨 Ran it by Buck Archives, and the record backs it up:';
  else if (kind === 'claim' && claimHolds === false) lead = '🚨 Not so fast. Ran it by Buck Archives:';
  else lead = '🚨 Ran it by Buck Archives:';
  const body = String(answer ?? '').trim();
  return url ? `${lead}\n\n${body}\n\nFull answer and chart: ${url}` : `${lead}\n\n${body}`;
}

/** Stable key for a data gap, so the same missing thing is built once. */
export function gapFingerprint(league, missing) {
  const norm = String(missing ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let h = 0;
  for (const ch of `${league}:${norm}`) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return `${league}:${(h >>> 0).toString(36)}`;
}

/**
 * The GitHub issue for a data gap. The repo is PUBLIC, so this carries only
 * Buck's rewritten question (team names at most) and what was missing —
 * never the chat message, the sender, or anyone's name.
 */
export function gapIssue({ leagueSlug, question, missing, steps }) {
  const title = `Buck data gap (${leagueSlug}): ${missing.slice(0, 80)}`;
  const body = [
    'Buck Archives (Ask the History) could not answer a league-history question from the group chat because the data or ability is missing.',
    '',
    `**League:** \`${leagueSlug}\``,
    `**Question:** ${question}`,
    `**What was missing:** ${missing}`,
    '',
    '**Lookups Buck ran:**',
    ...(steps?.length ? steps.slice(0, 10).map((s) => `- ${s}`) : ['- (none)']),
    '',
    '**Task:** add the data and/or Ask the History ability so Buck can answer this kind of question for every league that has the data (`scripts/lib/derived-versions.mjs` versions each dataset; bump it when a shape changes). Read `docs/claude/insights/features/` for Ask the History first. Open a PR to `staging`; never merge.',
    '',
    '_Filed automatically by the Buck group-chat lane (scripts/buck-chat-listen.ts)._',
  ].join('\n');
  return { title, body, labels: ['buck-data-gap'] };
}
