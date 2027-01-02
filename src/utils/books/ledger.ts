/**
 * League books: the pure half. Balances, statuses, pay links and the prize
 * reconciliation, with no storage, clock or network.
 *
 * Rules and reasoning: docs/claude/rules/accounting.md § "League books".
 */

export type EntryKind = 'dues' | 'charge' | 'credit' | 'prize' | 'payment' | 'payout';
export type EntryStatus = 'posted' | 'pending' | 'void';
export type PayMethod = 'venmo' | 'paypal' | 'cashapp' | 'zelle' | 'other';
/** What happens to a prize: sent to the winner, or taken off what they owe. */
export type Settle = 'send' | 'credit';

export interface BooksEntry {
  id: string;
  season: number;
  franchiseId: string;
  kind: EntryKind;
  /** Cents. Positive is in the team's favor, like MFL's own ledger. */
  cents: number;
  label: string;
  status: EntryStatus;
  at: string;
  by: string;
  method?: PayMethod;
  /** What the owner was asked to send, when it differs (the PayPal fee). */
  sentCents?: number;
  settle?: Settle;
  /** Of a prize that is sent, what stays to cover dues. Worked out by `withKeptDues`, never stored. */
  keptCents?: number;
  /** A payout names the prize it settles. */
  refId?: string;
  /** On a payout: when the winner said it arrived, or that it hadn't. */
  receivedAt?: string;
  missingAt?: string;
  /** The email or screenshot row (receipts.ts) that proves this payment. */
  receiptId?: string;
  voidReason?: 'undo' | 'batch' | 'results' | 'rejected';
  log: Array<{ at: string; by: string; action: string }>;
}

export interface PayTo {
  venmo?: string;
  paypal?: string;
  cashapp?: string;
  zelle?: string;
}

export interface BooksSettings {
  duesCents: number;
  /** MM-DD, the same day every season. */
  due: string;
  reminders: boolean;
  payTo: PayTo;
  /** Added per full $25 when an owner pays with PayPal. */
  paypalFeeCents: number;
  weeklySettle: Settle;
  /** Keep what a winner owes, and next season's dues, out of a prize that is sent. */
  keepDues: boolean;
  /** What every owner sees on the open books: each team by name, or the totals alone. */
  openBooks: 'names' | 'totals';
  /** First season whose winnings the site adds. */
  prizesFrom: number;
}

export const METHOD_LABELS: Record<PayMethod, string> = {
  venmo: 'Venmo',
  paypal: 'PayPal',
  cashapp: 'Cash App',
  zelle: 'Zelle',
  other: 'Cash or other',
};
export const PAY_METHODS = Object.keys(METHOD_LABELS) as PayMethod[];

/**
 * The seasons the books can show, and the one they open on. `latest` is the
 * newest season that has opened; they move on to it once the league's own year
 * turns, or as soon as its dues are charged, whichever is first.
 */
export function booksSeasons(entries: BooksEntry[], latest: number, leagueYear: number): { seasons: number[]; season: number } {
  const charged = entries.filter((e) => e.kind === 'dues' && e.status === 'posted' && e.season <= latest).map((e) => e.season);
  const season = Math.max(leagueYear, ...charged);
  return { seasons: [...new Set([...charged, season, latest])].sort((a, b) => a - b), season };
}

/** Dues charged for a season that has not opened do not count until it does. */
export const withoutEarlyDues = (entries: BooksEntry[], latest: number): BooksEntry[] =>
  entries.filter((e) => e.kind !== 'dues' || e.season <= latest);

