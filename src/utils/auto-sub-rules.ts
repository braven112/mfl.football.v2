/**
 * Auto-sub — the pure rules. No I/O, safe in client scripts (the Set Lineup
 * backup picker imports `isLegalSwap` and `isAutoSubTrigger` so it offers
 * exactly the backups the server would accept).
 *
 * The feature (Brandon, 2026-11-30): an owner who opts in picks ONE backup per
 * starter. Shortly before that starter's game, if he is ruled out, the backup
 * takes his place in the lineup on MFL. The owner chooses — we never pick a
 * replacement ourselves — and a locked player is never moved. If the chosen
 * backup cannot play either, nothing is swapped and the owner gets a push.
 *
 * Trigger statuses: Out, IR, Suspended. Game-day inactives arrive in MFL's
 * injury feed as "Out" (e.g. "Coach's Decision"), so the late checkpoints
 * catch them. Doubtful and Questionable never trigger a swap.
 */

import type { LineupSlotLayout } from './lineup-slots';
import { normalizeLineupPosition } from './lineup-slots';

/** MFL injury statuses that mean "will not play" for auto-sub purposes. */
export const AUTO_SUB_TRIGGER_STATUSES = ['Out', 'IR', 'Suspended'] as const;

/** Whether an MFL injury status triggers a swap. Case-insensitive; `IR-R` etc. count as IR. */
export function isAutoSubTrigger(status: string | null | undefined): boolean {
  const s = String(status ?? '').trim().toLowerCase();
  if (!s) return false;
  if (s === 'out' || s === 'suspended') return true;
  return s === 'ir' || s.startsWith('ir-') || s.startsWith('ir ');
}

/**
 * Minutes before a kickoff at which the cron checks that game's starters.
 * The early one catches a player ruled out days ahead; the late ones catch
 * game-day inactives, which the NFL announces about 90 minutes before
 * kickoff and MFL then lists as "Out". The last leaves room for MFL to take
 * the write before the slot locks. Each lands on exactly one minute tick of
 * the every-minute cron, so a missed tick costs one checkpoint, not the game.
 */
export const AUTO_SUB_CHECKPOINT_MINUTES = [75, 50, 35, 25, 15, 8, 4] as const;

/** How far ahead of a kickoff a starter is considered at all. */
export const AUTO_SUB_HORIZON_MINUTES = 80;

/**
 * A player whose game starts within this many seconds is treated as locked:
 * the write has to reach MFL before the lock, and a swap that lands a few
 * seconds late is an error the owner cannot act on.
 */
export const AUTO_SUB_LOCK_MARGIN_SECONDS = 60;

/**
 * Does this minute tick run a check? True when any kickoff is exactly a
 * checkpoint away (floored to the minute). Kickoffs are epoch SECONDS.
 */
export function autoSubDecision(
  now: Date,
  kickoffs: Iterable<string | number>,
): { run: boolean; kickoff?: number } {
  const nowS = Math.floor(now.getTime() / 1000);
  let best: number | undefined;
  for (const raw of kickoffs) {
    const k = Number(raw);
    if (!Number.isFinite(k) || k <= 0) continue;
    const untilS = k - nowS;
    if (untilS <= 0) continue;
    const minutes = Math.floor(untilS / 60);
    if ((AUTO_SUB_CHECKPOINT_MINUTES as readonly number[]).includes(minutes)) {
      if (best === undefined || k < best) best = k;
    }
  }
  return best === undefined ? { run: false } : { run: true, kickoff: best };
}

/** Each position's minimum: the fixed (non-FLEX) slots it owns. */
export function positionMins(layout: LineupSlotLayout): Record<string, number> {
  const mins: Record<string, number> = {};
  for (const pos of Object.keys(layout.positionMax)) mins[pos] = 0;
  for (const slot of layout.positions) {
    if (slot === 'FLEX') continue;
    mins[slot] = (mins[slot] ?? 0) + 1;
  }
  return mins;
}

/**
 * Would replacing `outPosition` with `inPosition` keep the starting lineup
 * legal? A lineup is legal when every position starts at least its minimum
 * and at most its maximum; FLEX accepts every position whose maximum exceeds
 * its minimum, so those two bounds are the whole test (lineup-slots.ts).
 *
 * `starterPositions` is the CURRENT lineup's positions, including the one
 * being replaced.
 */
