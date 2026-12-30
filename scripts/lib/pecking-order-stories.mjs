/**
 * The Pecking Order — each team's own story for the week.
 *
 * The rule (docs/claude/rules/schefter.md § "Every recap is about its team"):
 * a team's recap is unique and about that team. The stats row alone cannot do
 * that, because two dozen teams share the same handful of stats, so the writer
 * also gets what happened: the game, how the title run ended, who won or lost
 * it in the lineup, what is next, and what was said about them last week.
 *
 * Code, not the writer, picks each team's angle, so no angle is spent on more
 * than a few teams. `findProblems` is the other half: it reads the finished
 * column and names every recap that repeats another one, repeats last week's,
 * or states a number its team's facts do not contain.
 *
 * Pure functions; scripts/generate-pecking-order.mjs loads the files.
 */
import { asWeeks, bracketGamesFor } from '../../src/utils/pecking-order-playoffs.mjs';
import { gameText, pathClaimErrors, pathLines, playoffPath, recentStreaks } from '../../src/utils/playoff-path.mjs';
import { scoreResult } from '../../src/utils/game-results.mjs';

const toArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const f2 = (n) => n.toFixed(2);
const isStarter = (p) => p?.status === 'starter';
const VERB = { W: 'beat', L: 'lost to', T: 'tied' };

/** "WR, George Pickens" from MFL's "Pickens, George". */
export function playerLabel(player) {
  if (!player?.name) return null;
  if (player.position === 'Def') return `${player.name.split(', ').reverse().join(' ')} defense`;
  const [last, first] = player.name.split(', ');
  return `${player.position === 'PK' ? 'K' : player.position}, ${first ? `${first} ${last}` : last}`;
}

/** Every game a team has played through `week`: [{ week, mine, theirs, opp, result }], oldest first. */
function gamesOf(fid, pairings, scores, week) {
  const out = [];
  for (const [wk, games] of [...pairings].sort((a, b) => a[0] - b[0])) {
    if (wk > week) continue;
    for (const g of games) {
      const opp = g.find((s) => s.id !== fid)?.id;
      if (!opp || !g.some((s) => s.id === fid)) continue;
      const mine = scores.get(wk)?.[fid];
      const theirs = scores.get(wk)?.[opp];
      const result = scoreResult(mine, theirs);
      if (result) out.push({ week: wk, mine: Number(mine), theirs: Number(theirs), opp, result });
    }
  }
  return out;
}

const recordOf = (games) => {
  const n = (r) => games.filter((g) => g.result === r).length;
  return games.length ? `${n('W')}-${n('L')}${n('T') ? `-${n('T')}` : ''}` : null;
};

/** The week's lineup: best starters, starters who gave nothing, and the bench player who cost the most. */
function lineupOf(rawWeek, fid, players) {
  const row = [...toArray(rawWeek?.matchup).flatMap((m) => toArray(m?.franchise)), ...toArray(rawWeek?.franchise)]
    .find((f) => f?.id === fid && toArray(f.player).length);
  if (!row) return null;
  const list = toArray(row.player)
    .map((p) => ({ ...p, meta: players.get(p.id), points: p.score == null || p.score === '' ? null : Number(p.score) }))
    .filter((p) => p.meta);
  const starters = list.filter(isStarter);
  const byPoints = (a, b) => (b.points ?? 0) - (a.points ?? 0);
  // Only a same-position swap: it is legal under every league's lineup rules.
  let swap = null;
  for (const b of list.filter((p) => !isStarter(p))) {
    const worst = starters.filter((s) => s.meta.position === b.meta.position).sort(byPoints).at(-1);
    if (!worst) continue;
    const gain = (b.points ?? 0) - (worst.points ?? 0);
    if (gain > (swap?.gain ?? 0)) swap = { in: b, out: worst, gain };
  }
  const best = [...starters].sort(byPoints)[0];
  const total = starters.reduce((n, p) => n + (p.points ?? 0), 0);
  return {
    twenties: starters.filter((p) => (p.points ?? 0) >= 20).length,
    starters: starters.length,
    share: best && total > 0 ? Math.round(((best.points ?? 0) / total) * 100) : null,
    top: [...starters].sort(byPoints).slice(0, 2),
    empty: starters.filter((p) => !p.points),
    swap,
  };
}

