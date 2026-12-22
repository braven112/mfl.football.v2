/**
 * Cross-checks between the app (.ts) and script (.mjs) halves of the August
 * cuts automation, so the two sides can never drift:
 *
 *  1. The cutdown date follows the constitution and every surface shares it.
 *  2. The selection core's mirror constants must equal their canonical .ts
 *     homes (TARGET_ACTIVE_COUNT, ACQUISITION_TYPES).
 *  3. parseAcquisitionEvents (core .mjs) must agree with parseTransactions
 *     (contract-eligibility.ts) on real MFL transaction-string formats.
 *  4. The .ts selectAutoCuts wrapper and the .mjs core must return identical
 *     results for the same input.
 *  5. Credential-envelope helpers (scripts/lib/august-cutdown.mjs) must
 *     decrypt exactly what src/utils/autocut-storage.ts's scheme encrypts,
 *     for both key-derivation paths.
 */
import { describe, it, expect } from 'vitest';
import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import { ACQUISITION_TYPES, parseTransactions } from '../src/utils/contract-eligibility';
import { augustCutdownIsoDate, getAugustCutdownDate } from '../src/utils/august-cutdown-date.mjs';
import { resolveAuctionWindow } from '../src/utils/auction-window';
import { getContractWindow } from '../src/utils/contract-validation';
import { resolveDateForYear } from '../src/utils/league-event-resolver';
import { TARGET_ACTIVE_COUNT } from '../src/utils/salary-calculations';
import { selectAutoCuts as selectAutoCutsTs } from '../src/utils/august-cut-selection';
import { isCredentialFresh as isCredentialFreshTs } from '../src/utils/autocut-storage';
import {
  getAugustCutdownDay,
  calendarDaysUntilCutdown,
  deriveCredentialKey,
  decryptCredentialRecord,
  isCredentialFresh as isCredentialFreshMjs,
} from '../scripts/lib/august-cutdown.mjs';
import {
  selectAutoCuts as selectAutoCutsCore,
  parseAcquisitionEvents,
  AUGUST_CUT_TARGET,
  AUGUST_CUT_ACQUISITION_TYPES,
} from '../src/utils/august-cut-selection-core.mjs';

// https://www.theleague.us/rules#important-dates
describe('August cutdown date', () => {
  it.each([
    [2024, '2024-08-18'],
    [2025, '2025-08-17'],
    [2028, '2028-08-20'],
    [2031, '2031-08-17'],
  ])('%i: the 3rd Sunday in August, when that is not before the 3-week mark', (year, date) => {
    expect(augustCutdownIsoDate(year)).toBe(date);
  });

  it.each([
    [2026, '2026-08-23'],
    [2027, '2027-08-22'],
    [2032, '2032-08-22'],
  ])('%i: 3 weeks before the first Sunday game, when that is later', (year, date) => {
    expect(augustCutdownIsoDate(year)).toBe(date);
  });

  it('is 8:45 PM Pacific as an absolute instant', () => {
    expect(getAugustCutdownDate(2026).toISOString()).toBe('2026-08-24T03:45:00.000Z');
  });

  it('is the same day for the scripts, the calendar, Roger and the auction window', () => {
    const calendarDay = resolveDateForYear({ type: 'computed', rule: 'august-cutdown' }, 2027);
    expect(getAugustCutdownDay(2027)).toBe(22);
    expect(calendarDay.getDate()).toBe(22);
    expect(resolveAuctionWindow('theleague', new Date(2027, 5, 1)).end).toEqual(getAugustCutdownDate(2027));
  });

  it('keeps the rookie and offseason contract window open until that moment', () => {
    const lastMinute = new Date(getAugustCutdownDate(2027).getTime() - 60_000);
    const afterDeadline = new Date(getAugustCutdownDate(2027).getTime() + 60_000);
    expect(getContractWindow(lastMinute).windowType).toBe('offseason');
    expect(getContractWindow(afterDeadline).inWindow).toBe(false);
  });

  it('calendarDaysUntilCutdown is a PT midnight-to-midnight diff (never rounds "tomorrow evening" to 0)', () => {
    // 2026 deadline day is Aug 23. 11 PM PT on Aug 22 is still 1 day out.
    expect(calendarDaysUntilCutdown(2026, new Date('2026-08-22T23:00:00-07:00'))).toBe(1);
    // Deadline-day morning is 0 (the live gate still blocks until 8:45 PM).
    expect(calendarDaysUntilCutdown(2026, new Date('2026-08-23T06:00:00-07:00'))).toBe(0);
    // The day after is negative.
    expect(calendarDaysUntilCutdown(2026, new Date('2026-08-24T06:00:00-07:00'))).toBe(-1);
    // A week out.
    expect(calendarDaysUntilCutdown(2026, new Date('2026-08-16T20:00:00-07:00'))).toBe(7);
  });
});

