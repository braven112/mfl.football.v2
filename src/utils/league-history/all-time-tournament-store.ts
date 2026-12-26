/**
 * The All-Time Tournament's stored half: each owner's saved lineups and every
 * drawn round, in Redis, keyed by registry slug (two leagues share franchise
 * ids). The rules and the draw itself are all-time-tournament.mjs.
 *
 * No cron: a round is drawn by the first visit after it locks and kept with
 * `nx`, so two visitors at once still see one draw. A round is never drawn on
 * a failed read, because "no lineup saved" and "could not read it" would both
 * hand the owner a default.
 */
import type { CanonicalLeagueSlug } from '../../config/leagues';
import { getLeagueBySlug } from '../../config/leagues';
import { loadLeagueData } from '../league-data';
import { getRedis } from '../redis-client';
import { countedSeasons } from './all-time-board.mjs';
import { loadAllTimeData } from './all-time-data';
import { defaultLineup, defaultSecondChance, lineupPool, lineupProblem } from './all-time-lineup.mjs';
import {
  BRACKET_SIZE,
  TOURNAMENT,
  canDraw,
  drawRound,
  firstRoundPairs,
  nextRoundPairs,
  openRoundIndex,
  seasonPairings,
  seededRandom,
  seedingTable,
} from './all-time-tournament.mjs';
import { nflTeamLookup } from './ask-players.mjs';
import { franchiseList } from './franchise.mjs';
import { recordBook } from './records.mjs';

export interface PoolPlayer {
  key: string;
  pid: string;
  year: number;
  name: string;
  position: string;
  games: number[];
  weeks: number[];
  avg: number;
  spread: number;
  low: number;
  high: number;
}
export interface LineupSlot {
  key: string;
  label: string;
  positions: string[];
  flex?: boolean;
  max?: Record<string, number>;
}
export interface Lineup {
  picks: string[];
  second: string | null;
}
export interface DrawnPlayer {
  key: string;
  name: string;
  position: string;
  year: number;
  week: number;
  score: number;
  other: number | null;
}
export interface DrawnRound {
  games: Array<{ a: string; b: string; aScore: number; bScore: number; winner: string }>;
  lineups: Record<string, { chosen: boolean; total: number; players: DrawnPlayer[] }>;
}
export interface TournamentTeam {
  franchiseId: string;
  name: string;
  icon: string | null;
}

/**
 * MFL lists a player as each season ended, so one cut or retired by then has
 * no club. These are the clubs they played that season for.
 */
const RELEASED_FROM: Record<string, string> = {
  '13138|2018': 'KC', // Kareem Hunt, released Nov 30, 2018
  '8687|2020': 'SEA', // Greg Olsen, retired Jan 24, 2021
  '8851|2026': 'ATL', // Nick Folk, released Nov 10, 2026
};

export type Tournament = NonNullable<Awaited<ReturnType<typeof loadTournament>>>;

/** The league's teams, lineup spots and each team's pool; null when it has no player data. */
export async function loadTournament(leagueSlug: CanonicalLeagueSlug) {
  const league = getLeagueBySlug(leagueSlug)!;
  const history = await loadLeagueData<any>(`${league.dataPath}/derived/league-history.json`);
  if (!history) return null;
  // Frozen at the last season, so a new owner or season mid-tournament moves no pool.
  const upTo = TOURNAMENT.lastSeason;
  const data = {
    ...history,
    seasons: history.seasons.filter((s: any) => s.y <= upTo),
    games: history.games.filter((g: any) => g[0] <= upTo),
  };
  const ix = recordBook(data).ix;
  const allTime = await loadAllTimeData(leagueSlug, data.seasons.map((s: any) => s.y));
  const { players } = allTime;
  const slots = allTime.slots as LineupSlot[] | null;
  if (!players?.weeks || !slots?.length) return null;

  const teams = franchiseList(ix.ds)
    .filter((f: any) => f.active)
    .map(({ franchiseId, name, icon }: any) => ({ franchiseId, name, icon })) as TournamentTeam[];
  if (teams.length < BRACKET_SIZE) return null;

  const pools = new Map<string, PoolPlayer[]>();
  const poolOf = (franchiseId: string) => {
    if (!pools.has(franchiseId)) {
      const { years, slotOf } = countedSeasons(ix, franchiseId);
      pools.set(franchiseId, lineupPool({ ix, players, franchiseId, years, slotOf, slots, positionOf: allTime.positionOf }));
    }
    return pools.get(franchiseId)!;
  };
  const defaults = new Map<string, Lineup>();
  const defaultOf = (franchiseId: string): Lineup => {
    if (!defaults.has(franchiseId)) {
      const pool = poolOf(franchiseId);
      const picks = defaultLineup({ pool, slots }) ?? [];
      defaults.set(franchiseId, { picks, second: defaultSecondChance({ picks, pool }) });
    }
    return defaults.get(franchiseId)!;
  };
  /** His NFL club in that season, never today's; null when he ended it a free agent and is not listed above. */
  const listed: (pid: string, year: number) => string | null = nflTeamLookup(players);
  const nflTeamOf = (pid: string, year: number) => listed(pid, year) ?? RELEASED_FROM[`${pid}|${year}`] ?? null;
  return { slug: league.slug, teams, slots, poolOf, defaultOf, nflTeamOf, identitiesFor: allTime.identitiesFor };
}

