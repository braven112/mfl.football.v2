/**
 * How a standings surface seeds a league's CURRENT season: MFL's rows in feed
 * order, with cross-division ties (division winners against each other, and
 * wild cards from different divisions) broken by the league's own Wild Card
 * chain from the registry (`playoffOdds.crossDivisionChain`).
 *
 * MFL applies its one DIVISION chain (head-to-head first) to every tie, so in
 * 2026 it put Gridiron Geeks (14-4, won the head-to-head) ahead of Vitside
 * Mafia (14-4, better All-Play) for TheLeague's 2 seed, against the
 * constitution's Wild Card chain (Brandon, 2026-12-15; rules doc, rule 4a).
 *
 * Past seasons keep MFL's order: their brackets were seeded by the
 * commissioner at the time, and the chain itself changed over the years
 * (rules doc, rule 4).
 */
import { getLeagueBySlug } from '../config/leagues';
import { getStandingsSeasonYear } from './league-year';
import type { StandingsSortOptions } from './standings';

export function seedSortOptions(slug: string, year: number, referenceDate?: Date): StandingsSortOptions {
  const chain = getLeagueBySlug(slug)?.playoffOdds?.crossDivisionChain;
  const current = year >= getStandingsSeasonYear(slug, referenceDate);
  return { preserveFeedOrder: true, ...(chain?.length && current ? { crossDivisionChain: chain } : {}) };
}
