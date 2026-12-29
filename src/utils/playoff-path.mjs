/**
 * How a team got to its current game: the ONE answer, read from the bracket
 * results and never worked out by hand or by a writer.
 *
 * Used by the Pecking Order's team stories, by the check that reads the
 * finished recaps, and by `node scripts/playoff-path.mjs`, which prints it for
 * whoever is about to write a sentence about a playoff team. Rule:
 * docs/claude/rules/schefter.md § "How a team got here is looked up".
 *
 * Pure functions; the caller loads playoff-brackets.json and weekly-results.json.
 */
import { bracketGamesFor, bracketTitlePicture, knockoutOf } from './pecking-order-playoffs.mjs';

const f2 = (n) => n.toFixed(2);
const VERB = { W: 'beat', L: 'lost to', T: 'tied' };

/** "final", "semifinal", "round 1", or "game" for a one-game bracket. */
function stageOf(b) {
  if (b.rounds === 1) return 'game';
  if (b.round === b.rounds) return 'final';
  return b.round === b.rounds - 1 ? 'semifinal' : `round ${b.round}`;
}

/** "5th Place" from "AFL 5th Place Game"; null for a bracket that sets no place. */
const placeOf = (name) => name.match(/(\d+(?:st|nd|rd|th)) Place/i)?.[1] ?? null;

/** "the final of the 5th Place Bracket", "the AFL 3rd Place Game". */
export function gameText({ bracket, stage }) {
  if (stage === 'game') return `the ${bracket}`;
  // A multi-week bracket MFL calls a "Game" would name the wrong round.
  const name = bracket.replace(/ Game$/, ' Bracket');
  return `${stage === 'semifinal' ? 'a semifinal' : stage === 'final' ? 'the final' : stage} of the ${name}`;
}

/**
 * @param {{ leagueSlug: string, feed: any, weeklyResults: any, week: number, fid: string }} args
 *   `week` is the last week played.
 * @returns {null | {
 *   titleBracket: boolean, seed: number|null, bye: boolean,
 *   status: 'alive'|'champion'|'knocked-out'|'consolation',
 *   knockout: { week: number, opp: string|null } | null,
 *   steps: { week: number, bracket: string, stage: string, opp: string|null, mine: number, theirs: number, result: string|null }[],
 *   next: null | { week: number, bracket: string, stage: string, opp: string|null, stakes: string|null },
 * }} null when the team is in no bracket.
 */
export function playoffPath({ leagueSlug, feed, weeklyResults, week, fid }) {
  const games = feed ? bracketGamesFor(feed, fid) : [];
  if (!games.length) return null;
  const picture = bracketTitlePicture({ leagueSlug, feed, weeklyResults, week });
  const titleBracket = Boolean(picture?.field.includes(fid));
  const knockout = knockoutOf({ leagueSlug, feed, weeklyResults, week, fid });
  const step = (b) => ({ week: b.week, bracket: b.name, stage: stageOf(b), opp: b.opp });
  const nextGame = games.find((b) => b.week > week);
  const next = nextGame ? { ...step(nextGame), stakes: null } : null;
  if (next && (next.stage === 'final' || next.stage === 'game')) {
    const place = placeOf(next.bracket);
    if (place) next.stakes = `the winner finishes ${place}${/\bNIT\b/.test(next.bracket) ? ' in the NIT' : ''}`;
    else if (picture?.alive.includes(fid)) next.stakes = 'the winner is the champion';
    else next.stakes = `the winner takes the ${next.bracket}`;
  }
  const alive = Boolean(picture?.alive.includes(fid));
  return {
    titleBracket,
    seed: games.find((b) => b.seed)?.seed ?? null,
    bye: titleBracket && games[0].round > 1,
    status: !titleBracket ? 'consolation' : knockout ? 'knocked-out' : alive && picture.alive.length === 1 ? 'champion' : 'alive',
    knockout,
    steps: games.filter((b) => b.week <= week).map((b) => ({ ...step(b), mine: b.mine, theirs: b.theirs, result: b.result })),
    next,
  };
}

/** The path as sentences, in order: how it started, each game, what is next. */
export function pathLines(path, nameOf) {
  const seed = path.seed ? ` as the number ${path.seed} seed` : '';
  const began = path.steps.length || path.bye ? 'Started' : 'Starts';
  const out = [
    path.titleBracket
      ? `${began} in the title bracket${seed}${path.bye ? ', with a first-round bye' : ''}.`
      : `Never in the title bracket. ${began} in the ${(path.steps[0] ?? path.next).bracket}${seed}.`,
  ];
  for (const s of path.steps) {
    out.push(`Week ${s.week}: ${VERB[s.result] ?? 'played'} ${nameOf(s.opp)}, ${f2(s.mine)} to ${f2(s.theirs)} (margin ${f2(Math.abs(s.mine - s.theirs))}), in ${gameText(s)}.`);
    if (path.knockout?.week === s.week) out.push('That game ended their title run.');
  }
  if (path.status === 'champion') out.push('They are the champions.');
  if (path.next) {
    out.push(`Week ${path.next.week}: ${path.next.opp ? `play ${nameOf(path.next.opp)} in` : 'in'} ${gameText(path.next)}${path.next.stakes ? `; ${path.next.stakes}` : ''}.`);
  } else if (path.status !== 'champion') {
    const last = path.steps.at(-1);
    const decided = last.result === 'W' && (last.stage === 'final' || last.stage === 'game');
    const place = placeOf(last.bracket);
    out.push(!decided ? 'No later game in the brackets.' : place ? `They finished ${place}${/\bNIT\b/.test(last.bracket) ? ' in the NIT' : ''}.` : `They won the ${last.bracket}.`);
  }
  return out;
}

