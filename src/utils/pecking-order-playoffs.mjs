/**
 * Who ranks first in The Pecking Order once the playoffs are set (Brandon,
 * 2026-12-22): the column shows who is hot all regular season, but from the
 * issue before the playoffs the teams still playing for the title come first,
 * the top group shrinks as they lose, and the last issue has the champion #1.
 * Everyone else follows. Inside each group the normal formula still decides,
 * with one exception: the issue before the playoffs puts a team with a
 * first-round bye on top (several byes: best seed first).
 *
 * "Still playing for the title" is the league's own format, never a count in
 * code:
 *   - a bracket league reads MFL's brackets: the entry brackets
 *     (playoff-entry-brackets.mjs) and whatever final their winners feed. The
 *     NIT, Toilet Bowl and placement games are not the title path. AFL: 8, 4,
 *     2, 1. TheLeague seeds 7 (its #1 seed is off in round one): 7, 4, 2, 1.
 *   - a combined-score league (registry `combinedPlayoff`) eliminates nobody,
 *     so its whole field stays on top, in combined-score order once the
 *     playoffs begin.
 *
 * Every function is pure; scripts/generate-pecking-order.mjs loads the files.
 */
import { buildCombinedPlayoff } from './combined-playoff-core.mjs';
import { scoreResult } from './game-results.mjs';
import {
  bracketMetas,
  getChampionshipFieldSize,
  getEntryBracketIds,
  getEntryBracketParticipants,
  hasDeclaredEntryBrackets,
} from './playoff-entry-brackets.mjs';

const toArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);

/**
 * @typedef {object} PeckingOrderPlayoffs
 * @property {'field' | 'alive' | 'final'} stage
 * @property {string[]} teams        ranked first; in this order when `ordered`
 * @property {string[]} byes         first-round byes, best seed first; only in the 'field' stage
 * @property {boolean} ordered       true: `teams` is already in rank order
 * @property {Record<string, number>} [points]  combined playoff points so far, combined-score leagues only
 * @property {string | null} champion
 * @property {string} label          heading over the top group
 * @property {string} restLabel      heading over everyone else
 * @property {string} note           one sentence for "How the order is calculated"
 */

const NOTE = 'Teams still in the title hunt rank first; this score sets the order within each group';

/** Games of one bracket as { bracketId, week, game }. */
function gamesOf(feed, bracketId) {
  return toArray(feed?.brackets?.[bracketId]?.playoffBracket?.playoffRound).flatMap((round) =>
    toArray(round?.playoffGame).map((game) => ({ bracketId, week: Number(round.week), game })),
  );
}

/** weekly-results.json as week → { franchiseId: score }. */
export function asWeeks(weeklyResults) {
  return new Map(toArray(weeklyResults?.weeks).map((w) => [Number(w.week), w.scores ?? {}]));
}

/**
 * Every bracket game a team is placed in, title path or not, in week order.
 * `result`, `mine`, `theirs` and `opp` are null until they are known; a score the
 * bracket feed lacks is read from `weeklyResults`. The name drops MFL's draft-pick suffix ("… Challenge - 1.17") and leading "The".
 */
export function bracketGamesFor(feed, fid, weeklyResults = null) {
  const scores = asWeeks(weeklyResults);
  const pointsOf = (side, week) => (Number(side?.points) > 0 ? side.points : scores.get(week)?.[side?.franchise_id]);
  return bracketMetas(feed)
    .flatMap((meta) => {
      const games = gamesOf(feed, String(meta.id));
      const weeks = [...new Set(games.map((g) => g.week))].sort((a, b) => a - b);
      return games
        .filter(({ game }) => [game.home, game.away].some((s) => s?.franchise_id === fid))
        .map(({ week, game }) => {
          const [me, them] = game.home?.franchise_id === fid ? [game.home, game.away] : [game.away, game.home];
          const [mine, theirs] = [pointsOf(me, week), pointsOf(them, week)];
          const result = scoreResult(mine, theirs);
          return {
            name: String(meta.name ?? 'playoffs').replace(/\s+-\s+[\d.]+$/, '').replace(/^The\s+/, ''),
            week,
            round: weeks.indexOf(week) + 1,
            rounds: weeks.length,
            seed: Number(me.seed) || null,
            opp: them?.franchise_id ?? null,
            mine: result ? Number(mine) : null,
            theirs: result ? Number(theirs) : null,
            result,
          };
        });
    })
    .sort((a, b) => a.week - b.week);
}

