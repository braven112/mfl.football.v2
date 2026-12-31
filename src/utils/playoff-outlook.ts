/**
 * Playoff outlook: each bracket game's win probability and each team's odds
 * of winning a bracket, for the shared Playoffs page and the homepage playoff
 * surfaces (Dec 2026, both leagues).
 *
 * Two halves, so the page can render real numbers on the server and refine
 * them live in the browser with the SAME code:
 *
 *   - `buildOutlookSpec` (server): turns the page's bracket views into a small
 *     serializable spec — every game, who is in it (or which earlier game
 *     feeds it), any decided result, and each team's season scoring
 *     (mean / spread from weekly-results).
 *   - `computeOutlook` (server + browser): plays the remaining bracket out
 *     many times. A decided game is fixed. A game in the CURRENT week uses the
 *     live matchup page's own number (live points + this week's projections
 *     through `winProbability`), so the two can never disagree. A later-round
 *     game uses season scoring only. When a bracket's final IS this week's
 *     game, its title odds are that game's win chance exactly, not simulated.
 *
 * Deterministic: the simulation draws from a seeded generator, so a page
 * render and its first client refresh agree on unchanged inputs.
 *
 * It never decides who MAY play in a bracket — the views already carry that
 * through each league's own seeding resolver — and never reads a finishing
 * place out of a bracket's title (docs/claude/rules/standings-brackets-draft-order.md).
 */
import { winProbability } from './live-win-probability';
import type { BracketView } from './playoff-bracket-views';
export { roundName } from './playoff-bracket-views';

/** Spread used for a team with too few scored weeks to measure one. */
const DEFAULT_SD = 22;
/** Simulations per outlook. Enough for whole-percent stability. */
export const DEFAULT_ITERATIONS = 20000;

export type OutlookSide = { id: string } | { from: { key: string; take: 'winner' | 'loser' } } | null;

export interface OutlookGame {
  /** `${bracketId}-${gameId}` — the same key the bracket engine uses. */
  key: string;
  bracketId: string;
  week: number;
  home: OutlookSide;
  away: OutlookSide;
  /** Set once the game is decided. */
  winnerId?: string;
  loserId?: string;
}

export interface OutlookSpec {
  /** The week being played now (the first bracket week with an undecided game), or null when every game is decided. */
  currentWeek: number | null;
  games: OutlookGame[];
  /** Season scoring per franchise. */
  strength: Record<string, { mean: number; sd: number }>;
  /** Bracket id → the key of its last game (whose winner wins the bracket). */
  finals: Record<string, string>;
}

/** One franchise's live read for the current week (from /api/playoff-live). */
export interface LiveTeamRead {
  live: number;
  /** Projected points still to be scored by its starters. */
  remaining: number;
  /** Full-game projection total of its starters (0 = no projections). */
  projected: number;
}

export interface GameOutlook {
  /** P(home wins), 0-1, unrounded so both sides' whole percentages add to 100; null when a side is still unknown. */
  homeWin: number | null;
  homeExpected?: number;
  awayExpected?: number;
}

export interface Outlook {
  games: Record<string, GameOutlook>;
  /** Bracket id → franchise id → P(wins the bracket). Only teams still able to. */
  titleOdds: Record<string, Record<string, number>>;
}

// ── spec ──────────────────────────────────────────────────────────────────

const refKey = (ref: any, bracketId: string) =>
  `${ref?.bracket ? String(ref.bracket) : bracketId}-${ref?.winner_of_game || ref?.loser_of_game}`;

function sideOf(team: { id?: string } | undefined, ref: any, bracketId: string): OutlookSide {
  if (team?.id) return { id: String(team.id) };
  if (ref?.winner_of_game) return { from: { key: refKey(ref, bracketId), take: 'winner' } };
  if (ref?.loser_of_game) return { from: { key: refKey(ref, bracketId), take: 'loser' } };
  return null;
}

/** Mean and spread of each franchise's scored weeks, from weekly-results.json. */
export function seasonStrength(
  weeklyResultsFeed: any,
  throughWeek: number,
): Record<string, { mean: number; sd: number }> {
  const weeks = ((weeklyResultsFeed?.default ?? weeklyResultsFeed)?.weeks ?? []) as Array<{
    week: number;
    scores?: Record<string, number>;
  }>;
  const byTeam = new Map<string, number[]>();
  for (const w of weeks) {
    if (!(w.week <= throughWeek) || !w.scores) continue;
    for (const [id, raw] of Object.entries(w.scores)) {
      const score = Number(raw);
      if (!Number.isFinite(score) || score <= 0) continue;
      const list = byTeam.get(id) ?? [];
      list.push(score);
      byTeam.set(id, list);
    }
  }
  const out: Record<string, { mean: number; sd: number }> = {};
  for (const [id, scores] of byTeam) {
    const mean = scores.reduce((s, x) => s + x, 0) / scores.length;
    const variance =
      scores.length > 2 ? scores.reduce((s, x) => s + (x - mean) ** 2, 0) / (scores.length - 1) : DEFAULT_SD ** 2;
    out[id] = { mean: round1(mean), sd: round1(Math.max(8, Math.sqrt(variance))) };
  }
  return out;
}

