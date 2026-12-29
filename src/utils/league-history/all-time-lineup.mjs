/**
 * The all-time team competition's lineup rules (Brandon, 2026-12-25): an owner
 * starts any player from any season he played for the team, each player's score
 * is one of his real games from that season drawn at random, and the lineup's
 * averages may not add up past the cap. An owner who never picks gets
 * `defaultLineup`.
 *
 * Averages are kept in tenths, the number the owner sees, so a lineup shown as
 * exactly at the cap is legal and floating point never decides it.
 *
 * Pure: no I/O.
 */
import { normalizePos } from './all-time-team.mjs';

/** The most a lineup's averages may add up to, in points per game. */
export const LINEUP_CAP = 160;
/** Starts a season needs before it can be picked, so no one-game wonders. */
export const MIN_STARTS = 8;

/** What each lineupProblem (and 'second', a missing second chance) tells the owner. */
export const LINEUP_PROBLEMS = {
  size: 'Fill every spot in your lineup.',
  unknown: 'One of those players is not in your team’s history.',
  position: 'One of those players cannot start in that spot.',
  duplicate: 'You can start a player from only one season.',
  limit: 'That is too many players at one position.',
  cap: `Your lineup is over the ${LINEUP_CAP}-point cap.`,
  second: 'Pick a second-chance player from your lineup.',
};

const tenths = (n) => Math.round(n * 10);

/**
 * Every player season a team can start, best average first. Regular-season
 * starts only, as the leaderboard opens on.
 *
 * @param {{ ix: any, players: any, franchiseId: string, years: Iterable<number>, stints?: Array<[number, string]>, slots: any[], positionOf?: (pid: string) => string | null | undefined }} input
 * @returns {Array<{ key: string, pid: string, year: number, name: string, position: string, games: number[], weeks: number[], avg: number, spread: number, low: number, high: number }>}
 *   `stints`: see allTimeTeam. `key` is `pid|year`; `games` are the scores a draw picks from and `weeks` the
 *   NFL week of each; `spread` is their standard deviation, the owner's measure
 *   of steady against boom or bust.
 */
export function lineupPool({ ix, players, franchiseId, years, stints = [...years].map((y) => [y, franchiseId]), slots, positionOf = () => null }) {
  const inView = new Set(stints.map(([y, f]) => `${y}|${f}`));
  const eligible = new Set(slots.flatMap((s) => s.positions));
  const regular = new Set();
  for (const g of ix.teamGames) if (g.kind === 'regular') regular.add(`${g.f}|${g.y}|${g.wk}`);
  const bySeason = new Map();
  for (const [year, wk, f, pid, score, flags] of players.weeks) {
    if (!(flags & 1) || !inView.has(`${year}|${f}`) || !regular.has(`${f}|${year}|${wk}`)) continue;
    const key = `${pid}|${year}`;
    const got = bySeason.get(key);
    // Two counted teams started him that week: one game.
    if (got?.weeks.includes(wk)) continue;
    if (got) {
      got.games.push(Number(score) || 0);
      got.weeks.push(wk);
    } else bySeason.set(key, { key, pid: String(pid), year, games: [Number(score) || 0], weeks: [wk] });
  }
  const pool = [];
  for (const row of bySeason.values()) {
    if (row.games.length < MIN_STARTS) continue;
    let position = normalizePos(players.players?.[row.pid]?.[1]);
    if (!eligible.has(position)) position = normalizePos(positionOf(row.pid));
    if (!eligible.has(position)) continue;
    const n = row.games.length;
    const mean = row.games.reduce((a, g) => a + g, 0) / n;
    if (mean <= 0) continue;
    pool.push({
      ...row,
      name: players.players?.[row.pid]?.[0] ?? row.pid,
      position,
      avg: tenths(mean) / 10,
      spread: tenths(Math.sqrt(row.games.reduce((a, g) => a + (g - mean) ** 2, 0) / n)) / 10,
      low: Math.min(...row.games),
      high: Math.max(...row.games),
    });
  }
  return pool.sort((a, b) => b.avg - a.avg || a.year - b.year || a.name.localeCompare(b.name));
}

/**
 * What the second chance is worth to a player: how much the better of two
 * drawn games beats one, on average.
 */
export function secondChanceGain(games) {
  const sorted = [...games].sort((a, b) => a - b);
  const n = sorted.length;
  const one = sorted.reduce((sum, g) => sum + g, 0) / n;
  const best = sorted.reduce((sum, g, i) => sum + (g * (2 * i + 1)) / (n * n), 0);
  return best - one;
}

/** The pick the second chance helps most: the default for an owner who names nobody. */
export function defaultSecondChance({ picks, pool }) {
  const byKey = new Map(pool.map((p) => [p.key, p]));
  return [...picks].sort((a, b) => secondChanceGain(byKey.get(b).games) - secondChanceGain(byKey.get(a).games))[0] ?? null;
}

/** Fewest and most starters allowed at each position, from the lineup's spots. */
function positionLimits(slots) {
  const out = new Map();
  for (const s of slots) {
    if (s.flex) continue;
    const l = out.get(s.positions[0]) ?? { min: 0, max: 0 };
    l.min += 1;
    l.max += 1;
    out.set(s.positions[0], l);
  }
  const flex = slots.filter((s) => s.flex);
  for (const pos of flex[0]?.positions ?? []) {
    const l = out.get(pos) ?? { min: 0, max: 0 };
    l.max = Math.min(l.min + flex.length, flex[0].max?.[pos] ?? Infinity);
    out.set(pos, l);
  }
  return out;
}

