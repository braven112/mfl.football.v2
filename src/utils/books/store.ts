/**
 * League books in Redis: one hash of entries and one settings record a league,
 * keyed by slug because both leagues have a franchise 0001.
 *
 * Previews share production's database, so anything but production keeps its
 * own books: trying the page out on a preview must never charge a real team.
 *
 * Reads throw when storage is missing. An unreadable ledger shown as an empty
 * one would say every team is square.
 */
import { getRedis, type RedisClient } from '../redis-client';
import { isProductionDeploy } from '../deploy-environment';
import type { BooksEntry, BooksSettings } from './ledger';
import type { KnownPayer, Receipt } from './receipts';

export class BooksUnavailableError extends Error {}
export class BooksBusyError extends Error {}

const key = (slug: string, part: 'entries' | 'settings' | 'lock' | 'receipts' | 'payers' | 'inbox' | `reminded:${string}`) =>
  `${isProductionDeploy() ? '' : 'preview:'}books:${slug}:${part}`;

async function storage(): Promise<RedisClient> {
  const redis = await getRedis();
  if (!redis) throw new BooksUnavailableError('The books could not be opened. Try again in a minute.');
  return redis;
}

const decode = <T,>(raw: unknown): T => (typeof raw === 'string' ? JSON.parse(raw) : raw) as T;

export async function readEntries(slug: string): Promise<BooksEntry[]> {
  const all = await (await storage()).hgetall<unknown>(key(slug, 'entries'));
  return Object.values(all ?? {}).map((raw) => decode<BooksEntry>(raw));
}

export async function readSettings(slug: string): Promise<BooksSettings | null> {
  const raw = await (await storage()).get<unknown>(key(slug, 'settings'));
  if (!raw) return null;
  // Setups saved before the due date repeated every year held a whole date, and no keepDues or openBooks.
  const { dueDate, ...saved } = decode<BooksSettings & { dueDate?: string }>(raw);
  return { ...saved, keepDues: saved.keepDues ?? true, openBooks: saved.openBooks ?? 'names', due: saved.due ?? dueDate!.slice(5) };
}

export async function writeSettings(slug: string, settings: BooksSettings): Promise<void> {
  await (await storage()).set(key(slug, 'settings'), JSON.stringify(settings));
}

/**
 * Read the entries, decide, and write, with nobody else writing in between.
 * `decide` returns the entries to save; a throw saves nothing.
 */
export async function updateEntries(
  slug: string,
  decide: (entries: BooksEntry[]) => BooksEntry[] | Promise<BooksEntry[]>,
): Promise<BooksEntry[]> {
  const redis = await storage();
  const lock = key(slug, 'lock');
  const token = crypto.randomUUID();
  let held = false;
  for (let tries = 0; tries < 20 && !held; tries += 1) {
    held = Boolean(await redis.set(lock, token, { nx: true, ex: 15 }));
    if (!held) await new Promise((resolve) => setTimeout(resolve, 150));
  }
  if (!held) throw new BooksBusyError('The books are being updated. Try again in a few seconds.');
  try {
    const entries = await readEntries(slug);
    const writes = await decide(entries);
    if (writes.length) {
      await redis.hset(key(slug, 'entries'), Object.fromEntries(writes.map((e) => [e.id, JSON.stringify(e)])));
    }
    const merged = new Map(entries.map((e) => [e.id, e]));
    for (const e of writes) merged.set(e.id, e);
    return [...merged.values()];
  } finally {
    await redis
      .eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0", [lock], [token])
      .catch(() => undefined);
  }
}

/** True for the first caller to claim a day's automatic reminder. */
export async function claimReminderDay(slug: string, day: string): Promise<boolean> {
  const claimed = await (await storage()).set(key(slug, `reminded:${day}`), 1, { nx: true, ex: 40 * 86_400 });
  return Boolean(claimed);
}

// ── Receipts ──────────────────────────────────────────────────────────────

export interface Inbox {
  /** SHA-256 of the key in the commissioner's script; the key itself is never kept. */
  keyHash: string;
  connectedAt: string;
  lastSeen?: string;
  /** Payment emails in words the reader doesn't know, by message id. */
  unread?: Record<string, string>;
}

export async function readReceipts(slug: string): Promise<{ receipts: Receipt[]; payers: Record<string, KnownPayer>; inbox: Inbox | null }> {
  const redis = await storage();
  const [receipts, payers, inbox] = await Promise.all([
    redis.hgetall<unknown>(key(slug, 'receipts')), redis.hgetall<unknown>(key(slug, 'payers')), redis.get<unknown>(key(slug, 'inbox')),
  ]);
  return {
    receipts: Object.values(receipts ?? {}).map((raw) => decode<Receipt>(raw)),
    payers: Object.fromEntries(Object.entries(payers ?? {}).map(([name, raw]) => [name, decode<KnownPayer>(raw)])),
    inbox: inbox ? decode<Inbox>(inbox) : null,
  };
}

export async function writeReceipts(slug: string, receipts: Receipt[]): Promise<void> {
  if (receipts.length) await (await storage()).hset(key(slug, 'receipts'), Object.fromEntries(receipts.map((r) => [r.id, JSON.stringify(r)])));
}

export async function rememberPayers(slug: string, payers: Record<string, KnownPayer>): Promise<void> {
  if (Object.keys(payers).length) await (await storage()).hset(key(slug, 'payers'), Object.fromEntries(Object.entries(payers).map(([name, p]) => [name, JSON.stringify(p)])));
}

export async function writeInbox(slug: string, inbox: Inbox | null): Promise<void> {
  const redis = await storage();
  await (inbox ? redis.set(key(slug, 'inbox'), JSON.stringify(inbox)) : redis.del(key(slug, 'inbox')));
}

/**
 * One payment counts in one league. A commissioner of two reads the same
 * inbox for both, so the first league to book a receipt owns it.
 */
const claimKey = (receiptId: string) => `${isProductionDeploy() ? '' : 'preview:'}books:claimed:${receiptId}`;

export async function claimReceipt(slug: string, receiptId: string): Promise<boolean> {
  const redis = await storage();
  return Boolean(await redis.set(claimKey(receiptId), slug, { nx: true })) || (await redis.get<string>(claimKey(receiptId))) === slug;
}

export async function releaseReceipt(slug: string, receiptId: string): Promise<void> {
  const redis = await storage();
  if ((await redis.get<string>(claimKey(receiptId))) === slug) await redis.del(claimKey(receiptId));
}

/** The receipts among these that another league already booked. */
export async function claimedElsewhere(slug: string, receiptIds: string[]): Promise<Set<string>> {
  if (!receiptIds.length) return new Set();
  const owners = await (await storage()).mget<string>(...receiptIds.map(claimKey));
  return new Set(receiptIds.filter((_, i) => owners[i] && owners[i] !== slug));
}
