/**
 * Buck in the group chat — what was caught, and what Brandon decided.
 *
 * Every chat message the detector flags becomes a ROW here, whatever happens
 * next: a draft waiting for approval, a near miss the detector was not sure
 * about, a lookup Buck could not settle, a data gap handed to a build
 * session. The silent trial exists to TUNE the lane (Brandon, 2026-12-12:
 * "my goal with the silent launch is to tune the system"), so the misses and
 * his reasons for skipping are as much the point as the posts.
 *
 * Redis, never git: rows hold real chat text and GroupMe display names, and
 * the repo is public. Rows expire after ROW_TTL_SEC.
 *
 * Keys:
 *   buck-chat:row:<id>              one row (JSON), 30 days
 *   buck-chat:rows                  zset of row ids by createdAt (all leagues)
 *   buck-chat:<nav>:last_id         GroupMe watermark — never expires
 *   buck-chat:<nav>:drafts:<day>    Buck lookups today (cost ceiling)
 *   buck-chat:<nav>:posts:<day>     posts to the chat today (Brandon: 3)
 *   buck-chat:gaps:<day>            build sessions started today, all leagues
 *   buck-chat:gap:<fingerprint>     a gap already filed (90 days)
 */
import { getRedis, type RedisClient } from '../redis-client';

export const ROW_TTL_SEC = 30 * 24 * 60 * 60;
const GAP_TTL_SEC = 90 * 24 * 60 * 60;
const DAY_TTL_SEC = 36 * 60 * 60;
const MAX_ROWS = 500;

export type BuckChatStatus =
  /** Buck answered; waiting on Brandon. */
  | 'pending'
  /** Approved and posted to the chat (or auto-posted once the lane is live). */
  | 'posted'
  /** Brandon said no, with a reason. */
  | 'skipped'
  /** Approved, but the post did not go out (cap, bot id, GroupMe error). */
  | 'failed'
  /** Detector flagged it below the confidence bar: no lookup was spent. */
  | 'near-miss'
  /** Buck ran, but the judge could not call it answered. */
  | 'unclear'
  /** Buck lacked the data; a build session may have been started. */
  | 'data-gap';

/** Why Brandon skipped a draft — the tuning signal. */
export const SKIP_REASONS = {
  'not-history': 'Not a history question',
  'wrong-answer': 'Buck got it wrong',
  'misread': 'Misread what they meant',
  'not-worth-it': 'True, but not worth posting',
  'too-late': 'Chat has moved on',
} as const;
export type SkipReason = keyof typeof SKIP_REASONS;

export interface BuckChatRow {
  id: string;
  /** Registry nav slug ('theleague' | 'afl'). */
  league: string;
  /** GroupMe message id, for the threaded reply. */
  messageId: string;
  /** GroupMe display name and text, as sent. Private: Redis only. */
  author: string;
  chatText: string;
  /** When the chat message was sent (ms). */
  sentAt: number;
  kind: 'question' | 'claim';
  question: string;
  confidence: number;
  status: BuckChatStatus;
  /** Buck's answer, word for word, and its saved answer page. */
  answer?: string;
  answerUrl?: string | null;
  claimHolds?: boolean | null;
  /** The exact text the chat would see. */
  post?: string;
  missing?: string;
  issueUrl?: string | null;
  skipReason?: SkipReason;
  note?: string;
  error?: string;
  createdAt: number;
  decidedAt?: number;
}

const rowKey = (id: string) => `buck-chat:row:${id}`;
const ROWS = 'buck-chat:rows';

export const watermarkKey = (league: string) => `buck-chat:${league}:last_id`;
export const draftsTodayKey = (league: string, day: string) => `buck-chat:${league}:drafts:${day}`;
export const postsTodayKey = (league: string, day: string) => `buck-chat:${league}:posts:${day}`;
export const gapsTodayKey = (day: string) => `buck-chat:gaps:${day}`;
export const gapKey = (fingerprint: string) => `buck-chat:gap:${fingerprint}`;

/** Pacific calendar day, YYYY-MM-DD — every daily budget here counts in PT. */
export function ptDayKey(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(at);
}

/** One row per chat message: the GroupMe id is unique, so a re-run cannot double-file it. */
export function rowIdFor(league: string, messageId: string): string {
  return `${league}-${messageId}`;
}

function parse(raw: unknown): BuckChatRow | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as BuckChatRow;
  try {
    return JSON.parse(String(raw)) as BuckChatRow;
  } catch {
    return null;
  }
}

export async function saveRow(row: BuckChatRow, redis?: RedisClient | null): Promise<void> {
  const r = redis ?? (await getRedis());
  if (!r) throw new Error('Redis not available');
  await r.set(rowKey(row.id), JSON.stringify(row), { ex: ROW_TTL_SEC });
  await r.zadd(ROWS, { score: row.createdAt, member: row.id });
  const count = await r.zcard(ROWS);
  if (count > MAX_ROWS) await r.zremrangebyrank(ROWS, 0, count - MAX_ROWS - 1);
}

export async function getRow(id: string, redis?: RedisClient | null): Promise<BuckChatRow | null> {
  const r = redis ?? (await getRedis());
  if (!r) return null;
  return parse(await r.get(rowKey(id)));
}

export async function rowExists(id: string, redis: RedisClient): Promise<boolean> {
  return (await redis.get(rowKey(id))) != null;
}

/** Newest first. Rows whose JSON has expired drop out silently. */
export async function listRows(limit = 100, redis?: RedisClient | null): Promise<BuckChatRow[]> {
  const r = redis ?? (await getRedis());
  if (!r) return [];
  const ids = await r.zrange<string>(ROWS, 0, limit - 1, { rev: true });
  if (!ids.length) return [];
  const raws = await r.mget<unknown>(...ids.map((id) => rowKey(String(id))));
  return raws.map(parse).filter((x): x is BuckChatRow => Boolean(x));
}

/**
 * Take one unit of a daily budget. Returns false (and takes nothing) when the
 * budget is spent. INCR first, so two runs racing for the last unit cannot
 * both win; an overflowing INCR is harmless (the count only reads as "spent").
 */
export async function takeDaily(redis: RedisClient, key: string, max: number): Promise<boolean> {
  const n = await redis.incr(key);
  if (n === 1) await redis.expire(key, DAY_TTL_SEC);
  return n <= max;
}

/** Give back a unit taken for something that then did not happen (a failed post). */
export async function giveBackDaily(redis: RedisClient, key: string): Promise<void> {
  await redis.decr(key).catch(() => {});
}

export async function readCount(redis: RedisClient, key: string): Promise<number> {
  return Number((await redis.get(key)) ?? 0) || 0;
}

/** Claim a data gap once: false when the same gap was already filed. */
export async function claimGap(redis: RedisClient, fingerprint: string): Promise<boolean> {
  const res = await redis.set(gapKey(fingerprint), Date.now(), { ex: GAP_TTL_SEC, nx: true });
  return res != null && res !== 0 && res !== false;
}

/** Tally of decided rows, for the tuning summary on /live/buck-chat. */
export function tally(rows: BuckChatRow[]): {
  byStatus: Record<string, number>;
  bySkipReason: Record<string, number>;
} {
  const byStatus: Record<string, number> = {};
  const bySkipReason: Record<string, number> = {};
  for (const row of rows) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    if (row.status === 'skipped' && row.skipReason) {
      bySkipReason[row.skipReason] = (bySkipReason[row.skipReason] ?? 0) + 1;
    }
  }
  return { byStatus, bySkipReason };
}
