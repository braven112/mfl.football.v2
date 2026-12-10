/**
 * Playoff scenarios — the EXACT version of the playoff odds, for the last
 * week of the regular season (Brandon, 2026-12-09: "by this time I would
 * rather know exact scenarios in addition to the odds").
 *
 * With one week left a league has at most a dozen or so games, so every
 * combination of winners can be checked (the AFL's 12 games are 4,096
 * outcomes, TheLeague's 8 are 256). For each outcome the season is seeded the
 * way the constitution seeds it (src/utils/playoff-odds.mjs `seedSeason`:
 * the league's division chain inside a division, the Wild Card chain across
 * divisions, ties broken within divisions first).
 *
 * What a win/loss outcome cannot settle is a tie that reaches a POINTS step
 * (points scored, All-Play, Power Rank, VP, points allowed): those depend on
 * this week's scores. Each such step gives every team the range its value can
 * still finish in; teams whose ranges cannot cross keep today's order, and
 * teams whose ranges overlap are "decided by points" — every order of them is
 * tried, and a team that finishes in different places across those orders
 * gets all of them, flagged. Ranges:
 *   - All-Play: the week can add 0 to (teams playing − 1) wins, exactly;
 *   - points scored / allowed: the lowest to the highest single score any
 *     team has put up this season (a real-life bound, not a mathematical one);
 *   - Victory Points: 0 to 2 per game plus the bucket range;
 *   - Power Rank: MFL's formula is not reproduced, so it never separates.
 *
 * Each team's fate is then written as the fewest conditions that produce it
 * (a Quine-McCluskey minimisation over the games that matter to that team):
 * "#1 seed with a win, or with a loss if X beats Y". The terms are data, so
 * every surface words them the same way and the scenario generator can match
 * any set of picks against them without the outcome table.
 *
 * Plain .mjs: the compute script (node) and the pages (SSR + client) share it.
 */

import {
  tiebreakChain, crossDivisionChain, playedStats, copyStats, emptyStats,
  recordGame, stepValues, seedSeason, SUPPORTED_TIEBREAKERS,
} from './playoff-odds.mjs';

/** More games than this in the final week and we do not enumerate (2^16 outcomes). */
export const MAX_SCENARIO_GAMES = 16;
/** Orders tried per outcome before we stop and flag the result as approximate. */
const MAX_BRANCHES = 20000;
/** Steps a win/loss outcome settles exactly. */
const OUTCOME_STEPS = new Set(['PCT', 'H2H', 'DIVPCT', 'CONFPCT']);
/** Steps that depend on this week's scores. */
const POINTS_STEPS = new Set(['PTS', 'ALL_PLAY_PCT', 'VICTORY_POINTS', 'OPP_PTS', 'PWR']);

/** The chain as the league wrote it, Power Rank included (the odds skip it; scenarios cannot). */
function rawChain(format) {
  const own = (format?.tiebreakers ?? []).filter((k) => SUPPORTED_TIEBREAKERS.includes(k) || k === 'PWR');
  return own.length ? own : tiebreakChain(format);
}

/** Every way to fill the first `k` places from `arr`; the rest follow in their given order. */
function arrangements(arr, k) {
  if (k <= 0 || arr.length <= 1) return [arr.slice()];
  const out = [];
  arr.forEach((x, i) => {
    const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
    for (const tail of arrangements(rest, k - 1)) out.push([x, ...tail]);
  });
  return out;
}

/**
 * Every final-week outcome, seeded.
 *
 * @param {ReturnType<import('./playoff-odds.mjs').buildOddsInput>} input
 * @returns {null | {week:number, games:Array<{a:string,b:string}>, table:Uint32Array, n:number, teams:any[], approx:boolean}}
 */