/**
 * Angles a team qualifies for, each `{ key, weight, line }`; the heaviest that
 * is still available becomes the team's. `line` is what the writer is told to
 * build the recap on.
 */
function anglesFor(s) {
  const out = [];
  const add = (key, weight, line) => out.push({ key, weight, line });
  if (s.champion) add('champion', 100, 'they won the championship');
  if (s.alive && s.next) add('title-game', 95, `still playing for the title: ${s.next.name} is next`);
  if (s.knockout?.week === s.week) add('title-run-ended', 90, `the title run ended this week against ${s.knockout.oppName}`);
  for (const g of s.games) {
    const margin = Math.abs(g.mine - g.theirs);
    const lost = g.result === 'L';
    if (lost && s.lineup?.swap && s.lineup.swap.gain > margin) add('bench-cost-it', 80, 'the bench would have won this game');
    if (margin <= 3) add('close-game', 74 - margin, lost ? 'a loss by almost nothing' : 'an escape');
    if (s.previousStreak >= 4) add('streak-snapped', 60 + s.previousStreak, `a ${s.previousStreak}-game ${s.previousResult === 'W' ? 'winning' : 'losing'} streak just ended`);
    if (margin >= 35) add('blowout', 40 + margin / 4, lost ? 'they were run off the field' : 'they ran somebody off the field');
    const oppRank = s.rankOf(g.opp);
    if (oppRank && s.rankBefore - oppRank >= 8 && g.result === 'W') add('upset', 58, `they knocked off a team ranked ${s.rankBefore - oppRank} spots above them last week`);
    if (lost && s.weekRank <= Math.ceil(s.size / 4)) add('unlucky', 64, `the number ${s.weekRank} score of the week, and it lost`);
    if (g.result === 'W' && s.weekRank > (s.size * 2) / 3) add('lucky', 62, 'a low score that won anyway');
  }
  if (s.knockout && s.knockout.week === s.week - 1) add('week-after', 52, `what they did the week after ${s.knockout.oppName} ended their title run`);
  if (s.isHigh) add('season-high', 66, 'their best score of the season');
  if (s.isLow) add('season-low', 66, 'their worst score of the season');
  if ((s.lineup?.empty.length ?? 0) >= 2) add('empty-spots', 56, 'starters who gave them nothing');
  if (s.streak?.length >= 4) add('streak', 46 + s.streak.length, `a ${s.streak.length}-game ${s.streak.type === 'W' ? 'winning' : 'losing'} streak`);
  if ((s.lineup?.swap?.gain ?? 0) >= 12) add('bench', 30 + s.lineup.swap.gain / 4, 'the points they left on the bench');
  if (Math.abs(s.move) >= 5) add('mover', 34 + Math.abs(s.move), s.move > 0 ? 'the jump in the order' : 'the fall in the order');
  if (s.jump >= 30) add('surge', 42 + s.jump / 10, 'how much better they were than last week');
  if (s.jump <= -30) add('collapse', 42 - s.jump / 10, 'how far they fell from last week');
  if (s.above && s.above.gap <= 4) add('tight-race', 38 - s.above.gap, `how close they are to ${s.above.name}`);
  if (s.points != null) add('playoff-points', 26, 'where they stand in the race on combined playoff points');
  if (s.next) add('next-game', 24, `what is next: ${s.next.name}`);
  if (s.lineup?.top[0]?.points >= 20) add('star', 20 + s.lineup.top[0].points / 5, 'the player who carried them');
  add('season', 1, 'the shape of their season');
  return out.sort((a, b) => b.weight - a.weight);
}

/**
 * One story per franchise.
 *
 * @param {object} args
 * @param {object[]} args.rankings      the issue's rows, best first
 * @param {Map<string, { name: string }>} args.teams
 * @param {Map<number, any[]>} args.pairings
 * @param {any} args.weeklyResults
 * @param {any[]} args.rawWeekly        weekly-results-raw.json
 * @param {any[]} args.players          players.json's player list
 * @param {any} args.feed               playoff-brackets.json, or null
 * @param {any} args.playoffs           the issue's playoffs block, or null
 * @param {any} args.previous           last issue's `{ rankings }`, or null
 * @param {string} args.leagueSlug
 * @param {number} args.week
 * @returns {Map<string, { angle: string, facts: string[], angleLine: string, names: string[] }>}
 */
