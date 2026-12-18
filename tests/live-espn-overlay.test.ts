/**
 * ESPN-first live scores (src/utils/live/espn-overlay.ts): a player moves the
 * moment ESPN's box score has a stat MFL has not counted, and MFL's number
 * shows the rest of the time.
 *
 * THE RULE (Brandon, 2026-12-06): points from ESPN and MFL are never added
 * together. When they disagree, the score shown is one source's number,
 * whole. A "baseline" overlay that showed `itemized + (mfl − itemized)` taken
 * at an earlier moment broke this three times — Malik Nabers read 9.50 against
 * 4.70 on Dec 6 2026 — so the property test below drives random feeds through
 * the overlay and fails on any number that is not exactly one of the two.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  OVERLAY_MAX_BOARD_AGE_MS,
  STALE_MS,
  boardFreshForOverlay,
  overlayPanel,
  overlayPlayerLive,
  type OverlayMemory,
} from '../src/utils/live/espn-overlay';
import type { PositionRuleSet } from '../src/utils/live/scoring-rules';
import type { LivePanel, LiveTeam } from '../src/types/live';

const MIN = 60_000;

/** One player observed over time: `[atMs, mfl, itemized]` → shown scores. */
function run(steps: Array<[number, number, number | null]>): number[] {
  const memory: OverlayMemory = new Map();
  return steps.map(([now, mfl, itemized]) => overlayPlayerLive({ key: 'L:1', mfl, itemized, now, memory }));
}