/**
 * The serializable spec for a season's brackets. Pass EVERY bracket view, not
 * just the current tab's: a championship fed by two conference brackets (the
 * AFL) can only be simulated through them.
 */
export function buildOutlookSpec(views: BracketView[], weeklyResultsFeed: any): OutlookSpec {
  const games: OutlookGame[] = [];
  const finals: Record<string, string> = {};
  let firstWeek = Infinity;
  for (const bracket of views) {
    bracket.rounds.forEach((round, r) => {
      round.games.forEach((game, g) => {
        const view = bracket.roundsView[r]?.[g];
        if (!view) return;
        const key = `${bracket.id}-${game.id}`;
        const homeId = view.home.team?.id;
        const awayId = view.away.team?.id;
        const decided = view.status === 'final' && view.winnerId && homeId && awayId;
        games.push({
          key,
          bracketId: bracket.id,
          week: round.week,
          home: sideOf(view.home.team, game.home, bracket.id),
          away: sideOf(view.away.team, game.away, bracket.id),
          ...(decided ? { winnerId: view.winnerId, loserId: view.winnerId === homeId ? awayId : homeId } : {}),
        });
        firstWeek = Math.min(firstWeek, round.week);
      });
    });
    const last = bracket.rounds[bracket.rounds.length - 1];
    if (last?.games?.[0]) finals[bracket.id] = `${bracket.id}-${last.games[0].id}`;
  }
  games.sort((a, b) => a.week - b.week);
  const open = games.filter((g) => !g.winnerId);
  const currentWeek = open.length ? Math.min(...open.map((g) => g.week)) : null;
  const throughWeek = Number.isFinite(firstWeek) ? firstWeek - 1 : 99;
  return { currentWeek, games, strength: seasonStrength(weeklyResultsFeed, throughWeek), finals };
}

// ── model ─────────────────────────────────────────────────────────────────

/** Standard normal CDF (Abramowitz-Stegun 7.1.26). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

/** P(a beats b) from season scoring alone — a game nobody has set a lineup for yet. */
export function seasonWinProbability(
  a: { mean: number; sd: number } | undefined,
  b: { mean: number; sd: number } | undefined,
): number {
  if (!a || !b) return 0.5;
  const spread = Math.sqrt(a.sd ** 2 + b.sd ** 2) || 1;
  return normalCdf((a.mean - b.mean) / spread);
}

/**
 * A team's expected final this week: live points plus the projection still to
 * be scored — the live matchup page's number, never blended with season
 * scoring (Brandon, 2026-12-31: one game, one percentage). A team with no
 * projections yet falls back to its season average.
 */
export function expectedFinal(read: LiveTeamRead | undefined, season: { mean: number } | undefined): number {
  if (read?.projected) return read.live + read.remaining;
  return read?.live ? read.live : season?.mean ?? 0;
}

/** Current-week P(home wins) from the live reads, on MFL Live's curve. */
export function liveGameProbability(
  home: string,
  away: string,
  spec: OutlookSpec,
  live: Record<string, LiveTeamRead> | null,
): { p: number; homeExpected: number; awayExpected: number } {
  const h = live?.[home];
  const a = live?.[away];
  const hs = spec.strength[home];
  const as = spec.strength[away];
  const homeExpected = expectedFinal(h, hs);
  const awayExpected = expectedFinal(a, as);
  if (!h?.projected && !a?.projected && !(h?.live || a?.live)) {
    return { p: seasonWinProbability(hs, as), homeExpected, awayExpected };
  }
  // Points still to come: the projection left for a side that has one,
  // a full season share for a side without.
  const left = (read: LiveTeamRead | undefined, s: { mean: number } | undefined) =>
    read?.projected ? read.remaining : read?.live ? 0 : s?.mean ?? 0;
  const remaining = left(h, hs) + left(a, as);
  return { p: winProbability(homeExpected, awayExpected, remaining), homeExpected, awayExpected };
}

/** Small seeded generator (mulberry32) so server and browser agree. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Win probability for every current-week game, and each team's odds of
 * winning every bracket. `live` is null on the server render (season scoring
 * only) and the /api/playoff-live read in the browser.
 */
