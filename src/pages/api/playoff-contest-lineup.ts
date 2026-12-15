/**
 * Save an owner's lineup in their league's NFL-playoffs contest (registry
 * `playoffContest`, Archie's Boss Bowl), which is its own MFL league.
 *
 * The league comes from the SESSION, never the body. The contest team comes
 * from MFL's own `myleagues` for the owner's cookie (the contest league has
 * its own franchise ids), and the write goes out on that same cookie, so MFL
 * itself decides which team is saved. Every contest rule is re-checked here
 * from fresh MFL reads before sending: a used player, a team not playing this
 * round, a game already started, the position limits.
 */
import type { APIRoute } from 'astro';
import { getAuthUser } from '../../utils/auth';
import { getLeagueById } from '../../config/leagues';
import { json } from '../../utils/api-response';
import { checkRateLimit } from '../../utils/rate-limit';
import { getCurrentSeasonYear } from '../../utils/league-year';
import { getPlayerMap, preloadPlayerIdentity } from '../../utils/player-map';
import { normalizeTeamCode } from '../../utils/nfl-logo';
import { submitLineupToMfl } from '../../utils/lineup-write';
import { checkContestLineup } from '../../utils/playoff-contest';
import {
  contestFranchiseForCookie,
  contestLeagueId,
  readContestLeague,
  readContestRound,
  readNflRound,
  readOwnRound,
} from '../../utils/playoff-contest-read';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const user = getAuthUser(request);
  if (!user?.id) return json({ error: 'Sign in to set your lineup.' }, 401);
  const league = getLeagueById(user.leagueId);
  const contest = league?.playoffContest;
  if (!league || !contest) return json({ error: 'Your league has no playoff contest.' }, 404);

  const limit = await checkRateLimit('playoff-contest-lineup', `${league.slug}:${user.franchiseId}`, 30, 3600);
  if (!limit.allowed) return json({ error: 'Too many saves this hour. Try again later.' }, 429);

  const body = (await request.json().catch(() => null)) as { week?: unknown; starters?: unknown } | null;
  const week = Number(body?.week);
  const starters = Array.isArray(body?.starters) ? body!.starters : null;
  if (!Number.isInteger(week) || !starters || starters.some((id) => typeof id !== 'string' || !/^\d+$/.test(id))) {
    return json({ error: 'That lineup could not be read.' }, 400);
  }

  const year = getCurrentSeasonYear();
  const contestId = contestLeagueId(league, year);
  if (!contestId) return json({ error: `The ${contest.shortName} has not opened yet.` }, 409);

  const [rules, franchiseId, round] = await Promise.all([
    readContestLeague(contestId, year),
    contestFranchiseForCookie(user.id, year, contestId),
    readNflRound(year, week),
    preloadPlayerIdentity([year]).catch(() => undefined),
  ]);
  if (!rules || !round) return json({ error: 'MFL did not answer. Try again in a minute.' }, 502);
  if (!rules.weeks.includes(week)) return json({ error: 'That is not a contest round.' }, 400);
  if (!franchiseId) {
    return json({ error: `Your MFL account has no team in the ${contest.shortName}. Ask the commissioner to add you.` }, 403);
  }

  // Players started in earlier rounds (public once their games are played).
  const earlier = rules.weeks.filter((w) => w < week);
  const earlierRounds = await Promise.all(earlier.map((w) => readContestRound(contestId, year, w)));
  if (earlierRounds.some((r) => r === null)) return json({ error: 'MFL did not answer. Try again in a minute.' }, 502);
  const used = new Map<string, number>();
  for (const r of earlierRounds) for (const s of r?.[franchiseId]?.starters ?? []) used.set(s.id, (used.get(s.id) ?? 0) + 1);

  const players = getPlayerMap(year);
  const teamOf = (id: string) => normalizeTeamCode(players.get(id)?.nflTeam ?? '');
  const nowS = Math.floor(Date.now() / 1000);
  const locked = (id: string) => {
    const k = round.kickoffByTeam[teamOf(id)];
    return !!k && k <= nowS;
  };

  // A player whose game has started can be neither added nor taken out.
  const current = await readOwnRound(contestId, year, week, franchiseId, user.id);
  const currentIds = new Set((current?.starters ?? []).map((s) => s.id));
  const next = new Set(starters as string[]);
  if ([...next].some((id) => locked(id) && !currentIds.has(id))) {
    return json({ error: "One of these players' games has already started." }, 422);
  }
  if ([...currentIds].some((id) => locked(id) && !next.has(id))) {
    return json({ error: "A player whose game has started can't be taken out." }, 422);
  }

  const problem = checkContestLineup({
    starters: starters as string[],
    rules: rules.rules,
    positionOf: (id) => players.get(id)?.position,
    timesUsed: (id) => used.get(id) ?? 0,
    timesPlayerCanStart: rules.timesPlayerCanStart,
    playsThisRound: (id) => !!round.kickoffByTeam[teamOf(id)],
  });
  if (problem) return json({ error: problem }, 422);

  const result = await submitLineupToMfl({
    leagueId: contestId,
    year,
    week,
    starters: starters as string[],
    ownerCookie: user.id,
    mflHost: league.mflHost,
  });
  if (!result.ok) return json({ error: result.error }, result.status);
  return json({ success: true });
};