/** "$50" or "$1.50"; the sign is the caller's to word. */
export function money(cents: number): string {
  const abs = Math.abs(cents);
  return `$${(abs / 100).toLocaleString('en-US', {
    minimumFractionDigits: abs % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

/** Dollars typed by a person, in cents; null when it is not a usable amount. */
export function parseDollars(raw: unknown, max = 100_000): number | null {
  const text = String(raw ?? '').replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const cents = Math.round(Number(text) * 100);
  return cents <= max * 100 ? cents : null;
}

/**
 * What an entry does to the dues balance. A prize that is sent, and its payout,
 * settle each other outside it, except for the part kept for dues.
 */
function balanceEffect(entry: BooksEntry): number {
  if (entry.status !== 'posted') return 0;
  if (entry.kind === 'prize' && entry.settle === 'send') return entry.keptCents ?? 0;
  return entry.kind === 'payout' && entry.refId ? 0 : entry.cents;
}

export function balanceCents(entries: BooksEntry[], franchiseId: string): number {
  return entries.reduce((sum, e) => (e.franchiseId === franchiseId ? sum + balanceEffect(e) : sum), 0);
}

/**
 * Each sent prize with the part that stays: what the team owes, plus next
 * season's dues when those are not charged yet. It follows the books until the
 * prize is marked sent; from then on it is whatever was not sent.
 */
export function withKeptDues(entries: BooksEntry[], settings: Pick<BooksSettings, 'keepDues' | 'duesCents'>): BooksEntry[] {
  const payouts = new Map(entries.filter((e) => e.kind === 'payout' && e.status === 'posted').map((e) => [e.refId, e]));
  const kept = new Map<string, number>();
  const prizes = entries.filter((e) => e.kind === 'prize' && e.settle === 'send' && e.status === 'posted');
  for (const prize of prizes) {
    const payout = payouts.get(prize.id);
    if (payout) kept.set(prize.id, prize.cents + payout.cents);
  }
  const standing = () => entries.map((e) => (kept.has(e.id) ? { ...e, keptCents: kept.get(e.id) } : e));
  if (!settings.keepDues) return standing();
  const waiting = prizes.filter((e) => !kept.has(e.id)).sort((a, b) => a.season - b.season || b.cents - a.cents || a.id.localeCompare(b.id));
  for (const prize of waiting) {
    const { franchiseId } = prize;
    const charged = teamBooks(entries, franchiseId, prize.season + 1).charged;
    const short = (charged ? 0 : settings.duesCents) - balanceCents(standing(), franchiseId);
    kept.set(prize.id, Math.min(prize.cents, Math.max(0, short)));
  }
  return standing();
}

export type TeamStatus = 'confirm' | 'owes' | 'paid' | 'not-charged';

export interface TeamBooks {
  franchiseId: string;
  balance: number;
  status: TeamStatus;
  /** This season's dues are on the books, or were waived for this team. */
  charged: boolean;
  pending: BooksEntry | null;
  /** This season's confirmed payment, newest first. */
  lastPayment: BooksEntry | null;
}

const newestFirst = (a: BooksEntry, b: BooksEntry) => b.at.localeCompare(a.at);

export function teamBooks(entries: BooksEntry[], franchiseId: string, season: number): TeamBooks {
  const mine = entries.filter((e) => e.franchiseId === franchiseId);
  const balance = balanceCents(mine, franchiseId);
  const pending = mine.find((e) => e.kind === 'payment' && e.status === 'pending') ?? null;
  const lastPayment =
    mine.filter((e) => e.kind === 'payment' && e.status === 'posted' && e.season === season).sort(newestFirst)[0] ?? null;
  const charged = mine.some((e) => e.kind === 'dues' && e.season === season && e.voidReason !== 'batch');
  const status: TeamStatus = pending ? 'confirm' : balance < 0 ? 'owes' : charged ? 'paid' : 'not-charged';
  return { franchiseId, balance, status, charged, pending, lastPayment };
}

export const payoutIdFor = (prizeId: string) => `payout:${prizeId}`;

export interface PrizeToSend {
  prize: BooksEntry;
  /** What goes to the winner, after anything kept for dues. */
  sendCents: number;
  sent: boolean;
  receivedAt?: string;
  missingAt?: string;
}

export function prizesToSend(entries: BooksEntry[], season: number): PrizeToSend[] {
  const payouts = new Map(entries.filter((e) => e.kind === 'payout' && e.status === 'posted').map((e) => [e.refId, e]));
  return entries
    .filter((e) => e.kind === 'prize' && e.settle === 'send' && e.status === 'posted' && e.season === season)
    .sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label))
    .map((prize) => ({ prize, sendCents: prize.cents - (prize.keptCents ?? 0), sent: payouts.has(prize.id), receivedAt: payouts.get(prize.id)?.receivedAt, missingAt: payouts.get(prize.id)?.missingAt }));
}

// ── Open books ────────────────────────────────────────────────────────────

export interface OpenSeason {
  season: number;
  /** Dues charged, and the prize pool the league's rules set. */
  duesCents: number;
  poolCents: number;
  /** Dues and payments in, and what is still owed today. */
  paidCents: number;
  owedCents: number;
  prizes: Array<{ franchiseId: string; label: string; cents: number; keptCents: number; sendCents: number; state: 'kept' | 'waiting' | 'sent' | 'received' }>;
  weekly: { count: number; cents: number };
  /** Empty when the league shows totals only. */
  teams: Array<{ franchiseId: string; status: TeamStatus; balance: number }>;
  entries: Array<{ franchiseId: string; label: string; cents: number; at: string }>;
}

const PUBLIC_KINDS = new Set<EntryKind>(['payment', 'charge', 'credit']);

/**
 * One season as every owner may see it. A payment shows who and how much, and
 * never the note or app it came with. That rules out its id, which can hold both.
 */
export function openSeason(
  counted: BooksEntry[],
  season: number,
  options: { teams: string[]; poolCents: number; current: boolean; names: boolean },
): OpenSeason {
  const posted = counted.filter((e) => e.status === 'posted');
  const during = posted.filter((e) => e.season === season);
  const upTo = options.current ? counted : counted.filter((e) => e.season <= season);
  const teams = options.teams.map((id) => teamBooks(upTo, id, season));
  const sum = (entries: BooksEntry[]) => entries.reduce((total, e) => total + e.cents, 0);
  const weekly = during.filter((e) => e.kind === 'prize' && e.settle === 'credit');
  return {
    season,
    duesCents: -sum(during.filter((e) => e.kind === 'dues')),
    poolCents: options.poolCents,
    paidCents: sum(during.filter((e) => e.kind === 'payment')),
    owedCents: teams.reduce((total, t) => total + Math.max(0, -t.balance), 0),
    prizes: prizesToSend(posted, season).map(({ prize, sendCents, sent, receivedAt }) => ({
      franchiseId: prize.franchiseId, label: prize.label.replace(/^\d{4} /, ''), cents: prize.cents, keptCents: prize.keptCents ?? 0, sendCents,
      state: receivedAt ? 'received' : sent ? 'sent' : sendCents ? 'waiting' : 'kept',
    })),
    weekly: { count: weekly.length, cents: sum(weekly) },
    teams: options.names ? teams.map(({ franchiseId, status, balance }) => ({ franchiseId, status, balance })) : [],
    entries: options.names
      ? during.filter((e) => PUBLIC_KINDS.has(e.kind)).sort(newestFirst).map(({ franchiseId, kind, label, cents, at }) => ({ franchiseId, label: kind === 'payment' ? 'Payment' : label, cents, at }))
      : [],
  };
}

// ── Paying ────────────────────────────────────────────────────────────────

const HANDLE: Record<'venmo' | 'paypal' | 'cashapp', RegExp> = {
  venmo: /^[A-Za-z0-9_-]{2,40}$/,
  paypal: /^[A-Za-z0-9]{1,20}$/,
  cashapp: /^[A-Za-z][A-Za-z0-9]{0,19}$/,
};

/** A handle as typed ("@me", "$me", a profile link) → the bare handle, or null. */
export function cleanHandle(app: keyof typeof HANDLE, raw: unknown): string | null {
  const text = String(raw ?? '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^(www\.|account\.)?(venmo\.com\/(u\/)?|paypal\.me\/|paypal\.com\/paypalme\/|cash\.app\/)/i, '')
    .replace(/[/?#].*$/, '')
    .replace(/^[@$]/, '');
  return HANDLE[app].test(text) ? text : null;
}

export interface PayOption {
  method: PayMethod;
  /** What to send, the PayPal fee included. */
  cents: number;
  /** Opens the app; absent where there is no link (Zelle). */
  href?: string;
  /** Where to send it, as the owner sees it. */
  to: string;
}

export const paypalFee = (owed: number, feeCents: number) => Math.floor(owed / 2500) * feeCents;

export function payOptions(settings: BooksSettings, owed: number, note: string): PayOption[] {
  if (owed <= 0) return [];
  const { venmo, paypal, cashapp, zelle } = settings.payTo;
  const dollars = (cents: number) => (cents / 100).toFixed(2);
  const options: PayOption[] = [];
  if (venmo) {
    const query = new URLSearchParams({ txn: 'pay', amount: dollars(owed), note }).toString().replace(/\+/g, '%20');
    options.push({ method: 'venmo', cents: owed, to: `@${venmo}`, href: `https://venmo.com/${venmo}?${query}` });
  }
  if (paypal) {
    const cents = owed + paypalFee(owed, settings.paypalFeeCents);
    options.push({ method: 'paypal', cents, to: `paypal.me/${paypal}`, href: `https://paypal.me/${paypal}/${dollars(cents)}USD` });
  }
  if (cashapp) {
    options.push({ method: 'cashapp', cents: owed, to: `$${cashapp}`, href: `https://cash.app/$${cashapp}/${dollars(owed)}` });
  }
  if (zelle) options.push({ method: 'zelle', cents: owed, to: zelle });
  return options;
}

