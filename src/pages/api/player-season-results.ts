import type { APIRoute } from 'astro';
import { ALL_LEAGUES } from '../../config/leagues';
import { getTestDateFromSearchParams } from '../../utils/league-year';
import { resolveStatsSeasonYear } from '../../utils/stats-season.mjs';
import { loadWeeklyPlayerResults, preloadWeeklyPlayerResults } from '../../utils/weekly-player-results-feed';

export const prerender = false;

/**
 * One player's Season Results (the player sheet's Game log) for a page that
 * does not ship the whole `#weekly-player-results` island.
 *
 * Rosters, Free Agents and Projected FAs embed every player's weeks (~1.2 MB on
 * TheLeague), which is fine for a page built around that table and far too
 * heavy for Top Players, Front Office or a homepage card. Those pages ask here
 * when a sheet opens instead — same feeds, same builder, so the two can never
 * disagree. Public league data, so the read is CDN-cacheable.
 */
const CACHE_OK = 'public, s-maxage=600, stale-while-revalidate=3600';

const json = (body: unknown, status: number, cache: string) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': cache },
  });

export const GET: APIRoute = async ({ url }) => {
  const leagueKey = url.searchParams.get('league') ?? '';
  const id = url.searchParams.get('id') ?? '';
  const league = ALL_LEAGUES.find((l) => l.navSlug === leagueKey || l.slug === leagueKey);
  if (!league || !/^\d{1,6}$/.test(id)) return json({ error: 'bad request' }, 400, 'no-store');

  const year = resolveStatsSeasonYear(getTestDateFromSearchParams(url.searchParams) ?? undefined);
  try {
    await preloadWeeklyPlayerResults(league.dataPath, year);
    const all = loadWeeklyPlayerResults(league.dataPath, year) as Record<string, unknown>;
    return json({ year, weeks: all[id] ?? [] }, 200, CACHE_OK);
  } catch (err) {
    console.error('[player-season-results] load failed', err);
    return json({ error: 'unavailable' }, 503, 'no-store');
  }
};