export function buildTeamStories({ rankings, teams, pairings, weeklyResults, rawWeekly, players, feed, playoffs, previous, leagueSlug, week }) {
  const nameOf = (fid) => teams.get(fid)?.name ?? fid;
  const scores = asWeeks(weeklyResults);
  const meta = new Map(toArray(players).map((p) => [p.id, p]));
  const rawWeek = toArray(rawWeekly).find((w) => Number(w?.weeklyResults?.week) === week)?.weeklyResults;
  const before = new Map(toArray(previous?.rankings).map((r) => [r.franchiseId, r]));
  const thisWeek = Object.entries(scores.get(week) ?? {}).map(([id, v]) => [id, Number(v)]).sort((a, b) => b[1] - a[1]);
  const size = thisWeek.length;

  const ladder = Object.entries(playoffs?.points ?? {}).map(([id, n]) => [id, Number(n)]).sort((a, b) => b[1] - a[1]);
  const allBrackets = [...new Set(playoffs && !playoffs.ordered && feed ? [...teams.keys()].flatMap((id) => bracketGamesFor(feed, id).map((b) => b.name)) : [])];
  const drafts = rankings.map((row) => {
    const fid = row.franchiseId;
    const games = gamesOf(fid, pairings, scores, week);
    const played = games.filter((g) => g.week === week);
    // How the team got here comes from the bracket results, and only from there.
    const inBrackets = playoffs && !playoffs.ordered && feed;
    const brackets = inBrackets ? bracketGamesFor(feed, fid, weeklyResults) : [];
    const route = inBrackets ? playoffPath({ leagueSlug, feed, weeklyResults, week, fid }) : null;
    const nextIds = (pairings.get(week + 1) ?? []).filter((g) => g.some((x) => x.id === fid)).map((g) => g.find((x) => x.id !== fid)?.id).filter(Boolean);
    const nextId = nextIds[0];
    const totals = [...scores].filter(([w]) => w <= week).sort((a, b) => a[0] - b[0]).map(([, t]) => Number(t[fid])).filter((n) => Number.isFinite(n) && n > 0);
    const score = Number(scores.get(week)?.[fid]);
    const lastScore = Number(scores.get(week - 1)?.[fid]);
    const place = ladder.findIndex(([id]) => id === fid);
    const firstBracketWeek = Math.min(...brackets.map((b) => b.week));
    // The streak their latest game ended.
    let previousStreak = 0;
    const last = games.at(-1);
    for (let i = games.length - 2; i >= 0 && last?.week === week && games[i].result !== last.result && games[i].result !== 'T'; i--) {
      if (i < games.length - 2 && games[i].result !== games[i + 1].result) break;
      previousStreak++;
    }
    const s = {
      week, size, row, fid, games: played, previousStreak, previousResult: previousStreak ? games.at(-2).result : null, score, brackets,
      weekRank: thisWeek.findIndex(([id]) => id === fid) + 1,
      rankBefore: before.get(fid)?.rank ?? null,
      rankOf: (id) => before.get(id)?.rank ?? null,
      move: row.previousRank == null ? 0 : row.previousRank - row.rank,
      streak: row.factsForBlurb?.streak,
      totals,
      isHigh: totals.length >= 6 && score === Math.max(...totals),
      isLow: totals.length >= 6 && score === Math.min(...totals),
      lineup: lineupOf(rawWeek, fid, meta),
      route,
      champion: playoffs?.champion === fid,
      alive: Boolean(playoffs && !playoffs.ordered && !playoffs.champion && playoffs.teams.includes(fid)),
      knockout: route?.knockout ? { ...route.knockout } : null,
      next: nextId ? { ids: nextIds, name: nextIds.map(nameOf).join(' and ') } : null,
      points: playoffs?.points?.[fid] ?? null,
      place: place + 1,
      above: place > 0 ? { id: ladder[place - 1][0], name: nameOf(ladder[place - 1][0]), gap: ladder[place - 1][1] - ladder[place][1] } : null,
      jump: Number.isFinite(lastScore) && lastScore > 0 ? score - lastScore : 0,
      recentScores: [...scores].filter(([w, t]) => w <= week && w > week - 5 && Number(t[fid]) > 0).sort((a, b) => a[0] - b[0]).map(([w, t]) => [w, Number(t[fid])]),
      record: recordOf(games.filter((g) => g.week < firstBracketWeek)),
      hasBracket: brackets.length > 0,
      earlier: games.filter((g) => g.week < week && g.week >= week - 4 && !brackets.some((b) => b.week === g.week)),
      allGames: games,
      metNext: nextIds.length === 1 ? games.filter((g) => g.opp === nextId) : [],
      lastBlurb: before.get(fid)?.blurb ?? null,
    };
    if (s.knockout) s.knockout.oppName = nameOf(s.knockout.opp);
    s.angles = anglesFor(s);
    return s;
  });

  // Strongest claims first; no angle covers more than its share of the column.
  const cap = Math.max(2, Math.ceil(drafts.length / 8));
  const used = new Map();
  const chosen = new Map();
  for (const s of [...drafts].sort((a, b) => b.angles[0].weight - a.angles[0].weight)) {
    const uses = (a) => used.get(a.key) ?? 0;
    // Every angle it fits is spent: take the least used one.
    const pick = s.angles.find((a) => uses(a) < cap) ?? [...s.angles].sort((a, b) => uses(a) - uses(b))[0];
    used.set(pick.key, (used.get(pick.key) ?? 0) + 1);
    chosen.set(s.fid, pick);
  }
  return new Map(drafts.map((s) => [s.fid, { angle: chosen.get(s.fid).key, angleLine: chosen.get(s.fid).line, facts: factsOf(s, nameOf, chosen.get(s.fid).key), names: properNames(s), plain: plainOf(s, nameOf), check: checkerFor(s, teams, allBrackets) }]));
}