/** Deterministic PRNG so a failure reproduces. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('ESPN and MFL points are never added together', () => {
  it('Malik Nabers, Dec 6 2026: ESPN one catch behind MFL, both add a catch — never the sum', () => {
    // ESPN's box line trails MFL by one catch, then each feed adds a catch, so
    // MFL's lead looks unchanged after ESPN moved. The old overlay confirmed
    // that lead as a "bonus" and, when ESPN caught up, showed ESPN + the lead
    // (it read 9.50 for a 2-catch, 27-yard line MFL scored 4.70).
    const shown = run([
      [0, 2.4, 0], // MFL has catch 1, ESPN has nothing yet
      [4 * MIN, 4.7, 2.3], // both add a catch; ESPN still one behind
      [8 * MIN, 4.7, 2.3],
      [9 * MIN, 4.7, 4.7], // ESPN catches up
      [10 * MIN, 4.7, 4.7],
    ]);
    expect(shown).toEqual([2.4, 4.7, 4.7, 4.7, 4.7]);
  });

  it('every shown score is exactly MFL\'s or exactly ESPN\'s, across random feeds', () => {
    const rand = mulberry32(20261206);
    const values = [0, 2.3, 2.4, 4.7, 4.8, 7.2, 10.9, 12.5, 17.9];
    const pick = () => values[Math.floor(rand() * values.length)];
    const gaps = [10_000, 30_000, MIN, 4 * MIN, 16 * MIN];
    for (let trial = 0; trial < 20_000; trial++) {
      const memory: OverlayMemory = new Map();
      let now = 0;
      for (let step = 0; step < 16; step++) {
        now += gaps[Math.floor(rand() * gaps.length)];
        const mfl = pick();
        const itemized = rand() < 0.1 ? null : pick();
        const shown = overlayPlayerLive({ key: 'L:1', mfl, itemized, now, memory });
        const fromOneSource = shown === mfl || (itemized !== null && shown === itemized);
        if (!fromOneSource) {
          throw new Error(`trial ${trial} step ${step}: mfl=${mfl} espn=${itemized} shown=${shown}`);
        }
      }
    }
  });

  it('a bonus MFL scores beyond the box score is never stacked on ESPN\'s next stat', () => {
    // MFL counts 2 points ESPN's line cannot see. ESPN's next catch shows only
    // once ESPN alone is ahead of MFL; it is never ESPN + the 2.
    expect(run([[0, 12, 10], [MIN, 12, 11], [2 * MIN, 12, 16], [3 * MIN, 18, 16]])).toEqual([12, 12, 16, 18]);
  });
});

describe('overlayPlayerLive', () => {
  it('agrees with MFL when both feeds say the same thing', () => {
    expect(run([[0, 12.3, 12.3], [MIN, 12.3, 12.3]])).toEqual([12.3, 12.3]);
  });

  it('shows ESPN the moment it scores a stat MFL has not counted yet', () => {
    // A 20-yard TD catch: ESPN +8, MFL still on the old number.
    expect(run([[0, 10, 10], [MIN, 10, 18]])).toEqual([10, 18]);
  });

  it('hands back to MFL once it catches up, including a bonus the box score cannot see', () => {
    expect(run([[0, 10, 10], [MIN, 10, 18], [2 * MIN, 21, 18]])).toEqual([10, 18, 21]);
  });

  it('never drops below MFL', () => {
    expect(run([[0, 10, 10], [MIN, 10, 18], [2 * MIN, 19, 18]])).toEqual([10, 18, 19]);
    expect(run([[0, 20, 5], [30_000, 20, 12], [60_000, 20, 20]])).toEqual([20, 20, 20]);
  });

  it('never banks ESPN lagging MFL (Zay Flowers, Nov 2026)', () => {
    expect(
      run([
        [0, 3.9, 3.9],
        [MIN, 10.9, 3.9],
        [5 * MIN, 10.9, 3.9],
        [6 * MIN, 10.9, 10.9],
        [10 * MIN, 10.9, 10.9],
        [11 * MIN, 10.9, 12.5], // a new catch ESPN has first
      ]),
    ).toEqual([3.9, 10.9, 10.9, 10.9, 10.9, 12.5]);
  });

  it('a board opened with ESPN already ahead shows the newer number at once', () => {
    expect(run([[0, 10, 18]])).toEqual([18]);
  });

  it('follows a stat correction once MFL makes it', () => {
    expect(run([[0, 16, 16], [MIN, 16, 12], [5 * MIN, 12, 12]])).toEqual([16, 16, 12]);
  });

  it('keeps ESPN while MFL lags, then accepts MFL once ESPN\'s line has sat ahead for STALE_MS', () => {
    expect(
      run([
        [0, 10, 10],
        [MIN, 10, 18],
        [5 * MIN, 10, 18], // MFL still behind: hold ESPN
        [MIN + STALE_MS, 16, 18], // MFL settled lower for good: take its answer
      ]),
    ).toEqual([10, 18, 18, 16]);
  });

  it('stays on MFL with no box score', () => {
    expect(run([[0, 7, null]])).toEqual([7]);
  });
});

const rules: PositionRuleSet[] = [
  {
    positions: ['WR'],
    rules: [
      { event: ['CY'], lo: -999, hi: 999, kind: 'per', points: 0.1, every: 1 },
      { event: ['#C'], lo: 1, hi: 99, kind: 'per', points: 6, every: 1 },
    ],
  },
];

function team(id: string, live: number, players: Array<[string, number]>): LiveTeam {
  return {
    franchiseId: id,
    name: id,
    nameShort: id,
    initials: id.slice(0, 2),
    icon: '',
    iconAlt: '',
    live,
    projectedFinal: live + 10,
    remainingPoints: 10,
    yetToPlay: 0,
    players: players.map(([pid, pts]) => ({ id: pid, live: pts, secondsRemaining: 1800, status: 'live' })),
    bench: [],
  } as unknown as LiveTeam;
}

function panel(provider?: 'sleeper'): LivePanel {
  return {
    leagueId: 'L',
    leagueName: 'L',
    slug: null,
    registered: false,
    provider,
    viewerFranchiseId: null,
    status: 'ok',
    matchups: [
      {
        index: 0,
        sides: [team('0001', 10, [['p1', 10]]), team('0002', 10, [['p2', 10]])],
        viewerSide: null,
        p0: 0.5,
      },
    ],
  } as unknown as LivePanel;
}

const meta = { p1: { position: 'WR' }, p2: { position: 'WR' } } as never;
const box = (cy: number, td = 0) => ({ p1: { stats: { CY: cy, '#C': td } } }) as never;

describe('overlayPanel', () => {
  it('moves the player, the team total and the win odds together', () => {
    const memory: OverlayMemory = new Map();
    const ctx = { rules, meta, memory };
    const before = overlayPanel(panel(), { ...ctx, boxScore: box(100), now: 0 });
    expect(before.matchups[0].sides[0].live).toBe(10);
    const after = overlayPanel(panel(), { ...ctx, boxScore: box(120, 1), now: MIN });
    const side = after.matchups[0].sides[0];
    expect(side.players[0].live).toBe(18);
    expect(side.live).toBe(18);
    expect(side.projectedFinal).toBe(28);
    expect(after.matchups[0].p0).toBeGreaterThan(0.5);
  });

  it('returns the same panel when nothing is newer', () => {
    const p = panel();
    expect(overlayPanel(p, { rules, meta, memory: new Map(), boxScore: box(100), now: 0 })).toBe(p);
  });

  it('leaves a Sleeper league and a league without rules on their own numbers', () => {
    const s = panel('sleeper');
    expect(overlayPanel(s, { rules, meta, memory: new Map(), boxScore: box(200, 1), now: 0 })).toBe(s);
    const p = panel();
    expect(overlayPanel(p, { rules: null, meta, memory: new Map(), boxScore: box(200, 1), now: 0 })).toBe(p);
  });
});

describe('ESPN is never laid over an MFL board from hours ago', () => {
  // Dec 6 2026: a phone tab restored from the background held an afternoon MFL
  // board ("4 to play", a defense at 0) while ESPN's feed was current. The
  // overlay moved the rows to tonight's points and left the afternoon's
  // remaining projection on top: 89.97 live read "Proj 181.75".
  it('turns off once the board is older than OVERLAY_MAX_BOARD_AGE_MS', () => {
    const t = 1_000_000_000;
    expect(boardFreshForOverlay(t, t)).toBe(true);
    expect(boardFreshForOverlay(t, t + 90_000)).toBe(true); // one idle poll
    expect(boardFreshForOverlay(t, t + OVERLAY_MAX_BOARD_AGE_MS + 1)).toBe(false);
    expect(boardFreshForOverlay(t, t + 4 * 60 * MIN)).toBe(false);
    expect(boardFreshForOverlay(Number.NaN, t)).toBe(false);
  });

  it('the board refetches on return to the tab and gates the overlay on board age', () => {
    const src = readFileSync('src/components/shared/live/LiveBoard.tsx', 'utf8');
    expect(src).toMatch(/addEventListener\('visibilitychange'/);
    expect(src).toMatch(/addEventListener\('pageshow'/);
    expect(src).toMatch(/removeEventListener\('visibilitychange'/);
    expect(src).toMatch(/overlayOn\s*=\s*overlayEnabled\s*&&\s*boardFreshForOverlay\(/);
    expect(src).toMatch(/boardReceivedAt\.current\s*=\s*Date\.now\(\)/);
  });

  it('asks at once when the page OPENS on an old board, and never stacks two loops', () => {
    // "I keep having to refresh Live Scoring" (Dec 17 2026): a page the phone
    // handed back from its cache waited out a 25-90 s timer on old scores.
    const src = readFileSync('src/components/shared/live/LiveBoard.tsx', 'utf8');
    expect(src).toMatch(/Date\.now\(\)\s*-\s*boardReceivedAt\.current\s*>=\s*STALE_ON_OPEN_MS\s*\?\s*setTimeout\(tick,\s*0\)/);
    expect(src).toMatch(/cache:\s*'no-store'/);
    expect(src).toMatch(/if \(inFlight\) return;/);
    expect(src).toMatch(/failuresInARow === 1 \? RETRY_AFTER_FAILURE_MS/);
  });
});
