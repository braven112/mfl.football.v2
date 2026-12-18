/**
 * A weekly Skins game (registry `skins`, Archie's 2026 rule book):
 *
 *   - The bar starts at `startBar` (165).
 *   - Every team that scores OVER the bar splits that week's pot evenly.
 *   - Nobody over the bar: the pot carries over and is added to next week's.
 *   - After a paid week the bar becomes that week's high score; after a
 *     carryover week it goes back to `startBar`.
 *   - Money still carried after the last week goes to the league's playoff
 *     contest (the Boss Bowl), not to a team.
 *
 * Every one of the league's teams plays every week: it does not need a
 * head-to-head game, so the playoff weeks count the same as any other.
 *
 * PURE. The caller hands in each finished week's scores (all teams) and,
 * optionally, the week being played with its scores so far.
 */

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * The week's base pot from the rule book's schedule.
 * @param {{ pots: Array<{ throughWeek: number, amount: number }> }} rules
 * @param {number} week
 */
export function basePot(rules, week) {
  const tier = [...rules.pots].sort((a, b) => a.throughWeek - b.throughWeek).find((p) => week <= p.throughWeek);
  return tier?.amount ?? 0;
}

/**
 * @typedef {{
 *   week: number,
 *   bar: number,
 *   pot: number,
 *   carriedIn: number,
 *   high: { franchiseId: string, points: number } | null,
 *   winners: Array<{ franchiseId: string, points: number }>,
 *   payoutEach: number,
 *   carriedOut: number,
 * }} SkinsWeek
 */

/**
 * Every finished week's Skins result, in order, and what the next week
 * plays for.
 *
 * @param {{ startBar: number, pots: Array<{ throughWeek: number, amount: number }>, lastWeek: number }} rules
 * @param {Array<{ week: number, scores: Record<string, number> }>} finishedWeeks
 *   Weeks with every team's final points. A week with no scores (not played)
 *   ends the ledger: the rule chain cannot skip a week.
 * @returns {{ weeks: SkinsWeek[], next: { week: number, bar: number, pot: number, carriedIn: number } | null, leftover: number }}
 *   `next` is null once the last week is settled; `leftover` is the money the
 *   last week carried out (it goes to the playoff contest).
 */
export function skinsLedger(rules, finishedWeeks) {
  const byWeek = new Map(finishedWeeks.map((w) => [w.week, w.scores ?? {}]));
  /** @type {SkinsWeek[]} */
  const weeks = [];
  let bar = rules.startBar;
  let carry = 0;
  for (let week = 1; week <= rules.lastWeek; week++) {
    const scores = byWeek.get(week);
    const entries = Object.entries(scores ?? {}).map(([franchiseId, p]) => ({ franchiseId, points: Number(p) || 0 }));
    if (!entries.some((e) => e.points > 0)) {
      return { weeks, next: { week, bar, pot: round2(basePot(rules, week) + carry), carriedIn: round2(carry) }, leftover: 0 };
    }
    const pot = round2(basePot(rules, week) + carry);
    const sorted = [...entries].sort((a, b) => b.points - a.points || a.franchiseId.localeCompare(b.franchiseId));
    const winners = sorted.filter((e) => e.points > bar).map((e) => ({ franchiseId: e.franchiseId, points: round2(e.points) }));
    const high = sorted[0] ? { franchiseId: sorted[0].franchiseId, points: round2(sorted[0].points) } : null;
    const paid = winners.length > 0;
    weeks.push({
      week,
      bar: round2(bar),
      pot,
      carriedIn: round2(carry),
      high,
      winners,
      payoutEach: paid ? round2(pot / winners.length) : 0,
      carriedOut: paid ? 0 : pot,
    });
    carry = paid ? 0 : pot;
    bar = paid && high ? high.points : rules.startBar;
  }
  return { weeks, next: null, leftover: round2(carry) };
}

/**
 * The week being played, as it stands: who is over the bar so far and who is
 * projected to clear it. Teams sorted by projected points, best first.
 *
 * @param {{ week: number, bar: number, pot: number }} next  `skinsLedger(...).next`
 * @param {Record<string, { score: number, projFinal: number | null }>} live
 *   Each team's points so far and projected final (null = no lineup to project).
 * @param {{ limit?: number }} [opts]
 */
export function skinsChase(next, live, { limit = 8 } = {}) {
  const rows = Object.entries(live).map(([franchiseId, t]) => ({
    franchiseId,
    score: round2(t.score ?? 0),
    projected: round2(Math.max(t.projFinal ?? t.score ?? 0, t.score ?? 0)),
  }));
  const over = rows.filter((r) => r.score > next.bar).sort((a, b) => b.score - a.score);
  const projectedOver = rows.filter((r) => r.projected > next.bar);
  const contenders = [...rows].sort((a, b) => b.projected - a.projected || b.score - a.score).slice(0, limit);
  return {
    week: next.week,
    bar: next.bar,
    pot: next.pot,
    overNow: over,
    projectedOverCount: projectedOver.length,
    contenders,
  };
}
