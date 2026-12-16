/**
 * An NFL-playoffs contest run as its own MFL "contest league" (registry
 * `playoffContest`, Archie's Boss Bowl).
 *
 * MFL runs the contest: there are no rosters, each owner submits any NFL
 * players each playoff round, MFL refuses a player the owner already started
 * (`timesPlayerCanStart`), and the standings are total points. The site reads
 * that league and shows it; this file is the PURE half (parsing MFL's exports,
 * the leaderboard, used players, lineup checks) so it is tested without MFL.
 *
 * Franchise ids in the contest league are the contest league's own, NOT the
 * parent league's (Archie's 2025 contest had 96 teams under its own ids), so
 * nothing here assumes they match.
 */

const asArray = <T>(v: T | T[] | null | undefined): T[] => (Array.isArray(v) ? v : v ? [v] : []);

export const ROUND_NAMES: Record<number, string> = {
  19: 'Wild Card',
  20: 'Divisional',
  21: 'Conference',
  22: 'Super Bowl',
};
export const ROUND_SHORT: Record<number, string> = { 19: 'WC', 20: 'DIV', 21: 'CONF', 22: 'SB' };

export interface ContestPositionRule {
  pos: string;
  min: number;
  max: number;
}

export interface ContestLeague {
  name: string;
  franchises: Array<{ id: string; name: string; icon?: string }>;
  rules: { min: number; max: number; positions: ContestPositionRule[] };
  weeks: number[];
  timesPlayerCanStart: number;
}

function range(s: unknown, fallback: [number, number]): [number, number] {
  const m = String(s ?? '').match(/^(\d+)(?:-(\d+))?$/);
  if (!m) return fallback;
  const lo = Number(m[1]);
  return [lo, m[2] === undefined ? lo : Number(m[2])];
}

/** MFL `league` export of the contest league → what the page needs. */
export function parseContestLeague(feed: any): ContestLeague | null {
  const l = feed?.league;
  if (!l) return null;
  const start = Number(l.startWeek) || 19;
  const end = Number(l.endWeek) || 22;
  const [min, max] = range(l.starters?.count, [1, 9]);
  return {
    name: String(l.name ?? ''),
    franchises: asArray(l.franchises?.franchise).map((f: any) => ({
      id: String(f.id),
      name: String(f.name ?? '').trim() || `Team ${f.id}`,
      icon: f.icon || undefined,
    })),
    rules: {
      min,
      max,
      positions: asArray(l.starters?.position).map((p: any) => {
        const [pmin, pmax] = range(p.limit, [0, max]);
        return { pos: String(p.name), min: pmin, max: pmax };
      }),
    },
    weeks: Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => start + i),
    timesPlayerCanStart: Number(l.timesPlayerCanStart) || 1,
  };
}

export interface FranchiseRound {
  score: number;
  starters: Array<{ id: string; score: number }>;
}

/** MFL `weeklyResults` (one week) → per franchise score and starters. */
export function parseWeeklyResults(feed: any): Record<string, FranchiseRound> {
  const out: Record<string, FranchiseRound> = {};
  const wr = feed?.weeklyResults;
  // A contest league lists franchises directly; a head-to-head one nests them in matchups.
  const rows = [...asArray(wr?.franchise), ...asArray(wr?.matchup).flatMap((m: any) => asArray(m?.franchise))];
  for (const f of rows) {
    const starterIds = String(f.starters ?? '').split(',').filter(Boolean);
    const scored = new Map<string, number>(
      asArray(f.player).map((p: any) => [String(p.id), Number(p.score) || 0] as [string, number]),
    );
    out[String(f.id)] = {
      score: Number(f.score) || 0,
      starters: starterIds.map((id) => ({ id, score: scored.get(id) ?? 0 })),
    };
  }
  return out;
}

export interface ContestRow {
  id: string;
  name: string;
  icon?: string;
  /** Points per contest week; null = not played yet. */
  weekPoints: Array<number | null>;
  total: number;
  rank: number;
  prize: number;
  /** Starters still to finish in the live round. */
  playersLeft: number;
}

export interface ContestView {
  rows: ContestRow[];
  weeks: number[];
  started: boolean;
  complete: boolean;
}

/**
 * The leaderboard: every franchise, total points over the rounds, highest
 * first. Ties share no place (MFL's own sort is points only); the tie is listed
 * by name, and both show the same total.
 */
