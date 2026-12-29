/**
 * The Pecking Order — AI voice helpers.
 *
 * Builds the fact sheet, defines the prompt, and validates the AI's
 * structured output. The main generate-pecking-order.mjs orchestrates
 * the call to callAnthropic; this module is the deterministic surface
 * around it (so the unit tests don't need an API key).
 */

import { buildCachedSystem } from '../article-utils/ai-client.mjs';
import { articlePrompt } from '../article-utils/article-prompts.mjs';
import { isDefaultPersona } from '../../src/utils/persona.mjs';
import { toChatPlainText } from '../../src/utils/chat-plain-text.mjs';
import { capSentences, LEDE_MAX_SENTENCES } from '../../src/utils/pecking-order-lede.mjs';
import { spellOutShorthand, streakCoversRecord } from '../../src/utils/pecking-order-wording.mjs';
import { checkRankClaims, statRank } from '../../src/utils/pecking-order-claims.mjs';
import { FACT, findProblems, storyLines } from './pecking-order-stories.mjs';

// ─── Quality-gate constants ────────────────────────────────────────

export const HEADLINE_MAX = 100;
export const LEDE_MAX = 600;
export const BLURB_MAX = 240;

// Phrases that betray AI tells or break voice. Case-insensitive substring match.
export const BANNED_PHRASES = [
  "i'm an ai",
  'as an ai',
  "i am an ai",
  'as a language model',
  'large language model',
  "i cannot",
  'as claude',
  "i'm claude",
  'it appears that',
  'it seems that',
  'i hope this helps',
  'in conclusion',
];

// Curly/smart quotes break the schefter house style (existing rule).
const CURLY_QUOTE_RE = /[‘’“”]/;

// ─── Fact sheet builder ────────────────────────────────────────────

/**
 * Build a deterministic, structured fact sheet that the AI may reference.
 * The AI is instructed to use ONLY data from this sheet — no invention.
 *
 * @param {object} args
 * @param {object} args.issue — partial issue (rankings + awards), pre-AI.
 * @param {Map<string, object>} args.teams — franchiseId → team config.
 * @param {string} [args.leagueName] — league this issue belongs to.
 * @param {string} [args.leagueKind] — 'dynasty' (default) or 'redraft'.
 * @param {string} [args.voiceName] — the league persona's name (default Schefter).
 * @param {number|null} [args.topN] — write up only ranks 1..N (a big league).
 * @param {Map<string, any>|null} [args.stories] — buildTeamStories' output.
 * @returns {string} Plaintext fact sheet.
 */