function plainOf(s, nameOf) {
  if (!s.games.length) return s.points != null ? `scored ${f2(s.score)} this week and are number ${s.place} in the playoff race.` : null;
  const next = s.route?.next;
  const shown = (g) => {
    const whole = [Math.round(g.mine), Math.round(g.theirs)];
    return whole[0] === whole[1] && g.result !== 'T' ? [f2(g.mine), f2(g.theirs)] : whole;
  };
  const played = s.games.map((g) => `${VERB[g.result]} ${nameOf(g.opp)}, ${shown(g).join(' to ')}`).join(', and ');
  return `${played}.${next?.opp ? ` They play ${nameOf(next.opp)} in ${gameText(next)} next week.` : ''}`;
}

/** `(text) => string[]`: claims in a recap that the results do not support. */
function checkerFor(s, teams, brackets) {
  const names = (t) => [t.name, t.nameMedium];
  const facts = {
    path: s.route,
    self: names(teams.get(s.fid)),
    others: [...teams].filter(([id]) => id !== s.fid).map(([id, t]) => ({ id, names: names(t) })),
    games: s.allGames,
    related: new Set([...s.games, ...s.earlier, ...s.brackets, ...(s.next?.ids ?? []).map((opp) => ({ opp })), s.above && { opp: s.above.id }].filter(Boolean).map((g) => g.opp)),
    streaks: recentStreaks(s.allGames),
    brackets,
  };
  return (text) => [...pathClaimErrors(text, facts), // Playing for combined points, a "slide" can only be the score.
    ...(s.games.length || s.points == null ? [] : scoreClaimErrors(text, { totals: s.totals, week: s.week, move: s.move }))];
}

/** How many weeks in a row the score has gone down (sign -1) or up (1). */
function scoreRun(totals, sign) {
  let n = 0;
  while (n < totals.length - 1 && Math.sign(totals.at(-1 - n) - totals.at(-2 - n)) === sign) n++;
  return n;
}

const COUNTS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const N = `(\\d+|${COUNTS.slice(1).join('|')})`;
const countOf = (w) => Number(w) || COUNTS.indexOf(w.toLowerCase());
const DOWN = /\b(?:fall|fell|drop|slid|slip|sag|sink|sank|fad|declin|down)/i;
const UP = /\b(?:climb|ris|rose|improv|up\b)/i;

/**
 * What a recap says about a team's weekly scores, checked against them: runs of
 * falling or rising weeks, "since Week 12", "best in five weeks", a two-week
 * ranking nobody computed, and leaving a cellar it is still in. Only for a team
 * playing for combined points: elsewhere a "four-game slide" is about losses.
 * @param {string} text
 * @param {{ totals: number[], week: number, move: number }} facts  totals: oldest first
 */