/** The longest of a team's last three runs of one result: the current streak, or one it just ended. */
export function recentStreak(games) {
  const runs = [];
  for (const { result } of games) {
    if (runs.at(-1)?.result === result) runs.at(-1).n++;
    else runs.push({ result, n: 1 });
  }
  return Math.max(1, ...runs.slice(-3).map((r) => r.n));
}

const COUNT = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const BEAT = '(?:beat|beats|beating|edged|edging|buried|flattened|routed|crushed|bounced|knocked off|knocked out|took down|got past|survived|escaped|handled|ran past|over|past)';
const LOST = '(?:lost to|loses to|losing to|fell to|falling to|dropped (?:one|a game) to)';
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Claims in `text` about how a team got here that the results do not support.
 *
 * @param {string} text
 * @param {{
 *   path: ReturnType<typeof playoffPath>,
 *   self: string[],                                   the team's own names
 *   others: { id: string, names: string[] }[],         every other team
 *   games: { opp: string, result: string }[],          the season's games
 *   related: Set<string>,                              teams its facts mention
 *   longestStreak: number,                             the longest recent run (recentStreak)
 *   brackets: string[],                                every bracket name in the league
 * }} facts
 * @returns {string[]}
 */
export function pathClaimErrors(text, { path, self, others, games, related, longestStreak, brackets }) {
  const why = [];
  // Longest names first, and the team's own out of the way.
  let t = text;
  for (const n of [...self].filter(Boolean).sort((a, b) => b.length - a.length)) t = t.split(n).join('THEY');
  const byLength = others.flatMap((o) => o.names.filter((n) => n && n.length > 3).map((n) => ({ id: o.id, n }))).sort((a, b) => b.n.length - a.n.length);
  for (const { id, n } of byLength) {
    if (!t.includes(n)) continue;
    const at = `(?:the )?${escape(n)}`;
    if (!related.has(id)) why.push(`names ${n}, who are not in this team's facts`);
    else {
      const has = (r) => games.some((g) => g.opp === id && g.result === r);
      if (new RegExp(`\\b${BEAT} ${at}`, 'i').test(t) && !has('W')) why.push(`says a win over ${n} that did not happen`);
      if (new RegExp(`\\b${LOST} ${at}`, 'i').test(t) && !has('L')) why.push(`says a loss to ${n} that did not happen`);
    }
    t = t.split(n).join('OPPONENT');
  }

  for (const [, word, n] of t.matchAll(/\b((\d+)|[a-z]+)[ -](?:straight|consecutive|in a row)\b(?! (?:weeks|scores))/gi)) {
    const count = n ? Number(n) : COUNT.indexOf(word.toLowerCase());
    if (count > longestStreak) why.push(`says ${count} straight; the results show ${longestStreak}`);
  }
  if (!path) return why;

  const games2 = [...path.steps, ...(path.next ? [path.next] : [])];
  const stages = new Set(games2.map((g) => g.stage));
  if (/\bsemi-?finals?\b|\bsemis\b/i.test(t) && !stages.has('semifinal')) why.push('mentions a semifinal this team was never in');
  // "the final", not "finally", "final week" or "final score".
  if (/\bfinals?\b(?! (?:week|weeks|score|stretch|minute|play|tally|total|opponent|obstacle))/i.test(t.replace(/semi-?finals?/gi, ''))
    && !stages.has('final') && path.next?.stage !== 'semifinal' && !(path.titleBracket && path.next?.stage === 'game')) why.push('mentions a final this team is not in');
  // "NIT 5th Place" before "NIT", so a bracket is matched by its own words.
  const words = (name) => name === 'League Championship' ? name : name.replace(/ (?:Game|Bracket|Championship|Challenge|Consolation)$/, '').replace(/^(?:AFL|NIT) (?=\d)/, '');
  const mine = new Set(games2.map((g) => words(g.bracket).toLowerCase()));
  const mineAll = games2.map((g) => g.bracket.toLowerCase()).join(' | ');
  for (const w of new Set(brackets.map(words))) {
    if (new RegExp(`\\b${escape(w)}\\b`, 'i').test(t) && !mine.has(w.toLowerCase()) && !mineAll.includes(w.toLowerCase())) why.push(`mentions the ${w} bracket, which this team was never in`);
  }
  if (!path.titleBracket && /\btitle (?:run|bracket|game|hopes|shot)\b|\bplaying for (?:the|a) title\b|\bchampionship (?:run|hopes|game)\b/i.test(t)) {
    why.push('talks about a title run; this team was never in the title bracket');
  }
  return why;
}