describe('selection core (.mjs) mirrors of canonical .ts constants', () => {
  it('AUGUST_CUT_TARGET === TARGET_ACTIVE_COUNT', () => {
    expect(AUGUST_CUT_TARGET).toBe(TARGET_ACTIVE_COUNT);
  });

  it('AUGUST_CUT_ACQUISITION_TYPES === ACQUISITION_TYPES', () => {
    expect(AUGUST_CUT_ACQUISITION_TYPES).toEqual(ACQUISITION_TYPES);
  });
});

describe('parseAcquisitionEvents (.mjs) vs parseTransactions (.ts)', () => {
  // Every real MFL transaction-string format from the feeds + insights doc.
  const rawTransactions = [
    { timestamp: '1783996868', type: 'FREE_AGENT', transaction: '|15254,', franchise: '0004' }, // drop-only
    { timestamp: '1783562639', type: 'AUCTION_WON', transaction: '16752|425000|', franchise: '0015' },
    { timestamp: '1783398055', type: 'AUCTION_INIT', transaction: '16752|425000|', franchise: '0015' }, // not an acquisition
    { timestamp: '1783011112', type: 'FREE_AGENT', transaction: '15281|,', franchise: '0007' }, // add-only
    { timestamp: '1783011000', type: 'FREE_AGENT', transaction: '15281|13193,', franchise: '0007' }, // add/drop swap
    { timestamp: '1782000000', type: 'BBID_WAIVER', transaction: '14836,|5000000|13604,', franchise: '0002' },
    { timestamp: '1782000500', type: 'BBID_WAIVER', transaction: '14837,|1|,', franchise: '0002' }, // BBID add-only
    // The shapes this hand-written list was MISSING, which is why it locked
    // nothing: parseAcquisitionAdds returned [] for all four while this test
    // stayed green. `"14837,|1|,"` above is the giveaway — MFL has never
    // emitted a trailing comma after an empty drop segment; it was written by
    // hand, exactly like the one that hid the same bug in contract-eligibility.
    // The recorded corpus in tests/contract-eligibility.test.ts is the real
    // guard now; these are here so this suite cannot go green on its own again.
    { timestamp: '1782001000', type: 'BBID_WAIVER', transaction: '10313,|1250000|', franchise: '0002' }, // claim, nothing cut (281 rows)
    { timestamp: '1782001500', type: 'BBID_WAIVER', transaction: '8838|425000|3969', franchise: '0002' }, // pre-2017, no commas (452 rows)
    { timestamp: '1782002000', type: 'BBID_WAIVER', transaction: '8838|425000|0000', franchise: '0002' }, // pre-2017, nothing cut (269 rows)
    { timestamp: '1782002500', type: 'BBID_WAIVER', transaction: '7598|1525000.00|9694', franchise: '0002' }, // decimal bid (17 rows)
    { timestamp: '1781000000', type: 'TRADE', transaction: '13604,|16752,', franchise: '0001' }, // trades NEVER count
    { timestamp: '1780517920', type: 'BBID_AUTO_PROCESS_WAIVERS', transaction: '', franchise: '0000' }, // batch marker
  ] as never[];

  it('produces the same acquisition events (type/franchise/timestamp/addedPlayerIds)', () => {
    const fromCore = parseAcquisitionEvents(rawTransactions);
    const fromTs = parseTransactions(rawTransactions).map((r) => ({
      type: r.type,
      franchise: r.franchise,
      timestamp: r.timestamp,
      addedPlayerIds: r.addedPlayerIds,
    }));
    expect(fromCore).toEqual(fromTs);
    // Sanity: the drop-only, TRADE, AUCTION_INIT, and batch rows were excluded.
    expect(fromCore.map((e: { addedPlayerIds: string[] }) => e.addedPlayerIds[0])).toEqual([
      '16752',
      '15281',
      '15281',
      '14836',
      '14837',
      '10313',
      '8838',
      '8838',
      '7598',
    ]);
  });
});

describe('selectAutoCuts — .ts wrapper vs .mjs core parity', () => {
  it('returns identical results for the same input', () => {
    const input = {
      activeRoster: [
        ...Array.from({ length: 24 }, (_, i) => ({ id: String(i + 1), status: 'ROSTER' })),
        { id: '99', status: 'TAXI_SQUAD' },
      ],
      markedPlayerIds: ['5'],
      acquisitions: [
        { type: 'FREE_AGENT', timestamp: 200, addedPlayerIds: ['7'], franchise: '0001' },
        { type: 'TRADE', timestamp: 300, addedPlayerIds: ['8'], franchise: '0001' },
        { type: 'BBID_WAIVER', timestamp: 100, addedPlayerIds: ['9'], franchise: '0001' },
      ],
      franchiseId: '0001',
    };
    const fromTs = selectAutoCutsTs(input);
    const fromCore = selectAutoCutsCore(input);
    expect(fromCore).toEqual(fromTs);
    // And the shared behavior is right: marked first, then newest non-trade
    // acquisitions (7 @200 before 9 @100; 8's trade record doesn't count).
    expect(fromTs.cuts.map((c) => c.playerId)).toEqual(['5', '7']);
  });
});

