/**
 * Which starter sits in which slot — the half of a lineup MFL cannot store.
 *
 * MFL's lineup import takes the nine starters as a SET: it has no notion of
 * "WR slot" versus "FLEX slot", so the page used to rebuild the slots from
 * MFL's list after every save (`assignLineupSlots`: fixed positions first, in
 * roster order). An owner who moved Amon-Ra into the WR slot and D.J. Moore to
 * FLEX saw "Lineup Saved", then the page put Moore straight back in the WR
 * slot — the save had worked, the arrangement simply had nowhere to live
 * (Brandon, 2026-11-30: "I wanted to move a player into the WR spot instead of
 * the flex spot").
 *
 * So the site keeps the arrangement itself. The page already POSTs starters in
 * slot order, so a successful submit stores that ordered list; the page reads
 * it back and seats it — but ONLY while it still describes exactly the starters
 * MFL holds. A lineup changed on MFL directly (or by any other client) makes
 * the stored order stale, and then the page falls back to its own layout
 * rather than invent players MFL never saw.
 *
 * Keyed by MFL league id, which is unique across leagues (both leagues have a
 * franchise 0001, so the franchise id alone would be ambiguous).
 */

import { getRedis } from './redis-client';
import { eligibleSlotsFor, type AssignedSlot, type LineupSlotLayout, type SlotCandidate } from './lineup-slots';

/** A season is ~22 weeks; keep a week's order long enough to look back on it. */
const ORDER_TTL_SECONDS = 60 * 60 * 24 * 120;

export interface LineupOrderScope {
  leagueId: string;
  year: number;
  week: number;
  franchiseId: string;
}

export function lineupOrderKey({ leagueId, year, week, franchiseId }: LineupOrderScope): string {
  return `lineup-order:${leagueId}:${year}:${week}:${franchiseId}`;
}

/**
 * Remember the slot order of a lineup MFL just accepted. Never throws: the
 * lineup is already saved on MFL, and losing the arrangement only costs the
 * owner their WR/FLEX choice, never their lineup.
 */
export async function saveLineupOrder(scope: LineupOrderScope, orderedStarters: readonly string[]): Promise<void> {
  try {
    const redis = await getRedis();
    if (!redis) return;
    await redis.set(lineupOrderKey(scope), [...orderedStarters], { ex: ORDER_TTL_SECONDS });
  } catch (error) {
    console.warn('[lineup-order] save failed:', error);
  }
}

/** The stored slot order, or null when there is none or it can't be read. */
export async function loadLineupOrder(scope: LineupOrderScope): Promise<string[] | null> {
  try {
    const redis = await getRedis();
    if (!redis) return null;
    const raw = await redis.get<unknown>(lineupOrderKey(scope));
    const value = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(value) && value.every((id) => typeof id === 'string') ? value : null;
  } catch (error) {
    console.warn('[lineup-order] load failed:', error);
    return null;
  }
}

/**
 * Seat a saved lineup in the owner's own arrangement, or return null to keep
 * the default layout. `candidates` is the lineup MFL holds; the stored order is
 * honored only when it names exactly those players, one per slot, each in a
 * slot his position may fill. Position maximums need no re-check: the same set
 * of players starts either way, so the counts per position are unchanged.
 */
export function applySavedSlotOrder(
  savedOrder: readonly string[] | null | undefined,
  candidates: readonly SlotCandidate[],
  layout: LineupSlotLayout,
): AssignedSlot[] | null {
  if (!savedOrder || savedOrder.length !== layout.positions.length) return null;
  if (candidates.length !== savedOrder.length) return null;
  const byId = new Map(candidates.map((p) => [p.id, p]));
  if (new Set(savedOrder).size !== savedOrder.length) return null;

  const slots: AssignedSlot[] = [];
  for (let index = 0; index < savedOrder.length; index++) {
    const player = byId.get(savedOrder[index]);
    const position = layout.positions[index];
    if (!player || !eligibleSlotsFor(player.position, layout).includes(position)) return null;
    slots.push({ position, index, playerId: player.id, locked: player.gameLocked });
  }
  return slots;
}