export function scoreClaimErrors(text, { totals, week, move }) {
  const why = [];
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    // A sentence that goes both ways says nothing checkable about either.
    const [down, up] = [DOWN.test(sentence), UP.test(sentence)];
    const sign = down === up ? 0 : down ? -1 : 1;
    const run = scoreRun(totals, sign);
    const count = sentence.match(new RegExp(`\\b${N}[- ](?:weeks? (?:running|in a row|straight)|(?:straight|consecutive) weeks|(?:week|game) (?:[a-z]+ )?(?:slide|drift|fade|decline|drop|climb|rise))\\b`, 'i'));
    if (sign && count && countOf(count[1]) > run) why.push(`says the score moved ${count[1]} weeks in a row; it was ${run}`);
    if (/\b(?:sliding|falling|dropping|sinking|fading|climbing|rising)\b[^.]*\bsince\b/i.test(sentence)) {
      const from = sentence.match(/\bsince Week (\d+)/i) ?? text.match(/\bWeek (\d+)/i);
      if (sign && from && week - Number(from[1]) > run) why.push(`says the score has moved one way since Week ${from[1]}; it has not`);
    }
    const best = sentence.match(new RegExp(`(?<!(?:second|third|\\dnd|\\drd|th|\\dst)[- ])\\b(best|highest|worst|lowest)\\b[^.]*\\bin ${N} weeks\\b`, 'i'));
    if (best) {
      const recent = totals.slice(-countOf(best[2]));
      if (totals.at(-1) !== (/best|highest/i.test(best[1]) ? Math.max : Math.min)(...recent)) why.push(`this is not their ${best[1]} score in ${best[2]} weeks`);
    }
    if (/\b(?:best|worst|top|highest|lowest)\b[^.]*\b(?:last|past) two weeks\b/i.test(sentence)) why.push('ranks the last two weeks, which no fact does');
    if (move <= 0 && /\b(?:out of|escaped?|left) the (?:cellar|basement)\b/i.test(sentence)) why.push('says they left the cellar; they did not move up');
  }
  return why;
}

/** Player and bracket names a recap may carry: sharing one is not a repeat. */
const properNames = (s) => [
  ...[...(s.lineup?.top ?? []), ...(s.lineup?.empty ?? []), s.lineup?.swap?.in, s.lineup?.swap?.out]
    .filter(Boolean).flatMap((p) => [playerLabel(p.meta), playerLabel(p.meta).replace(/^[A-Z]+, /, '')]),
  ...s.brackets.flatMap((b) => [b.name, b.name.replace(/ (?:Game|Championship)$/, '')]),
];

/**
 * Lineup facts go only to the teams whose angle is about the lineup. Handed to
 * everyone, they turn the whole column into "WR, X scored 21.70".
 */
const TOPS = new Set(['star', 'season-high', 'season-low', 'title-game', 'champion']);
const BENCH = new Set(['bench-cost-it', 'bench', 'close-game']);
const EMPTY = new Set(['empty-spots', 'season-low', 'lucky']);
const NEXT = new Set(['title-game', 'next-game', 'week-after']);