// ── Several at once ───────────────────────────────────────────────────────

export interface TypedLine {
  text: string;
  franchiseId?: string;
  kind?: 'payment' | 'charge' | 'credit';
  method?: PayMethod;
  cents?: number;
  label?: string;
  error?: string;
}

const METHOD_NAMES: Record<string, PayMethod> = { venmo: 'venmo', paypal: 'paypal', cashapp: 'cashapp', zelle: 'zelle', cash: 'other', other: 'other' };
const bare = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** What follows the team's name on a line, or null when it starts with another name. */
function afterName(line: string, name: string): string | null {
  const wanted = bare(name);
  if (!wanted) return null;
  let seen = '';
  for (let i = 0; i < line.length; i += 1) {
    seen += bare(line[i]);
    if (!wanted.startsWith(seen)) return null;
    if (seen === wanted) return /^[^\p{L}\p{N},\t]*[,\t]/u.test(line.slice(i + 1)) ? line.slice(i + 1).replace(/^[^,\t]*[,\t]/, '') : null;
  }
  return null;
}

/** "Team, Venmo, $50, note" per line, with Charge or Credit in place of the app. A name may hold a comma. */
export function parseLines(raw: unknown, teams: Array<{ id: string; name: string }>): TypedLine[] {
  return String(raw ?? '').split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 200).map((text): TypedLine => {
    const team = teams.find((t) => afterName(text, t.name) !== null);
    if (!team) return { text, error: 'No team by that name' };
    const [how = '', amount = '', ...rest] = afterName(text, team.name)!.split(/[,\t]/).map((part) => part.trim());
    const word = bare(how);
    const method = METHOD_NAMES[word];
    const kind = method ? 'payment' : word === 'charge' || word === 'credit' ? word : undefined;
    const cents = parseDollars(amount);
    const note = rest.join(', ').slice(0, 80);
    const line = { text, franchiseId: team.id };
    if (!kind) return { ...line, error: 'Say how it was paid, or Charge or Credit' };
    if (!cents) return { ...line, error: 'The amount is missing' };
    if (kind !== 'payment' && !note) return { ...line, error: 'Say what it is for' };
    return { ...line, kind, method, cents, label: kind === 'payment' ? ['Payment', note].filter(Boolean).join(', ') : note };
  });
}