export function enumerateFinalWeek(input) {
  const { teams, remaining, format } = input;
  if (!remaining?.length) return null;
  const weeks = new Set(remaining.map((g) => g.week));
  if (weeks.size !== 1 || remaining.length > MAX_SCENARIO_GAMES) return null;
  const week = remaining[0].week;
  const games = remaining.map((g) => ({ a: g.a, b: g.b }));
  const n = teams.length;
  const index = new Map(teams.map((t, i) => [t.id, i]));
  const G = games.length;
  const ga = games.map((g) => index.get(g.a));
  const gb = games.map((g) => index.get(g.b));

  const divChain = rawChain(format);
  const xChain = crossDivisionChain(format, { supportedOnly: false });
  const extraSeeds = format.playIn ?? 0;

  // The played weeks' stats, once.
  const base = playedStats(input);
  const stats = emptyStats(n);

  // Points ranges for this week.
  const scores = (input.played ?? []).flatMap((g) => [g.sa, g.sb]).filter(Number.isFinite);
  const lo = scores.length ? Math.min(...scores) : -Infinity;
  const hi = scores.length ? Math.max(...scores) : Infinity;
  const gamesThisWeek = new Float64Array(n);
  for (let k = 0; k < G; k++) { gamesThisWeek[ga[k]] += 1; gamesThisWeek[gb[k]] += 1; }
  const playingCount = gamesThisWeek.filter((x) => x > 0).length;
  const buckets = format.vpBuckets ?? [3, 2, 1];
  const bMin = Math.min(...buckets);
  const bMax = Math.max(...buckets);
  /** [low, high] a team's value for a points step can finish in. */
  const range = (key, t) => {
    const k = gamesThisWeek[t.ix];
    const plays = k > 0;
    switch (key) {
      case 'PTS': return plays ? [t.pf0 + lo, t.pf0 + hi] : [t.pf0, t.pf0];
      case 'OPP_PTS': return [base.pa[t.ix] + lo * k, base.pa[t.ix] + hi * k];
      case 'VICTORY_POINTS': return plays ? [t.vp0 + bMin, t.vp0 + 2 * k + bMax] : [t.vp0, t.vp0];
      case 'ALL_PLAY_PCT': {
        const w = base.apW[t.ix];
        const g = base.apG[t.ix] + (plays ? playingCount - 1 : 0);
        if (g <= 0) return [0.5, 0.5];
        return [w / g, (w + (plays ? playingCount - 1 : 0)) / g];
      }
      default: return [-Infinity, Infinity]; // PWR
    }
  };

  const table = new Uint32Array((1 << G) * n);
  let approx = false;
  const sim = teams.map((t, ix) => ({ ...t, ix, pf0: t.pf, vp0: t.vp }));

  for (let o = 0; o < 1 << G; o++) {
    for (let i = 0; i < n; i++) {
      const t = teams[i];
      sim[i].wins = t.wins; sim[i].losses = t.losses; sim[i].ties = t.ties;
    }
    copyStats(base, stats);
    for (let k = 0; k < G; k++) {
      const aWon = (o >> k) & 1;
      const w = aWon ? ga[k] : gb[k];
      const l = aWon ? gb[k] : ga[k];
      sim[w].wins += 1;
      sim[l].losses += 1;
      // A token 1-0 score: only the win/loss reaches a stat the outcome settles.
      recordGame(stats, teams, ga[k], gb[k], aWon ? 1 : 0, aWon ? 0 : 1, { div: true, conf: true, h2h: true });
    }

    // Odometer over the "points decide this" choices this outcome meets.
    const path = [];
    let branches = 0;
    for (;;) {
      let depthUsed = 0;
      // `need`: how many leading places of this run matter; the rest stay in id order.
      const choose = (run, need = run.length) => {
        const sorted = run.slice().sort((x, y) => (x.id < y.id ? -1 : 1));
        if (need <= 0) return sorted;
        const opts = arrangements(sorted, Math.min(need, sorted.length));
        if (depthUsed >= path.length) path.push({ idx: 0, n: opts.length });
        const pick = opts[path[depthUsed].idx];
        depthUsed += 1;
        return pick;
      };
      const rank = (members, chain, need = members.length, depth = 0) => {
        if (members.length < 2) return members.slice();
        if (depth >= chain.length) return choose(members, need);
        const key = chain[depth];
        if (OUTCOME_STEPS.has(key)) {
          const vals = stepValues(key, members, stats);
          const order = members.map((t, i) => ({ t, v: vals[i] })).sort((x, y) => y.v - x.v);
          const out = [];
          for (let i = 0; i < order.length;) {
            let j = i + 1;
            while (j < order.length && Math.abs(order[j].v - order[i].v) < 1e-9) j++;
            const run = order.slice(i, j).map((x) => x.t);
            out.push(...(run.length === 1 ? run : rank(run, chain, need - i, depth + 1)));
            i = j;
          }
          return out;
        }
        if (!POINTS_STEPS.has(key)) return rank(members, chain, need, depth + 1);
        // A points step: clusters of teams whose ranges overlap are open.
        const rs = members.map((t) => ({ t, r: range(key, t) })).sort((x, y) => y.r[1] - x.r[1] || y.r[0] - x.r[0]);
        const out = [];
        for (let i = 0; i < rs.length;) {
          let j = i + 1;
          let floor = rs[i].r[0];
          while (j < rs.length && rs[j].r[1] >= floor) { floor = Math.min(floor, rs[j].r[0]); j++; }
          const run = rs.slice(i, j).map((x) => x.t);
          out.push(...(run.length === 1 ? run : choose(run, need - i)));
          i = j;
        }
        return out;
      };
      const seeded = seedSeason(sim, format, null, {
        rank: (members, chain, need) => rank(members, chain, need ?? members.length),
        divisionChain: divChain,
        crossChain: xChain,
        extraSeeds,
      });
      for (let i = 0; i < n; i++) table[o * n + i] |= 1 << (seeded.get(teams[i].id)?.seed ?? 0);
      branches += 1;
      path.length = depthUsed;
      while (path.length && path[path.length - 1].idx + 1 >= path[path.length - 1].n) path.pop();
      if (!path.length) break;
      if (branches >= MAX_BRANCHES) { approx = true; break; }
      path[path.length - 1].idx += 1;
    }
  }
  return { week, games, table, n, teams, approx };
}