function factsOf(s, nameOf, angle) {
  const out = [];
  if (s.route) out.push(`HOW THEY GOT HERE (exact; never contradict or add to it): ${pathLines(s.route, nameOf).join(' ')}`);
  for (const g of s.games) {
    const step = s.route?.steps.find((x) => x.week === g.week);
    out.push(`This week: ${VERB[g.result]} ${nameOf(g.opp)}, ${f2(g.mine)} to ${f2(g.theirs)} (margin ${f2(Math.abs(g.mine - g.theirs))})${step ? `, ${gameText(step)}` : ''}.`);
  }
  // A middling week's rank is not a story; handed over, it gets recited.
  const notable = s.isHigh || s.isLow || s.weekRank <= 3 || s.weekRank > s.size - 3 || angle === 'lucky' || angle === 'unlucky' || !s.games.length;
  if (Number.isFinite(s.score) && s.weekRank && notable) {
    const extreme = s.isHigh ? '; their highest score of the season' : s.isLow ? '; their lowest score of the season' : '';
    out.push(`Their ${f2(s.score)} was number ${s.weekRank} of ${s.size} in scoring this week${extreme}.`);
  }
  if (s.previousStreak >= 3) out.push(`That ended a streak of ${s.previousStreak} straight ${s.previousResult === 'W' ? 'wins' : 'losses'}.`);
  if (s.record) out.push(`${s.hasBracket ? 'Regular-season' : 'Season'} record: ${s.record}.`);
  if (s.earlier.length) out.push(`Before that: ${s.earlier.map((g) => `Week ${g.week} ${VERB[g.result]} ${nameOf(g.opp)}, ${f2(g.mine)} to ${f2(g.theirs)}`).join('; ')}.`);
  if (!s.games.length && s.recentScores.length) out.push(`Scores, week by week: ${s.recentScores.map(([w, n]) => `Week ${w} ${f2(n)}`).join('; ')}.`);
  if (!s.games.length) {
    const [down, up] = [scoreRun(s.totals, -1), scoreRun(s.totals, 1)];
    out.push(`Their score has gone ${down ? 'down' : 'up'} ${Math.max(down, up)} week(s) in a row.`);
  }
  if (s.points != null) out.push(`${f2(s.points)} combined playoff points, number ${s.place} in the race${s.above ? `, ${f2(s.above.gap)} behind ${s.above.name}` : ''}.`);
  const l = s.lineup;
  if (l) {
    const withPoints = (p) => `${playerLabel(p.meta)} ${f2(p.points ?? 0)}`;
    if (TOPS.has(angle) && l.top.length) out.push(`Best starters: ${l.top.map(withPoints).join('; ')}. The best one was ${l.share} percent of the team's points; ${l.twenties} of ${l.starters} starters reached 20.`);
    if (EMPTY.has(angle) && l.empty.length) out.push(`Starters who scored nothing: ${l.empty.map((p) => playerLabel(p.meta)).join('; ')}.`);
    if (BENCH.has(angle) && l.swap && l.swap.gain >= 5) {
      // The closest loss is the one the bench could have turned.
      const losses = s.games.filter((g) => g.result === 'L');
      const lost = losses.length > 0;
      const margin = Math.min(...losses.map((g) => g.theirs - g.mine));
      const effect = lost ? (l.swap.gain > margin ? ' (enough to turn the loss into a win)' : ' (not enough to change the result)') : '';
      out.push(`On the bench: ${withPoints(l.swap.in)}, behind starter ${withPoints(l.swap.out)}.${effect}`);
    }
  }
  if (s.next && NEXT.has(angle)) {
    const met = s.metNext.at(-1);
    out.push(`Next week: ${s.next.name}.${met ? ` They last met in Week ${met.week}: ${VERB[met.result]} them, ${f2(met.mine)} to ${f2(met.theirs)}.` : ''}`);
  }
  if (s.lastBlurb) out.push(`Last week's recap, do not reuse its wording or its point: "${s.lastBlurb}"`);
  return out;
}

/**
 * The week in one plain sentence or two, straight from the results. It runs
 * when the writer still has a fact wrong after its rewrites.
 */
export function plainRecap(story, name) {
  return story.plain ? `${name} ${story.plain}` : null;
}

/** The TEAM STORIES section of the fact sheet. */
export function storyLines(rows, stories, nameOf) {
  const lines = ['=== TEAM STORIES (build each recap on its team\'s story, not on the stats row) ==='];
  for (const r of rows) {
    const s = stories.get(r.franchiseId);
    if (!s) continue;
    lines.push(`[${r.franchiseId}] ${nameOf(r.franchiseId)}`, `  ANGLE: ${s.angleLine}`, ...s.facts.map((f) => `  - ${f}`));
  }
  return [...lines, ''];
}

// ─── The finished column ────────────────────────────────────────────

/** Words in a row two recaps may not share. */
export const REPEAT_WORDS = 4;

