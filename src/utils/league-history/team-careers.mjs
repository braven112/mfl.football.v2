/**
 * League History — every current team's career line (record, points, seasons,
 * titles), added up over the seasons team-seasons.mjs says are its own. The
 * franchises indexes and the AFL homepage's team card read it, so they count
 * the same seasons as the franchise page they link to in every league
 * (Brandon, 2026-12-26: "all leagues will need a single source of truth").
 *
 * The record is each season's standings record. Pure.
 */
import { indexDataset } from './records.mjs';
import { teamSeasons } from './team-seasons.mjs';

/**
 * @typedef {{
 *   wins: number, losses: number, ties: number, pointsFor: number,
 *   seasons: number, firstYear: number | null, lastYear: number | null,
 *   titles: number[],
 *   results: Array<{ year: number, madePlayoffs: boolean }>,
 *   pointsMissingYears: number[],
 * }} TeamCareer `results` is newest first. `pointsMissingYears`: played
 *   seasons MFL kept no points for (the AFL's 2003).
 */

/**
 * @param {any} data a League History dataset, or null
 * @returns {{ byFranchise: Map<string, TeamCareer>, years: number[] }} `years`:
 *   every season with a game played, oldest first.
 */
export function teamCareers(data) {
  const byFranchise = new Map();
  const years = new Set();
  if (!data?.seasons?.length) return { byFranchise, years: [] };
  const ix = indexDataset(data);
  for (const s of ix.ds.seasons) if (Object.values(s.teams).some(played)) years.add(s.y);
  for (const f of Object.keys(ix.ds.seasons.at(-1).teams)) {
    const c = { wins: 0, losses: 0, ties: 0, pointsFor: 0, seasons: 0, firstYear: null, lastYear: null, titles: [], results: [], pointsMissingYears: [] };
    for (const [y, slot] of teamSeasons(ix, f)) {
      const season = ix.seasonByYear.get(y);
      const t = season.teams[slot];
      // The season about to start counts for nothing yet.
      if (!played(t)) continue;
      c.wins += t.w ?? 0;
      c.losses += t.l ?? 0;
      c.ties += t.t ?? 0;
      c.pointsFor += t.pf ?? 0;
      c.seasons += 1;
      c.firstYear ??= y;
      c.lastYear = y;
      if (season.done && t.r === 'C') c.titles.push(y);
      c.results.unshift({ year: y, madePlayoffs: Boolean(t.r) && t.r !== 'M' });
      if (!t.pf) c.pointsMissingYears.push(y);
    }
    byFranchise.set(f, c);
  }
  return { byFranchise, years: [...years].sort((a, b) => a - b) };
}

const played = (t) => (t.w ?? 0) + (t.l ?? 0) + (t.t ?? 0) > 0;