/**
 * What is wrong with a lineup, or null when it is legal. `picks` is one pool
 * key per spot, in `slots` order.
 *
 * @returns {null | 'size' | 'unknown' | 'position' | 'duplicate' | 'limit' | 'cap'}
 */
export function lineupProblem({ picks, pool, slots, cap = LINEUP_CAP }) {
  if (!Array.isArray(picks) || picks.length !== slots.length) return 'size';
  const byKey = new Map(pool.map((p) => [p.key, p]));
  const chosen = picks.map((k) => byKey.get(k));
  if (chosen.some((p) => !p)) return 'unknown';
  if (chosen.some((p, i) => !slots[i].positions.includes(p.position))) return 'position';
  // One season of a player at a time: two Peyton Mannings is not a lineup.
  if (new Set(chosen.map((p) => p.pid)).size !== chosen.length) return 'duplicate';
  const limits = positionLimits(slots);
  for (const [pos, { max }] of limits) if (chosen.filter((p) => p.position === pos).length > max) return 'limit';
  return chosen.reduce((n, p) => n + tenths(p.avg), 0) > tenths(cap) ? 'cap' : null;
}

/**
 * The best legal lineup: the highest total average under the cap. Many lineups
 * land exactly on the cap, and the tie goes to the one with the most starts
 * behind it. Exact, by dynamic programming over the cap, so the default an
 * owner gets for not picking is never beaten on average by hand.
 *
 * @returns {string[] | null} one pool key per spot, in `slots` order; null when
 *   the team cannot fill a legal lineup.
 */
export function defaultLineup({ pool, slots, cap = LINEUP_CAP }) {
  const C = tenths(cap);
  const W = C + 1;
  const worth = (p) => tenths(p.avg) * 1000 + p.games.length;

  // Per position: best[k][w] = the most worth from k players weighing exactly w.
  const perPosition = [...positionLimits(slots)].map(([pos, { min, max }]) => {
    const seasonsOf = new Map();
    for (const p of pool) if (p.position === pos) seasonsOf.set(p.pid, [...(seasonsOf.get(p.pid) ?? []), p]);
    const people = [...seasonsOf.values()];
    const best = Array.from({ length: max + 1 }, () => new Float64Array(W).fill(-1));
    const via = Array.from({ length: max + 1 }, () => new Array(W).fill(null));
    best[0][0] = 0;
    for (const seasons of people) {
      // k downward, so one player is never used twice.
      for (let k = max; k >= 1; k--) {
        for (const p of seasons) {
          const pw = tenths(p.avg);
          for (let w = C; w >= pw; w--) {
            const from = best[k - 1][w - pw];
            if (from >= 0 && from + worth(p) > best[k][w]) {
              best[k][w] = from + worth(p);
              via[k][w] = { p, prev: via[k - 1][w - pw] };
            }
          }
        }
      }
    }
    return { min, max, best, via };
  });

  // Then the positions together, by players used and weight.
  const size = slots.length;
  let table = Array.from({ length: size + 1 }, () => new Float64Array(W).fill(-1));
  let picks = Array.from({ length: size + 1 }, () => new Array(W).fill(null));
  table[0][0] = 0;
  for (const { min, max, best, via } of perPosition) {
    const next = Array.from({ length: size + 1 }, () => new Float64Array(W).fill(-1));
    const nextPicks = Array.from({ length: size + 1 }, () => new Array(W).fill(null));
    for (let k = min; k <= max; k++) {
      const add = [];
      for (let w = 0; w <= C; w++) if (best[k][w] >= 0) add.push(w);
      for (let n = 0; n + k <= size; n++) {
        for (let w = 0; w <= C; w++) {
          if (table[n][w] < 0) continue;
          for (const aw of add) {
            if (w + aw > C) break;
            const v = table[n][w] + best[k][aw];
            if (v > next[n + k][w + aw]) {
              next[n + k][w + aw] = v;
              nextPicks[n + k][w + aw] = { own: via[k][aw], prev: picks[n][w] };
            }
          }
        }
      }
    }
    table = next;
    picks = nextPicks;
  }
  let at = -1;
  for (let w = 0; w <= C; w++) if (table[size][w] >= 0 && (at < 0 || table[size][w] > table[size][at])) at = w;
  if (at < 0) return null;

  const chosen = [];
  for (let node = picks[size][at]; node; node = node.prev) for (let own = node.own; own; own = own.prev) chosen.push(own.p);
  chosen.sort((a, b) => b.avg - a.avg);
  // Seat them: each position's best in its own spots, the rest in the flex.
  const out = new Array(slots.length).fill(null);
  for (const flex of [false, true]) {
    slots.forEach((s, i) => {
      if (Boolean(s.flex) !== flex) return;
      const j = chosen.findIndex((p) => s.positions.includes(p.position));
      if (j >= 0) out[i] = chosen.splice(j, 1)[0].key;
    });
  }
  return out;
}
