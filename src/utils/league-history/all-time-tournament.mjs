/**
 * The all-time team tournament (Brandon, 2026-12-25): a five-week seeding
 * season, then a 16-team knockout on the NCAA tournament's own Sweet 16 to
 * final dates. Lineup rules are in all-time-lineup.mjs.
 *
 * Each round is drawn once, at its lock time. This file is the pure half:
 * dates, pairings, one round's draw, seeds and the bracket. Reading lineups
 * and keeping a drawn round are all-time-tournament-store.ts.
 */

/** Teams in the knockout. */
export const BRACKET_SIZE = 16;

/**
 * This year's tournament. `lastSeason` is the newest season anyone can pick
 * from, fixed so a rollover or an ownership change after New Year cannot move
 * the pools mid-tournament. Bracket dates follow the 2027 NCAA schedule:
 * https://www.ncaa.com/news/basketball-men/article/2026-05-07/2027-march-madness-mens-ncaa-tournament-schedule-dates
 *
 * From `opensAt` to `closesAt` the league's own Set Lineup and Playoffs pages
 * show the tournament (Brandon, 2026-12-25). It opens as the league year turns
 * over, when both pages have nothing left to do, and stays a week past the final.
 */
export const TOURNAMENT = {
  year: 2027,
  lastSeason: 2026,
  opensAt: '2027-02-14T20:45:00-08:00',
  closesAt: '2027-04-12T23:59:00-07:00',
  rounds: [
    { key: 'w1', label: 'Week 1', phase: 'season', locksAt: '2027-02-21T18:00:00-08:00' },
    { key: 'w2', label: 'Week 2', phase: 'season', locksAt: '2027-02-28T18:00:00-08:00' },
    { key: 'w3', label: 'Week 3', phase: 'season', locksAt: '2027-03-07T18:00:00-08:00' },
    { key: 'w4', label: 'Week 4', phase: 'season', locksAt: '2027-03-14T18:00:00-07:00' },
    { key: 'w5', label: 'Week 5', phase: 'season', locksAt: '2027-03-21T18:00:00-07:00' },
    { key: 'r16', label: 'Round of 16', phase: 'bracket', locksAt: '2027-03-25T18:00:00-07:00' },
    { key: 'qf', label: 'Quarterfinals', phase: 'bracket', locksAt: '2027-03-27T18:00:00-07:00' },
    { key: 'sf', label: 'Semifinals', phase: 'bracket', locksAt: '2027-04-03T18:00:00-07:00' },
    { key: 'final', label: 'Final', phase: 'bracket', locksAt: '2027-04-05T18:00:00-07:00' },
  ],
};

/** Whether a league's Set Lineup and Playoffs pages are the tournament's right now. */
export const tournamentIsOn = (league, now) =>
  Boolean(league?.allTimeTournament) && now >= new Date(TOURNAMENT.opensAt) && now <= new Date(TOURNAMENT.closesAt);

/** A save that beat the lock must land before the draw reads it. */
const DRAW_DELAY_MS = 60_000;

const lockTime = (round) => new Date(round.locksAt).getTime();

/** Index of the next round a lineup can still be set for; -1 once the final locks. */
export const openRoundIndex = (now, rounds = TOURNAMENT.rounds) => rounds.findIndex((r) => now.getTime() < lockTime(r));

export const canDraw = (round, now) => now.getTime() >= lockTime(round) + DRAW_DELAY_MS;

/** A repeatable 0-1 source: the fixed season schedule, and practice draws. */
export function seededRandom(text) {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The seeding season's pairings, one list per week: the first weeks of a round
 * robin over a shuffled order, so nobody meets twice. An odd league leaves one
 * team off each week.
 */
export function seasonPairings(franchiseIds, seed, weeks) {
  const random = seededRandom(seed);
  const order = [...franchiseIds].sort();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order.length % 2) order.push(null);
  const n = order.length;
  return Array.from({ length: weeks }, (_, w) => {
    const rest = order.slice(1);
    const turned = [order[0], ...rest.slice(w % (n - 1)), ...rest.slice(0, w % (n - 1))];
    return Array.from({ length: n / 2 }, (_, i) => [turned[i], turned[n - 1 - i]]).filter(([a, b]) => a && b);
  });
}

/** Season table: wins, then points. `results` are the drawn season rounds. */
export function seedingTable(franchiseIds, results) {
  const rows = new Map(franchiseIds.map((f) => [f, { franchiseId: f, w: 0, l: 0, points: 0 }]));
  for (const { games } of results) {
    for (const g of games) {
      for (const [f, score] of [[g.a, g.aScore], [g.b, g.bScore]]) {
        const row = rows.get(f);
        if (!row) continue;
        row.points = Math.round((row.points + score) * 100) / 100;
        if (g.winner === f) row.w += 1;
        else row.l += 1;
      }
    }
  }
  return [...rows.values()]
    .sort((x, y) => y.w - x.w || y.points - x.points || x.franchiseId.localeCompare(y.franchiseId))
    .map((r, i) => ({ ...r, seed: i + 1 }));
}

/** Seeds down the bracket, so 1 and 2 can only meet in the final. */
const BRACKET_ORDER = [1, 16, 8, 9, 5, 12, 4, 13, 6, 11, 3, 14, 7, 10, 2, 15];

const pairUp = (list) => Array.from({ length: list.length / 2 }, (_, i) => [list[2 * i], list[2 * i + 1]]);

/** First-round pairs from the seeding table; null when the league is too small. */
export function firstRoundPairs(table) {
  if (table.length < BRACKET_SIZE) return null;
  return pairUp(BRACKET_ORDER.map((s) => table[s - 1].franchiseId));
}

/** The next round's pairs: neighbors in the bracket, in the order they were drawn. */
export const nextRoundPairs = (result) => pairUp(result.games.map((g) => g.winner));

/**
 * Draw one round. Every player's score is one of his real games, picked at
 * random; the second-chance player gets two and keeps the better.
 *
 * @param {{
 *   pairs: Array<[string, string]>,
 *   lineupOf: (franchiseId: string) => { players: any[], second: string | null, chosen: boolean },
 *   random: () => number,
 * }} input `chosen`: the owner set it, rather than getting the default.
 */
export function drawRound({ pairs, lineupOf, random }) {
  const lineups = {};
  const play = (franchiseId) => {
    const { players, second, chosen } = lineupOf(franchiseId);
    const drawn = players.map((p) => {
      const pick = () => Math.floor(random() * p.games.length);
      let at = pick();
      let other = null;
      if (p.key === second) {
        other = pick();
        if (p.games[other] > p.games[at]) [at, other] = [other, at];
      }
      return {
        key: p.key,
        name: p.name,
        position: p.position,
        year: p.year,
        week: p.weeks[at],
        score: p.games[at],
        // The second-chance game that did not count.
        other: other == null ? null : p.games[other],
      };
    });
    const total = Math.round(drawn.reduce((n, d) => n + d.score, 0) * 100) / 100;
    lineups[franchiseId] = { chosen, total, players: drawn };
    return total;
  };
  const games = pairs.map(([a, b]) => {
    const aScore = play(a);
    const bScore = play(b);
    // Level scores: a coin flip, so a knockout always has a winner.
    const aWins = aScore === bScore ? random() < 0.5 : aScore > bScore;
    return { a, b, aScore, bScore, winner: aWins ? a : b };
  });
  return { games, lineups };
}