// ── Setup ─────────────────────────────────────────────────────────────────

const isIsoDate = (text: string) =>
  /^20\d\d-\d\d-\d\d$/.test(text) && new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);

/** The setup form, checked. `error` is written for the commissioner. */
export function parseSettings(input: any, prizesFrom: number): { settings: BooksSettings } | { error: string } {
  const duesCents = parseDollars(input?.dues);
  if (!duesCents) return { error: 'Enter the dues per team, like 50.' };
  const due = String(input?.due ?? '');
  let validDate = false;
  try {
    validDate = isIsoDate(`2027-${due}`);
  } catch {
    /* an impossible date */
  }
  if (!validDate) return { error: 'Pick the date dues are due.' };

  const payTo: PayTo = {};
  for (const app of ['venmo', 'paypal', 'cashapp'] as const) {
    const raw = String(input?.payTo?.[app] ?? '').trim();
    if (!raw) continue;
    const handle = cleanHandle(app, raw);
    if (!handle) return { error: `That ${METHOD_LABELS[app]} name doesn't look right. Use just the username.` };
    payTo[app] = handle;
  }
  const zelle = String(input?.payTo?.zelle ?? '').trim().slice(0, 80);
  if (zelle) payTo.zelle = zelle;

  const fee = String(input?.paypalFee ?? '').trim();
  const paypalFeeCents = fee ? parseDollars(fee, 25) : 0;
  if (paypalFeeCents === null) return { error: 'Enter the PayPal fee in dollars, or leave it empty.' };

  return {
    settings: {
      duesCents,
      due,
      reminders: input?.reminders === true,
      payTo,
      paypalFeeCents,
      weeklySettle: input?.weeklySettle === 'send' ? 'send' : 'credit',
      keepDues: input?.keepDues !== false,
      openBooks: input?.openBooks === 'totals' ? 'totals' : 'names',
      prizesFrom,
    },
  };
}