/** Why a lineup cannot be saved: a lineupProblem code, or 'second'. */
export function savedLineupProblem(t: Tournament, franchiseId: string, { picks, second }: Lineup) {
  const problem = lineupProblem({ picks, pool: t.poolOf(franchiseId), slots: t.slots });
  return problem ?? (second != null && picks.includes(second) ? null : 'second');
}

const base = (slug: string) => `all-time-tournament:${slug}:${TOURNAMENT.year}`;
const lineupsKey = (slug: string) => `${base(slug)}:lineups`;
const roundKey = (slug: string, round: string) => `${base(slug)}:round:${round}`;

type SavedLineups = Record<string, Lineup>;

/** Saved under the round it was set for, so a later change never reaches back into a locked one. */
export async function saveLineup(slug: string, franchiseId: string, round: string, lineup: Lineup): Promise<boolean> {
  const redis = await getRedis();
  if (!redis) return false;
  await redis.hset(lineupsKey(slug), { [`${franchiseId}|${round}`]: { ...lineup, at: new Date().toISOString() } });
  return true;
}

/** The lineup in force for a round: the newest one set for it or an earlier round. */
export function lineupFor(saved: SavedLineups, franchiseId: string, roundIndex: number): Lineup | null {
  for (let i = roundIndex; i >= 0; i--) {
    const got = saved[`${franchiseId}|${TOURNAMENT.rounds[i].key}`];
    if (got) return got;
  }
  return null;
}

const trueRandom = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

/** Who meets whom in a round, given every earlier one; null until they are drawn. */
export function pairsFor(t: Tournament, results: DrawnRound[], index: number): Array<[string, string]> | null {
  const ids = t.teams.map((x) => x.franchiseId);
  const seasonRounds = TOURNAMENT.rounds.filter((r) => r.phase === 'season').length;
  if (index < seasonRounds) return seasonPairings(ids, base(t.slug), seasonRounds)[index] as Array<[string, string]>;
  if (results.length < index) return null;
  const pairs = index === seasonRounds ? firstRoundPairs(seedingTable(ids, results.slice(0, seasonRounds))) : nextRoundPairs(results[index - 1]);
  return pairs as Array<[string, string]>;
}

/** One round's result, given every earlier one. */
function drawNext(
  t: Tournament,
  results: DrawnRound[],
  index: number,
  savedOf: (franchiseId: string) => Lineup | null,
  random: () => number,
): DrawnRound {
  return drawRound({
    pairs: pairsFor(t, results, index)!,
    random,
    lineupOf: (franchiseId: string) => {
      const saved = savedOf(franchiseId);
      const chosen = Boolean(saved && !savedLineupProblem(t, franchiseId, saved));
      const { picks, second } = chosen ? saved! : t.defaultOf(franchiseId);
      const byKey = new Map(t.poolOf(franchiseId).map((p) => [p.key, p]));
      return { chosen, second, players: picks.map((k) => byKey.get(k)!) };
    },
  }) as DrawnRound;
}

/**
 * Every round drawn so far, and the viewer's own lineup for the open round.
 *
 * `practice` is a `?testDate=` view: the rounds up to that date drawn from a
 * fixed seed with default lineups, stored nowhere. It never reads other
 * owners' saved lineups, which stay secret until a round locks.
 */
export async function readTournament(t: Tournament, { now, practice, viewer }: { now: Date; practice: boolean; viewer: string | null }) {
  const rounds = TOURNAMENT.rounds;
  const open = openRoundIndex(now);
  const results: DrawnRound[] = [];
  if (practice) {
    for (let i = 0; i < rounds.length && canDraw(rounds[i], now); i++) {
      results.push(drawNext(t, results, i, () => null, seededRandom(`${base(t.slug)}|${rounds[i].key}`)));
    }
    return { results, open, mine: null, storage: true };
  }
  try {
    const redis = await getRedis();
    if (!redis) return { results, open, mine: null, storage: false };
    const [saved, stored] = await Promise.all([
      redis.hgetall<Lineup>(lineupsKey(t.slug)),
      redis.mget<DrawnRound>(...rounds.map((r) => roundKey(t.slug, r.key))),
    ]);
    const lineups = saved ?? {};
    for (let i = 0; i < rounds.length; i++) {
      let result = stored[i];
      if (!result) {
        if (!canDraw(rounds[i], now)) break;
        const key = roundKey(t.slug, rounds[i].key);
        await redis.set(key, drawNext(t, results, i, (f) => lineupFor(lineups, f, i), trueRandom), { nx: true });
        // Read back: another visitor's draw may have been first.
        result = await redis.get<DrawnRound>(key);
        if (!result) break;
      }
      results.push(result);
    }
    return { results, open, mine: viewer && open >= 0 ? lineupFor(lineups, viewer, open) : null, storage: true };
  } catch (e) {
    console.warn('[all-time-tournament] storage read failed:', e);
    return { results, open, mine: null, storage: false };
  }
}
