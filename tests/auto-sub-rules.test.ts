/**
 * Auto-sub — the swap rules (src/utils/auto-sub-rules.ts) and the guards on
 * how a swap reaches MFL. Brandon's rules (2026-11-30): the owner picks the
 * backup, never us; only Out / IR / Suspended trigger; a locked player is
 * never moved; if the backup can't play, nothing is swapped and the owner is
 * told.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  AUTO_SUB_CHECKPOINT_MINUTES,
  autoSubDecision,
  isAutoSubTrigger,
  isLegalSwap,
  planAutoSubs,
  type AutoSubInput,
  type AutoSubPlayer,
} from '../src/utils/auto-sub-rules';
import { sanitizeBackups } from '../src/utils/auto-sub-store';
import { DEFAULT_LINEUP_SLOTS } from '../src/utils/lineup-slots';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

const NOW = 1_800_000_000; // epoch seconds
const players: AutoSubPlayer[] = [
  { id: '1', name: 'QB One', position: 'QB', nflTeam: 'KC' },
  { id: '2', name: 'RB One', position: 'RB', nflTeam: 'PHI' },
  { id: '3', name: 'WR One', position: 'WR', nflTeam: 'DAL' },
  { id: '4', name: 'TE One', position: 'TE', nflTeam: 'SF' },
  { id: '5', name: 'RB Two', position: 'RB', nflTeam: 'BUF' },
  { id: '6', name: 'WR Two', position: 'WR', nflTeam: 'MIA' },
  { id: '7', name: 'WR Three', position: 'WR', nflTeam: 'NYJ' },
  { id: '8', name: 'Kicker', position: 'PK', nflTeam: 'BAL' },
  { id: '9', name: 'Defense', position: 'DEF', nflTeam: 'PIT' },
  // bench
  { id: '20', name: 'RB Bench', position: 'RB', nflTeam: 'DET' },
  { id: '21', name: 'WR Bench', position: 'WR', nflTeam: 'GB' },
  { id: '22', name: 'QB Bench', position: 'QB', nflTeam: 'CIN' },
  { id: '23', name: 'Bye Guy', position: 'RB', nflTeam: 'NE' },
  { id: '24', name: 'Early Game', position: 'RB', nflTeam: 'LAR' },
];
const starters = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const in30 = NOW + 30 * 60;

function input(over: Partial<AutoSubInput> = {}): AutoSubInput {
  const kickoffByTeam = new Map<string, number>();
  for (const p of players) if (p.nflTeam !== 'NE') kickoffByTeam.set(p.nflTeam, in30);
  kickoffByTeam.set('LAR', NOW - 600); // already kicked off
  return {
    starters,
    activeRoster: new Set(players.map((p) => p.id)),
    backups: {},
    players: new Map(players.map((p) => [p.id, p])),
    injuries: new Map(),
    kickoffByTeam,
    layout: DEFAULT_LINEUP_SLOTS,
    now: NOW,
    ...over,
  };
}

describe('isAutoSubTrigger', () => {
  it('fires on Out, IR and Suspended only', () => {
    for (const s of ['Out', 'IR', 'Suspended', 'out', 'IR-R']) expect(isAutoSubTrigger(s), s).toBe(true);
    for (const s of ['Questionable', 'Doubtful', '', null, undefined, 'Retired']) expect(isAutoSubTrigger(s as any), String(s)).toBe(false);
  });
});

describe('isLegalSwap', () => {
  const positions = starters.map((id) => players.find((p) => p.id === id)!.position);
  it('always allows like for like', () => {
    expect(isLegalSwap(positions, 'RB', 'RB', DEFAULT_LINEUP_SLOTS)).toBe(true);
  });
  it('allows a flex swap inside the position limits', () => {
    expect(isLegalSwap(positions, 'RB', 'WR', DEFAULT_LINEUP_SLOTS)).toBe(true);
  });
  it('refuses a second QB and a swap that empties a required slot', () => {
    expect(isLegalSwap(positions, 'RB', 'QB', DEFAULT_LINEUP_SLOTS)).toBe(false);
    expect(isLegalSwap(positions, 'TE', 'WR', DEFAULT_LINEUP_SLOTS)).toBe(false);
    expect(isLegalSwap(positions, 'PK', 'RB', DEFAULT_LINEUP_SLOTS)).toBe(false);
  });
});

describe('planAutoSubs', () => {
  it('swaps an Out starter for the owner’s backup, in place', () => {
    const plan = planAutoSubs(input({ injuries: new Map([['2', 'Out']]), backups: { '2': '20' } }));
    expect(plan.swaps).toEqual([{ outId: '2', inId: '20', status: 'Out' }]);
    expect(plan.starters).toEqual(['1', '20', '3', '4', '5', '6', '7', '8', '9']);
    expect(plan.misses).toEqual([]);
  });

  it('never picks a backup the owner did not choose', () => {
    const plan = planAutoSubs(input({ injuries: new Map([['2', 'Out']]) }));
    expect(plan.swaps).toEqual([]);
    expect(plan.misses).toEqual([{ outId: '2', backupId: null, status: 'Out', reason: 'no-backup' }]);
  });

  it('ignores Questionable and Doubtful', () => {
    const plan = planAutoSubs(input({ injuries: new Map([['2', 'Questionable'], ['3', 'Doubtful']]), backups: { '2': '20', '3': '21' } }));
    expect(plan.swaps).toEqual([]);
    expect(plan.misses).toEqual([]);
  });

  it('never moves a starter whose game has locked', () => {
    const kickoffs = input().kickoffByTeam as Map<string, number>;
    kickoffs.set('PHI', NOW - 60);
    const plan = planAutoSubs(input({ kickoffByTeam: kickoffs, injuries: new Map([['2', 'Out']]), backups: { '2': '20' } }));
    expect(plan.swaps).toEqual([]);
    expect(plan.misses).toEqual([]);
  });

  it('waits until the game is inside the horizon', () => {
    const kickoffs = input().kickoffByTeam as Map<string, number>;
    kickoffs.set('PHI', NOW + 5 * 60 * 60);
    const plan = planAutoSubs(input({ kickoffByTeam: kickoffs, injuries: new Map([['2', 'Out']]), backups: { '2': '20' } }));
    expect(plan.swaps).toEqual([]);
  });

  it('does not swap into a backup who cannot play, and says why', () => {
    const cases: [string, Partial<AutoSubInput>, string][] = [
      ['20', { injuries: new Map([['2', 'Out'], ['20', 'IR']]) }, 'backup-injured'],
      ['24', {}, 'backup-locked'],
      ['23', {}, 'backup-bye'],
      ['22', {}, 'backup-illegal-position'],
      ['5', {}, 'backup-already-starting'],
      ['99', {}, 'backup-not-on-roster'],
    ];
    for (const [backup, over, reason] of cases) {
      const plan = planAutoSubs(input({ injuries: new Map([['2', 'Out']]), backups: { '2': backup }, ...over }));
      expect(plan.swaps, reason).toEqual([]);
      expect(plan.misses.map((m) => m.reason), reason).toEqual([reason]);
      expect(plan.starters).toEqual(starters);
    }
  });

  it('two outs cannot claim the same backup', () => {
    const plan = planAutoSubs(input({ injuries: new Map([['2', 'Out'], ['5', 'Out']]), backups: { '2': '20', '5': '20' } }));
    expect(plan.swaps.map((s) => s.inId)).toEqual(['20']);
    expect(plan.misses.map((m) => m.reason)).toEqual(['backup-already-starting']);
  });
});

describe('autoSubDecision', () => {
  it('runs only on a checkpoint minute before some kickoff', () => {
    const now = new Date(NOW * 1000);
    for (const m of AUTO_SUB_CHECKPOINT_MINUTES) {
      expect(autoSubDecision(now, [String(NOW + m * 60 + 30)]).run, `${m}`).toBe(true);
    }
    expect(autoSubDecision(now, [String(NOW + 60 * 60 + 30)]).run).toBe(false);
    expect(autoSubDecision(now, [String(NOW - 60)]).run).toBe(false);
    expect(autoSubDecision(now, ['nonsense', 0]).run).toBe(false);
  });
});

describe('sanitizeBackups', () => {
  it('keeps digit pairs only, never a self-backup', () => {
    expect(sanitizeBackups({ '1': '2', '3': '3', x: '4', '5': 6, '7': 'abc' })).toEqual({ '1': '2' });
    expect(sanitizeBackups(null)).toEqual({});
    expect(sanitizeBackups(['1'])).toEqual({});
  });
});

describe('how a swap reaches MFL', () => {
  const run = read('src/utils/auto-sub-run.ts');
  it('writes through the one lineup writer with the owner’s own stored login', () => {
    expect(run).toMatch(/submitLineupToMfl\(/);
    expect(run).toMatch(/ownerCookie: cred\.cookie/);
  });
  it('never impersonates: no FRANCHISE_ID and no commissioner credentials', () => {
    expect(run).not.toMatch(/FRANCHISE_ID/);
    expect(run).not.toMatch(/leagueCommissionerCredentials|commishCookie|MFL_COMMISH/);
  });
  it('keys every stored login by league as well as franchise (both leagues have a 0001)', () => {
    const store = read('src/utils/auto-sub-store.ts');
    expect(store).toMatch(/autosub:cred:\$\{leagueId\}:\$\{fid\(franchiseId\)\}/);
    expect(store).toMatch(/setAAD\(aad\(leagueId, franchiseId\)\)/);
  });
  it('is admin-only for now: the API and the Set Lineup panel both gate on isCommissionerOrAdmin', () => {
    expect(read('src/pages/api/auto-sub.ts')).toMatch(/if \(!isCommissionerOrAdmin\(user\)\)/);
    expect(read('src/components/shared/lineup/LineupPage.astro')).toMatch(/autoSubEnabled = [^\n]*isCommissionerOrAdmin\(user\)/);
  });
  it('the settings API never returns the stored login', () => {
    const api = read('src/pages/api/auto-sub.ts');
    expect(api).not.toMatch(/readCredential/);
  });
});