/** The week a title-bracket team was knocked out, and by whom; null if it never was. */
export function knockoutOf({ leagueSlug, feed, weeklyResults, week, fid }) {
  if (!bracketTitlePicture({ leagueSlug, feed, weeklyResults, week })?.field.includes(fid)) return null;
  for (let w = 1; w <= week; w++) {
    const picture = bracketTitlePicture({ leagueSlug, feed, weeklyResults, week: w });
    if (!picture || picture.alive.includes(fid)) continue;
    return { week: w, opp: bracketGamesFor(feed, fid).find((g) => g.week === w)?.opp ?? null };
  }
  return null;
}

/** Every game a team can win the title through, in week order. */
function titlePathGames(feed, entryIds) {
  const path = new Set(entryIds);
  const fedByWinners = (id) => {
    const sides = gamesOf(feed, id).flatMap(({ game }) => [game.home, game.away]);
    return sides.length > 0 && sides.every((s) => s?.winner_of_game != null && path.has(String(s.bracket ?? id)));
  };
  // A final in its own bracket (the AFL Championship) takes only winners.
  for (const meta of bracketMetas(feed)) {
    const id = String(meta.id);
    if (!path.has(id) && fedByWinners(id)) path.add(id);
  }
  return [...path].flatMap((id) => gamesOf(feed, id)).sort((a, b) => a.week - b.week);
}

/**
 * The bracket's title picture after `week`, or null when the playoffs are not
 * set yet (or MFL has not put teams in the bracket).
 *
 * @param {{ leagueSlug: string, feed: any, weeklyResults: any, week: number }} args
 * @returns {{ field: string[], byes: string[], alive: string[], complete: boolean } | null}
 */
export function bracketTitlePicture({ leagueSlug, feed, weeklyResults, week }) {
  if (!hasDeclaredEntryBrackets(leagueSlug, feed)) return null;
  const entryIds = getEntryBracketIds(leagueSlug, feed);
  const games = titlePathGames(feed, entryIds);
  if (!games.length || week < games[0].week - 1) return null;

  const field = [...getEntryBracketParticipants(feed, entryIds)];
  // Half a field would rank a playoff team among the ones that missed out.
  if (!field.length || field.length < getChampionshipFieldSize(leagueSlug, feed)) return null;

  // A seeded team whose first game is in a later round sat the first one out.
  const byes = games
    .filter((g) => g.week > games[0].week)
    .flatMap(({ game }) => [game.home, game.away])
    .filter((s) => s?.franchise_id && s.winner_of_game == null)
    .sort((a, b) => (Number(a.seed) || 99) - (Number(b.seed) || 99))
    .map((s) => s.franchise_id);

  const scoresByWeek = asWeeks(weeklyResults);
  const results = new Map(); // "bracket:game" → { winner, loser }
  const out = new Set();
  let undecided = 0;
  for (const { bracketId, week: gameWeek, game } of games) {
    if (gameWeek > week) {
      undecided++;
      continue;
    }
    const teamOn = (side) => {
      if (side?.winner_of_game == null) return side?.franchise_id ?? null;
      const from = results.get(`${side.bracket ?? bracketId}:${side.winner_of_game}`);
      return from?.winner ?? side.franchise_id ?? null;
    };
    const pointsOf = (side, fid) => Number(side?.points) || Number(scoresByWeek.get(gameWeek)?.[fid]) || 0;
    const home = teamOn(game.home);
    const away = teamOn(game.away);
    const diff = home && away ? pointsOf(game.home, home) - pointsOf(game.away, away) : 0;
    let winner = diff > 0 ? home : diff < 0 ? away : null;
    if (!winner) {
      // A tie, or no score: only MFL's own next round can say who moved on.
      const next = games
        .flatMap((g) => [g.game.home, g.game.away].map((s) => ({ s, from: String(s?.bracket ?? g.bracketId) })))
        .find(({ s, from }) => from === String(bracketId) && String(s?.winner_of_game) === String(game.game_id));
      const stated = next?.s?.franchise_id;
      winner = stated && (stated === home || stated === away) ? stated : null;
    }
    if (!winner || !home || !away) {
      undecided++;
      continue;
    }
    const loser = winner === home ? away : home;
    results.set(`${bracketId}:${game.game_id}`, { winner, loser });
    out.add(loser);
  }
  return { field, byes, alive: field.filter((id) => !out.has(id)), complete: undecided === 0 };
}

