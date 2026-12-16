import type { APIRoute } from 'astro';
import { getLeagueById } from '../../config/leagues';
import { getCurrentSeasonYear } from '../../utils/league-year';
import { readLeagueWeekLive } from '../../utils/playoff-live-read';
import type { LiveTeamRead } from '../../utils/playoff-outlook';

export const prerender = false;

/**
 * One registry league's live read for a playoff week, per franchise: live
 * points, projected points still to come and the full-game projection of its
 * starters. The Playoffs page and the homepage playoff surfaces feed it to
 * `computeOutlook` (src/utils/playoff-outlook.ts) for each game's win
 * probability and the title odds.
 *
 * Registry leagues only (`L` must name one): it reads with no owner cookie,
 * and a stranger's league id would make this an open MFL proxy. Starters
 * only — a bench row would inflate the projection with points that cannot
 * score (live-scoring-view.ts, computeTeamTotals).
 *
 * `ok: false` when the live read failed, so a caller never mistakes an
 * outage for "nobody has scored" (docs/claude/rules/lineups.md).
 */
export const GET: APIRoute = async ({ url }) => {
  const json = (body: unknown, status = 200, cache = 'public, s-maxage=45, stale-while-revalidate=30') =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': cache },
    });

  const leagueId = url.searchParams.get('L') ?? '';
  const league = /^\d+$/.test(leagueId) ? getLeagueById(leagueId) : undefined;
  const week = parseInt(url.searchParams.get('week') ?? '', 10);
  if (!league || !Number.isInteger(week) || week < 1 || week > 25) {
    return json({ ok: false, error: 'Valid L and week required' }, 400, 'no-store');
  }
  const yearNum = parseInt(url.searchParams.get('year') ?? '', 10);
  const year = Number.isInteger(yearNum) && yearNum >= 2000 && yearNum <= 2100 ? yearNum : getCurrentSeasonYear();

  try {
    const read = await readLeagueWeekLive(league, year, week);
    if (!read.ok) return json({ ok: false, week, teams: {} }, 200, 'no-store');
    const teams: Record<string, LiveTeamRead & { playersLeft: number }> = {};
    for (const [id, t] of Object.entries(read.teams)) {
      teams[id] = { live: round1(t.live), remaining: t.remaining, projected: t.projected, playersLeft: t.playersLeft };
    }
    return json({ ok: true, week, teams });
  } catch (error) {
    console.error('[playoff-live]', error);
    return json({ ok: false, week, teams: {} }, 200, 'no-store');
  }
};

function round1(x: number) {
  return Math.round(x * 10) / 10;
}
