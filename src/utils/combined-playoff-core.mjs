/**
 * A combined-score playoff, the implementation (registry `combinedPlayoff`,
 * Archie's). Plain JS so the Saturday article (node) and the Playoff
 * Standings page share ONE copy of the math; the typed surface and the rules
 * it follows are documented in ./combined-playoff.ts, which wraps this.
 */
import { madSeeds } from './mad-seeds.mjs';

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * @param {Array<{ id: string, seed: number }>} rows
 * @param {(id: string) => number} value
 * @returns {Map<string, number>}
 */
function rankBy(rows, value) {
  const sorted = [...rows].sort((a, b) => value(b.id) - value(a.id) || a.seed - b.seed);
  return new Map(sorted.map((r, i) => [r.id, i + 1]));
}

/** @param {any} input */
export function buildCombinedPlayoff(input) {
  const { field, seeding, weeks, weekState, scores, seasonAverage, prizes } = input;
  const divisionOf = new Map(field.rows.map((r) => [r.id, r.division]));
  const meta = new Map(field.rows.map((r) => [r.id, r]));
  const seeds = madSeeds(field.rows, (id) => divisionOf.get(id), seeding).filter((s) => s.tier !== 'field');

  const started = weeks.some((w) => weekState[w] !== 'upcoming');
  const complete = weeks.every((w) => weekState[w] === 'final');
  const currentWeek =
    weeks.find((/** @type {number} */ w) => weekState[w] === 'live') ??
    [...weeks].reverse().find((w) => weekState[w] === 'final') ??
    null;
  const lastFinal = [...weeks].reverse().find((w) => weekState[w] === 'final' && w !== currentWeek) ?? null;

  /** @type {(w: number, id: string) => number | null} */
  const pointsIn = (w, id) =>
    weekState[w] === 'upcoming' ? null : (scores[w]?.[id]?.points ?? 0);

  /** @param {string} id @param {number} lastWeek */
  const totalThrough = (id, lastWeek) =>
    weeks.filter((w) => w <= lastWeek).reduce((s, w) => s + (pointsIn(w, id) ?? 0), 0);

  const base = seeds.map((s) => {
    const weekPoints = weeks.map((w) => {
      const p = pointsIn(w, s.id);
      return p === null ? null : round2(p);
    });
    const total = round2(weekPoints.reduce((a, p) => a + (p ?? 0), 0));
    const projectedTotal = round2(
      weeks.reduce((sum, w) => {
        const state = weekState[w];
        if (state === 'final') return sum + (scores[w]?.[s.id]?.points ?? 0);
        if (state === 'live') {
          const read = scores[w]?.[s.id];
          return sum + Math.max(read?.projected ?? read?.points ?? 0, read?.points ?? 0);
        }
        return sum + (seasonAverage[s.id] ?? 0);
      }, 0),
    );
    const playersLeft = currentWeek && weekState[currentWeek] === 'live' ? (scores[currentWeek]?.[s.id]?.playersLeft ?? null) : 0;
    return { ...s, weekPoints, total, projectedTotal, playersLeft };
  });

  const totals = new Map(base.map((r) => [r.id, r.total]));
  const rank = rankBy(base, (id) => totals.get(id) ?? 0);
  const projected = new Map(base.map((r) => [r.id, r.projectedTotal]));
  const projectedRank = rankBy(base, (id) => projected.get(id) ?? 0);
  const prevRank = lastFinal === null ? null : rankBy(base, (id) => totalThrough(id, lastFinal));

  const rows = base
    .map((r) => ({
      id: r.id,
      seed: r.seed,
      tier: r.tier,
      vp: meta.get(r.id)?.vp,
      record: meta.get(r.id)?.record,
      weekPoints: r.weekPoints,
      total: r.total,
      rank: rank.get(r.id) ?? 0,
      move: prevRank ? (prevRank.get(r.id) ?? 0) - (rank.get(r.id) ?? 0) : null,
      playersLeft: r.playersLeft,
      projectedTotal: r.projectedTotal,
      projectedRank: projectedRank.get(r.id) ?? 0,
      prize: started ? (prizes[(rank.get(r.id) ?? 0) - 1] ?? 0) : 0,
    }))
    .sort((a, b) => a.rank - b.rank);

  const paidPlaces = prizes.length;
  const byProjected = [...rows].sort((a, b) => a.projectedRank - b.projectedRank);
  return {
    rows,
    currentWeek,
    started,
    complete,
    moneyLine: rows[paidPlaces - 1]?.total ?? 0,
    moneyLineProjected: byProjected[paidPlaces - 1]?.projectedTotal ?? 0,
    paidPlaces,
  };
}

/**
 * Each playoff week's state at `now`: final once the NEXT NFL week has
 * started, live once its own first kickoff has passed, else upcoming.
 * `weekStart(week)` is the week's first kickoff (nflWeekStartInstant).
 */
/**
 * @param {number[]} weeks
 * @param {Date} now
 * @param {(week: number) => Date} weekStart
 * @returns {Record<number, 'final' | 'live' | 'upcoming'>}
 */
export function playoffWeekStates(weeks, now, weekStart) {
  /** @type {Record<number, 'final' | 'live' | 'upcoming'>} */
  const out = {};
  for (const w of weeks) {
    if (now >= weekStart(w + 1)) out[w] = 'final';
    else if (now >= weekStart(w)) out[w] = 'live';
    else out[w] = 'upcoming';
  }
  return out;
}

/** "1st", "2nd", "11th", "23rd". */
/** @param {number} n */
export function ordinal(n) {
  const v = n % 100;
  const s = ['th', 'st', 'nd', 'rd'];
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/**
 * The weeks that were playoff weeks for one team, as `year|week` keys: a
 * combined-score playoff has no playoff games for the history files to flag.
 * Only teams playing for the championship count; a lower tier is a consolation
 * event, like the AFL's NIT (Brandon, 2026-12-21). From `qualifiersSince` on,
 * the frozen field seeds the team in; before it, `past` lists each week's
 * teams (src/data/playoff-fields/<slug>-past.json). A season with neither
 * counts for nobody.
 *
 * @param {{
 *   rules: { weeks: number[], qualifiersSince?: number } | null | undefined,
 *   seeding: { divisionLeaders: number, runnersUp: number, wildCards: number } | null | undefined,
 *   fields: Record<number, { rows: Array<{ id: string, division: string }> } | null | undefined>,
 *   past?: { seasons?: Record<string, { weeks: Record<string, string[]> }> } | null,
 *   franchiseId: string,
 *   years: Iterable<number>,
 * }} input
 * @returns {Set<string>}
 */
export function combinedPlayoffWeekKeys({ rules, seeding, fields, past, franchiseId, years }) {
  /** @type {Set<string>} */
  const out = new Set();
  if (!rules) return out;
  for (const y of years) {
    if (y < (rules.qualifiersSince ?? -Infinity)) {
      const weeks = past?.seasons?.[y]?.weeks ?? {};
      for (const w of rules.weeks) if (weeks[w]?.includes(franchiseId)) out.add(`${y}|${w}`);
    } else {
      const field = fields[y];
      if (!field || !seeding) continue;
      const divisionOf = new Map(field.rows.map((r) => [r.id, r.division]));
      const seed = madSeeds(field.rows, (id) => divisionOf.get(id), seeding).find((s) => s.id === franchiseId);
      if (!seed || seed.tier === 'field') continue;
      for (const w of rules.weeks) out.add(`${y}|${w}`);
    }
  }
  return out;
}
