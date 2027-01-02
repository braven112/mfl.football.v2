/**
 * Reading payment receipts and matching them to teams
 * (docs/claude/rules/accounting.md § "Matching payments"). Names are made up.
 */
import { describe, expect, it } from 'vitest';
import type { BooksEntry } from '../src/utils/books/ledger';
import { isMatched, matchReceipt, readReceipt, screenshotReceipts, verifiedDomain, type MatchContext, type Receipt } from '../src/utils/books/receipts';

const auth = (domain: string) => `mx.google.com; dkim=pass header.i=@${domain} header.s=x header.b=abc; spf=pass smtp.mailfrom=x@${domain}`;
const mail = (from: string, subject: string, snippet = '', over = {}) =>
  readReceipt({ id: 'm1', from, subject, snippet, at: '2027-01-15T18:00:00Z', auth: auth(from.match(/@([^>]+)/)![1]), ...over });
const got = (read: ReturnType<typeof mail>) => read && 'receipt' in read && [read.receipt.method, read.receipt.payer, read.receipt.cents];

describe('reading a payment email', () => {
  it.each([
    ['Venmo <venmo@venmo.com>', 'Pat Example paid you $50.00', '', ['venmo', 'Pat Example', 5000]],
    ['PayPal <service@paypal.com>', "You've got money", 'Hello Casey, Pat Q. Example sent you $52.00 USD', ['paypal', 'Pat Q. Example', 5200]],
    ['PayPal <service@paypal.com>', 'You received $1,052.00 USD from Pat Example', '', ['paypal', 'Pat Example', 105200]],
    ['Cash App <cash@square.com>', 'Pat Example sent you $50 for dues', '', ['cashapp', 'Pat Example', 5000]],
    ['Bank <donotreply@bank.example>', 'We deposited your payment', 'Dear Casey, We have successfully deposited the $100.00 payment from PAT O&#39;EXAMPLE (confirmation number 1) into your account. Thank you for using Zelle.', ['zelle', "Pat O'Example", 10000]],
  ])('%s: %s', (from, subject, snippet, want) => {
    expect(got(mail(from, subject, snippet))).toEqual(want);
  });

  it('leaves out money going the other way, requests, and anything it cannot prove', () => {
    expect(mail('v <venmo@venmo.com>', 'You paid Pat Example $50.00')).toBeNull();
    expect(mail('v <venmo@venmo.com>', 'Pat Example requests $50.00')).toBeNull();
    expect(mail('v <venmo@venmo.com>', 'Pat Example paid you $50.00', '', { auth: auth('evil.example') })).toBeNull();
    expect(mail('v <venmo@venmo.com>', 'Pat Example paid you $50.00', '', { auth: 'evil.example; dkim=pass header.i=@venmo.com' })).toBeNull();
    expect(mail('x <x@notvenmo.com>', 'Pat Example paid you $50.00')).toBeNull();
    expect(verifiedDomain('"venmo@venmo.com" <x@evil.example>', auth('evil.example'))).toBe('evil.example');
  });

  it('says so when a payment app reports money in words it does not know', () => {
    expect(mail('PayPal <service@paypal.com>', 'Money received: $50.00')).toEqual({ unread: 'PayPal: Money received: $50.00' });
  });
});

const entry = (over: Partial<BooksEntry>): BooksEntry => ({
  id: 'd', season: 2027, franchiseId: '0001', kind: 'dues', cents: -5000, label: '', status: 'posted', at: '', by: '', log: [], ...over,
});
const receipt = (over: Partial<Receipt> = {}): Receipt => ({
  id: 'mail:1', source: 'email', method: 'venmo', payer: 'Nat Example', cents: 5000, at: '2027-01-15T18:00:00.000Z', domain: 'venmo.com', ...over,
});
const ctx = (over: Partial<MatchContext> = {}): MatchContext => ({
  entries: [entry({}), entry({ id: 'd2', franchiseId: '0002' })], season: 2027, settings: { paypalFeeCents: 100 }, payers: {},
  owners: { '0001': ['Nathan Example'], '0002': ['Robin Example'] }, ...over,
});
const known = { 'venmo|nat example': { franchiseId: '0001', domain: 'venmo.com' } };

