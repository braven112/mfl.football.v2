/** Reading MFL's ledger: its real response shape, and a failed read that must not look empty. */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  parseAmount,
  normalizeFranchiseId,
  normalizeAccountingExport,
} from '../src/utils/mfl-accounting';

describe('parseAmount', () => {
  it('reads currency formatting a commissioner would paste', () => {
    expect(parseAmount('$1,234.56')).toBe(1234.56);
    expect(parseAmount('-25')).toBe(-25);
    expect(parseAmount('  42.50 ')).toBe(42.5);
    expect(parseAmount(17)).toBe(17);
  });

  it('reads accounting parentheses as negative', () => {
    // "(50.00)" in a spreadsheet export is a $50 CHARGE, not a $50 credit.
    expect(parseAmount('(50.00)')).toBe(-50);
  });

  it('refuses junk rather than guessing zero', () => {
    // Returning 0 here would write a real ledger line that moves no money.
    expect(parseAmount('n/a')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('$')).toBeNull();
    expect(parseAmount(undefined)).toBeNull();
  });
});

describe('normalizeFranchiseId', () => {
  it('pads to four digits so "1" is not a different team than "0001"', () => {
    expect(normalizeFranchiseId('1')).toBe('0001');
    expect(normalizeFranchiseId('0015')).toBe('0015');
    expect(normalizeFranchiseId(' 7 ')).toBe('0007');
  });
});

describe('normalizeAccountingExport', () => {
  it('reads MFL\'s REAL export shape — a flat `entry` list of strings', () => {
    // Captured verbatim from https://api.myfantasyleague.com/2025/export
    // ?TYPE=accounting&L=19621&JSON=1 (AFL, Aug 2026). This is the shape MFL
    // actually returns, and the three shapes originally guessed from the prose
    // docs all parsed it to an EMPTY ledger — a league with 26 transactions
    // reporting none, with no error anywhere. Do not remove this test: it is
    // the only one tied to a real payload.
    const ledger = normalizeAccountingExport({
      version: '1.0',
      accounting: {
        entry: [
          {
            amount: '825',
            franchise_id: '0015',
            description: 'AFL Champion, NL Champion, NL East Champion, Premier League Champion',
            id: '59799186',
            timestamp: '1767219728',
          },
          {
            franchise_id: '0015',
            description: 'winnings sent via paypal',
            amount: '-595',
            id: '59799187',
            timestamp: '1767219800',
          },
          {
            amount: '150',
            franchise_id: '0018',
            description: 'NL West Division Championship',
            id: '59799204',
            timestamp: '1767220076',
          },
        ],
      },
    });

    expect(ledger.records).toHaveLength(3);
    // Every field arrives as a STRING, including the amount and timestamp.
    expect(ledger.balances['0015']).toBe(230);
    expect(ledger.balances['0018']).toBe(150);
    // Paying an owner out is negative; a prize is positive.
    expect(ledger.records.find((r) => r.description === 'winnings sent via paypal')?.amount).toBe(-595);
  });

  it('reads a single real entry that MFL collapsed to a bare object', () => {
    const ledger = normalizeAccountingExport({
      version: '1.0',
      accounting: {
        entry: { amount: '100', franchise_id: '0024', description: 'zelle', id: '1', timestamp: '1' },
      },
    });
    expect(ledger.balances['0024']).toBe(100);
  });

  it('reads the nested franchise/transaction shape', () => {
    const ledger = normalizeAccountingExport({
      accounting: {
        franchise: [
          {
            id: '0001',
            transaction: [
              { amount: '-100.00', description: '2026 dues', timestamp: '1700000000' },
              { amount: '300.00', description: '2025 League Champion', timestamp: '1700000100' },
            ],
          },
        ],
      },
    });
    expect(ledger.balances['0001']).toBe(200);
    expect(ledger.records).toHaveLength(2);
  });

  it('reads the flat transaction shape', () => {
    const ledger = normalizeAccountingExport({
      accounting: {
        transaction: [{ franchise_id: '2', amount: '-50', description: 'fee' }],
      },
    });
    expect(ledger.balances['0002']).toBe(-50);
  });

  it('survives MFL collapsing a one-item list to a bare object', () => {
    // The classic MFL trap: one record comes back unwrapped.
    const ledger = normalizeAccountingExport({
      accounting: {
        franchise: { id: '0003', transaction: { amount: '25', description: 'credit' } },
      },
    });
    expect(ledger.balances['0003']).toBe(25);
    expect(ledger.records).toHaveLength(1);
  });

  it('keeps a stated balance when a franchise reports no transactions', () => {
    // Summary-only payload: balances without records is a legitimate state and
    // must not read as "this franchise is square".
    const ledger = normalizeAccountingExport({
      accounting: { franchise: [{ id: '0004', balance: '-75.00' }] },
    });
    expect(ledger.balances['0004']).toBe(-75);
    expect(ledger.records).toHaveLength(0);
  });

  it('sorts newest first', () => {
    const ledger = normalizeAccountingExport({
      accounting: {
        franchise: [
          {
            id: '0001',
            transaction: [
              { amount: '1', description: 'older', timestamp: '100' },
              { amount: '2', description: 'newer', timestamp: '200' },
            ],
          },
        ],
      },
    });
    expect(ledger.records[0].description).toBe('newer');
  });
});

describe('fetchAccountingLedger', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('treats an empty 200 body as a failed read, never an empty ledger', async () => {
    vi.doMock('../src/utils/mfl-fetch', () => ({
      mflFetch: async () => new Response('', { status: 200 }),
    }));
    const { fetchAccountingLedger } = await import('../src/utils/mfl-accounting');
    const result = await fetchAccountingLedger({
      leagueId: '13522',
      year: 2026,
      mflUserCookie: 'cookie',
    });
    expect(result.ok).toBe(false);
    // The message must not claim "no records" — an empty ledger and a failed
    // read look identical to a caller, and only one of them is safe to act on.
    if (!result.ok) expect(result.error).toMatch(/not an empty ledger/i);
  });
});
