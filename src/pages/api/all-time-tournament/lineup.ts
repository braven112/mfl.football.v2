/**
 * POST /api/all-time-tournament/lineup  { league, picks, second }
 *
 * Save the signed-in owner's lineup for the round that is open now; it carries
 * forward until changed. The league comes from the SESSION; the body's
 * `league` is a check, never an input.
 */
import type { APIRoute } from 'astro';
import { getAuthUser, franchiseIdForLeague } from '../../../utils/auth';
import { getLeagueBySlug, leagueHasFeature } from '../../../config/leagues';
import { json } from '../../../utils/api-response';
import { LINEUP_PROBLEMS } from '../../../utils/league-history/all-time-lineup.mjs';
import { TOURNAMENT, openRoundIndex } from '../../../utils/league-history/all-time-tournament.mjs';
import { loadTournament, saveLineup, savedLineupProblem } from '../../../utils/league-history/all-time-tournament-store';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const user = getAuthUser(request);
  if (!user) return json({ error: 'Sign in to save your lineup' }, 401);

  let body: { league?: string; picks?: unknown; second?: unknown } | null;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid request body' }, 400);
  }

  const league = typeof body?.league === 'string' ? getLeagueBySlug(body.league) : undefined;
  const franchiseId = league ? franchiseIdForLeague(user, league.id) : null;
  if (!league || !franchiseId || !leagueHasFeature(league.slug, 'allTimeTournament')) {
    return json({ error: 'You are signed in to a different league' }, 403);
  }

  const picks = Array.isArray(body?.picks) ? body.picks.map(String) : [];
  const second = typeof body?.second === 'string' ? body.second : null;
  const tournament = await loadTournament(league.slug);
  if (!tournament?.teams.some((t) => t.franchiseId === franchiseId)) {
    return json({ error: 'Your team is not in this tournament' }, 403);
  }
  const problem = savedLineupProblem(tournament, franchiseId, { picks, second });
  if (problem) return json({ error: LINEUP_PROBLEMS[problem] }, 400);

  // Asked last, so a slow load cannot carry a save past its lock.
  const round = TOURNAMENT.rounds[openRoundIndex(new Date())];
  if (!round) return json({ error: 'The tournament is over' }, 409);
  const saved = await saveLineup(league.slug, franchiseId, round.key, { picks, second }).catch(() => false);
  return saved
    ? json({ ok: true, round: round.label })
    : json({ error: 'Your lineup did not save. Try again in a few minutes.' }, 503);
};