describe('matching a receipt', () => {
  it('suggests by owner name, but adds nothing alone until the payer was matched once', () => {
    expect(matchReceipt(receipt(), ctx())).toMatchObject({ franchiseId: '0001', sure: false });
    expect(matchReceipt(receipt({ payer: 'Lee Example' }), ctx())).toMatchObject({ franchiseId: null, sure: false });
    expect(matchReceipt(receipt(), ctx({ payers: known }))).toMatchObject({ franchiseId: '0001', cents: 5000, sure: true });
  });

  it('waits when the amount is off, nothing is owed, or it came from a screenshot', () => {
    expect(matchReceipt(receipt({ cents: 4000 }), ctx({ payers: known })).sure).toBe(false);
    expect(matchReceipt(receipt(), ctx({ payers: known, entries: [] })).sure).toBe(false);
    expect(matchReceipt(receipt({ source: 'screenshot' }), ctx({ payers: known })).sure).toBe(false);
  });

  it('takes the PayPal fee off, and confirms the claim it proves', () => {
    const paypal = receipt({ method: 'paypal', cents: 5200, domain: 'paypal.com' });
    expect(matchReceipt(paypal, ctx())).toMatchObject({ cents: 5000, sure: false });
    const claim = entry({ id: 'c', kind: 'payment', cents: 5000, sentCents: 5200, method: 'paypal', status: 'pending' });
    expect(matchReceipt(paypal, ctx({ entries: [entry({}), claim] }))).toMatchObject({ pending: { id: 'c' }, cents: 5000, sure: true });
  });

  it('trusts a Zelle email only from the bank it came from before', () => {
    const zelle = receipt({ method: 'zelle', domain: 'bank.example' });
    const payers = (domain: string) => ({ 'zelle|nat example': { franchiseId: '0001', domain } });
    expect(matchReceipt(zelle, ctx({ payers: payers('bank.example') })).sure).toBe(true);
    expect(matchReceipt(zelle, ctx({ payers: payers('other.example') })).sure).toBe(false);
  });

  it('points at a payment that is already in the books, and never adds it again alone', () => {
    const typed = entry({ id: 't', kind: 'payment', cents: 5000, method: 'venmo', label: 'Payment, Jan 15' });
    expect(matchReceipt(receipt(), ctx({ payers: known, entries: [entry({}), entry({ id: 'old', season: 2026 }), typed] }))).toMatchObject({ sameAs: { id: 't' }, sure: false });
  });

  it('counts one payment once when it is seen in an email and a screenshot', () => {
    const shot = receipt({ id: 'shot:1', source: 'screenshot', at: '2027-01-15T12:00:00.000Z' });
    const booked = [entry({ id: 'p', kind: 'payment', cents: 5000, receiptId: 'mail:1' })];
    expect(isMatched(shot, [shot, receipt()], booked)).toBe(true);
    expect(isMatched({ ...shot, at: '2027-02-15T12:00:00.000Z' }, [shot, receipt()], booked)).toBe(false);
    expect(isMatched(shot, [shot, receipt()], [{ ...booked[0], status: 'void' }])).toBe(false);
  });
});

describe('reading a screenshot', () => {
  it('keeps good rows, tells two equal payments apart, and gives the same ids next time', () => {
    const rows = [
      { app: 'venmo', payer: 'Pat Example', amount: 50, date: '2027-01-02', note: 'dues' },
      { app: 'venmo', payer: 'Pat Example', amount: 50, date: '2027-01-02', note: '' },
      { app: 'venmo', payer: 'Pat Example', amount: -50, date: '2027-01-02' },
      { app: 'venmo', payer: 'Pat Example', amount: 50, date: '2027-12-02' },
      { app: 'venmo', payer: '', amount: 50, date: '2027-01-02' },
    ];
    const read = screenshotReceipts(rows, '2027-01-15');
    expect(read.map((r) => [r.cents, r.note])).toEqual([[5000, 'dues'], [5000, undefined]]);
    expect(new Set(read.map((r) => r.id)).size).toBe(2);
    expect(screenshotReceipts(rows, '2027-01-15')).toEqual(read);
    expect(screenshotReceipts('nonsense', '2027-01-15')).toEqual([]);
  });
});
