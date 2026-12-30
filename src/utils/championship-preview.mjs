/**
 * The championship preview's snapshot: a deep dive on the two finalists of a
 * head-to-head league (Brandon, 2026-12-29).
 *
 * Everything on the page is worked out here, from results, never by the
 * writer: who is in the final (the bracket's own title picture), the series,
 * the opponents that mattered, each team's title-game past, and each
 * team's season with its highs and lows. The column runner
 * (scripts/article-types/championship-preview.mjs) calls this once and the
 * post carries the result, so the page never drifts from the week it was
 * written.
 *
 * Definitions are borrowed, not restated: head-to-head and "current owner"
 * from league-history/rivalry.mjs, playoff résumé from playoff-preview.mjs,
 * route to the final from playoff-path.mjs, season form from
 * matchup-preview-visuals.mjs.
 *
 * Pure: the caller loads the files.
 */
import { bracketGamesFor, bracketTitlePicture } from './pecking-order-playoffs.mjs';
import { franchiseHistory } from './league-history/franchise.mjs';
import { seasonGames, seriesSnapshot, sideSnapshot } from './matchup-preview-visuals.mjs';
import { playoffPath } from './playoff-path.mjs';
import { playoffResume } from './playoff-preview.mjs';
import { weekEntries } from './game-results.mjs';

const r2 = (n) => Math.round(n * 100) / 100;
const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);
const topBy = (list, value) => list.reduce((best, x) => (best && value(best) >= value(x) ? best : x), null);

/**
 * The title game when exactly two teams are left and they meet in `week`;
 * null in any other week, and for a league whose playoffs are not a bracket.
 * @returns {null | { a: string, b: string, week: number, seeds: Record<string, number|null>, paths: Record<string, any> }}
 */
export function titleGame({ leagueSlug, feed, weeklyResults, week }) {
  const played = week - 1;
  const alive = bracketTitlePicture({ leagueSlug, feed, weeklyResults, week: played })?.alive ?? [];
  if (alive.length !== 2) return null;
  const paths = Object.fromEntries(alive.map((fid) => [fid, playoffPath({ leagueSlug, feed, weeklyResults, week: played, fid })]));
  const [x, y] = alive;
  if (paths[x]?.next?.week !== week || paths[x].next.opp !== y || paths[y]?.next?.opp !== x) return null;
  // The better seed leads; seeds from two conferences are not comparable, so
  // a level pair keeps the bracket's own order.
  const [a, b] = (paths[y].seed ?? 99) < (paths[x].seed ?? 99) ? [y, x] : [x, y];
  return { a, b, week, seeds: { [a]: paths[a].seed, [b]: paths[b].seed }, paths };
}

/** The team's past title games, oldest first, under its current owner. */
export function titleGames(ix, fid) {
  const h = franchiseHistory(ix, fid, { ownerOnly: true });
  const slot = new Map((h?.seasons ?? []).map((s) => [s.y, s.franchiseId]));
  return ix.teamGames
    .filter((g) => g.f === slot.get(g.y) && ix.roundOf(g) === 'Title game')
    .map((g) => ({ year: g.y, won: g.won, score: g.s, opp: g.os, opponent: ix.team(g.y, g.of)?.n ?? g.of }));
}

/** Every season under the current owner: the strip of finishes. The season being played has no finish yet. */
function ledger(ix, fid) {
  return (franchiseHistory(ix, fid, { ownerOnly: true })?.seasons ?? []).map((s) => ({
    year: s.y,
    record: `${s.w}-${s.l}${s.t ? `-${s.t}` : ''}`,
    finish: s.live ? 'live' : s.r === 'C' ? 'champion' : s.r === 'R' ? 'final' : s.r && s.r !== 'M' ? 'playoffs' : 'missed',
  }));
}

/** The last time any owner won back-to-back titles, or null if nobody has. */
export function lastRepeat(ix) {
  let prev = null;
  let found = null;
  for (const s of ix.ds.seasons.filter((x) => x.done)) {
    const champ = Object.entries(s.teams).find(([, t]) => t.r === 'C');
    const key = champ ? ix.entityOf(s.y, champ[0]) : null;
    if (key && prev?.key === key && prev.year === s.y - 1) found = { years: [prev.year, s.y], name: champ[1].n ?? champ[0] };
    prev = key ? { key, year: s.y } : null;
  }
  return found;
}

/**
 * The one playoff opponent each finalist's route is told through: a team that
 * had beaten them this season and that they then knocked out (the latest
 * round when there are two), else their closest playoff win. Every game
 * against that team this season comes with it, so the page shows the turn.
 */
