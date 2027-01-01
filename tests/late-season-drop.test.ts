/**
 * https://www.theleague.us/rules#in-season-free-agent-blind-bidding-process
 * A player dropped after Week 14 (Sunday 10am PT): one year, no tag.
 * Rows are A.J. Brown's real December 2026, as MFL recorded it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTeamEligibility } from '../src/utils/contract-eligibility';
import { lateSeasonDropCutoff, lateSeasonDropIds } from '../src/utils/late-season-drop.mjs';
import { getCdmActionDescriptors } from '../src/utils/cdm-action-descriptors';
import { tagCandidates } from '../scripts/lib/schefter-contract-moves.mjs';

const mocks = vi.hoisted(() => ({
  feed: vi.fn(),
  live: vi.fn(),
  addDeclaration: vi.fn(),
  deleteDeclaration: vi.fn(async () => true),
  pending: vi.fn(async () => null as any),
  tagCheck: vi.fn(async () => ({ ok: false, status: 418, error: 'reached the tag check' })),
}));
vi.mock('../src/utils/league-data', async (original) => ({
  ...(await original<typeof import('../src/utils/league-data')>()),
  loadLeagueData: mocks.feed,
}));
vi.mock('../src/utils/mfl-transactions-cache', async (original) => ({
  ...(await original<typeof import('../src/utils/mfl-transactions-cache')>()),
  getCachedRecentTransactions: mocks.live,
}));
vi.mock('../src/utils/mfl-roster-cache', () => ({ getCachedRosters: async () => null }));
vi.mock('../src/utils/auth', () => ({
  getAuthUser: () => ({ id: 'u', name: 'u', franchiseId: '0013' }),
  isAuthorizedForLeague: () => true,
  isFranchiseOwner: () => true,
}));
vi.mock('../src/utils/site-insights', () => ({ recordInsightAction: async () => {} }));
vi.mock('../src/utils/franchise-tag-server', () => ({
  checkFranchiseTagOnServer: mocks.tagCheck,
  FRANCHISE_TAG_CONTRACT_INFO: 'F',
}));
vi.mock('../src/utils/veteran-extension-filing', () => ({ fileVeteranExtension: vi.fn() }));
vi.mock('../src/utils/contract-storage', () => ({
  generateDeclarationId: () => 'D1',
  addDeclaration: mocks.addDeclaration,
  updateDeclaration: vi.fn(),
  deleteDeclaration: mocks.deleteDeclaration,
  getPendingDeclarationForPlayer: mocks.pending,
}));

const { POST } = await import('../src/pages/api/contracts/declare');

const BROWN = '14104';
const DROP = { type: 'FREE_AGENT', franchise: '0008', timestamp: '1797312449', transaction: `|${BROWN},` };
const PICKUP = { type: 'FREE_AGENT', franchise: '0013', timestamp: '1798763888', transaction: `${BROWN},|13630,` };
const ONE_YEAR = { id: BROWN, salary: '425000.00', contractYear: '1', contractInfo: '', status: 'ROSTER' };
const WR = new Map([[BROWN, { id: BROWN, name: 'Brown, A.J.', position: 'WR', team: 'PHI' } as any]]);
const AFTER_PICKUP = new Date('2027-01-01T01:00:00Z');
const TAG_WINDOW = new Date('2027-02-05T20:00:00Z');

const atCutoff = (offsetSeconds: number) => ({
  ...DROP,
  timestamp: String(lateSeasonDropCutoff(2026).getTime() / 1000 + offsetSeconds),
});

describe('the cutoff', () => {
  it('is Week 14 Sunday at 10am PT, whatever day the week opens', () => {
    expect(lateSeasonDropCutoff(2026).toISOString()).toBe('2026-12-13T18:00:00.000Z');
    expect(lateSeasonDropCutoff(2025).toISOString()).toBe('2025-12-07T18:00:00.000Z');
  });

  it('counts only drops after it', () => {
    expect([...lateSeasonDropIds([atCutoff(-1)], 2026)]).toEqual([]);
    expect([...lateSeasonDropIds([atCutoff(1)], 2026)]).toEqual([BROWN]);
  });

  it('reads a waiver cut, never an auction price or an added player', () => {
    const late = { timestamp: PICKUP.timestamp };
    expect([...lateSeasonDropIds([
      { ...late, type: 'BBID_WAIVER', transaction: '100,|500000|200,' },
      { ...late, type: 'AUCTION_WON', transaction: '300|625000' },
    ], 2026)]).toEqual(['200']);
  });
});

describe('what the site offers', () => {
  const offer = (rows: any[], now: Date, contract = ONE_YEAR) =>
    getTeamEligibility('0013', [contract], rows, WR, 2026, now).players[0].declarationType;

  it('offers no new contract, and no tag in February', () => {
    expect(offer([PICKUP, DROP], AFTER_PICKUP)).toBeNull();
    expect(offer([PICKUP, DROP], TAG_WINDOW)).toBeNull();
  });

  it('still offers both when he was dropped before the cutoff', () => {
    expect(offer([PICKUP, atCutoff(-60)], AFTER_PICKUP)).toBe('new-acquisition');
    expect(offer([PICKUP, atCutoff(-60)], TAG_WINDOW)).toBe('franchise-tag');
  });

  it('leaves the tag and extension off his action menu, and him off the tag-watch list', () => {
    const ctx = { isOwnTeam: false, autocut: () => null, watch: { signedOut: true, watched: false } };
    const ids = (lateSeasonDrop: boolean, currentYears = 1) =>
      getCdmActionDescriptors({ currentYears, lateSeasonDrop }, ctx).map((d) => d.id);
    expect(ids(false)).toContain('franchise');
    expect(ids(true)).not.toContain('franchise');
    expect(ids(false, 3)).toContain('extension');
    expect(ids(true, 3)).not.toContain('extension');

    const rosters = { rosters: { franchise: [{ id: '0013', player: [ONE_YEAR] }] } };
    expect(tagCandidates(rosters, WR)).toHaveLength(1);
    expect(tagCandidates(rosters, WR, new Set([BROWN]))).toEqual([]);
  });
});

describe('POST /api/contracts/declare', () => {
  const declare = (over: Record<string, unknown> = {}) =>
    POST({
      request: new Request('https://x/api/contracts/declare', {
        method: 'POST',
        body: JSON.stringify({
          leagueId: '13522', playerId: BROWN, playerName: 'A.J. Brown', franchiseId: '0013', franchiseName: 'Gridiron Geeks',
          type: 'new-acquisition', currentYears: 1, currentSalary: 425000, currentContractInfo: '', requestedYears: 5, ...over,
        }),
      }),
    } as any) as Promise<Response>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: AFTER_PICKUP, toFake: ['Date'] });
    mocks.feed.mockResolvedValue({ transactions: { transaction: [DROP] } });
    mocks.live.mockResolvedValue([PICKUP]);
    mocks.pending.mockResolvedValue(null);
    return () => vi.useRealTimers();
  });

  it.each(['new-acquisition', 'veteran-extension', 'rookie-extension'])('refuses a longer deal filed as %s', async (type) => {
    const res = await declare({ type });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/dropped after Week 14/);
    expect(mocks.addDeclaration).not.toHaveBeenCalled();
  });

  it('refuses a tag, which asks for 1 year on a 1-year deal', async () => {
    expect((await declare({ type: 'franchise-tag', requestedYears: 1 })).status).toBe(400);
    expect(mocks.tagCheck).not.toHaveBeenCalled();
  });

  it('still lets a pending longer deal be cancelled back to one year', async () => {
    mocks.pending.mockResolvedValue({ id: 'D0', status: 'pending' });
    expect((await declare({ requestedYears: 1 })).status).toBe(200);
    expect(mocks.deleteDeclaration).toHaveBeenCalledWith('D0');
  });

  it('accepts a longer deal for a player dropped before the cutoff', async () => {
    mocks.feed.mockResolvedValue({ transactions: { transaction: [atCutoff(-60)] } });
    expect((await declare()).status).toBe(200);
    expect(mocks.addDeclaration).toHaveBeenCalledOnce();
  });

  it('asks to retry when the drops could not be read, never guesses', async () => {
    mocks.live.mockResolvedValue(null);
    mocks.feed.mockResolvedValue(null);
    expect((await declare()).status).toBe(503);
  });
});