export function buildContestView(input: {
  league: ContestLeague;
  /** Per week: per franchise points (a week not started yet is absent). */
  points: Record<number, Record<string, number>>;
  playersLeft?: Record<string, number>;
  prizes: number[];
  complete: boolean;
}): ContestView {
  const { league, points, prizes } = input;
  const weeks = league.weeks;
  const started = weeks.some((w) => points[w] !== undefined);
  const rows = league.franchises.map((f) => {
    const weekPoints = weeks.map((w) => (points[w] === undefined ? null : Math.round((points[w][f.id] ?? 0) * 100) / 100));
    const total = Math.round(weekPoints.reduce<number>((s, p) => s + (p ?? 0), 0) * 100) / 100;
    return { id: f.id, name: f.name, icon: f.icon, weekPoints, total, playersLeft: input.playersLeft?.[f.id] ?? 0 };
  });
  rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
  return {
    weeks,
    started,
    complete: input.complete,
    rows: rows.map((r, i) => ({ ...r, rank: i + 1, prize: started ? (prizes[i] ?? 0) : 0 })),
  };
}

/** Every player a franchise has started, with the week, oldest first. */
export function usedPlayers(
  results: Record<number, Record<string, FranchiseRound>>,
  franchiseId: string,
): Array<{ id: string; week: number; score: number }> {
  return Object.keys(results)
    .map(Number)
    .sort((a, b) => a - b)
    .flatMap((w) => (results[w]?.[franchiseId]?.starters ?? []).map((s) => ({ id: s.id, week: w, score: s.score })));
}

/**
 * Check a lineup before it is sent to MFL, with the contest league's own
 * rules. MFL checks again on save; this is so an owner sees a plain sentence
 * instead of MFL's error page. Returns the problem, or null.
 */
export function checkContestLineup(input: {
  starters: string[];
  rules: ContestLeague['rules'];
  positionOf: (playerId: string) => string | undefined;
  /** Times each player has already been started (this round's own lineup excluded). */
  timesUsed: (playerId: string) => number;
  timesPlayerCanStart: number;
  /** Whether the player's NFL team plays this round. */
  playsThisRound: (playerId: string) => boolean;
}): string | null {
  const { starters, rules } = input;
  if (new Set(starters).size !== starters.length) return 'A player is in the lineup twice.';
  if (starters.length < rules.min || starters.length > rules.max) {
    return rules.min === rules.max
      ? `Start exactly ${rules.max} players.`
      : `Start between ${rules.min} and ${rules.max} players.`;
  }
  const counts = new Map<string, number>();
  for (const id of starters) {
    // MFL's league export says 'Def', the site's player map 'DEF'.
    const pos = input.positionOf(id)?.toUpperCase();
    if (!pos) return 'One of these players is not in the player list.';
    if (!rules.positions.some((r) => r.pos.toUpperCase() === pos)) return `${pos} is not a position this contest starts.`;
    if (input.timesUsed(id) >= input.timesPlayerCanStart) return 'One of these players has already been used.';
    if (!input.playsThisRound(id)) return "One of these players' teams is not playing this round.";
    counts.set(pos, (counts.get(pos) ?? 0) + 1);
  }
  for (const r of rules.positions) {
    const n = counts.get(r.pos.toUpperCase()) ?? 0;
    if (n > r.max) return `Start no more than ${r.max} at ${r.pos}.`;
    if (n < r.min) return `Start at least ${r.min} at ${r.pos}.`;
  }
  return null;
}

export interface RoundStarter {
  id: string;
  score: number;
  /** Seconds left in the player's NFL game; 0 = finished (or not playing). */
  secondsLeft: number;
}

export interface ContestRound {
  score: number;
  starters: RoundStarter[];
  /** Starters whose game is not over. */
  playersLeft: number;
}

/**
 * MFL `liveScoring` (DETAILS=1) for a contest league → per franchise score and
 * starters. A contest league lists franchises directly; a head-to-head league
 * nests them in matchups, so both are read. Works for a finished round too
 * (every game has 0 seconds left).
 */
export function parseContestLiveScoring(feed: any): Record<string, ContestRound> {
  const ls = feed?.liveScoring;
  const rows = [...asArray(ls?.franchise), ...asArray(ls?.matchup).flatMap((m: any) => asArray(m?.franchise))];
  const out: Record<string, ContestRound> = {};
  for (const f of rows) {
    if (!f?.id) continue;
    const starters = asArray(f.players?.player)
      .filter((p: any) => p?.id && (p.status === undefined || p.status === 'starter'))
      .map((p: any) => ({
        id: String(p.id),
        score: Number(p.score) || 0,
        secondsLeft: Number(p.gameSecondsRemaining) || 0,
      }));
    const summed = starters.reduce((s, p) => s + p.score, 0);
    out[String(f.id)] = {
      score: Math.round((f.score !== undefined && f.score !== '' ? Number(f.score) || 0 : summed) * 100) / 100,
      starters,
      playersLeft: starters.filter((p) => p.secondsLeft > 0).length,
    };
  }
  return out;
}