export function hurdle(games, road) {
  const wins = road.filter((s) => s.franchiseId);
  const lostFirst = wins.filter((s) => games.some((g) => g.oppId === s.franchiseId && g.week < s.week && g.result === 'L'));
  const step = lostFirst.length ? topBy(lostFirst, (s) => s.week) : topBy(wins, (s) => s.opp - s.score);
  if (!step) return null;
  return {
    franchiseId: step.franchiseId,
    kind: lostFirst.length ? 'avenged' : 'survived',
    games: games.filter((g) => g.oppId === step.franchiseId).map((g) => {
      const round = road.find((s) => s.week === g.week && s.franchiseId === g.oppId);
      return {
        week: g.week,
        score: r2(g.score),
        opp: r2(g.opp),
        result: g.result,
        round: round ? (round.stage === 'final' ? round.bracket : round.stage) : null,
      };
    }),
  };
}

/**
 * The opponent that split the finalists: beaten by one every time, never by
 * the other. The widest gap between the two margins wins; null when no shared
 * opponent did it. `skip` holds teams the section already names.
 *
 * Not a table of every common opponent: TheLeague plays everyone, so that was
 * a list of the whole league (Brandon, 2026-12-29).
 */
export function splitOpponent(season, a, b, skip = []) {
  const side = (fid, opp) => {
    const games = (season.get(fid)?.games ?? []).filter((g) => g.oppId === opp);
    const results = new Set(games.map((g) => g.result));
    if (results.size !== 1) return null;
    const margin = games.reduce((n, g) => n + g.score - g.opp, 0) / games.length;
    return { result: games[0].result, games: games.length, margin: Math.round(margin * 10) / 10 };
  };
  const rows = [...season.keys()]
    .filter((id) => id !== a && id !== b && !skip.includes(id))
    .map((id) => ({ franchiseId: id, a: side(a, id), b: side(b, id) }))
    .filter((r) => r.a && r.b && ((r.a.result === 'W' && r.b.result === 'L') || (r.a.result === 'L' && r.b.result === 'W')));
  return topBy(rows, (r) => Math.abs(r.a.margin - r.b.margin));
}

/** Longest run of one result, with the weeks it covers. */
function longestRun(games, result) {
  let best = null;
  let run = null;
  for (const g of games) {
    if (g.result !== result) run = null;
    else {
      run = run ? { ...run, count: run.count + 1, to: g.week } : { count: 1, from: g.week, to: g.week };
      if (!best || run.count > best.count) best = run;
    }
  }
  return best;
}

/** Each starter's points for one team, week by week, before `week`. */
function starterGames(weeklyResultsRaw, fid, week) {
  const out = [];
  for (const w of weekEntries(weeklyResultsRaw)) {
    if (Number(w.week) >= week) continue;
    // A doubleheader lists the team twice with ONE lineup.
    const side = arr(w.matchup).flatMap((m) => arr(m.franchise)).find((f) => f.id === fid && arr(f.player).length);
    for (const p of arr(side?.player)) {
      if (p.status === 'starter') out.push({ week: Number(w.week), playerId: String(p.id), score: Number(p.score) || 0 });
    }
  }
  return out;
}

/**
 * One team's year: every weekly score with its rank that week, and the games
 * worth telling. A week is one score; a doubleheader is still two games.
 */
export function yearInReview({ season, weeklyResultsRaw, fid, week, players }) {
  const mine = season.get(fid);
  if (!mine?.weekly.length) return null;
  const everyWeek = [...season.entries()].flatMap(([id, s]) => s.weekly.map((w) => ({ id, ...w })));
  const above = (list, score) => list.filter((x) => x.score > score).length;
  const lastRegular = Math.max(0, ...weekEntries(weeklyResultsRaw)
    .filter((w) => arr(w.matchup).some((m) => String(m?.regularSeason) === '1'))
    .map((w) => Number(w.week)));
  const gamesIn = (wk) => mine.games.filter((g) => g.week === wk);
  const weeks = mine.weekly.map((w) => {
    const field = everyWeek.filter((x) => x.week === w.week);
    return {
      week: w.week,
      score: r2(w.score),
      rank: above(field, w.score) + 1,
      of: field.length,
      results: gamesIn(w.week).map((g) => g.result),
      opponents: gamesIn(w.week).map((g) => g.oppId),
      playoff: w.week > lastRegular,
    };
  });
  const high = topBy(weeks, (w) => w.score);
  const low = topBy(weeks, (w) => -w.score);
  const game = (g) => g && { week: g.week, franchiseId: g.oppId, score: r2(g.score), opp: r2(g.opp), result: g.result };
  const wins = mine.games.filter((g) => g.result === 'W');
  const losses = mine.games.filter((g) => g.result === 'L');
  const margin = (g) => g.score - g.opp;

  const starts = starterGames(weeklyResultsRaw, fid, week);
  const byPlayer = new Map();
  for (const s of starts) {
    const p = byPlayer.get(s.playerId) ?? { playerId: s.playerId, starts: 0, points: 0 };
    p.starts += 1;
    p.points += s.score;
    byPlayer.set(s.playerId, p);
  }
  const named = (x) => {
    if (!x) return x;
    const { name = x.playerId, position = '', nflTeam = '', espnId = null } = players.get(x.playerId) ?? {};
    return { ...x, name, position, nflTeam, espnId };
  };
  const leaders = [...byPlayer.values()].sort((x, y) => y.points - x.points).slice(0, 3)
    .map((p) => named({ ...p, points: r2(p.points) }));

  return {
    weeks,
    average: r2(weeks.reduce((n, w) => n + w.score, 0) / weeks.length),
    high: { ...high, seasonRank: above(everyWeek, high.score) + 1 },
    low,
    topWeeks: weeks.filter((w) => w.rank === 1).length,
    biggestWin: game(topBy(wins, margin)),
    closestWin: game(topBy(wins, (g) => -margin(g))),
    worstLoss: game(topBy(losses, (g) => -margin(g))),
    winStreak: longestRun(mine.games, 'W'),
    losingStreak: longestRun(mine.games, 'L'),
    leaders,
    bestGame: named(topBy(starts, (s) => s.score)),
  };
}

