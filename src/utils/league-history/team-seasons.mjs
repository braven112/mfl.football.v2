/**
 * League History — which seasons are a team's. The one answer every history
 * page reads (Brandon, 2026-12-26: "all teams that changed franchise IDs or
 * conferences need to include both in their history ... use a shared data set
 * so that all pages use the same season data"): the franchise page and cards,
 * the all-time teams and tournament, keepers, pick trades, playoff résumés.
 *
 * A team is its current owner's whole career in the league, at whatever
 * franchise ids they held (MFL ids change when a team switches conference).
 * An id that no longer plays keeps only its own seasons, because the owner's
 * career belongs to the team they run now. In a season an owner ran two teams
 * (Archie's has had some), the one under today's name is this team's, then the
 * one at today's id. A second team they still run keeps its own seasons.
 *
 * Pure: reads the indexed League History dataset (records.mjs indexDataset).
 */

/** A team name as compared across years: Archie's "Bandito's" became "Banditos". */
const sameName = (a, b) => String(a).toLowerCase().replace(/[^a-z0-9]/g, '') === String(b).toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * @param {any} ix
 * @param {string} franchiseId
 * @param {{ ownerOnly?: boolean }} [options] false: every season this
 *   franchise id played, whoever ran it (the pages' "All owners" view).
 * @returns {Map<number, string>} season → the franchise id it was played at,
 *   oldest first; empty when the dataset never saw this id.
 */
export function teamSeasons(ix, franchiseId, { ownerOnly = true } = {}) {
  const { seasons } = ix.ds;
  const out = new Map();
  const latest = seasons.findLast((s) => s.teams[franchiseId]);
  if (!latest) return out;
  const holding = ix.entityOf(latest.y, franchiseId);
  const active = latest === seasons.at(-1);
  const otherTeams = Object.keys(latest.teams).filter((f) => f !== franchiseId && ix.entityOf(latest.y, f) === holding);
  const nameNow = latest.teams[franchiseId].n;
  for (const s of seasons) {
    if (!ownerOnly || !active) {
      if (s.teams[franchiseId] && (!ownerOnly || ix.entityOf(s.y, franchiseId) === holding)) out.set(s.y, franchiseId);
      continue;
    }
    const theirs = Object.keys(s.teams).filter((f) => ix.entityOf(s.y, f) === holding && !otherTeams.includes(f));
    const slot = theirs.find((f) => sameName(s.teams[f].n, nameNow)) ?? theirs.find((f) => f === franchiseId) ?? theirs[0];
    if (slot) out.set(s.y, slot);
  }
  return out;
}
