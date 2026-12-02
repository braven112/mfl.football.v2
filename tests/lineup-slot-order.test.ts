/**
 * The owner's WR-vs-FLEX arrangement survives a save (utils/lineup-slot-order.ts).
 *
 * MFL stores starters as a set, so the page rebuilt the slots from MFL's list
 * after every save and put the "wrong" WR back in the WR slot (Brandon,
 * 2026-11-30). The site now keeps the order the page posted and seats it —
 * only while it still names exactly the starters MFL holds.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_LINEUP_SLOTS, assignLineupSlots, type SlotCandidate } from '../src/utils/lineup-slots';
import { applySavedSlotOrder, lineupOrderKey } from '../src/utils/lineup-slot-order';

// Roster order puts Moore before Amon-Ra, so the default layout seats Moore at WR.
const starters: SlotCandidate[] = [
  { id: '1', position: 'QB', gameLocked: false },
  { id: '2', position: 'RB', gameLocked: false },
  { id: '3', position: 'WR', gameLocked: false }, // Moore
  { id: '4', position: 'TE', gameLocked: false },
  { id: '5', position: 'TE', gameLocked: false },
  { id: '6', position: 'WR', gameLocked: true }, // Amon-Ra
  { id: '7', position: 'TE', gameLocked: false },
  { id: '8', position: 'PK', gameLocked: false },
  { id: '9', position: 'DEF', gameLocked: false },
];
// QB, RB, WR, TE, FLEX, FLEX, FLEX, PK, DEF — Amon-Ra at WR, Moore in FLEX.
const ownersOrder = ['1', '2', '6', '4', '3', '5', '7', '8', '9'];

describe('applySavedSlotOrder', () => {
  it('seats the owner’s own arrangement instead of the default one', () => {
    expect(assignLineupSlots(starters, DEFAULT_LINEUP_SLOTS)[2].playerId).toBe('3');
    const slots = applySavedSlotOrder(ownersOrder, starters, DEFAULT_LINEUP_SLOTS);
    expect(slots?.map((s) => s.playerId)).toEqual(ownersOrder);
    expect(slots?.map((s) => s.position)).toEqual(DEFAULT_LINEUP_SLOTS.positions);
    expect(slots?.[2]).toMatchObject({ position: 'WR', playerId: '6', locked: true });
  });

  it('falls back when MFL holds a different lineup than the stored order', () => {
    const changedOnMfl = starters.map((p) => (p.id === '7' ? { ...p, id: '70' } : p));
    expect(applySavedSlotOrder(ownersOrder, changedOnMfl, DEFAULT_LINEUP_SLOTS)).toBeNull();
  });

  it('falls back when a player is stored in a slot his position cannot fill', () => {
    const tightEndAtWr = ['1', '2', '4', '6', '3', '5', '7', '8', '9'];
    expect(applySavedSlotOrder(tightEndAtWr, starters, DEFAULT_LINEUP_SLOTS)).toBeNull();
  });

  it('falls back with no stored order, a short one, or a duplicate', () => {
    expect(applySavedSlotOrder(null, starters, DEFAULT_LINEUP_SLOTS)).toBeNull();
    expect(applySavedSlotOrder(ownersOrder.slice(1), starters, DEFAULT_LINEUP_SLOTS)).toBeNull();
    expect(applySavedSlotOrder([...ownersOrder.slice(0, 8), '1'], starters, DEFAULT_LINEUP_SLOTS)).toBeNull();
  });
});

describe('lineupOrderKey', () => {
  it('is scoped by MFL league id, year and week, since both leagues have a franchise 0001', () => {
    const base = { year: 2026, week: 13, franchiseId: '0001' };
    expect(lineupOrderKey({ ...base, leagueId: 'A' })).not.toBe(lineupOrderKey({ ...base, leagueId: 'B' }));
    expect(lineupOrderKey({ ...base, leagueId: 'A' })).not.toBe(lineupOrderKey({ ...base, leagueId: 'A', week: 14 }));
  });
});

describe('wiring', () => {
  it('the lineup route stores the posted order after MFL accepts it', () => {
    const src = readFileSync('src/utils/lineup-route.ts', 'utf8');
    expect(src).toMatch(/saveLineupOrder\(/);
    expect(src.indexOf('saveLineupOrder(')).toBeGreaterThan(src.indexOf('if (!result.ok)'));
  });

  it('the Set Lineup page reads it before falling back to the default layout', () => {
    const src = readFileSync('src/components/shared/lineup/LineupPage.astro', 'utf8');
    expect(src).toMatch(/applySavedSlotOrder\(savedSlotOrder, candidatePool, slotLayout\)\s*\?\?\s*assignLineupSlots/);
  });
});
