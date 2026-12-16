/**
 * Server reads for a league's NFL-playoffs contest (registry `playoffContest`,
 * Archie's Boss Bowl). The contest is its own MFL league, so every read is a
 * live MFL export of THAT league id; nothing is committed to the repo. The
 * parsing is pure and lives in ./playoff-contest.ts.
 *
 * Reads are cached in-process for a minute: a 99-team leaderboard is read by
 * everyone at once on a playoff Saturday, and MFL answers a noisy client with
 * an HTML page under HTTP 200.
 */
import type { LeagueDefinition } from '../config/leagues';
import { mflFetch } from './mfl-fetch';
import { fetchMyLeagues } from './my-leagues';
import { normalizeTeamCode } from './nfl-logo';
import {
  parseContestLeague,
  parseContestLiveScoring,
  parseNflRound,
  type ContestLeague,
  type ContestRound,
  type NflRound,
} from './playoff-contest';

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; value: unknown }>();

async function exportJson(url: string): Promise<any | null> {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const body = await res.json();
    if (!body || typeof body !== 'object' || 'error' in body) return null;
    cache.set(url, { at: Date.now(), value: body });
    return body;
  } catch {
    return null;
  }
}

const base = (year: number) => `https://api.myfantasyleague.com/${year}/export`;

/** The contest league's MFL id for a season, or null if it has not been created yet. */
export function contestLeagueId(league: LeagueDefinition, year: number): string | null {
  return league.playoffContest?.leagueIds?.[year] ?? null;
}

export async function readContestLeague(id: string, year: number): Promise<ContestLeague | null> {
  return parseContestLeague(await exportJson(`${base(year)}?TYPE=league&L=${id}&JSON=1`));
}

/** One round's scores and starters for every contest team (null = MFL read failed). */
export async function readContestRound(id: string, year: number, week: number): Promise<Record<string, ContestRound> | null> {
  const feed = await exportJson(`${base(year)}?TYPE=liveScoring&L=${id}&W=${week}&DETAILS=1&JSON=1`);
  return feed ? parseContestLiveScoring(feed) : null;
}

/**
 * The viewer's own lineup for a round, read with their MFL cookie: before a
 * player's game locks, MFL shows a lineup only to its owner.
 */
export async function readOwnRound(
  id: string,
  year: number,
  week: number,
  franchiseId: string,
  ownerCookie: string,
): Promise<ContestRound | null> {
  try {
    const res = await mflFetch({
      url: `${base(year)}?TYPE=liveScoring&L=${id}&W=${week}&DETAILS=1&JSON=1`,
      method: 'GET',
      mflUserCookie: ownerCookie,
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => null);
    return parseContestLiveScoring(body)[franchiseId] ?? null;
  } catch {
    return null;
  }
}

export async function readNflRound(year: number, week: number): Promise<NflRound | null> {
  const feed = await exportJson(`${base(year)}?TYPE=nflSchedule&W=${week}&JSON=1`);
  return feed ? parseNflRound(feed, normalizeTeamCode) : null;
}

/**
 * Which contest team the signed-in owner holds, from MFL's own `myleagues`
 * for their cookie (the contest league has its own franchise ids).
 */
export async function contestFranchiseForCookie(ownerCookie: string, year: number, contestId: string): Promise<string | null> {
  const mine = await fetchMyLeagues(ownerCookie, year).catch(() => null);
  return mine?.leagues.find((l) => l.id === contestId)?.franchiseId ?? null;
}

/** Each player's regular-season points in the parent league (MFL `playerScores`, YTD). */
export async function readSeasonPoints(parentLeagueId: string, year: number): Promise<Map<string, number>> {
  const feed = await exportJson(`${base(year)}?TYPE=playerScores&L=${parentLeagueId}&W=YTD&JSON=1`);
  const rows = feed?.playerScores?.playerScore;
  const list: any[] = Array.isArray(rows) ? rows : rows ? [rows] : [];
  return new Map(list.map((p) => [String(p.id), Number(p.score) || 0]));
}