export interface NflRoundGame {
  away: string;
  home: string;
  /** Epoch seconds; 0 = not scheduled yet. */
  kickoff: number;
  awayScore: number | null;
  homeScore: number | null;
  secondsLeft: number;
}

export interface NflRound {
  games: NflRoundGame[];
  /** NFL team → its game's kickoff (epoch seconds). Only teams in a scheduled game. */
  kickoffByTeam: Record<string, number>;
  /** NFL team → opponent. */
  opponent: Record<string, string>;
}

/**
 * MFL `nflSchedule` for one playoff week. Before a round's matchups are known
 * MFL lists no games (or games without teams), so `kickoffByTeam` is empty and
 * no lineup can be set for that round yet.
 */
export function parseNflRound(feed: any, normalize: (code: string) => string = (c) => c): NflRound {
  const games: NflRoundGame[] = [];
  const kickoffByTeam: Record<string, number> = {};
  const opponent: Record<string, string> = {};
  for (const m of asArray(feed?.nflSchedule?.matchup)) {
    const teams = asArray(m?.team).filter((t: any) => t?.id);
    if (teams.length !== 2) continue;
    const home = teams.find((t: any) => t.isHome === '1') ?? teams[1];
    const away = teams.find((t: any) => t !== home) ?? teams[0];
    const kickoff = Number(m.kickoff) || 0;
    const score = (t: any) => (t.score === undefined || t.score === '' ? null : Number(t.score));
    const game = {
      away: normalize(String(away.id)),
      home: normalize(String(home.id)),
      kickoff,
      awayScore: score(away),
      homeScore: score(home),
      secondsLeft: Number(m.gameSecondsRemaining) || 0,
    };
    games.push(game);
    if (kickoff) {
      kickoffByTeam[game.away] = kickoff;
      kickoffByTeam[game.home] = kickoff;
    }
    opponent[game.away] = game.home;
    opponent[game.home] = game.away;
  }
  games.sort((a, b) => a.kickoff - b.kickoff);
  return { games, kickoffByTeam, opponent };
}

/**
 * The round an owner sets a lineup for: the earliest contest week that still
 * has a game to kick off. Null when every known game has started (the next
 * round's matchups are not set yet, or the contest is over).
 */
export function lineupRound(weeks: number[], rounds: Record<number, NflRound | null | undefined>, nowSeconds: number): number | null {
  for (const w of weeks) {
    const r = rounds[w];
    if (r && Object.values(r.kickoffByTeam).some((k) => k > nowSeconds)) return w;
  }
  return null;
}

const nameKey = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * The contest franchise named like a parent-league team. The contest league
 * has its own ids, and most of its team names match the parent league's
 * (some with trailing spaces), so this is the fallback when MFL's own
 * `myleagues` cannot say which contest team is the viewer's.
 */
export function matchContestFranchise(
  franchises: ContestLeague['franchises'],
  parentTeamName: string | undefined | null,
): string | null {
  if (!parentTeamName) return null;
  const key = nameKey(parentTeamName);
  const hits = franchises.filter((f) => nameKey(f.name) === key);
  return hits.length === 1 ? hits[0].id : null;
}

/** A player the owner may still start in the round being set. */
export interface PoolPlayer {
  id: string;
  name: string;
  pos: string;
  team: string;
  opp: string;
  /** Epoch seconds of his game. */
  kickoff: number;
  /** His game has started: he can no longer be added or taken out. */
  locked: boolean;
  /** Regular-season points in the parent league, for ordering. */
  ytd: number;
}

export interface MyContestStarter {
  id: string;
  name: string;
  pos: string;
  team: string;
  score: number;
  secondsLeft: number;
}

/** Everything the My Lineup card shows for the viewer's contest team. */
export interface BossBowlMe {
  id: string;
  name: string;
  icon?: string;
  rank: number;
  total: number;
  prize: number;
  rounds: Array<{ week: number; state: 'final' | 'live' | 'upcoming'; score: number | null; starters: MyContestStarter[] }>;
  /** The round a lineup is being set for, or null (between rounds / over). */
  editWeek: number | null;
  /** The viewer owns this contest team on MFL and may save. */
  canEdit: boolean;
  /** Signed in to the parent league (a lineup shown to anyone else is read-only). */
  signedIn: boolean;
  lineupIds: string[];
  pool: PoolPlayer[];
  used: Array<{ id: string; name: string; pos: string; team: string; week: number }>;
  /** The contest's positions, in MFL's order (upper case), for the filter pills. */
  positions: string[];
  /** NFL teams playing in the round being set. */
  teamsLeft: number;
}