export function buildFactSheet({
  issue,
  teams,
  leagueName = 'TheLeague',
  leagueKind = 'dynasty',
  voiceName = 'Claude Schefter',
  topN = null,
  stories = null,
}) {
  const size = issue.rankings.length;
  // A big league (archies: 99 teams) writes up only its top N; the sheet then
  // carries only those rows, and only their names, so the prompt stays a size
  // the model can answer in one call.
  const rows = topN ? issue.rankings.filter((r) => r.rank <= topN) : issue.rankings;
  const lines = [];
  lines.push(`THE PECKING ORDER FACT SHEET — ${issue.year} Week ${issue.week}`);
  lines.push('');
  lines.push(`League: ${leagueName} (${size} ${leagueKind} franchises). Voice: ${voiceName}.`);
  lines.push('');

  // ─ Rankings table ─
  lines.push(topN ? `=== RANKINGS (top ${rows.length} of ${size}) ===` : `=== RANKINGS (1-${size}) ===`);
  lines.push('Ranking formula: 50% all-play record + 50% last-3-weeks scoring. Season PPG is context only.');
  const playoffs = issue.playoffs ?? null;
  if (playoffs) lines.push(...playoffLines(playoffs, size));
  // The blurb key is on every row because the response is keyed by franchiseId
  // and nothing else in the sheet carries one. Without it the model invents
  // keys (or keys by team name), every blurb misses its row in applyAIVoice,
  // and the whole column silently falls back to templated voice — which is
  // exactly what shipped from launch until 2026-08-14.
  lines.push('Format: rank | team | trend | all-play % | all-play rank | record over the last three weeks | PPG over the last three weeks | scoring rank over the last three weeks | streak | season PPG | season scoring rank | season scoring margin | margin rank | blurb key');
  // A rank claim is a fact (Brandon, Dec 2026: two teams in one AFL column
  // were each "the league's best" in all-play). The writer gets every stat's
  // rank and the league leaders, and the generator rewrites any claim the
  // numbers don't support (src/utils/pecking-order-claims.mjs).
  lines.push('LEAGUE RANK CLAIMS: call a stat "the league\'s best", "the best in the league", "league-leading", "leads the league", "worst", "lowest" or "dead last" ONLY when that row\'s rank cell for that stat says 1st (or last) of the league. Only ONE team can be best in a stat; check the LEAGUE LEADERS list below. Otherwise give the true rank ("third-best", "ranks 11th") or no rank at all.');
  // Never stack two stats that say the same thing (Brandon, Nov 2026: a
  // 3-game winning streak already IS a 3-0 last three). Where the streak covers
  // the window, the record cell says so instead of handing the writer the
  // number, and the row carries other stats to reach for.
  lines.push('STAT VARIETY: never pair two stats that say the same thing. Where a row\'s record cell reads "covered by the streak", the streak already says it: do NOT state that record (no "3-0 over the last three" beside a 3-game or longer winning streak). Use a different stat from the row instead: a scoring rank, the season scoring margin, all-play %, PPG, or the trend.');
  // Ranks run over the whole league, even when the sheet carries only a top N.
  const scoringRank = rankBy(issue.rankings, (r) => r.metrics?.rolling3Ppg);
  const seasonScoringRank = rankBy(issue.rankings, (r) => r.metrics?.seasonPpg);
  const allPlayRank = rankBy(issue.rankings, (r) => r.metrics?.allPlayPct);
  const marginRank = rankBy(issue.rankings, (r) => r.metrics?.avgMargin);
  for (const r of rows) {
    const team = teams.get(r.franchiseId);
    const name = team?.name ?? r.franchiseId;
    const trend = r.previousRank == null
      ? 'new'
      : r.previousRank === r.rank
        ? 'flat'
        : r.previousRank > r.rank
          ? `up ${r.previousRank - r.rank} (was #${r.previousRank})`
          : `down ${r.rank - r.previousRank} (was #${r.previousRank})`;
    const ppg = r.metrics.rolling3Ppg != null ? r.metrics.rolling3Ppg.toFixed(1) : '—';
    const seasonPpg = r.metrics.seasonPpg != null ? r.metrics.seasonPpg.toFixed(1) : '—';
    const allPlay = r.metrics.allPlayPct != null ? `${(r.metrics.allPlayPct * 100).toFixed(1)}% all-play` : '—';
    const factsForBlurb = r.factsForBlurb || {}; // optional caller enrichment
    const rec = factsForBlurb.last3Record;
    const recStr = !rec
      ? '—'
      : streakCoversRecord(factsForBlurb.streak, rec)
        ? 'covered by the streak (do not repeat it)'
        : `${rec.wins}-${rec.losses}${rec.ties ? `-${rec.ties}` : ''} over the last three weeks`;
    const streakStr = factsForBlurb.streak && factsForBlurb.streak.length >= 2
      ? `${factsForBlurb.streak.length}-game ${factsForBlurb.streak.type === 'W' ? 'winning' : 'losing'} streak`
      : 'no active streak';
    const sRank = scoringRank.get(r.franchiseId);
    const sRankStr = sRank ? `${ordinal(sRank)} of ${size} in scoring over the last three weeks` : '—';
    const seasonRank = seasonScoringRank.get(r.franchiseId);
    const seasonRankStr = seasonRank ? `${ordinal(seasonRank)} of ${size} in season scoring` : '—';
    const margin = Number.isFinite(r.metrics.avgMargin)
      ? r.metrics.avgMargin >= 0
        ? `outscoring opponents by ${r.metrics.avgMargin.toFixed(1)} a game this season`
        : `outscored by ${(-r.metrics.avgMargin).toFixed(1)} a game this season`
      : '—';
    const apRank = allPlayRank.get(r.franchiseId);
    const apRankStr = apRank ? `${ordinal(apRank)} of ${size} in all-play` : '—';
    const mRank = marginRank.get(r.franchiseId);
    const mRankStr = mRank ? `${ordinal(mRank)} of ${size} in season scoring margin` : '—';
    lines.push(`#${r.rank} | ${name} | ${trend} | ${allPlay} | ${apRankStr} | ${recStr} | ${ppg} PPG over the last three weeks | ${sRankStr} | ${streakStr} | ${seasonPpg} season PPG | ${seasonRankStr} | ${margin} | ${mRankStr}${playoffs ? ` | ${playoffStatus(playoffs, r.franchiseId)}` : ''} | blurb key: ${r.franchiseId}`);
  }
  lines.push('');

  // ─ League leaders: who is first and last in each stat, over the whole league ─
  lines.push('=== LEAGUE LEADERS (the only teams that may be called best or worst in each stat) ===');
  const nameOf = (fid) => teams.get(fid)?.name ?? fid;
  const ends = (ranks) => {
    const vals = [...ranks.values()];
    if (!vals.length) return null;
    const last = Math.max(...vals);
    const at = (n) => [...ranks].filter(([, v]) => v === n).map(([fid]) => nameOf(fid)).join(', ');
    return `best: ${at(1)}; worst: ${at(last)}`;
  };
  for (const [label, ranks] of [
    ['All-play %', allPlayRank],
    ['PPG over the last three weeks', scoringRank],
    ['Season PPG', seasonScoringRank],
    ['Season scoring margin', marginRank],
  ]) {
    const line = ends(ranks);
    if (line) lines.push(`- ${label}: ${line}`);
  }
  const streaks = issue.rankings.map((r) => ({ fid: r.franchiseId, s: r.factsForBlurb?.streak })).filter((x) => x.s && x.s.length >= 2);
  for (const [type, label] of [['W', 'winning'], ['L', 'losing']]) {
    const of = streaks.filter((x) => x.s.type === type);
    if (!of.length) continue;
    const longest = Math.max(...of.map((x) => x.s.length));
    lines.push(`- Longest active ${label} streak (${longest}): ${of.filter((x) => x.s.length === longest).map((x) => nameOf(x.fid)).join(', ')}`);
  }
  lines.push('');

  if (stories) lines.push(...storyLines(rows, stories, nameOf));

  // ─ Awards (deterministic context) ─
  // The writer's surname ("Schefter" for the default persona, so the default
  // sheet is unchanged).
  const voiceSurname = voiceName.trim().split(/\s+/).pop() || voiceName;
  lines.push(`=== WEEKLY AWARDS (deterministic data — re-voice in ${voiceSurname} style) ===`);
  for (const [key, card] of Object.entries(issue.awards || {})) {
    if (!card) continue;
    const fid = card.franchiseId ?? card.homeId;
    const teamA = fid ? (teams.get(fid)?.nameMedium ?? fid) : '';
    const teamB = card.awayId ? (teams.get(card.awayId)?.nameMedium ?? card.awayId) : '';
    const recipient = teamB ? `${teamA} vs ${teamB}` : teamA;
    lines.push(`${key}: ${card.title} — ${recipient}`);
    lines.push(`  raw: ${card.blurb}`);
    if (card.metric) lines.push(`  metric: ${JSON.stringify(card.metric)}`);
  }
  lines.push('');

  // ─ Allowed name tokens (helps the model not invent) ─
  lines.push('=== ALLOWED FRANCHISE NAME TOKENS ===');
  // With a top-N cut, only the teams the sheet actually mentions: the ranked
  // rows plus every award's teams (an award can go to a team outside the top N).
  let named = teams;
  if (topN) {
    const ids = new Set(rows.map((r) => r.franchiseId));
    for (const card of Object.values(issue.awards || {})) {
      for (const id of [card?.franchiseId, card?.homeId, card?.awayId]) if (id) ids.add(id);
    }
    named = new Map([...teams].filter(([fid]) => ids.has(fid)));
  }
  for (const [fid, t] of named) {
    const aliases = (t.aliases || []).join(', ');
    lines.push(`- [${fid}] ${t.name} (also: ${[t.nameMedium, t.nameShort, t.abbrev, aliases].filter(Boolean).join(', ')})`);
  }
  lines.push('');

  return lines.join('\n');
}