/** Prime implicants of a set of minterms over `r` variables: {v, m} (m = don't-care bits). */
function primeImplicants(minterms, r) {
  let cur = new Map(minterms.map((x) => [`${x}:0`, { v: x, m: 0 }]));
  const primes = [];
  while (cur.size) {
    const next = new Map();
    const used = new Set();
    const byMask = new Map();
    for (const t of cur.values()) {
      if (!byMask.has(t.m)) byMask.set(t.m, new Map());
      byMask.get(t.m).set(t.v, t);
    }
    for (const [m, set] of byMask) {
      for (const t of set.values()) {
        for (let b = 0; b < r; b++) {
          const bit = 1 << b;
          if (m & bit || t.v & bit) continue;
          const u = set.get(t.v | bit);
          if (!u) continue;
          used.add(t); used.add(u);
          const key = `${t.v}:${m | bit}`;
          if (!next.has(key)) next.set(key, { v: t.v, m: m | bit });
        }
      }
    }
    for (const t of cur.values()) if (!used.has(t)) primes.push(t);
    cur = next;
  }
  return primes;
}

const popcount = (x) => { let c = 0; while (x) { c += x & 1; x >>>= 1; } return c; };

/** The fewest implicants covering every minterm (greedy; exact enough for a dozen games). */
function minimalCover(minterms, r) {
  const primes = primeImplicants(minterms, r);
  const left = new Set(minterms);
  const chosen = [];
  const covers = (p, x) => (x & ~p.m) === p.v;
  while (left.size) {
    let best = null;
    let bestN = -1;
    for (const p of primes) {
      let c = 0;
      for (const x of left) if (covers(p, x)) c++;
      if (c > bestN || (c === bestN && best && popcount(p.m) > popcount(best.m))) { best = p; bestN = c; }
    }
    chosen.push(best);
    for (const x of [...left]) if (covers(best, x)) left.delete(x);
  }
  // Simplest conditions first.
  return chosen.sort((x, y) => popcount(y.m) - popcount(x.m) || x.v - y.v);
}