export function computeOutlook(
  spec: OutlookSpec,
  live: Record<string, LiveTeamRead> | null = null,
  iterations = DEFAULT_ITERATIONS,
): Outlook {
  const games: Record<string, GameOutlook> = {};
  const currentP = new Map<string, number>();
  for (const g of spec.games) {
    if (g.winnerId || g.week !== spec.currentWeek) continue;
    if (g.home && 'id' in g.home && g.away && 'id' in g.away) {
      const r = liveGameProbability(g.home.id, g.away.id, spec, live);
      currentP.set(g.key, r.p);
      games[g.key] = { homeWin: r.p, homeExpected: round1(r.homeExpected), awayExpected: round1(r.awayExpected) };
    } else {
      games[g.key] = { homeWin: null };
    }
  }

  const wins: Record<string, Record<string, number>> = {};
  const random = rng(spec.games.length * 7919 + (spec.currentWeek ?? 0));
  const n = Math.max(1, iterations);
  for (let i = 0; i < n; i++) {
    const result = new Map<string, { winner?: string; loser?: string }>();
    const who = (side: OutlookSide): string | undefined => {
      if (!side) return undefined;
      if ('id' in side) return side.id;
      const r = result.get(side.from.key);
      return side.from.take === 'winner' ? r?.winner : r?.loser;
    };
    for (const g of spec.games) {
      if (g.winnerId) {
        result.set(g.key, { winner: g.winnerId, loser: g.loserId });
        continue;
      }
      const home = who(g.home);
      const away = who(g.away);
      if (!home || !away) {
        // A side that never resolves (a bye slot MFL leaves blank) walks over.
        if (home || away) result.set(g.key, { winner: home ?? away });
        continue;
      }
      const p = currentP.get(g.key) ?? seasonWinProbability(spec.strength[home], spec.strength[away]);
      const homeWon = random() < p;
      result.set(g.key, { winner: homeWon ? home : away, loser: homeWon ? away : home });
    }
    for (const [bracketId, key] of Object.entries(spec.finals)) {
      const champ = result.get(key)?.winner;
      if (!champ) continue;
      const table = (wins[bracketId] ??= {});
      table[champ] = (table[champ] ?? 0) + 1;
    }
  }

  const titleOdds: Record<string, Record<string, number>> = {};
  for (const [bracketId, table] of Object.entries(wins)) {
    titleOdds[bracketId] = Object.fromEntries(
      Object.entries(table)
        .map(([id, count]) => [id, round3(count / n)] as const)
        .sort((a, b) => b[1] - a[1]),
    );
  }
  // A final being played now: winning it IS winning the bracket.
  for (const [bracketId, key] of Object.entries(spec.finals)) {
    const p = currentP.get(key);
    const final = spec.games.find((g) => g.key === key);
    if (p === undefined || !final?.home || !final.away || !('id' in final.home) || !('id' in final.away)) continue;
    titleOdds[bracketId] = Object.fromEntries(
      ([[final.home.id, p], [final.away.id, 1 - p]] as Array<[string, number]>).sort((a, b) => b[1] - a[1]),
    );
  }
  return { games, titleOdds };
}

/** Franchise id → chance to win its current-week game. */
export function winByTeam(spec: OutlookSpec, outlook: Outlook): Record<string, number> {
  const win: Record<string, number> = {};
  for (const g of spec.games) {
    const p = outlook.games[g.key]?.homeWin;
    if (typeof p !== 'number' || !g.home || !g.away || !('id' in g.home) || !('id' in g.away)) continue;
    win[g.home.id] = p;
    win[g.away.id] = 1 - p;
  }
  return win;
}

/**
 * Franchise id → projected final this week, the live matchup page's "Proj"
 * (live points + projection still to come). Only teams MFL has projections for.
 */
export function projByTeam(live: Record<string, LiveTeamRead> | null): Record<string, number> {
  return Object.fromEntries(
    Object.entries(live ?? {}).filter(([, t]) => t.projected > 0).map(([id, t]) => [id, t.live + t.remaining]),
  );
}

/** "62%", with the ends held off 0 and 100 while anything is left to play. */
export function formatOdds(p: number): string {
  if (p >= 1) return '100%';
  if (p <= 0) return '0%';
  const pct = Math.round(p * 100);
  if (pct >= 100) return '>99%';
  if (pct <= 0) return '<1%';
  return `${pct}%`;
}

/**
 * Both sides of one game as whole percentages that add to 100 ("66%" and
 * "34%", never "66%" and "35%").
 */
export function formatPair(p: number): [string, string] {
  const home = formatOdds(p);
  if (!/^\d+%$/.test(home) || home === '0%' || home === '100%') return [home, formatOdds(1 - p)];
  return [home, `${100 - parseInt(home, 10)}%`];
}

function round1(x: number) {
  return Math.round(x * 10) / 10;
}
function round3(x: number) {
  return Math.round(x * 1000) / 1000;
}