/** What the playoffs did to the order, for the writer. Only in a playoff issue. */
function playoffLines(playoffs, size) {
  const n = playoffs.teams.length;
  const order = playoffs.champion
    ? playoffs.ordered
      ? `The playoffs are over. #1 is the CHAMPION; #1-#${n} are the playoff teams in their final order by combined playoff points.`
      : 'The playoffs are over. #1 is the CHAMPION.'
    : playoffs.ordered
      ? `#1-#${n} are the playoff teams, in order of combined playoff points so far. Nobody is eliminated until the last playoff week.`
      : playoffs.stage === 'field'
        ? `The playoffs start next week. #1-#${n} are the teams that made the playoffs, #${n + 1}-#${size} the teams that missed.${playoffs.byes.length ? ' A team with a first-round bye goes first.' : ''}`
        : `The playoffs are on. #1-#${n} are the only teams still alive for the championship.`;
  return [
    `PLAYOFF ORDER: ${order} Every other team ranks below them, whatever its numbers; the formula sets the order inside each group${playoffs.ordered ? ' below the playoff teams' : ''}.`,
    'Each row ends with its playoff status. It is a fact: never say or hint that a team whose status is not a title one can still win the title or make the playoffs, and never say a team in the hunt is out of it. The page prints that status as a heading over each group, so a recap never restates it. The lede is about the title race.',
  ];
}