describe('credential envelope — script decrypt matches autocut-storage scheme', () => {
  // Mirrors autocut-storage.ts#captureCredential exactly: v2 envelope with the
  // normalized franchise id bound as GCM AAD (item G).
  const FID = '0007';
  function normFid(id: string) {
    const s = String(id ?? '').trim();
    return /^\d+$/.test(s) ? s.padStart(4, '0') : s;
  }
  function encrypt(cookie: string, key: Buffer, franchiseId = FID) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(normFid(franchiseId), 'utf8'));
    const data = Buffer.concat([cipher.update(cookie, 'utf8'), cipher.final()]);
    return {
      v: 2,
      alg: 'aes-256-gcm',
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
      data: data.toString('base64'),
      capturedAt: '2026-08-01T00:00:00.000Z',
    };
  }

  it('direct path: a 32-byte base64 env value is used as the AES key verbatim', () => {
    const rawKey = randomBytes(32);
    const key = deriveCredentialKey(rawKey.toString('base64'));
    expect(Buffer.compare(key, rawKey)).toBe(0);
    const record = encrypt('cookie-value-abc', rawKey);
    expect(decryptCredentialRecord(record, key, FID)).toEqual({
      cookie: 'cookie-value-abc',
      capturedAt: '2026-08-01T00:00:00.000Z',
    });
  });

  it('scrypt path: any other env value is stretched with the autocut:cred:v1 salt', () => {
    const passphrase = 'not-a-32-byte-base64-value';
    const expected = scryptSync(passphrase, 'autocut:cred:v1', 32);
    const key = deriveCredentialKey(passphrase);
    expect(Buffer.compare(key, expected)).toBe(0);
    const record = encrypt('cookie-via-scrypt', expected);
    expect(decryptCredentialRecord(record, key, FID)).toEqual({
      cookie: 'cookie-via-scrypt',
      capturedAt: '2026-08-01T00:00:00.000Z',
    });
  });

  it('binds the envelope to its franchise: A\'s envelope under B\'s id fails decrypt (transplant)', () => {
    const key = deriveCredentialKey(randomBytes(32).toString('base64'));
    const recordForA = encrypt('cookie-for-A', key, '0001');
    // Correct franchise → decrypts.
    expect(decryptCredentialRecord(recordForA, key, '0001')).toEqual({
      cookie: 'cookie-for-A',
      capturedAt: '2026-08-01T00:00:00.000Z',
    });
    // Same key, different franchise AAD → GCM tag fails → treated as missing.
    expect(decryptCredentialRecord(recordForA, key, '0002')).toBeNull();
    // Normalization still matches: '1' addresses the same envelope as '0001'.
    expect(decryptCredentialRecord(recordForA, key, '1')).not.toBeNull();
  });

  it('rejects non-v2 envelopes (fail-closed) and returns null on wrong key/tamper/malformed', () => {
    const key = deriveCredentialKey(randomBytes(32).toString('base64'));
    const otherKey = randomBytes(32);
    const record = encrypt('cookie', otherKey);
    expect(decryptCredentialRecord(record, key, FID)).toBeNull(); // wrong key
    expect(decryptCredentialRecord(null, key, FID)).toBeNull();
    // v1 (legacy) and any other version are rejected fail-closed.
    expect(decryptCredentialRecord({ v: 1, alg: 'aes-256-gcm' }, key, FID)).toBeNull();
    expect(decryptCredentialRecord({ v: 3, alg: 'aes-256-gcm' }, key, FID)).toBeNull();
    expect(decryptCredentialRecord(record, null, FID)).toBeNull();
  });

  it('missing env value yields no key', () => {
    expect(deriveCredentialKey(undefined)).toBeNull();
    expect(deriveCredentialKey('')).toBeNull();
  });

  it('isCredentialFresh matches the .ts implementation', () => {
    const now = new Date('2026-08-16T00:00:00Z');
    const cases: Array<[string | null, number]> = [
      ['2026-08-01T00:00:00Z', 30],
      ['2026-07-01T00:00:00Z', 30],
      ['2026-08-20T00:00:00Z', 30], // future = corrupt
      ['garbage', 30],
      [null, 30],
      ['2026-07-17T00:00:00Z', 30], // exactly 30 days
    ];
    for (const [capturedAt, maxAge] of cases) {
      expect(isCredentialFreshMjs(capturedAt, maxAge, now)).toBe(
        isCredentialFreshTs(capturedAt, maxAge, now),
      );
    }
  });
});
