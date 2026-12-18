/**
 * MAD POWER seeding, the implementation (Archie's). Plain JS so the article
 * scripts (node, no TypeScript) and the site share ONE copy; the typed surface
 * and the full rationale live in ./mad-standings.ts, which re-exports this.
 *
 * Every tier is taken in MFL's row order, NEVER re-sorted
 * (docs/claude/rules/standings-brackets-draft-order.md, rule 1).
 *
 * @param {Array<{ id: string }>} rowsInFeedOrder MFL's standings rows, exactly as exported.
 * @param {(franchiseId: string) => string | undefined} divisionOf The team's division (any stable key).
 * @param {{ divisionLeaders: number, runnersUp: number, wildCards: number }} seeding
 * @returns {Array<{ id: string, seed: number, tier: 'leader' | 'runnerUp' | 'wildCard' | 'field' }>}
 */
export function madSeeds(rowsInFeedOrder, divisionOf, seeding) {
  // Position within its division, in feed order: 0 = leader, 1 = runner-up.
  /** @type {Map<string, number>} */
  const seenInDivision = new Map();
  /** @type {string[]} */
  const leaders = [];
  /** @type {string[]} */
  const runnersUp = [];
  /** @type {string[]} */
  const rest = [];
  for (const row of rowsInFeedOrder) {
    const div = divisionOf(row.id) ?? '';
    const place = seenInDivision.get(div) ?? 0;
    seenInDivision.set(div, place + 1);
    if (place === 0) leaders.push(row.id);
    else if (place === 1) runnersUp.push(row.id);
    else rest.push(row.id);
  }

  // A tier can only hold as many as the league seeds into it; any overflow
  // (more divisions than configured) competes for the wild cards on merit,
  // in feed order, like everyone else.
  const byFeed = new Map(rowsInFeedOrder.map((r, i) => [r.id, i]));
  /** @param {string[]} ids */
  const inFeedOrder = (ids) => ids.sort((a, b) => (byFeed.get(a) ?? 0) - (byFeed.get(b) ?? 0));
  const seededLeaders = leaders.slice(0, seeding.divisionLeaders);
  const seededRunnersUp = runnersUp.slice(0, seeding.runnersUp);
  const others = inFeedOrder([
    ...leaders.slice(seeding.divisionLeaders),
    ...runnersUp.slice(seeding.runnersUp),
    ...rest,
  ]);

  /** @type {Array<[string[], 'leader' | 'runnerUp' | 'wildCard' | 'field']>} */
  const tiers = [
    [seededLeaders, 'leader'],
    [seededRunnersUp, 'runnerUp'],
    [others.slice(0, seeding.wildCards), 'wildCard'],
    [others.slice(seeding.wildCards), 'field'],
  ];
  /** @type {Array<{ id: string, seed: number, tier: 'leader' | 'runnerUp' | 'wildCard' | 'field' }>} */
  const out = [];
  for (const [ids, tier] of tiers) {
    for (const id of ids) out.push({ id, seed: out.length + 1, tier });
  }
  return out;
}
