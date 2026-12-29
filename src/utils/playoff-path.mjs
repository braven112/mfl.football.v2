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
 *   titleBracket: boolean, first: string, seed: number|null, bye: boolean,
 *   status: 'alive'|'champion'|'knocked-out'|'consolation',
 *   knockout: { week: number, opp: string|null } | null,
 *   steps: { week: number, bracket: string, stage: string, opp: string|null, mine: number, theirs: number, result: string }[],
 *   next: null | { week: number, bracket: string, stage: string, opp: string|null, stakes: string|null },
 * }} null when the team is in no bracket,
 *   or while the title bracket is too incomplete to say who is in it.
 */
export function playoffPath({ leagueSlug, feed, weeklyResults, week, fid }) {
  const games = feed ? bracketGamesFor(feed, fid, weeklyResults) : [];
  if (!games.length) return null;
  const picture = bracketTitlePicture({ leagueSlug, feed, weeklyResults, week });
  if (!picture) return null;
  const titleBracket = picture.field.includes(fid);
  const knockout = knockoutOf({ leagueSlug, feed, weeklyResults, week, fid });
  const step = (b) => ({ week: b.week, bracket: b.name, stage: stageOf(b), opp: b.opp });
  const nextGame = games.find((b) => b.week > week);
  const next = nextGame ? { ...step(nextGame), stakes: null } : null;
  if (next && (next.stage === 'final' || next.stage === 'game')) {
    const place = placeOf(next.bracket);
    if (place) next.stakes = `the winner finishes ${place}${/\bNIT\b/.test(next.bracket) ? ' in the NIT' : ''}`;
    else if (picture.alive.includes(fid)) next.stakes = 'the winner is the champion';
    else next.stakes = `the winner takes the ${next.bracket}`;
  }
  const alive = Boolean(picture.alive.includes(fid));
  return {
    titleBracket,
    seed: games.find((b) => b.seed)?.seed ?? null,
    first: games[0].name,
    bye: titleBracket && games[0].round > 1,
    status: !titleBracket ? 'consolation' : knockout ? 'knocked-out' : alive && picture.alive.length === 1 ? 'champion' : 'alive',
    knockout,
    steps: games.filter((b) => b.week <= week && b.result).map((b) => ({ ...step(b), mine: b.mine, theirs: b.theirs, result: b.result })),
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
      : `Never in the title bracket. ${began} in the ${path.first}${seed}.`,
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
    const decided = last?.result === 'W' && (last.stage === 'final' || last.stage === 'game');
    const place = decided ? placeOf(last.bracket) : null;
    out.push(!decided ? 'No later game in the brackets.' : place ? `They finished ${place}${/\bNIT\b/.test(last.bracket) ? ' in the NIT' : ''}.` : `They won the ${last.bracket}.`);
  }
  return out;
}

/** The longest winning and losing run among a team's last three runs: the current streak, or one it just ended. */
export function recentStreaks(games) {
  const runs = [];
  for (const { result } of games) {
    if (runs.at(-1)?.result === result) runs.at(-1).n++;
    else runs.push({ result, n: 1 });
  }
  const longest = (r) => Math.max(0, ...runs.slice(-3).filter((x) => x.result === r).map((x) => x.n));
  return { W: longest('W'), L: longest('L') };
}

const COUNT = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const BEAT = '(?:beat|beats|beating|edged|edging|buried|flattened|routed|crushed|bounced|knocked off|knocked out|took down|got past|survived|escaped|handled|(?:wins?|victory|victories|rout) over|(?:rolled|cruised|ran|blew|squeaked|slipped|eased|breezed|went) (?:past|over|by))';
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
 *   streaks: { W: number, L: number },                 recentStreaks
 *   brackets: string[],                                every bracket name in the league
 * }} facts
 * @returns {string[]}
 */
