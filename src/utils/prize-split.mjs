/**
 * Who is paid what when a prize is decided by a table's rank.
 *
 * The one copy of the AFL constitution's tie rule (data/afl-fantasy/
 * constitution.md § Premier/D-League Tiebreakers): "All prize ties result in
 * split winnings"; Total Points Scored only breaks a tie for promotion or
 * relegation. The payout run, the standings board, the Prizes tab and the
 * season finale article all read it from here, so the money and the pages
 * cannot disagree.
 *
 * Pure .mjs so node scripts and the site can both import it.
 */

const round2 = (n) => Math.round(n * 100) / 100;

/** "$225", "$62.50": whole dollars bare, a split share with its cents. */
export const prizeDollars = (n) => `$${Number.isInteger(round2(n)) ? round2(n) : n.toFixed(2)}`;

/**
 * Prize per rank (index 0 = rank 1) of one competition, from a registry payout table.
 * @param {{prizes?: any[]}|null|undefined} payouts
 * @param {string} competition
 * @returns {number[]}
 */
export function competitionPrizeAmounts(payouts, competition) {
  const out = [];
  for (const p of payouts?.prizes ?? []) {
    if (p.source.kind === 'competition-rank' && p.source.competition === competition) out[p.source.rank - 1] = p.amount;
  }
  return out;
}

/**
 * Prize ties split the money for the places they cover. A tie on the last paid
 * place pays everyone in it. A team that has won nothing (or has not played) is
 * never "tied": before Week 1 the whole table is level at zero.
 *
 * @param {string[]} ranked franchise ids, best first
 * @param {{get(id: string): {pct: number}|undefined}} records all-play record per franchise
 * @param {number[]} prizes prize per rank
 * @returns {Array<{franchiseId: string, rank: number, tied: boolean, prize: number}>}
 */
export function splitPrizes(ranked, records, prizes) {
  const pct = (id) => records.get(id)?.pct ?? 0;
  const paid = [];
  for (let i = 0; i < ranked.length && i < prizes.length; ) {
    let end = i + 1;
    while (end < ranked.length && pct(ranked[i]) > 0 && pct(ranked[end]) === pct(ranked[i])) end++;
    const pool = prizes.slice(i, end).reduce((sum, amount) => sum + (amount ?? 0), 0);
    for (const id of ranked.slice(i, end)) {
      paid.push({ franchiseId: id, rank: i + 1, tied: end - i > 1, prize: round2(pool / (end - i)) });
    }
    i = end;
  }
  return paid;
}
