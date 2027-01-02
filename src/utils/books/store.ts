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

export class BooksUnavailableError extends Error {}
export class BooksBusyError extends Error {}

const key = (slug: string, part: 'entries' | 'settings' | 'lock' | `reminded:${string}`) =>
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
  // Setups saved before the due date repeated every year held a whole date, and no keepDues.
  const { dueDate, ...saved } = decode<BooksSettings & { dueDate?: string }>(raw);
  return { ...saved, keepDues: saved.keepDues ?? true, due: saved.due ?? dueDate!.slice(5) };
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
