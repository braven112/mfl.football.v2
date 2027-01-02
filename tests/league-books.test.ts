/**
 * League books (docs/claude/rules/accounting.md § "League books"): the
 * balances, the money rules and who may open them. Storage is an in-memory
 * stand-in, so the real actions and the real lock run.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  balanceCents, booksSeasons, cleanHandle, parseDollars, parseLines, parseSettings, payOptions, reconcilePrizes, reminderDue, teamBooks, withKeptDues, withoutEarlyDues,
  type BooksEntry, type BooksSettings, type PlanLine,
} from '../src/utils/books/ledger';

const redis = vi.hoisted(() => ({ hashes: new Map<string, Record<string, unknown>>(), values: new Map<string, unknown>() }));
const pushes = vi.hoisted(() => [] as Array<{ leagueId: string; franchiseId: string; title: string }>);
const season = vi.hoisted(() => ({ data: {} as any }));
const session = vi.hoisted(() => ({ user: null as any }));

vi.mock('../src/utils/redis-client', () => ({
  getRedis: async () => ({
    get: async (k: string) => redis.values.get(k) ?? null,
    set: async (k: string, v: unknown, o?: { nx?: boolean }) => {
      if (o?.nx && redis.values.has(k)) return null;
      redis.values.set(k, v);
      return 'OK';
    },
    hgetall: async (k: string) => redis.hashes.get(k) ?? null,
    hset: async (k: string, v: Record<string, unknown>) => {
      redis.hashes.set(k, { ...redis.hashes.get(k), ...v });
      return 1;
    },
    eval: async (_s: string, [k]: string[], [token]: string[]) => {
      if (redis.values.get(k) === token) redis.values.delete(k);
      return 1;
    },
    mget: async (...keys: string[]) => keys.map((k) => redis.values.get(k) ?? null),
    del: async (k: string) => redis.values.delete(k),
    incr: async () => 1,
    expire: async () => 1,
  }),
}));
vi.mock('../src/utils/push-sender', () => ({
  sendPushToFranchise: async (leagueId: string, franchiseId: string, p: { title: string }) => {
    pushes.push({ leagueId, franchiseId, title: p.title });
    return { sent: 1, failed: 0, pruned: 0, total: 1 };
  },
}));
vi.mock('../src/utils/accounting-season-loader', () => ({ fetchPayoutSeasonData: async () => season.data }));
vi.mock('../src/utils/auth', async (actual) => ({ ...(await actual<object>()), getAuthUser: () => session.user }));

import { planMflStart, startedFrom } from '../src/utils/books/mfl-start';
import { getLeagueBySlug } from '../src/config/leagues';
import { booksClock, commissionerView, decidedPrizes, ownerView, runCommissionerAction, runOwnerAction, syncWinnings } from '../src/utils/books/service';
import { commissionerBooks, runReceiptAction } from '../src/utils/books/inbox';
import { POST as MAIL } from '../src/pages/api/books-inbox';
import { GET, POST } from '../src/pages/api/books';

const league = getLeagueBySlug('theleague')!;
const SETUP = { dues: '50', due: '02-01', reminders: true, payTo: { venmo: '@commish' }, paypalFee: '1', weeklySettle: 'credit' };
const act = (input: object) => runCommissionerAction(league, 'Commish', input);
const claim = (franchiseId: string) => runOwnerAction(league, franchiseId, 'Owner', { action: 'claim', method: 'venmo' });
const team = async (id: string) => teamBooks((await commissionerView(league)).entries, id, 2027);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-15T18:00:00Z') });
  redis.hashes.clear();
  redis.values.clear();
  pushes.length = 0;
  season.data = {};
});

afterEach(() => {
  vi.useRealTimers();
});

const entry = (over: Partial<BooksEntry>): BooksEntry => ({
  id: 'x', season: 2027, franchiseId: '0001', kind: 'dues', cents: -5000, label: '', status: 'posted', at: '', by: '', log: [], ...over,
});

describe('balances', () => {
  it('counts only posted entries, and leaves a prize that is sent out of the dues', () => {
    const entries = [
      entry({ id: 'd' }),
      entry({ id: 'w', kind: 'prize', cents: 300, settle: 'credit' }),
      entry({ id: 'p', kind: 'prize', cents: 30000, settle: 'send' }),
      entry({ id: 'o', kind: 'payout', cents: -30000, refId: 'p' }),
      entry({ id: 'pending', kind: 'payment', cents: 4700, status: 'pending' }),
      entry({ id: 'void', kind: 'charge', cents: -2500, status: 'void' }),
    ];
    expect(balanceCents(entries, '0001')).toBe(-4700);
    expect(teamBooks(entries, '0001', 2027).status).toBe('confirm');
    expect(teamBooks(entries, '0002', 2027).status).toBe('not-charged');
  });
});

describe('dues kept from a prize that is sent', () => {
  const on = { keepDues: true, duesCents: 5000 };
  const prize = (cents: number, over: Partial<BooksEntry> = {}) => entry({ id: `p${cents}`, season: 2026, kind: 'prize', cents, settle: 'send', ...over });
  const kept = (entries: BooksEntry[], settings = on) => withKeptDues(entries, settings).filter((e) => e.kind === 'prize').map((e) => e.keptCents ?? 0);

  it("keeps next season's dues, less any credit, plus anything still owed", () => {
    expect(kept([prize(30000)])).toEqual([5000]);
    expect(kept([prize(30000), entry({ id: 'c', kind: 'credit', cents: 900 })])).toEqual([4100]);
    expect(kept([prize(30000), entry({ id: 'd', season: 2026 })])).toEqual([10000]);
    expect(kept([prize(30000), entry({ id: 'c', kind: 'credit', cents: 9000 })])).toEqual([0]);
    expect(kept([prize(30000)], { ...on, keepDues: false })).toEqual([0]);
  });

  it('is the same money once next season is charged, and leaves the team square', () => {
    const charged = withKeptDues([prize(30000), entry({ id: 'n' })], on);
    expect(charged[0].keptCents).toBe(5000);
    expect(balanceCents(charged, '0001')).toBe(0);
  });

  it('takes it once across several prizes, and stops moving once one is sent', () => {
    expect(kept([prize(3000), prize(4000)])).toEqual([1000, 4000]);
    const sent = [prize(30000), entry({ id: 'o', season: 2026, kind: 'payout', cents: -25000, refId: 'p30000' }), entry({ id: 'c', kind: 'credit', cents: 9000 })];
    expect(kept(sent)).toEqual([5000]);
  });
});

describe('typed input', () => {
  it('takes dollars and refuses what is not an amount', () => {
    expect(['$50', '1,250.5', '0.10'].map((t) => parseDollars(t))).toEqual([5000, 125050, 10]);
    expect(['-5', '', 'abc', '1.234', '999999999'].map((t) => parseDollars(t))).toEqual([null, null, null, null, null]);
  });

  it('reads a handle out of a link and refuses anything that could change the link', () => {
    expect(cleanHandle('venmo', 'https://venmo.com/u/some-one?x=1')).toBe('some-one');
    expect(cleanHandle('cashapp', '$league')).toBe('league');
    expect(cleanHandle('paypal', 'me&you')).toBeNull();
  });

  it('refuses an impossible due date', () => {
    expect(parseSettings({ ...SETUP, due: '02-31' }, 2026)).toHaveProperty('error');
    expect(parseSettings({ ...SETUP, due: '13-01' }, 2026)).toHaveProperty('error');
    expect(parseSettings(SETUP, 2026)).toHaveProperty('settings');
  });

});

describe('paying', () => {
  const settings = (parseSettings({ ...SETUP, payTo: { venmo: 'commish', paypal: 'commish', cashapp: 'commish', zelle: 'c@x.com' } }, 2026) as { settings: BooksSettings }).settings;
  it('fills in the amount and note, with the PayPal fee only on PayPal', () => {
    const options = payOptions(settings, 5000, 'Team & Co 2027');
    expect(Object.fromEntries(options.map((o) => [o.method, o.cents]))).toEqual({ venmo: 5000, paypal: 5200, cashapp: 5000, zelle: 5000 });
    expect(options[0].href).toBe('https://venmo.com/commish?txn=pay&amount=50.00&note=Team%20%26%20Co%202027');
    expect(payOptions(settings, 0, '')).toEqual([]);
  });
  it('reminds on the set days and never when reminders are off', () => {
    const on = { ...settings, reminders: true };
    expect(['2027-01-18', '2027-01-31', '2027-02-01', '2027-02-08'].every((d) => reminderDue(on, '2027-02-01', d))).toBe(true);
    expect(['2027-01-01', '2027-02-02', '2027-04-01'].some((d) => reminderDue(on, '2027-02-01', d))).toBe(false);
    expect(reminderDue({ ...on, reminders: false }, '2027-02-01', '2027-02-01')).toBe(false);
  });
});

describe('winnings follow the results', () => {
  const line = (franchiseId: string, description = '2026 League Champion', amount = 300): PlanLine => ({ key: 'champion', franchiseId, amount, description });
  const run = (entries: BooksEntry[], lines: PlanLine[], complete = false) =>
    reconcilePrizes({ entries, lines, season: 2026, settleFor: () => 'send', complete, now: 'now' });
  const apply = (entries: BooksEntry[], writes: BooksEntry[]) => [...new Map([...entries, ...writes].map((e) => [e.id, e])).values()];

  it('adds a prize once, and moves it when the result is corrected', () => {
    const first = run([], [line('0001')]);
    expect(first).toHaveLength(1);
    expect(run(first, [line('0001')])).toEqual([]);
    const moved = apply(first, run(first, [line('0002')]));
    expect(moved.map((e) => [e.franchiseId, e.status])).toEqual([['0001', 'void'], ['0002', 'posted']]);
    const back = apply(moved, run(moved, [line('0001')]));
    expect(back.map((e) => [e.franchiseId, e.status])).toEqual([['0001', 'posted'], ['0002', 'void']]);
  });

  it('never brings back a prize the commissioner undid, or changes one already sent', () => {
    const [prize] = run([], [line('0001')]);
    expect(run([{ ...prize, status: 'void', voidReason: 'undo' }], [line('0001')])).toEqual([]);
    const sent = [prize, entry({ id: `payout:${prize.id}`, kind: 'payout', refId: prize.id })];
    expect(run(sent, [line('0001', '2026 League Champion', 200)])).toEqual([]);
    expect(run(sent, [line('0002')]).map((e) => e.franchiseId)).toEqual(['0002']);
  });

  it('removes nothing when the results are missing', () => {
    const first = run([], [line('0001')]);
    expect(run(first, [])).toEqual([]);
    expect(run(first, [], true).map((e) => e.status)).toEqual(['void']);
  });

  it('waits for a week to be over, and for the last bracket week', () => {
    const weeks = [1, 2].map((week) => ({ week, scores: { '0001': 100 + week, '0002': 90 } }));
    const bracket = (week: string) => ({ playoffBracket: { playoffRound: { week, playoffGame: { home: { franchise_id: '0001', points: '9' }, away: { franchise_id: '0002', points: '3' } } } } });
    const data = { weeklyScores: weeks, bracketMeta: [{ id: '1', name: 'The League Championship', startWeek: '15' }], brackets: { 1: bracket('17') } } as any;
    const keys = (at: string) => decidedPrizes(league, 2026, data, new Date(at)).lines.map((l) => l.description);
    expect(keys('2026-09-16T00:00:00Z')).toEqual([]);
    expect(keys('2026-09-18T00:00:00Z')).toEqual(['2026 Weekly High Score - Week 1']);
    expect(keys('2027-01-04T00:00:00Z')).not.toContain('2026 League Champion');
    expect(keys('2027-01-09T00:00:00Z')).toContain('2026 League Champion');
  });
});

describe('starting from the MFL books', () => {
  // The AFL's own 2025 and 2026 books, trimmed to the shapes that matter.
  const record = (franchiseId: string, amount: number, description: string, id: string) => ({ franchiseId, amount, description, id, timestamp: 1_783_047_000 });
  const plan = (held: BooksEntry[] = []) =>
    planMflStart({
      held, teams: ['0001', '0003', '0007', '0015', '0024'], season: 2026, duesCents: 10000, siteAddsWeekly: true, by: 'Commish', now: '2027-01-01T18:00:00.000Z',
      before: [
        record('0001', 150, 'Division', '1'), record('0007', 250, 'Champion', '2'), record('0007', 31.03, 'carry over from 2024', '3'),
        record('0015', 825, 'Champion', '4'), record('0015', -80, 'Tip', '5'), record('0015', -50, 'Transfer', '6'), record('0015', -595, 'winnings sent via paypal', '7'),
        record('0024', 100, 'zelle June 25 2026', '8'),
      ],
      during: [
        record('0007', 100, 'Venmo 7/15/2026', '9'), record('0024', 100, 'zelle June 25 2026', '10'),
        record('0003', 3, 'Credit for week 1 high score of 144.81', '11'),
      ],
    });

  it('carries over what is left after dues, and counts a payment in both years once', () => {
    const { rows, twice } = plan();
    expect(Object.fromEntries(rows.map((r) => [r.franchiseId, r.balance]))).toEqual({ '0001': 5000, '0003': -10000, '0007': 28103, '0015': 0, '0024': 0 });
    expect(twice.map((t) => t.franchiseId)).toEqual(['0024']);
  });

  it('writes entries that add up to the same balances, and nothing on a second run', () => {
    const { rows, entries } = plan();
    for (const row of rows) expect(balanceCents(entries, row.franchiseId)).toBe(row.balance);
    expect(entries.find((e) => e.id === 'mfl:2026:9')).toMatchObject({ kind: 'payment', method: 'venmo' });
    expect(plan(entries).entries).toEqual([]);
    expect(startedFrom(entries)).toBe(2025);
  });
});

describe('which season the books are on', () => {
  const afl = getLeagueBySlug('afl-fantasy')!;
  const at = (day: string) => booksClock(afl, new Date(`${day}T20:00:00Z`));

  it('opens on the league year, and sooner only when the next season is charged', () => {
    const dues = [entry({ season: 2026 })];
    expect(booksSeasons(dues, 2027, 2026)).toEqual({ seasons: [2026, 2027], season: 2026 });
    expect(booksSeasons([...dues, entry({ id: 'n', season: 2027 })], 2027, 2026).season).toBe(2027);
    expect(booksSeasons(dues, 2027, 2027)).toEqual({ seasons: [2026, 2027], season: 2027 });
  });

  it('keeps the AFL on its season until the next one starts, with no due date gone by', async () => {
    const view = await commissionerView(afl);
    expect(view).toMatchObject({ season: 2026, seasons: [2026], dueDate: null, nextOpens: '2027-06-01' });
    expect(at('2027-05-31').latest).toBe(2026);
  });

  it('holds dues charged too early until their season starts', async () => {
    const early = [entry({ season: 2026 }), entry({ id: 'n', season: 2027 })];
    expect(balanceCents(withoutEarlyDues(early, 2026), '0001')).toBe(-5000);
    expect(booksSeasons(early, 2026, 2026)).toEqual({ seasons: [2026], season: 2026 });
    expect(balanceCents(withoutEarlyDues(early, 2027), '0001')).toBe(-10000);
  });

  it("opens TheLeague's next dues in January, and repeats the due date every year", () => {
    const clock = (day: string) => booksClock(league, new Date(`${day}T20:00:00Z`));
    expect(clock('2026-12-31').latest).toBe(2026);
    const settings = { due: '02-01' } as BooksSettings;
    expect(clock('2027-01-15').dueDate(settings)).toBe('2027-02-01');
    expect(clock('2027-02-02').upcoming(settings)).toBeNull();
    expect(at('2027-01-15').dueDate({ due: '04-01' } as BooksSettings)).toBe('2026-06-01');
  });

  it('files an entry under the season on screen, and refuses one the books do not have', async () => {
    await act({ action: 'save-settings', settings: SETUP });
    await act({ action: 'charge-dues', season: 2027 });
    await expect(act({ action: 'record-payment', season: 2020, franchiseId: '0004', amount: '50', method: 'paypal' })).rejects.toThrow(/not in these books/);
    await act({ action: 'record-payment', franchiseId: '0004', amount: '50', method: 'paypal' });
    expect((await commissionerView(league)).entries.find((e) => e.kind === 'payment')!.season).toBe(2027);
  });
});

describe('adding several at once', () => {
  it('starts nothing when a pasted line is wrong', async () => {
    await act({ action: 'save-settings', settings: SETUP });
    await expect(act({ action: 'start-from-mfl', lines: 'Nobody, Venmo, 5' })).rejects.toThrow(/No team/);
    expect((await commissionerView(league)).entries).toEqual([]);
  });

  const teams = [{ id: '0001', name: 'The Show' }, { id: '0002', name: 'Suh girls, one cup' }, { id: '0003', name: 'The Showdown' }];
  it('matches the team even with a comma in its name, and says what is wrong', () => {
    const lines = parseLines("the showdown, PayPal, $100, Jul 4, late\n\nSuh girls one cup, Cash, 50\nThe Show, charge, 150, Winnings sent\nThe Show, Credit, 5\nThe Show, Venmo\nNobody, Venmo, 5\nThe Show, Check, 5", teams);
    expect(lines.slice(0, 3)).toMatchObject([
      { franchiseId: '0003', kind: 'payment', method: 'paypal', cents: 10000, label: 'Payment, Jul 4, late' },
      { franchiseId: '0002', kind: 'payment', method: 'other', cents: 5000, label: 'Payment' },
      { franchiseId: '0001', kind: 'charge', cents: 15000, label: 'Winnings sent' },
    ]);
    expect(lines.slice(3).every((line) => line.error)).toBe(true);
  });

  it('adds a list once, keeps two payments apart by their notes, and adds nothing when a line is wrong', async () => {
    await act({ action: 'save-settings', settings: SETUP });
    const list = 'Cowboy Up, Venmo, 50, Feb 1\nCowboy Up, Venmo, 50, Jul 10\nFire Ready Aim, Charge, 20, Fee';
    await expect(act({ action: 'add-lines', season: 2027, lines: `${list}\nNobody, Venmo, 5` })).rejects.toThrow(/No team/);
    expect((await team('0014')).balance).toBe(0);
    expect(await act({ action: 'add-lines', season: 2027, lines: list })).toBe('Added 3.');
    expect(await act({ action: 'add-lines', season: 2027, lines: list })).toBe('Added 0. 3 were added before.');
    expect([(await team('0014')).balance, (await team('0007')).balance]).toEqual([10000, -2000]);
  });
});

describe('a season of dues', () => {
  beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-15T18:00:00Z') }); await act({ action: 'save-settings', settings: SETUP }); });

  it('charges each team once, and a waived team stays waived', async () => {
    await act({ action: 'charge-dues', season: 2027 });
    await act({ action: 'charge-dues', season: 2027 });
    expect((await team('0001')).balance).toBe(-5000);
    await act({ action: 'undo-entry', id: 'dues:2027:0002' });
    await act({ action: 'undo-dues' });
    await act({ action: 'save-settings', settings: { ...SETUP, dues: '60' } });
    await act({ action: 'charge-dues', season: 2027 });
    expect((await team('0001')).balance).toBe(-6000);
    expect((await team('0002')).balance).toBe(0);
  });

  it('does not call a team paid for a season it was never charged', async () => {
    await act({ action: 'add-entry', kind: 'charge', franchiseId: '0004', amount: '50', label: 'Old dues' });
    await act({ action: 'record-payment', franchiseId: '0004', amount: '50', method: 'paypal' });
    expect(await team('0004')).toMatchObject({ balance: 0, status: 'not-charged' });
  });

  it('runs pay, confirm and undo, and tells each side', async () => {
    await act({ action: 'charge-dues', season: 2027 });
    await claim('0003');
    await expect(claim('0003')).rejects.toThrow(/already said/);
    expect(pushes.map((p) => p.franchiseId)).toEqual(league.adminFranchiseIds);
    const waiting = await team('0003');
    expect([waiting.status, waiting.balance]).toEqual(['confirm', -5000]);
    await act({ action: 'confirm-payment', id: waiting.pending!.id });
    expect((await team('0003')).status).toBe('paid');
    expect(pushes.at(-1)).toMatchObject({ franchiseId: '0003', title: 'Payment confirmed' });
    await act({ action: 'undo-entry', id: waiting.pending!.id });
    expect((await team('0003')).status).toBe('owes');
    await act({ action: 'restore-entry', id: waiting.pending!.id });
    expect((await team('0003')).status).toBe('paid');
  });

  it('records one payment when an owner taps twice', async () => {
    await act({ action: 'charge-dues', season: 2027 });
    const results = await Promise.allSettled([claim('0004'), claim('0004')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('shows an owner only their own entries', async () => {
    await act({ action: 'charge-dues', season: 2027 });
    const view = await ownerView(league, '0005');
    expect(new Set(view.entries.map((e) => e.franchiseId))).toEqual(new Set(['0005']));
    expect(view.pay[0].href).toContain('venmo.com/commish');
  });

  it('marks a prize sent without touching dues, and blocks undoing the prize under it', async () => {
    const settings = (await commissionerView(league)).settings!;
    season.data = {
      weeklyScores: [{ week: 1, scores: { '0006': 120 } }], bracketMeta: [{ id: '1', name: 'The League Championship', startWeek: '15' }],
      brackets: { 1: { playoffBracket: { playoffRound: { week: '17', playoffGame: { home: { franchise_id: '0006', points: '9' }, away: { franchise_id: '0007', points: '3' } } } } } },
    };
    const entries = await syncWinnings(league, { ...settings, prizesFrom: 2026 }, new Date('2027-01-12T00:00:00Z'));
    expect(balanceCents(entries, '0006')).toBe(300);
    const prize = entries.find((e) => e.label === '2026 League Champion')!;
    // Week 1's $3 is already toward the $50, so $47 more stays.
    await expect(act({ action: 'mark-sent', id: prize.id, cents: prize.cents })).rejects.toThrow(/changed/);
    await act({ action: 'mark-sent', id: prize.id, cents: prize.cents - 4700 });
    expect((await team('0006')).balance).toBe(5000);
    await expect(act({ action: 'undo-entry', id: prize.id })).rejects.toThrow(/marked sent/);

    const answer = (franchiseId: string, action: 'prize-received' | 'prize-missing') => runOwnerAction(league, franchiseId, 'Owner', { action, id: prize.id });
    const state = async () => (await ownerView(league, '0006')).prizes[0];
    expect(pushes.at(-1)).toMatchObject({ franchiseId: '0006', title: 'Your prize was sent' });
    await expect(answer('0007', 'prize-received')).rejects.toThrow(/not marked sent/);
    await answer('0006', 'prize-missing');
    expect(pushes.at(-1)!.title).toMatch(/missing a prize/);
    expect((await state()).missingAt).toBeTruthy();
    await answer('0006', 'prize-received');
    expect(await state()).toMatchObject({ sent: true, receivedAt: expect.any(String), missingAt: undefined });
    await act({ action: 'undo-entry', id: `payout:${prize.id}` });
    await act({ action: 'mark-sent', id: prize.id, cents: prize.cents - 4700 });
    expect((await state()).receivedAt).toBeUndefined();

    await act({ action: 'undo-entry', id: `payout:${prize.id}` });
    await act({ action: 'undo-entry', id: prize.id });
  });
});

describe('open books', () => {
  it('shows every team and dollar, and never how or with what note a payment came', async () => {
    await act({ action: 'save-settings', settings: SETUP });
    await act({ action: 'charge-dues', season: 2027 });
    await act({ action: 'add-lines', season: 2027, lines: 'Cowboy Up, Venmo, 50, from my private account' });
    const open = async () => (await ownerView(league, '0005')).open!.seasons[0];
    const books = await open();
    expect(books).toMatchObject({ season: 2027, duesCents: 80000, poolCents: 71200, paidCents: 5000, owedCents: 75000 });
    expect(books.teams).toHaveLength(16);
    expect(books.entries).toEqual([expect.objectContaining({ franchiseId: '0014', label: 'Payment', cents: 5000 })]);
    expect(JSON.stringify(books)).not.toMatch(/private|venmo/);
    await act({ action: 'save-settings', settings: { ...SETUP, openBooks: 'totals' } });
    expect(await open()).toMatchObject({ owedCents: 75000, teams: [], entries: [] });
  });
});

describe('payments that match themselves', () => {
  const receive = (key: string, messages: object[], slug = 'theleague') => {
    const url = new URL(`https://www.theleague.us/api/books-inbox?league=${slug}`);
    return MAIL({ url, request: new Request(url, { method: 'POST', body: JSON.stringify({ key, messages }) }) } as any) as Promise<Response>;
  };
  const venmo = (id: string, amount = '50.00') => ({
    id, from: 'Venmo <venmo@venmo.com>', subject: `Pat Example paid you $${amount}`, snippet: '', at: '2027-01-15T17:00:00Z', auth: 'mx.google.com; dkim=pass header.i=@venmo.com',
  });
  const tap = (input: object, target = league) => runReceiptAction(target, 'Commish', input, 'https://www.theleague.us');
  const connect = async (target = league) => (await tap({ action: 'connect-gmail' }, target))!.script!.code.match(/KEY = "(\w+)"/)![1];
  const waiting = async (target = league) => (await commissionerBooks(target)).matching.rows.map((r) => r.receipt.id);

  beforeEach(async () => {
    await act({ action: 'save-settings', settings: SETUP });
    await act({ action: 'charge-dues', season: 2027 });
  });

  it('asks the first time, then adds the next one alone, once', async () => {
    const key = await connect();
    expect((await receive('wrong'.repeat(10), [venmo('a')])).status).toBe(401);
    expect(await (await receive(key, [venmo('a')])).json()).toEqual({ ok: true, fresh: 1, booked: 0 });
    expect(await waiting()).toEqual(['mail:a']);
    await tap({ action: 'match-receipt', id: 'mail:a', franchiseId: '0004' });
    await expect(tap({ action: 'match-receipt', id: 'mail:a', franchiseId: '0005' })).rejects.toThrow(/already in the books/);
    expect([(await team('0004')).status, await waiting()]).toEqual(['paid', []]);

    await act({ action: 'add-entry', kind: 'charge', franchiseId: '0004', amount: '20', label: 'Fee' });
    for (const _ of [1, 2]) await receive(key, [venmo('a'), venmo('b', '20.00')]);
    expect((await team('0004')).balance).toBe(0);
    await connect();
    expect((await receive(key, [])).status).toBe(401);
  });

  it('puts a payment back on the list when it is undone, and keeps the undone entry', async () => {
    await receive(await connect(), [venmo('a')]);
    await tap({ action: 'match-receipt', id: 'mail:a', franchiseId: '0004' });
    await act({ action: 'undo-entry', id: 'receipt:mail:a#1' });
    expect(await waiting()).toEqual(['mail:a']);
    await tap({ action: 'match-receipt', id: 'mail:a', franchiseId: '0005' });
    expect([(await team('0004')).status, (await team('0005')).status]).toEqual(['owes', 'paid']);
    await expect(act({ action: 'restore-entry', id: 'receipt:mail:a#1' })).rejects.toThrow(/another entry/);
  });

  it('links a payment that was typed in already, instead of adding it twice', async () => {
    await act({ action: 'record-payment', franchiseId: '0004', amount: '50', method: 'venmo' });
    const typed = (await commissionerView(league)).entries.find((e) => e.kind === 'payment')!;
    await receive(await connect(), [venmo('a')]);
    await tap({ action: 'match-receipt', id: 'mail:a', franchiseId: '0004', entryId: typed.id });
    expect([(await team('0004')).balance, await waiting()]).toEqual([0, []]);
  });

  it('counts a payment in one league only, when one commissioner runs two', async () => {
    const afl = getLeagueBySlug('afl-fantasy')!;
    await runCommissionerAction(afl, 'Commish', { action: 'save-settings', settings: { ...SETUP, due: '06-01' } });
    await receive(await connect(), [venmo('a')]);
    await receive(await connect(afl), [venmo('a')], 'afl-fantasy');
    expect(await waiting(afl)).toEqual(['mail:a']);
    await tap({ action: 'match-receipt', id: 'mail:a', franchiseId: '0004' });
    expect(await waiting(afl)).toEqual([]);
    await expect(tap({ action: 'match-receipt', id: 'mail:a', franchiseId: '0001' }, afl)).rejects.toThrow(/other league/);
  });
});

describe('who may open the books', () => {
  const user = (over: object) => ({ id: 'u', name: 'Someone', franchiseId: '0009', leagueId: league.id, role: 'owner', ...over });
  const call = (method: string, query: string, body?: object) => {
    const url = new URL(`https://www.theleague.us/api/books?${query}`);
    const request = new Request(url, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    return (method === 'GET' ? GET : POST)({ request, url } as any) as Promise<Response>;
  };

  it.each([
    ['signed out', null, 401],
    ['an owner', user({}), 403],
    ["another league's commissioner", user({ role: 'commissioner', franchiseId: '0001', leagueId: getLeagueBySlug('afl-fantasy')!.id }), 403],
    ['this league\'s commissioner', user({ role: 'commissioner' }), 200],
  ])('%s', async (_who, who, status) => {
    session.user = who;
    expect((await call('GET', 'league=theleague')).status).toBe(status);
    expect((await call('POST', 'league=theleague', { action: 'save-settings', settings: SETUP })).status).toBe(status);
  });

  it("an owner's claim lands on the team in the session, whatever the body says", async () => {
    session.user = user({ role: 'commissioner' });
    await call('POST', 'league=theleague', { action: 'save-settings', settings: SETUP });
    await call('POST', 'league=theleague', { action: 'charge-dues', season: 2027 });
    session.user = user({});
    expect((await call('POST', 'league=theleague', { action: 'claim', method: 'venmo', franchiseId: '0001' })).status).toBe(200);
    expect((await team('0009')).status).toBe('confirm');
    expect((await team('0001')).status).toBe('owes');
  });
});