function playoffStatus(playoffs, fid) {
  const points = playoffs.points?.[fid];
  return points == null ? statusOf(playoffs, fid) : `${statusOf(playoffs, fid)}, ${points.toFixed(2)} combined playoff points`;
}

function statusOf(playoffs, fid) {
  if (fid === playoffs.champion) return 'playoff status: CHAMPION';
  if (!playoffs.teams.includes(fid)) {
    return playoffs.stage === 'field' || playoffs.ordered ? 'playoff status: missed the playoffs' : 'playoff status: out of the title hunt';
  }
  if (playoffs.byes.includes(fid)) return 'playoff status: in the title hunt, first-round bye';
  return playoffs.champion ? 'playoff status: playoff team, did not win the title' : 'playoff status: in the title hunt';
}

/**
 * A blurb that keeps a dead team in the race is wrong, not a matter of voice:
 * TheLeague's 2026 Week 15 column had a team knocked out that week "in the
 * playoff hunt". Such a blurb falls back to the template.
 */
const STILL_IN_IT = /(?<!\b(?:not|no longer|out of|longer) )\b(?:still alive|in the (?:title|playoff|championship) (?:hunt|race|mix|picture))\b/i;
export function claimsLiveTitleHunt(text, playoffs, fid) {
  if (!playoffs || (playoffs.teams.includes(fid) && !playoffs.champion)) return false;
  return STILL_IN_IT.test(text);
}

/**
 * 1-based rank of every row by a metric, highest first; rows without a finite
 * value get no rank. Ties share the better rank.
 * @returns {Map<string, number>}
 */
export function rankBy(rows, metric) {
  const vals = (rows || [])
    .map((r) => ({ fid: r.franchiseId, v: metric(r) }))
    .filter((x) => Number.isFinite(x.v))
    .sort((a, b) => b.v - a.v);
  const out = new Map();
  vals.forEach((x, i) => {
    out.set(x.fid, i > 0 && x.v === vals[i - 1].v ? out.get(vals[i - 1].fid) : i + 1);
  });
  return out;
}

