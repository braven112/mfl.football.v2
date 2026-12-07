/**
 * ESPN-first live scores: show ESPN's number the moment its box score has a
 * stat MFL has not counted yet, and MFL's number the rest of the time.
 *
 * Pure and client-safe. The board's island calls `overlayPanel` every render
 * with the week's box scores (`useNflGameDetail`), each league's MFL rules
 * (`/api/live-scoring-rules`) and a memory map it owns.
 *
 * ── ONE SOURCE, NEVER A SUM ───────────────────────────────────────────────
 * The owner's rule (Brandon, 2026-12-06): when ESPN and MFL disagree, the
 * score shown is ONE of the two numbers, never arithmetic on both. Every row
 * this returns is exactly MFL's `live` or exactly ESPN's `itemized` (the box
 * score scored by the league's own MFL rules).
 *
 * This replaced a "baseline" design that showed `itemized + U`, where
 * `U = mfl − itemized` was banked when the feeds looked settled, to carry a
 * bonus the box score cannot see. Whenever `U` was banked while ESPN was the
 * feed behind, it was MFL's whole lead, and ESPN's catch-up was then added on
 * top of it. That shipped three times: a board opened mid-game read 170-odd
 * against MFL's 132.8, Zay Flowers read 17.90 against MFL's 10.90 (Nov 2026),
 * and Malik Nabers read 9.50 against 4.70 (2 rec, 27 yds, Dec 6 2026). Each
 * patch narrowed the window; this removes the arithmetic.
 *
 * The rule:
 *  - ESPN's number shows only while it is AHEAD of MFL: a stat ESPN has and
 *    MFL has not scored yet. MFL lags ESPN by a minute or three.
 *  - Otherwise MFL's number shows. A bonus the box score cannot see (TD
 *    length, first downs) lives in MFL's number, so a player who has one waits
 *    for MFL on his next catch instead of having it added to ESPN's.
 *  - If ESPN's line sits unchanged and still ahead for `STALE_MS`, MFL has had
 *    its chance and scored it lower (a league rule the box score cannot see,
 *    or ESPN's line being wrong), so MFL's answer stands.
 */
import type { LivePlayerRow, PlayerBoxScore, PlayerMeta } from '../../types/live-scoring';
import type { LiveMatchup, LivePanel, LiveTeam } from '../../types/live';
import { winProbability } from '../live-win-probability';
import { scorePlayerStats, type PositionRuleSet } from './scoring-rules';

/** How long a line MFL still scores below ESPN may wait before it is taken as MFL's answer. */
export const STALE_MS = 15 * 60_000;

const EPS = 0.005;
const round2 = (n: number) => Math.round(n * 100) / 100;
const same = (a: number, b: number) => Math.abs(a - b) < EPS;

export interface PlayerBaseline {
  /** ESPN's itemized points at the last observation, and since when. */
  lastItemized: number;
  itemizedSince: number;
}

/** Keyed `leagueId:playerId` — same player, same rules, same answer. */
export type OverlayMemory = Map<string, PlayerBaseline>;

export interface OverlayPlayerInput {
  key: string;
  /** MFL's live points. */
  mfl: number;
  /** ESPN's box score scored by the league's rules, or null when unknown. */
  itemized: number | null;
  now: number;
  memory: OverlayMemory;
}

/**
 * The newest score for one player: exactly MFL's number or exactly ESPN's,
 * never a combination of the two.
 */
export function overlayPlayerLive({ key, mfl, itemized, now, memory }: OverlayPlayerInput): number {
  if (itemized === null || !Number.isFinite(itemized)) return mfl;

  let m = memory.get(key);
  if (!m) {
    m = { lastItemized: itemized, itemizedSince: now };
    memory.set(key, m);
  } else if (!same(itemized, m.lastItemized)) {
    m.lastItemized = itemized;
    m.itemizedSince = now;
  }

  const espnAhead = itemized > mfl + EPS;
  if (!espnAhead) return mfl;
  // ESPN ahead and its line has sat still long enough for MFL to score it:
  // MFL scored it lower, and MFL is the league's official number.
  if (now - m.itemizedSince >= STALE_MS) return mfl;
  return itemized;
}