export function pathClaimErrors(text, { path, self, others, games, related, streaks, brackets }) {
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
      // "Beat X and fifth place is theirs" or "if they beat X" looks ahead; "they beat X" does not.
      const played = id === path?.next?.opp
        ? t.replace(new RegExp(`(^|[.!?:;]\\s+|\\b(?:if they|to|would|will|can|could|must|should)(?: still| just| finally)?\\s+)(?:beat|beating) ${at}`, 'gi'), '$1')
          .replace(new RegExp(`(^|[.!?:;]\\s+)(?:with )?(?:(?:a|another|one more) )?(?:win|victory) over ${at}(?=,? (?:they|and|would|will|means|makes|gets|puts|sends|gives|is|earns)\\b)`, 'gi'), '$1')
        : t;
      if (new RegExp(`\\b${BEAT} ${at}`, 'i').test(played) && !has('W')) why.push(`says a win over ${n} that did not happen`);
      if (new RegExp(`\\b${LOST} ${at}`, 'i').test(t) && !has('L')) why.push(`says a loss to ${n} that did not happen`);
    }
    t = t.split(n).join('OPPONENT');
  }

  const word = '([a-z]+)';
  const run = new RegExp(`(?:\\b${word}(?: (?:their|the|its|of|last|past))* )?\\b(\\d+|[a-z]+)[ -](?:(?:straight|consecutive|in a row)\\b(?! (?:weeks|scores))(?: ${word})?|game (?:${word} )?(streak|run|skid|slide)\\b)`, 'gi');
  for (const m of t.matchAll(run)) {
    const count = Number(m[2]) || COUNT.indexOf(m[2].toLowerCase());
    if (count < 2) continue;
    // Only the words around the count say which kind of run it is.
    const near = [m[1], m[3], m[4], m[5]].filter(Boolean).join(' ');
    const kind = /\b(?:los(?:t|s|ses|ing|ers|e)|defeats|dropped|skid|slide)\b/i.test(near) ? 'L' : /\b(?:won|wins?|winners|winning|victories)\b/i.test(near) ? 'W' : null;
    const most = kind ? streaks[kind] : Math.max(streaks.W, streaks.L);
    if (count > most) why.push(`says ${count} straight${kind ? (kind === 'W' ? ' wins' : ' losses') : ''}; the results show ${most}`);
  }
  if (!path) return why;

  const games2 = [...path.steps, ...(path.next ? [path.next] : [])];
  const stages = new Set(games2.map((g) => g.stage));
  if (/\bsemi-?finals?\b|\bsemis\b/i.test(t) && !stages.has('semifinal')) why.push('mentions a semifinal this team was never in');
  // A one-game title bracket is its own final; a one-game 5th place bracket is not.
  const titleGame = path.steps.some((g) => g.stage === 'game' && (path.status === 'champion' || g.week === path.knockout?.week))
    || (path.status === 'alive' && path.next?.stage === 'game');
  // "the final", not "finally", "final week" or "final score".
  if (/\bfinals?\b(?! (?:week|weeks|score|stretch|minute|play|tally|total|opponent|obstacle|game of|game left))/i.test(t.replace(/semi-?finals?/gi, ''))
    && !stages.has('final') && path.next?.stage !== 'semifinal' && !titleGame) why.push('mentions a final this team is not in');
  // "NIT 5th Place" before "NIT", so a bracket is matched by its own words.
  const words = (name) => {
    const short = name.replace(/ (?:Game|Bracket|Championship|Challenge|Consolation)$/, '').replace(/^(?:AFL|NIT) (?=\d)/, '');
    // "AFL" or "League" alone is the league, not its bracket.
    return /^(?:AFL|AL|NL|League)$/.test(short) ? name : short;
  };
  const mine = new Set(games2.map((g) => words(g.bracket).toLowerCase()));
  const mineAll = games2.map((g) => g.bracket.toLowerCase()).join(' | ');
  for (const w of new Set(brackets.map(words))) {
    if (new RegExp(`\\b${escape(w)}\\b`, 'i').test(t) && !mine.has(w.toLowerCase()) && !mineAll.includes(w.toLowerCase())) why.push(`mentions the ${w} bracket, which this team was never in`);
  }
  // Its own bracket has a championship too ("the NIT championship game").
  const rest = games2.reduce((x, g) => x.replace(new RegExp(`${escape(words(g.bracket))} (?:title|championship)`, 'gi'), ''), t);
  if (!path.titleBracket && /\btitle (?:run|bracket|game|hopes|shot)\b|\bplaying for (?:the|a) title\b|\bchampionship (?:run|hopes|game)\b/i.test(rest)) {
    why.push('talks about a title run; this team was never in the title bracket');
  }
  return why;
}