export function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] ?? 'th'}`;
}

// ─── Prompts ───────────────────────────────────────────────────────

// The column's own text (its voice rules and output shape) lives in the
// private beat-reporter pack: prompts/articles/pecking-order.{system,user}.md,
// read through article-prompts.mjs. A missing file throws, and the generator
// keeps the templated voice.

/**
 * The shared base block (ai-client.mjs) introduces Schefter as TheLeague's beat
 * reporter and is deliberately left alone — it is the cache-eligible half of the
 * system prompt. The league gets named in the per-issue half instead, so an AFL
 * issue can't inherit the wrong league's name in its copy.
 *
 * @param {string} [leagueName]
 * @param {{ persona?: { name: string, voice: string, avatarUrl?: string } | null, topN?: number | null }} [options]
 */
export function getSystemPrompt(leagueName = 'TheLeague', { persona = null, topN = null } = {}) {
  // A renamed writer (src/utils/persona.mjs) must not be told to write "in
  // Schefter voice": buildCachedSystem supplies the persona's own voice, so the
  // Schefter lines come out. The default persona keeps the text byte-for-byte.
  const typeSpecific = articlePrompt('pecking-order', 'system');
  const typeText = isDefaultPersona(persona)
    ? typeSpecific
    : typeSpecific
        .replace(' in Schefter voice.', " in the writer's voice.")
        .replace(/\n- Schefter: confident[^\n]*/, '\n- Confident, punchy, opinionated, in the voice described above.');
  const topNText = topN
    ? `\n\nTOP ${topN} ONLY: the league is too big to write up every team. The rankings table lists only the top ${topN}; write blurbs for exactly those rows and never mention a team's rank outside them.`
    : '';
  return buildCachedSystem(
    `${typeText}${topNText}\n\nLEAGUE: this issue covers ${leagueName}. Never name any other league.`,
    { persona },
  );
}

export function getUserPrompt(factSheet, franchiseCount = 16) {
  return articlePrompt('pecking-order', 'user', { FACT_SHEET: factSheet, FRANCHISE_COUNT: franchiseCount });
}

/** Ask again for only the recaps that failed, with every other one in view. */
export function getRewritePrompt(userPrompt, blurbs, problems) {
  return [
    userPrompt,
    '',
    'You already wrote this column. These are the recaps as they stand:',
    ...Object.entries(blurbs).map(([fid, text]) => `[${fid}] ${text}`),
    '',
    'Rewrite ONLY these, each with a different sentence shape and different words from every recap above:',
    ...[...problems].map(([fid, why]) => `[${fid}] ${why.join('; ')}`),
    '',
    'Respond with ONLY valid JSON: {"blurbs": {"<franchiseId>": "..."}}',
  ].join('\n');
}

/**
 * Every recap the column should not run as written: missing, invalid, off its
 * facts, or repeating another recap or last week's.
 * @returns {Map<string, string[]>} franchiseId → reasons
 */
export function recapProblems({ blurbs, rows, rankRows = rows, teams, stories, previous = null, playoffs = null }) {
  const recaps = new Map();
  const problems = new Map();
  const claimRows = claimRowsOf(rankRows);
  for (const r of rows) {
    const text = plain(blurbs?.[r.franchiseId]);
    const errs = validateBlurb(text, { franchise: teams.get(r.franchiseId) });
    if (text) {
      recaps.set(r.franchiseId, text);
      errs.push(...checkRankClaims(text, r.franchiseId, claimRows).errors);
      errs.push(...(stories?.get(r.franchiseId)?.check?.(text) ?? []).map((e) => FACT + e));
      if (claimsLiveTitleHunt(text, playoffs, r.franchiseId)) errs.push('puts an eliminated team in the title hunt');
    }
    if (errs.length) problems.set(r.franchiseId, errs);
  }
  const found = findProblems(recaps, {
    names: [...[...teams.values()].flatMap((t) => [t.name, t.nameMedium]), ...[...(stories?.values() ?? [])].flatMap((s) => s.names ?? [])],
    previous: new Map((previous?.rankings ?? []).filter((r) => r.blurb).map((r) => [r.franchiseId, r.blurb])),
    sourceOf: (fid) => {
      const row = rows.find((r) => r.franchiseId === fid);
      const m = row.metrics ?? {};
      const stats = [row.rank, row.previousRank, row.previousRank - row.rank, rankRows.length, (m.allPlayPct ?? 0) * 100, m.rolling3Ppg, m.seasonPpg, Math.abs(m.avgMargin ?? 0), row.factsForBlurb?.streak?.length,
        ...['avgMargin', 'allPlayPct', 'seasonPpg', 'rolling3Ppg'].flatMap((k) => { const at = statRank(claimRows, fid, k); return at ? [at.rank, at.fromBottom] : []; })];
      const rec = row.factsForBlurb?.last3Record;
      return [stories?.get(fid)?.angleLine ?? '', ...(stories?.get(fid)?.facts ?? []).filter((f) => !f.startsWith("Last week's recap")), stats.filter(Number.isFinite).join(' '), rec ? `${rec.wins} ${rec.losses}` : '', row.record ?? '', teams.get(fid)?.name ?? ''].join(' ');
    },
  });
  for (const [fid, why] of found) problems.set(fid, [...(problems.get(fid) ?? []), ...why]);
  return problems;
}