/** This season's record against teams that made the playoffs, the title game's own opponent included. */
function versusPlayoffTeams(season, fid, field) {
  const games = (season.get(fid)?.games ?? []).filter((g) => field.has(g.oppId));
  return { wins: games.filter((g) => g.result === 'W').length, losses: games.filter((g) => g.result === 'L').length };
}

/**
 * The whole snapshot, or null when there is no title game that week.
 *
 * @param {{
 *   leagueSlug: string, feed: any, weeklyResults: any, weeklyResultsRaw: any[],
 *   ix: any, players: Map<string, { name: string, position: string, nflTeam?: string, espnId?: string | null }>, year: number, week: number,
 *   feedOf?: (year: number) => any,
 * }} args `ix` is recordBook(dataset).ix; `feedOf` gives a past season's
 *   bracket feed, so a playoff meeting can be called by its bracket's name.
 */
export function buildChampionshipPreview({ leagueSlug, feed, weeklyResults, weeklyResultsRaw, ix, players, year, week, feedOf = () => null }) {
  const final = titleGame({ leagueSlug, feed, weeklyResults, week });
  if (!final) return null;
  const { a, b } = final;
  const season = seasonGames(weeklyResultsRaw, week);
  const field = new Set(bracketTitlePicture({ leagueSlug, feed, weeklyResults, week: week - 1 }).field);

  const series = seriesSnapshot(ix, a, b, { withMeetings: true });
  // MFL files a 5th place game under the playoffs too, so a playoff meeting
  // carries its bracket's name. Older feeds lost the games: there, one played
  // in the title game's week that was not the title game was for a place.
  const titleWeek = new Map(ix.teamGames.filter((g) => ix.roundOf(g) === 'Title game').map((g) => [g.y, g.wk]));
  for (const m of series?.meetings ?? []) {
    if (!m.playoff) continue;
    const past = m.year === year ? feed : feedOf(m.year);
    const game = past && bracketGamesFor(past, a).find((g) => g.week === m.week && g.opp === b);
    // Which round of that bracket: "League Championship" alone read as the title game.
    if (game?.rounds > 1) [m.round, m.rounds] = [game.round, game.rounds];
    m.bracket = game?.name
      || (titleWeek.get(m.year) === m.week && !titleGames(ix, a).some((t) => t.year === m.year) ? 'Placement game' : null);
  }

  const team = (fid) => ({
    ...sideSnapshot(fid, season),
    seed: final.seeds[fid],
    road: final.paths[fid].steps.map((s) => ({ week: s.week, franchiseId: s.opp, score: r2(s.mine), opp: r2(s.theirs), bracket: s.bracket, stage: s.stage })),
    resume: playoffResume(ix, fid),
    titleGames: titleGames(ix, fid),
    ledger: ledger(ix, fid),
    vsPlayoffTeams: versusPlayoffTeams(season, fid, field),
    review: yearInReview({ season, weeklyResultsRaw, fid, week, players }),
  });
  const [sideA, sideB] = [team(a), team(b)];
  const past = (t) => hurdle(season.get(t.franchiseId)?.games ?? [], t.road);
  const [pastA, pastB] = [past(sideA), past(sideB)];
  return {
    year,
    week,
    a: sideA,
    b: sideB,
    series,
    opponents: {
      a: pastA,
      b: pastB,
      split: splitOpponent(season, a, b, [pastA?.franchiseId, pastB?.franchiseId]),
    },
    lastRepeat: lastRepeat(ix),
  };
}