/** A recap as comparable words: team names cut it into pieces, every number is "#". */
function pieces(text, names) {
  let t = ` ${text} `;
  for (const n of names) t = t.split(n).join(' | ');
  return t
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/-?\d+(?:[.,-]\d+)*(?:st|nd|rd|th)?/g, '#')
    .split(/[|.!?;:]/)
    .map((p) => p.match(/[a-z#]+/g) ?? []);
}

function phrases(text, names, size = REPEAT_WORDS) {
  const out = new Set();
  for (const words of pieces(text, names)) {
    for (let i = 0; i + size <= words.length; i++) {
      const run = words.slice(i, i + size);
      if (run.filter((w) => w !== '#').length >= size - 1) out.add(run.join(' '));
    }
  }
  return out;
}

/** Runs of `size` words two texts share, team names and numbers aside. */
export function sharedPhrases(text, other, names, size) {
  const theirs = phrases(other, names, size);
  return [...phrases(text, names, size)].filter((p) => theirs.has(p));
}

/** Neighboring words that both carry meaning: how a joke or a stock line repeats ("lineup page"). */
function wordPairs(text, names) {
  const out = new Set();
  for (const words of pieces(text, names)) {
    for (let i = 0; i + 1 < words.length; i++) {
      if (words[i].length > 3 && words[i + 1].length > 3 && !FILLER.has(words[i]) && !FILLER.has(words[i + 1])) out.add(`${words[i]} ${words[i + 1]}`);
    }
  }
  return out;
}
const FILLER = new Set('that this with from they them their then than have been were what when while just only into over still even points week'.split(' '));

/** A recap that only restates the heading its card already sits under. */
const STATUS_LINE = /\b(?:out of|in|still in|alive in)\s+the\s+(?:title|championship|playoff)\s+(?:hunt|race|picture|mix)\b/i;

/** Marks a reason that is a wrong fact, which must never publish. */
export const FACT = 'wrong fact: ';

/** More numbers than this and a recap is a box score. */
export const MAX_NUMBERS = 3;
const numberCount = (t) => [...t.matchAll(/\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)*/g)].length;

/** Numbers in `text` that `source` does not contain, to the precision written. */
export function unsupportedNumbers(text, source) {
  const numbers = (t) => [...t.matchAll(/(?<![\d.])\d+(?:\.\d+)?/g)].map((m) => m[0]);
  const known = numbers(source).map(Number);
  return numbers(text).filter((n) => {
    const places = n.split('.')[1]?.length ?? 0;
    const step = 10 ** -places;
    // Rounded or cut short: 150.24 may be written 150, 41.57 as 41 or 42.
    return !known.some((k) => Math.abs(k - Number(n)) < step);
  });
}

/**
 * What is wrong with a set of recaps.
 *
 * @param {Map<string, string>} recaps            franchiseId → text
 * @param {{ names: string[], previous?: Map<string, string>, sourceOf?: (fid: string) => string | null }} ctx
 * @returns {Map<string, string[]>} franchiseId → reasons, only for recaps with a problem.
 *   Of the recaps sharing a phrase, the first keeps it.
 */
export function findProblems(recaps, { names, previous = new Map(), sourceOf = () => null }) {
  const cuts = [...new Set(names)].filter((n) => n && n.length > 2).sort((a, b) => b.length - a.length);
  const stock = new Map();
  const stockCap = Math.max(2, Math.ceil(recaps.size / 8));
  const seen = new Set();
  const problems = new Map();
  for (const [fid, text] of recaps) {
    const why = [];
    const mine = phrases(text, cuts);
    for (const p of mine) {
      if (seen.has(p)) why.push(`repeats another team's recap: "${p}"`);
    }
    const old = previous.get(fid);
    if (old) {
      const before = phrases(old, cuts);
      for (const p of mine) if (before.has(p)) why.push(`repeats last week's recap: "${p}"`);
    }
    for (const p of mine) seen.add(p);
    for (const pair of wordPairs(text, cuts)) {
      const n = (stock.get(pair) ?? 0) + 1;
      stock.set(pair, n);
      if (n > stockCap) why.push(`"${pair}" is already in ${n - 1} other recaps`);
    }
    if (STATUS_LINE.test(text)) why.push('states playoff status the page heading already states');
    const bare = cuts.reduce((t, n) => t.split(n).join(' '), text);
    if (numberCount(bare) > MAX_NUMBERS) why.push(`reads like a box score: ${numberCount(bare)} numbers, at most ${MAX_NUMBERS}`);
    const source = sourceOf(fid);
    if (source) for (const n of unsupportedNumbers(text, source)) why.push(`${FACT}${n} is not in this team's facts`);
    if (why.length) problems.set(fid, why);
  }
  return problems;
}
