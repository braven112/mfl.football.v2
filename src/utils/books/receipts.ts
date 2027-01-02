/**
 * Payment receipts: what an email or a screenshot says arrived, and which team
 * it belongs to. Pure, like ledger.ts.
 *
 * Rules and reasoning: docs/claude/rules/accounting.md § "Matching payments".
 */
import {
  METHOD_LABELS, parseDollars, paypalFee, teamBooks,
  type BooksEntry, type BooksSettings, type PayMethod,
} from './ledger';

export interface Receipt {
  id: string;
  source: 'email' | 'screenshot';
  method: PayMethod;
  /** Who paid, as the app names them. */
  payer: string;
  cents: number;
  at: string;
  /** The sender's verified domain; only on an email. */
  domain?: string;
  note?: string;
  /** The commissioner said it isn't for this league. */
  dismissed?: boolean;
}

/** A payer the commissioner has matched before. */
export interface KnownPayer {
  franchiseId: string;
  domain?: string;
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
export const payerKey = (receipt: Pick<Receipt, 'method' | 'payer'>) => `${receipt.method}|${plain(receipt.payer)}`;

// ── Reading an email ──────────────────────────────────────────────────────

/** What the commissioner's own script sends: headers and Gmail's one-line preview, never the whole email. */
export interface InboxMessage {
  id: string;
  from: string;
  subject: string;
  snippet: string;
  at: string;
  /** Gmail's own Authentication-Results header. */
  auth: string;
}

const APP_DOMAINS: Array<[string, PayMethod]> = [
  ['venmo.com', 'venmo'], ['paypal.com', 'paypal'], ['square.com', 'cashapp'], ['squareup.com', 'cashapp'], ['cash.app', 'cashapp'],
];
const within = (domain: string, parent: string) => domain === parent || domain.endsWith(`.${parent}`);

/** The sender's domain, when Gmail checked the signature and it is really theirs. */
export function verifiedDomain(from: string, auth: string): string | null {
  const domain = from.toLowerCase().match(/@([a-z0-9.-]+\.[a-z]{2,})>?\s*$/)?.[1];
  if (!domain || !/^\s*mx\.google\.com\s*;/i.test(auth)) return null;
  const signed = [...auth.toLowerCase().matchAll(/dkim=pass[^;]*?header\.(?:i=@?|d=)([a-z0-9.-]+)/g)].map((m) => m[1]);
  return signed.some((s) => within(domain, s) || within(s, domain)) ? domain : null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decoded = (text: string) =>
  text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Math.min(Number(code), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (whole, name) => ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/[\u200b-\u200f\u2060\ufeff\u034f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const AMOUNT = String.raw`\$\s?([\d,]+(?:\.\d{2})?)`;
const SENT_YOU = new RegExp(String.raw`^(.*?)\s(?:sent|paid) you\b[^$]{0,30}${AMOUNT}`, 'i');
const FROM = new RegExp(String.raw`${AMOUNT}(?: USD)?(?: [a-z]+){0,4}? from ((?:[^(.!,|]|(?<=\b[A-Z])\.)+?)(?= \(|[.!,|]| into | to | has | was | on |$)`, 'i');

/** "Hello Pat, JANE DOE" → "Jane Doe"; null when what is left is not a name. */
function cleanName(raw: string): string | null {
  const words = raw.split(/[,!:|]\s*/).pop()!.trim().split(' ').slice(-5).join(' ');
  if (!/^[\p{L}][\p{L}\p{N} .'’-]{1,59}$/u.test(words)) return null;
  return words === words.toUpperCase() ? words.toLowerCase().replace(/(^|[ '’-])\p{L}/gu, (m) => m.toUpperCase()) : words;
}

/**
 * One email as a receipt. `unread` is a payment app saying money came in, in
 * words this doesn't know, so the commissioner hears about it. `null` is
 * anything else, including an email whose sender can't be proved.
 */
export function readReceipt(message: InboxMessage): { receipt: Receipt } | { unread: string } | null {
  const domain = verifiedDomain(message.from, message.auth);
  if (!domain || !Number.isFinite(Date.parse(message.at))) return null;
  const subject = decoded(message.subject);
  const snippet = decoded(message.snippet);
  const method = APP_DOMAINS.find(([parent]) => within(domain, parent))?.[1] ?? (/\bzelle\b/i.test(`${subject} ${snippet}`) ? 'zelle' : null);
  if (!method || /\brequest(s|ed|ing)?\b/i.test(subject)) return null;

  for (const text of [subject, snippet]) {
    const sent = text.match(SENT_YOU);
    const from = text.match(FROM);
    const [name, amount] = sent ? [sent[1], sent[2]] : from ? [from[2], from[1]] : [];
    const payer = name && cleanName(name);
    const cents = parseDollars(amount);
    if (payer && cents) {
      return { receipt: { id: `mail:${message.id}`, source: 'email', method, payer, cents, at: new Date(message.at).toISOString(), domain } };
    }
  }
  const moneyIn = /\b(?:sent|paid) you\b|\breceived\b|got money/i.test(`${subject} ${snippet}`) && /\$\s?\d/.test(`${subject} ${snippet}`);
  return moneyIn && method !== 'zelle' ? { unread: `${METHOD_LABELS[method]}: ${subject.slice(0, 120)}` } : null;
}

// ── Matching ──────────────────────────────────────────────────────────────

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** Whether a receipt is in the books, by itself or as the same payment seen the other way. */
export function isMatched(receipt: Receipt, receipts: Receipt[], entries: BooksEntry[]): boolean {
  const counted = new Set(entries.filter((e) => e.status === 'posted' && e.receiptId).map((e) => e.receiptId));
  return counted.has(receipt.id) || receipts.some((other) =>
    other.source !== receipt.source && counted.has(other.id) && payerKey(other) === payerKey(receipt) && other.cents === receipt.cents && daysApart(other.at, receipt.at) <= 2);
}

const sameFirstName = (a: string, b: string) => {
  const length = Math.min(3, a.length, b.length);
  return length > 1 && a.slice(0, length) === b.slice(0, length);
};

/** The one team whose owner has this name. Two teams, or none, is no answer. */
function teamByOwner(payer: string, owners: Record<string, string[]>): string | null {
  const words = plain(payer).split(' ');
  const hits = Object.entries(owners).filter(([, names]) => names.some((name) => {
    const owner = plain(name).split(' ');
    return owner.length > 1 && words.length > 1 && owner.at(-1) === words.at(-1) && sameFirstName(owner[0], words[0]);
  }));
  return hits.length === 1 ? hits[0][0] : null;
}

export interface MatchContext {
  /** As they count today (kept dues worked out). */
  entries: BooksEntry[];
  season: number;
  settings: Pick<BooksSettings, 'paypalFeeCents'>;
  payers: Record<string, KnownPayer>;
  /** Owner names by team. */
  owners: Record<string, string[]>;
}

export interface Match {
  franchiseId: string | null;
  /** What it takes off the team's dues: the amount, less the PayPal fee it covered. */
  cents: number;
  /** An entry already in the books that looks like this payment. */
  sameAs: BooksEntry | null;
  /** The team's own "I paid" that this receipt proves. */
  pending: BooksEntry | null;
  /** Safe to add with nobody looking. */
  sure: boolean;
}

/** What a receipt means for one team. */
export function matchTeam(receipt: Receipt, franchiseId: string | null, ctx: MatchContext): Omit<Match, 'sure'> {
  if (!franchiseId) return { franchiseId, cents: receipt.cents, sameAs: null, pending: null };
  const mine = ctx.entries.filter((e) => e.franchiseId === franchiseId);
  const claim = teamBooks(mine, franchiseId, ctx.season).pending;
  const pending = claim && receipt.cents === (claim.sentCents ?? claim.cents) ? claim : null;
  const owed = -teamBooks(mine, franchiseId, ctx.season).balance;
  const withFee = (amount: number) => receipt.method === 'paypal' && amount > 0 && receipt.cents === amount + paypalFee(amount, ctx.settings.paypalFeeCents);
  const cents = pending?.cents ?? (withFee(owed) ? owed : receipt.cents);
  const day = new Date(receipt.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const alike = mine.filter((e) =>
    e.status === 'posted' && !e.receiptId && (e.kind === 'payment' || e.kind === 'credit')
    && (e.cents === receipt.cents || withFee(e.cents)) && (!e.method || e.method === 'other' || e.method === receipt.method));
  const sameAs = alike.find((e) => e.label.includes(day)) ?? alike[0] ?? null;
  return { franchiseId, cents, sameAs, pending };
}

export function matchReceipt(receipt: Receipt, ctx: MatchContext): Match {
  const known = ctx.payers[payerKey(receipt)];
  const byOwner = known ? null : teamByOwner(receipt.payer, ctx.owners);
  const claims = ctx.entries.filter((e) => e.kind === 'payment' && e.status === 'pending' && e.method === receipt.method && (e.sentCents ?? e.cents) === receipt.cents);
  const franchiseId = known?.franchiseId ?? byOwner ?? (claims.length === 1 ? claims[0].franchiseId : null);
  const match = matchTeam(receipt, franchiseId, ctx);
  // Any bank can send a Zelle email, so a known payer also has to come by way of a known bank.
  const trusted = known && (receipt.method !== 'zelle' || known.domain === receipt.domain);
  const owes = franchiseId ? -teamBooks(ctx.entries, franchiseId, ctx.season).balance : 0;
  const claimed = franchiseId ? teamBooks(ctx.entries, franchiseId, ctx.season).pending : null;
  const sure = receipt.source === 'email' && !match.sameAs && Boolean(
    match.pending ? trusted || (byOwner && receipt.method !== 'zelle') : trusted && !claimed && owes > 0 && match.cents === owes);
  return { ...match, sure };
}

// ── Reading a screenshot ──────────────────────────────────────────────────

/** The rows read off a screenshot, checked. Numbering repeats keeps two equal payments on one day apart. */
export function screenshotReceipts(rows: unknown, today: string): Receipt[] {
  const times = new Map<string, number>();
  return (Array.isArray(rows) ? rows : []).slice(0, 60).flatMap((row: any): Receipt[] => {
    const cents = Math.round(Number(row?.amount) * 100);
    const payer = String(row?.payer ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const date = String(row?.date ?? '');
    const method = (['venmo', 'paypal', 'cashapp', 'zelle'] as const).find((m) => m === row?.app) ?? 'other';
    if (!(cents > 0 && cents <= 10_000_000) || !plain(payer) || !/^20\d\d-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date)) || date > today) return [];
    const key = `shot:${method}:${plain(payer)}:${cents}:${date}`;
    const nth = (times.get(key) ?? 0) + 1;
    times.set(key, nth);
    const note = String(row?.note ?? '').trim().slice(0, 80);
    return [{ id: `${key}:${nth}`, source: 'screenshot', method, payer, cents, at: `${date}T12:00:00.000Z`, ...(note ? { note } : {}) }];
  });
}