/**
 * How old the MFL board under the overlay may be before ESPN stops being laid
 * on top of it.
 *
 * The overlay moves a row to ESPN's number and moves the TEAM by the same
 * delta, but leaves everything else on the team as MFL said it: who is yet to
 * play, the projection still to come. That is only coherent while the two
 * feeds describe the same afternoon. A phone tab left in the background
 * freezes its poll timers, so on return it can hold an MFL board from hours
 * earlier while the ESPN detail feed is already current — and the overlay then
 * paired tonight's points with this afternoon's "4 to play", which put each
 * team's full remaining projection on top of points already scored (Dec 6
 * 2026: 89.97 live, "Proj 181.75" against a real 89.97; a defense ESPN cannot
 * itemize stuck at the afternoon's 0, so its side read 57.46 not 65.26). A
 * board this stale shows MFL's own numbers, consistent with each other, until
 * the refetch on return lands. Three idle polls of slack, so a normal board
 * between polls never loses the overlay.
 */
export const OVERLAY_MAX_BOARD_AGE_MS = 5 * 60_000;

/** True while the MFL board is recent enough for ESPN to be laid over it. */
export function boardFreshForOverlay(boardReceivedAt: number, now: number): boolean {
  return Number.isFinite(boardReceivedAt) && now - boardReceivedAt <= OVERLAY_MAX_BOARD_AGE_MS;
}

export interface OverlayContext {
  boxScore: Record<string, PlayerBoxScore>;
  /** This panel's league rules; null/undefined leaves the panel on MFL's numbers. */
  rules: PositionRuleSet[] | null | undefined;
  meta: Record<string, PlayerMeta>;
  memory: OverlayMemory;
  now: number;
}

function itemizedFor(row: LivePlayerRow, ctx: OverlayContext & { rules: PositionRuleSet[] }): number | null {
  const box = ctx.boxScore[row.id];
  const position = ctx.meta[row.id]?.position ?? '';
  if (!box?.stats || position.toUpperCase() === 'DEF') return null;
  return scorePlayerStats({
    rules: ctx.rules,
    position,
    stats: box.stats,
    fgLengths: box.fgLengths,
    total: row.live,
  }).itemized;
}

function overlayRows(
  rows: readonly LivePlayerRow[],
  leagueId: string,
  ctx: OverlayContext & { rules: PositionRuleSet[] },
): { rows: LivePlayerRow[]; delta: number } {
  let delta = 0;
  const out = rows.map((row) => {
    const live = overlayPlayerLive({
      key: `${leagueId}:${row.id}`,
      mfl: row.live,
      itemized: itemizedFor(row, ctx),
      now: ctx.now,
      memory: ctx.memory,
    });
    if (same(live, row.live)) return row;
    delta += live - row.live;
    return { ...row, live };
  });
  return { rows: out, delta };
}

function overlayTeam(team: LiveTeam, leagueId: string, ctx: OverlayContext & { rules: PositionRuleSet[] }): LiveTeam {
  const starters = overlayRows(team.players, leagueId, ctx);
  const bench = overlayRows(team.bench, leagueId, ctx);
  if (starters.delta === 0 && bench.rows.every((r, i) => r === team.bench[i])) return team;
  return {
    ...team,
    // Only starters count. Remaining points depend on the clock and the
    // projection, never on live points, so they carry over untouched.
    live: round2(team.live + starters.delta),
    projectedFinal: round2(team.projectedFinal + starters.delta),
    players: starters.rows,
    bench: bench.rows,
  };
}

/** One panel with every row on its newest score, and totals and odds to match. */
export function overlayPanel(panel: LivePanel, ctx: OverlayContext): LivePanel {
  const rules = ctx.rules;
  // A Sleeper league is not scored by MFL rules.
  if (!rules || panel.provider === 'sleeper' || panel.matchups.length === 0) return panel;
  const full = { ...ctx, rules };
  let changed = false;
  const matchups = panel.matchups.map((m): LiveMatchup => {
    const s0 = overlayTeam(m.sides[0], panel.leagueId, full);
    const s1 = overlayTeam(m.sides[1], panel.leagueId, full);
    if (s0 === m.sides[0] && s1 === m.sides[1]) return m;
    changed = true;
    return {
      ...m,
      sides: [s0, s1],
      p0: winProbability(s0.projectedFinal, s1.projectedFinal, s0.remainingPoints + s1.remainingPoints),
    };
  });
  return changed ? { ...panel, matchups } : panel;
}