/**
 * The playoff grouping for one issue, or null in the regular season.
 *
 * `seeded` is the field worked out from final standings, used only for the
 * issue before the playoffs when MFL's bracket has no teams in it yet.
 * `frozenField` is a combined-score league's qualifiers file
 * (src/data/playoff-fields/<slug>-<year>.json).
 *
 * @param {{ league: any, feed?: any, weeklyResults: any, week: number, seeded?: { field: string[], byes: string[] } | null, frozenField?: any }} args
 * @returns {PeckingOrderPlayoffs | null}
 */
export function peckingOrderPlayoffs({ league, feed, weeklyResults, week, seeded = null, frozenField = null }) {
  if (league.combinedPlayoff) return combinedPicture({ league, weeklyResults, week, frozenField });

  const picture =
    bracketTitlePicture({ leagueSlug: league.slug, feed, weeklyResults, week }) ??
    (seeded?.field.length ? { ...seeded, alive: seeded.field, complete: false } : null);
  if (!picture) return null;
  const { field, byes, alive, complete } = picture;
  const shared = { teams: alive, byes: [], ordered: false, champion: null, note: NOTE };
  if (complete && alive.length === 1) {
    return { ...shared, stage: 'final', champion: alive[0], label: 'Champion', restLabel: 'Everyone else', note: 'The champion finishes first; this score orders everyone else' };
  }
  if (alive.length === field.length) {
    return {
      ...shared,
      stage: 'field',
      byes,
      label: 'The playoff field',
      restLabel: 'Missed the playoffs',
      note: `Playoff teams rank first${byes.length ? ', led by the first-round bye' : ''}; this score sets the order within each group`,
    };
  }
  return { ...shared, stage: 'alive', label: 'Still in the title hunt', restLabel: 'Out of the title hunt' };
}

function combinedPicture({ league, weeklyResults, week, frozenField }) {
  const { weeks, qualifiersAfterWeek, prizes } = league.combinedPlayoff;
  if (!frozenField?.rows?.length || week < qualifiersAfterWeek) return null;
  const scores = {};
  for (const w of toArray(weeklyResults?.weeks)) {
    scores[Number(w.week)] = Object.fromEntries(
      Object.entries(w.scores ?? {}).map(([id, points]) => [id, { points: Number(points) || 0 }]),
    );
  }
  const view = buildCombinedPlayoff({
    field: frozenField,
    seeding: league.standingsSeeding,
    weeks,
    weekState: Object.fromEntries(weeks.map((w) => [w, w <= week ? 'final' : 'upcoming'])),
    scores,
    seasonAverage: {},
    prizes,
  });
  const teams = view.rows.map((r) => r.id);
  if (!view.started) {
    return { stage: 'field', teams, byes: [], ordered: false, champion: null, label: 'The playoff field', restLabel: 'Missed the playoffs', note: 'Playoff teams rank first; this score sets the order within each group' };
  }
  const points = Object.fromEntries(view.rows.map((r) => [r.id, r.total]));
  const note = 'Playoff teams rank first, by combined playoff points; this score orders everyone else';
  return view.complete
    ? { stage: 'final', teams, points, byes: [], ordered: true, champion: teams[0], label: 'Final playoff standings', restLabel: 'Missed the playoffs', note }
    : { stage: 'alive', teams, points, byes: [], ordered: true, champion: null, label: 'Playoff standings', restLabel: 'Missed the playoffs', note };
}

/**
 * Put the playoff group on top and renumber. No playoffs → rankings unchanged.
 *
 * @template {{ rank: number, fid: string }} T
 * @param {T[]} rankings  best first
 * @param {PeckingOrderPlayoffs | null} playoffs
 * @returns {T[]}
 */
export function rankPlayoffTeamsFirst(rankings, playoffs) {
  if (!playoffs) return rankings;
  const place = new Map(playoffs.teams.map((id, i) => [id, i]));
  const top = rankings.filter((r) => place.has(r.fid));
  if (playoffs.ordered) top.sort((a, b) => place.get(a.fid) - place.get(b.fid));
  else if (playoffs.byes.length) {
    const bye = (r) => (playoffs.byes.includes(r.fid) ? playoffs.byes.indexOf(r.fid) : playoffs.byes.length);
    top.sort((a, b) => bye(a) - bye(b));
  }
  return [...top, ...rankings.filter((r) => !place.has(r.fid))].map((r, i) => ({ ...r, rank: i + 1 }));
}