/** A team is called by its name: "Bruin Pegs Me" is "A Bruin Pegs Me". */
export function restoreNameArticle(text, teams) {
  if (typeof text !== 'string') return text;
  let out = text;
  for (const { name } of teams.values()) {
    const bare = name?.match(/^(An?) (.+)$/);
    if (!bare) continue;
    const at = bare[2].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<!\\b${bare[1]} )\\b${at}\\b`, 'gi'), name);
  }
  return out;
}

// The prompt forbids HTML, but the shared base block tells the model to wrap
// paragraphs in <p> tags and it sometimes obeys that instead: TheLeague's
// 2026 Week 5 issue shipped every blurb as `<p>…</p>`, printed literally on
// the page and in the GroupMe post. Every field here renders as text, so
// normalise before validating rather than trusting the instruction.
const plain = (v) => (typeof v === 'string' ? spellOutShorthand(toChatPlainText(v)) : v);

const claimRowsOf = (rows) => (rows || []).map((r) => ({ franchiseId: r.franchiseId, metrics: r.metrics, streak: r.factsForBlurb?.streak ?? null }));

// ─── Validation ────────────────────────────────────────────────────

/**
 * Validate a single blurb. Returns array of error strings (empty = ok).
 *
 * @param {string} text
 * @param {{ franchise?: object, maxLength?: number }} opts
 *   - franchise: team config; the blurb must mention one of its name tokens.
 *   - maxLength: override the default cap.
 */
export function validateBlurb(text, { franchise = null, maxLength = BLURB_MAX } = {}) {
  const errors = [];
  if (!text || typeof text !== 'string') {
    return ['empty'];
  }
  const trimmed = text.trim();
  if (trimmed.length === 0) return ['empty'];
  if (trimmed.length > maxLength) errors.push(`too long (${trimmed.length} > ${maxLength})`);

  const lower = trimmed.toLowerCase();
  for (const phrase of BANNED_PHRASES) {
    if (lower.includes(phrase)) {
      errors.push(`banned phrase: "${phrase}"`);
    }
  }
  if (CURLY_QUOTE_RE.test(trimmed)) errors.push('curly quote');
  if (trimmed.includes('```')) errors.push('markdown fence');

  if (franchise) {
    const tokens = [
      franchise.name,
      franchise.nameMedium,
      franchise.nameShort,
      franchise.abbrev,
      ...(franchise.aliases || []),
    ].filter(Boolean);
    const found = tokens.some(tok => tok && trimmed.includes(tok));
    if (!found) errors.push('does not name this franchise');
  }

  return errors;
}

/**
 * Apply AI output to the issue, falling back per-blurb to the templated
 * version when validation fails. Returns a new issue object — does not mutate.
 *
 * @param {object} issue — pre-AI issue (with templated headline/lede/blurbs).
 * @param {object} aiOutput — parsed { headline, lede, blurbs, awardBlurbs }.
 * @param {Map<string, object>} teams — franchiseId → team config.
 * @param {{ rankRows?: object[] }} [opts] — every ranked row of the league, for
 *   checking rank claims when `issue` carries only a top N (defaults to
 *   issue.rankings).
 * @returns {{ issue: object, report: object }}
 */