/** Seeds from a bitmask (bit 0 = out). */
const seedsOf = (mask) => {
  const out = [];
  for (let s = 0; s < 32; s++) if (mask & (1 << s)) out.push(s);
  return out;
};

/**
 * Every team's scenarios, from the enumeration.
 *
 * @returns {null | {
 *   week: number, approx: boolean,
 *   groups: Record<string, {field: number, byes: number, playIn: number}>,
 *   games: Array<{a: string, b: string, affects: string[]}>,
 *   teams: Array<{franchiseId: string, group: string, results: Array<{seeds: number[], terms: Array<Array<[number, string]>>}>}>
 * }}
 *  `seeds` 0 = out of the field; more than one seed = decided by points.
 *  Each term is a list of [game index, winner id]; an empty term = no matter what.
 */
export function playoffScenarios(input) {
  const e = enumerateFinalWeek(input);
  if (!e) return null;
  const { table, n, games, teams } = e;
  const G = games.length;
  const N = 1 << G;
  const affects = games.map(() => []);
  const out = [];
  // Each seeding group's field (division places + wild cards), byes and play-in seeds.
  const f = input.format;
  const groupOf = (t) => (f.groupBy === 'conference' ? t.conference ?? '' : '');
  for (let i = 0; i < n; i++) {
    const label = (o) => table[o * n + i];
    const relevant = [];
    for (let k = 0; k < G; k++) {
      const bit = 1 << k;
      for (let o = 0; o < N; o++) {
        if (!(o & bit) && label(o) !== label(o | bit)) { relevant.push(k); break; }
      }
    }
    for (const k of relevant) affects[k].push(teams[i].id);
    // Project onto the relevant games: the label depends on nothing else.
    const r = relevant.length;
    const byLabel = new Map();
    for (let p = 0; p < 1 << r; p++) {
      let o = 0;
      for (let b = 0; b < r; b++) if (p & (1 << b)) o |= 1 << relevant[b];
      const l = label(o);
      if (!byLabel.has(l)) byLabel.set(l, []);
      byLabel.get(l).push(p);
    }
    const results = [...byLabel.entries()].map(([mask, minterms]) => {
      const terms = minterms.length === 1 << r
        ? [[]]
        : minimalCover(minterms, r).map((imp) => {
          const lits = [];
          for (let b = 0; b < r; b++) {
            if (imp.m & (1 << b)) continue;
            const k = relevant[b];
            lits.push([k, imp.v & (1 << b) ? games[k].a : games[k].b]);
          }
          return lits;
        });
      return { seeds: seedsOf(mask), terms };
    });
    // Best outcome first: the best seed it can reach, "out" last.
    const rankOf = (s) => (s.seeds[0] === 0 ? (s.seeds.length > 1 ? 100 + s.seeds[1] : 1000) : s.seeds[0] * 10 + s.seeds.length);
    results.sort((x, y) => rankOf(x) - rankOf(y));
    // Within a result: the plain "with a win / with a loss" first, then by length.
    const ownIdx = new Set(games.map((g, k) => (g.a === teams[i].id || g.b === teams[i].id ? k : -1)));
    const weight = (term) => term.length * 2 - (term.some(([k]) => ownIdx.has(k)) ? 1 : 0);
    for (const res of results) res.terms.sort((x, y) => weight(x) - weight(y));
    out.push({ franchiseId: teams[i].id, group: groupOf(teams[i]), results });
  }
  const divsByGroup = new Map();
  for (const t of teams) {
    if (!divsByGroup.has(groupOf(t))) divsByGroup.set(groupOf(t), new Set());
    divsByGroup.get(groupOf(t)).add(t.division);
  }
  const groups = Object.fromEntries([...divsByGroup].map(([g, d]) => [g, {
    field: d.size * f.divisionPlaces + f.wildCards,
    byes: f.byes ?? 0,
    playIn: f.playIn ?? 0,
  }]));
  return {
    week: e.week,
    approx: e.approx,
    groups,
    games: games.map((g, k) => ({ a: g.a, b: g.b, affects: affects[k] })),
    teams: out,
  };
}