// ── Reminders ─────────────────────────────────────────────────────────────

/** Days before the due date, then weekly for four weeks after it. */
const REMIND_ON = new Set([14, 7, 1, 0, -7, -14, -21, -28]);

export function reminderDue(settings: BooksSettings, dueDate: string, today: string): boolean {
  const days = Math.round((Date.parse(dueDate) - Date.parse(today)) / 86_400_000);
  return settings.reminders && REMIND_ON.has(days);
}

// ── Winnings ──────────────────────────────────────────────────────────────

/** One line of the payout planner (accounting-payouts.mjs). */
export interface PlanLine {
  key: string;
  franchiseId: string;
  amount: number;
  description: string;
}

const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const prizeIdFor = (line: Pick<PlanLine, 'description' | 'franchiseId'>) =>
  `prize:${slug(line.description)}:${line.franchiseId}`;

/**
 * What the books need so a season's winnings match its results.
 *
 * Returns only the entries to write. A prize the commissioner undid stays
 * undone, and a prize already sent is never changed. `complete` says the plan
 * covers every prize, which is the only time a prize missing from it is proof
 * that nobody holds it; until then only a rival holder of the same prize is.
 */
export function reconcilePrizes(options: {
  entries: BooksEntry[];
  lines: PlanLine[];
  season: number;
  settleFor: (key: string) => Settle;
  complete: boolean;
  now: string;
}): BooksEntry[] {
  const { entries, lines, season, settleFor, complete, now } = options;
  const byId = new Map(entries.map((e) => [e.id, e]));
  const sent = new Set(entries.filter((e) => e.kind === 'payout' && e.status === 'posted').map((e) => e.refId));
  const planned = new Set(lines.map(prizeIdFor));
  const decided = new Set(lines.map((l) => l.description));
  const by = 'League rules';
  const writes: BooksEntry[] = [];

  for (const line of lines) {
    const id = prizeIdFor(line);
    const cents = Math.round(line.amount * 100);
    const held = byId.get(id);
    if (!held) {
      writes.push({
        id, season, franchiseId: line.franchiseId, kind: 'prize', cents, label: line.description,
        status: 'posted', at: now, by, settle: settleFor(line.key), log: [{ at: now, by, action: 'Added' }],
      });
    } else if (held.status === 'void' && held.voidReason === 'results') {
      const { voidReason: _dropped, ...rest } = held;
      writes.push({ ...rest, cents, status: 'posted', log: [...held.log, { at: now, by, action: 'Results corrected' }] });
    } else if (held.status === 'posted' && held.cents !== cents && !sent.has(id)) {
      writes.push({ ...held, cents, log: [...held.log, { at: now, by, action: `Corrected from ${money(held.cents)}` }] });
    }
  }

  for (const entry of entries) {
    if (entry.kind !== 'prize' || entry.season !== season || entry.status !== 'posted') continue;
    if (planned.has(entry.id) || sent.has(entry.id)) continue;
    if (!complete && !decided.has(entry.label)) continue;
    writes.push({ ...entry, status: 'void', voidReason: 'results', log: [...entry.log, { at: now, by, action: 'Results corrected' }] });
  }
  return writes;
}