export function applyAIVoice(issue, aiOutput, teams, { rankRows = issue.rankings } = {}) {
  const report = {
    headline: 'templated',
    lede: 'templated',
    blurbs: { applied: 0, fallback: 0, fails: [], corrected: [] },
    awardBlurbs: { applied: 0, fallback: 0, fails: [] },
  };
  const out = { ...issue };
  const named = (v) => restoreNameArticle(plain(v), teams);
  aiOutput = aiOutput && {
    ...aiOutput,
    headline: named(aiOutput.headline),
    lede: named(aiOutput.lede),
    blurbs: aiOutput.blurbs && Object.fromEntries(Object.entries(aiOutput.blurbs).map(([k, v]) => [k, named(v)])),
    awardBlurbs: aiOutput.awardBlurbs && Object.fromEntries(Object.entries(aiOutput.awardBlurbs).map(([k, v]) => [k, named(v)])),
  };

  // Headline
  if (aiOutput?.headline) {
    const errs = validateBlurb(aiOutput.headline, { maxLength: HEADLINE_MAX });
    if (errs.length === 0) {
      out.headline = aiOutput.headline.trim();
      report.headline = 'ai';
    } else {
      report.headline = 'fallback';
      report.headlineFails = errs;
    }
  }

  // Lede
  if (aiOutput?.lede) {
    const errs = validateBlurb(aiOutput.lede, { maxLength: LEDE_MAX });
    if (errs.length === 0) {
      // The prompt asks for 2-3 sentences and the model has written six; the
      // page shows at most three, so the stored lede does too.
      out.lede = capSentences(aiOutput.lede.trim(), LEDE_MAX_SENTENCES);
      report.lede = 'ai';
    } else {
      report.lede = 'fallback';
      report.ledeFails = errs;
    }
  }

  // Per-team blurbs
  // Every rank claim ("the league's best all-play mark") is checked against
  // the whole league's numbers and rewritten to the true rank; a claim that
  // can't be rewritten (a false "longest streak") fails the blurb.
  const claimRows = claimRowsOf(rankRows);
  out.rankings = (issue.rankings || []).map(r => {
    let aiBlurb = aiOutput?.blurbs?.[r.franchiseId];
    if (!aiBlurb) {
      report.blurbs.fallback++;
      return r;
    }
    const claims = checkRankClaims(aiBlurb, r.franchiseId, claimRows);
    aiBlurb = claims.text;
    for (const c of claims.corrected) report.blurbs.corrected.push({ franchiseId: r.franchiseId, change: c });
    const errs = [...validateBlurb(aiBlurb, { franchise: teams.get(r.franchiseId), maxLength: BLURB_MAX }), ...claims.errors];
    if (claimsLiveTitleHunt(aiBlurb, issue.playoffs, r.franchiseId)) errs.push('puts an eliminated team in the title hunt');
    if (errs.length === 0) {
      report.blurbs.applied++;
      return { ...r, blurb: aiBlurb.trim() };
    }
    report.blurbs.fallback++;
    report.blurbs.fails.push({ franchiseId: r.franchiseId, errors: errs });
    return r;
  });

  // Award blurbs (no franchise-mention requirement; matchupOfWeek mentions two teams)
  if (issue.awards) {
    out.awards = { ...issue.awards };
    for (const [key, card] of Object.entries(issue.awards)) {
      if (!card) continue;
      const aiBlurb = aiOutput?.awardBlurbs?.[key];
      if (!aiBlurb) {
        report.awardBlurbs.fallback++;
        continue;
      }
      const errs = validateBlurb(aiBlurb, { maxLength: BLURB_MAX });
      if (errs.length === 0) {
        out.awards[key] = { ...card, blurb: aiBlurb.trim() };
        report.awardBlurbs.applied++;
      } else {
        report.awardBlurbs.fallback++;
        report.awardBlurbs.fails.push({ key, errors: errs });
      }
    }
  }

  return { issue: out, report };
}