// ── Reading the scenarios ────────────────────────────────────────────────────

/**
 * A team's standing in the scenarios, against its group's `meta`
 * ({field, byes, playIn}): 'locked' (one seed whatever happens), 'clinched'
 * (in the field whatever happens), 'play-in' (at least the play-in, whatever
 * happens), 'alive', or 'eliminated' (cannot reach the field or the play-in).
 */
export function scenarioStatus(team, meta = {}) {
  const all = new Set(team.results.flatMap((r) => r.seeds));
  const field = meta.field ?? Infinity;
  if (all.size === 1 && all.has(0)) return 'eliminated';
  if ([...all].every((s) => s > 0 && s <= field)) return all.size === 1 ? 'locked' : 'clinched';
  if ([...all].every((s) => s > 0)) return 'play-in';
  return 'alive';
}

/**
 * The seeds a team can still finish with, given picks so far
 * ({game index → winner id}; unpicked games are open). The scenario
 * generator reads this: no outcome table needed, the terms carry it.
 */
export function seedsGivenPicks(team, picks) {
  const out = new Set();
  for (const r of team.results) {
    const fits = r.terms.some((term) => term.every(([k, w]) => picks[k] == null || picks[k] === w));
    if (fits) for (const s of r.seeds) out.add(s);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Words for one result's seeds. `meta` = {field, byes, playIn}: seeds past the
 * field are the play-in. "#1 seed (bye)", "#3 seed", "#2 or #3 seed (points
 * decide)", "out", "#4 seed or out (points decide)".
 */
export function seedLabel(seeds, meta = {}) {
  const one = (s) => {
    if (s === 0) return 'out';
    if (meta.field && s > meta.field) return `play-in (#${s})`;
    return `#${s} seed${s <= (meta.byes ?? 0) ? ' (bye)' : ''}`;
  };
  if (seeds.length === 1) return one(seeds[0]);
  const named = seeds.filter((s) => s > 0).sort((a, b) => a - b).map(one);
  const text = seeds.includes(0)
    ? `${named.join(' or ')} or out`
    : named.length === 2 ? named.join(' or ') : `${named.slice(0, -1).join(', ')} or ${named.at(-1)}`;
  return `${text} (points decide)`;
}

/**
 * One term in words, for `teamId`: its own game first ("with a win"), then
 * the other results it needs ("if X beats Y and Z beats W").
 */
export function termText(term, teamId, games, nameOf) {
  if (!term.length) return 'no matter what';
  const nm = (id) => String(nameOf(id) ?? id).trim();
  let own = null;
  const others = [];
  for (const [k, winner] of term) {
    const g = games[k];
    if (g.a === teamId || g.b === teamId) own = winner === teamId ? 'with a win' : 'with a loss';
    else others.push(`${nm(winner)} beats ${nm(winner === g.a ? g.b : g.a)}`);
  }
  const cond = others.length ? `if ${others.join(' and ')}` : '';
  if (own && cond) return `${own}, ${cond}`;
  return own ?? cond;
}

/** Every term of a result, joined: "with a win; or with a loss, if X beats Y". */
export function resultText(result, teamId, games, nameOf) {
  return result.terms.map((t) => termText(t, teamId, games, nameOf)).join('; or ');
}