export function isLegalSwap(
  starterPositions: readonly string[],
  outPosition: string,
  inPosition: string,
  layout: LineupSlotLayout,
): boolean {
  const out = normalizeLineupPosition(outPosition);
  const inn = normalizeLineupPosition(inPosition);
  if (out === inn) return layout.positionMax[inn] !== undefined;
  if (layout.positionMax[inn] === undefined) return false;
  const counts: Record<string, number> = {};
  for (const p of starterPositions) {
    const n = normalizeLineupPosition(p);
    counts[n] = (counts[n] ?? 0) + 1;
  }
  if (!counts[out]) return false;
  counts[out] -= 1;
  counts[inn] = (counts[inn] ?? 0) + 1;
  const mins = positionMins(layout);
  for (const [pos, max] of Object.entries(layout.positionMax)) {
    const n = counts[pos] ?? 0;
    if (n > max || n < (mins[pos] ?? 0)) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Planning a run
// ---------------------------------------------------------------------------

export interface AutoSubPlayer {
  id: string;
  name: string;
  position: string;
  nflTeam: string;
}

export interface AutoSubInput {
  /** The lineup MFL holds for this week, in MFL's order. */
  starters: readonly string[];
  /** Players on the active roster (MFL status ROSTER) — the only ones MFL lets start. */
  activeRoster: ReadonlySet<string>;
  /** Owner's choice: starter id → backup id. */
  backups: Readonly<Record<string, string>>;
  players: ReadonlyMap<string, AutoSubPlayer>;
  /** MFL player id → injury status. */
  injuries: ReadonlyMap<string, string>;
  /** NFL team (normalized) → kickoff epoch seconds for this week. Absent = bye. */
  kickoffByTeam: ReadonlyMap<string, number>;
  layout: LineupSlotLayout;
  /** Epoch seconds. */
  now: number;
  horizonMinutes?: number;
}

export type AutoSubMissReason =
  | 'no-backup'
  | 'backup-injured'
  | 'backup-locked'
  | 'backup-bye'
  | 'backup-not-on-roster'
  | 'backup-already-starting'
  | 'backup-illegal-position';

export interface AutoSubSwap {
  outId: string;
  inId: string;
  status: string;
}

export interface AutoSubMiss {
  outId: string;
  backupId: string | null;
  status: string;
  reason: AutoSubMissReason;
}

export interface AutoSubPlan {
  /** The full lineup to send MFL when `swaps` is non-empty; same order as the input. */
  starters: string[];
  swaps: AutoSubSwap[];
  misses: AutoSubMiss[];
}

/**
 * Which starters to swap, and which ruled-out starters could not be covered.
 *
 * A starter is considered only when he is ruled out AND his game kicks off
 * inside the horizon but has not locked. Earlier than that, the owner still
 * has time and news can change; a locked player is never touched.
 * Swaps apply in lineup order, each against the lineup the previous ones
 * left, so two outs can never both claim the same backup or jointly break
 * the position limits.
 */
export function planAutoSubs(input: AutoSubInput): AutoSubPlan {
  const horizonS = (input.horizonMinutes ?? AUTO_SUB_HORIZON_MINUTES) * 60;
  const starters = [...input.starters];
  const swaps: AutoSubSwap[] = [];
  const misses: AutoSubMiss[] = [];

  const kickoffOf = (id: string): number | undefined => {
    const team = input.players.get(id)?.nflTeam;
    return team ? input.kickoffByTeam.get(team) : undefined;
  };
  const isLocked = (id: string): boolean => {
    const k = kickoffOf(id);
    return k !== undefined && k - input.now <= AUTO_SUB_LOCK_MARGIN_SECONDS;
  };
  const positionOf = (id: string): string => input.players.get(id)?.position ?? '';

  for (let i = 0; i < starters.length; i += 1) {
    const outId = starters[i];
    const status = input.injuries.get(outId);
    if (!isAutoSubTrigger(status)) continue;
    const kickoff = kickoffOf(outId);
    // A bye or an unknown team never locks and never kicks off: nothing to time against.
    if (kickoff === undefined) continue;
    if (isLocked(outId)) continue;
    if (kickoff - input.now > horizonS) continue;

    const backupId = input.backups[outId] ?? null;
    const miss = (reason: AutoSubMissReason) =>
      misses.push({ outId, backupId, status: String(status), reason });

    if (!backupId) { miss('no-backup'); continue; }
    if (!input.activeRoster.has(backupId) || !input.players.has(backupId)) { miss('backup-not-on-roster'); continue; }
    if (starters.includes(backupId)) { miss('backup-already-starting'); continue; }
    if (isAutoSubTrigger(input.injuries.get(backupId))) { miss('backup-injured'); continue; }
    if (kickoffOf(backupId) === undefined) { miss('backup-bye'); continue; }
    if (isLocked(backupId)) { miss('backup-locked'); continue; }
    if (!isLegalSwap(starters.map(positionOf), positionOf(outId), positionOf(backupId), input.layout)) {
      miss('backup-illegal-position');
      continue;
    }

    starters[i] = backupId;
    swaps.push({ outId, inId: backupId, status: String(status) });
  }

  return { starters, swaps, misses };
}

/** One sentence an owner reads on a lock screen for a miss. */
export function describeMiss(reason: AutoSubMissReason): string {
  switch (reason) {
    case 'no-backup': return 'You have not picked a backup for him.';
    case 'backup-injured': return 'Your backup is ruled out too.';
    case 'backup-locked': return "Your backup's game has already started.";
    case 'backup-bye': return 'Your backup is on bye.';
    case 'backup-not-on-roster': return 'Your backup is no longer on your active roster.';
    case 'backup-already-starting': return 'Your backup is already in your lineup.';
    case 'backup-illegal-position': return 'Starting your backup would break the lineup rules.';
  }
}
