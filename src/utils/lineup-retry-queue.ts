/**
 * Lineups MFL could not take right now, held and re-sent when MFL is back.
 *
 * Brandon (2026-12-22): when MFL stalls, an owner must still be able to hit
 * Submit, be told plainly that it has NOT gone through yet, and be able to
 * either try again themselves or leave it with us. This is the "leave it with
 * us" half. A submit that fails for an MFL reason (timeout, unreachable,
 * unexpected reply) is queued; `/api/cron/lineup-retry` re-sends it every
 * couple of minutes until MFL answers. MFL's answer ends the entry either
 * way, and a push tells the owner which.
 *
 * Only a TRANSIENT failure is queued. A refusal (an IR violation, a locked
 * player) can never succeed on a retry, so it goes straight back to the
 * owner as it always has.
 *
 * The owner's MFL cookie is a credential: sealed with AES-256-GCM under the
 * same key as the app's push credentials (push-credentials.ts), never logged,
 * and deleted with the entry. The entry lapses after a day, so a lineup MFL
 * never came back for is not sent days later over one the owner set since.
 *
 *   lineup:retry:{leagueId}:{franchiseId} → QueuedLineup (TTL QUEUE_TTL_SECONDS)
 *   lineup:retry:index                    → set of "{leagueId}:{franchiseId}"
 */

import { getRedis } from './redis-client';
import { encryptionKey, seal, unseal } from './push-credentials';
import { submitLineupToMfl, type SubmitLineupInput, type SubmitLineupResult } from './lineup-write';
import { sendPushToFranchise, type PushPayload } from './push-sender';
import { leaguePushBadge, leaguePushIcon } from './push-notify-trade';
import { extractLineupStarters, findWeekResultsEntry } from './lineup-sources';
import { buildMflExportUrl } from './mfl-url';
import { getLeagueById } from '../config/leagues';

/** A day: past that, MFL's lineup may well have been set some other way. */
export const QUEUE_TTL_SECONDS = 24 * 60 * 60;
/** Minimum gap between two sends of the same entry. */
export const RETRY_SPACING_MS = 2 * 60 * 1000;

const INDEX_KEY = 'lineup:retry:index';
export const queueKey = (leagueId: string, franchiseId: string) => `lineup:retry:${leagueId}:${franchiseId}`;

export interface QueuedLineup {
  v: 1;
  leagueId: string;
  franchiseId: string;
  year: number;
  week: number;
  starters: string[];
  mflHost: string;
  irEligibleStatuses?: string[];
  queuedAt: string;
  lastTriedAt: string;
  attempts: number;
  /**
   * What MFL held when the owner submitted, when known: the page's own read,
   * else the first one the retry manages. A different lineup on MFL later
   * means the owner set it there since, and theirs wins.
   */
  baseStarters?: string[];
  /** The owner's MFL cookie, sealed. Never leaves the server. */
  cookie: { v: 1; iv: string; tag: string; ct: string };
}

/** What a page may know about a queued lineup — never the credential. */
export interface QueuedLineupView {
  week: number;
  starters: string[];
  queuedAt: string;
}

/**
 * Is this failure MFL being unavailable, rather than MFL saying no? Only
 * those are worth re-sending. A staging deployment refusing to write
 * (`blocked`) is not an outage either.
 */
export function isTransientSubmitFailure(result: SubmitLineupResult): boolean {
  if (result.ok) return false;
  if (result.blocked) return false;
  if (result.status === 422) return false;
  return result.status >= 500;
}

/** Hold a lineup to be re-sent. Returns false when nothing could be stored. */
export async function queueLineup(input: SubmitLineupInput & { franchiseId: string; baseStarters?: string[] }, now: Date = new Date()): Promise<boolean> {
  try {
    const key = encryptionKey();
    if (!key) return false;
    const redis = await getRedis();
    if (!redis) return false;
    const entry: QueuedLineup = {
      v: 1,
      leagueId: input.leagueId,
      franchiseId: input.franchiseId,
      year: input.year,
      week: input.week,
      starters: [...input.starters],
      mflHost: input.mflHost,
      irEligibleStatuses: input.irEligibleStatuses ? [...input.irEligibleStatuses] : undefined,
      queuedAt: now.toISOString(),
      lastTriedAt: now.toISOString(),
      attempts: 1,
      baseStarters: input.baseStarters,
      cookie: seal(input.ownerCookie, key),
    };
    await redis.set(queueKey(input.leagueId, input.franchiseId), entry, { ex: QUEUE_TTL_SECONDS });
    await redis.sadd(INDEX_KEY, `${input.leagueId}:${input.franchiseId}`);
    return true;
  } catch {
    console.error('[lineup-retry] queue failed');
    return false;
  }
}

/** Drop a held lineup: a newer one went through, or MFL answered. */
export async function cancelQueuedLineup(leagueId: string, franchiseId: string): Promise<void> {
  try {
    const redis = await getRedis();
    if (!redis) return;
    await redis.del(queueKey(leagueId, franchiseId));
    await redis.srem(INDEX_KEY, `${leagueId}:${franchiseId}`);
  } catch {
    /* a stale entry is re-sent at worst once more, then cleared */
  }
}

/** The held lineup for a page, without the credential. Never throws. */
export async function readQueuedLineup(leagueId: string, franchiseId: string): Promise<QueuedLineupView | null> {
  try {
    const redis = await getRedis();
    if (!redis) return null;
    const entry = await redis.get<QueuedLineup>(queueKey(leagueId, franchiseId));
    if (!entry || entry.v !== 1) return null;
    return { week: entry.week, starters: entry.starters, queuedAt: entry.queuedAt };
  } catch {
    return null;
  }
}

/** The starters MFL holds now: [] for none, null when we could not find out. */
async function readMflStarters(entry: QueuedLineup): Promise<string[] | null> {
  try {
    const url = buildMflExportUrl({ type: 'weeklyResults', leagueId: entry.leagueId, year: entry.year, params: { W: entry.week } });
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const week = findWeekResultsEntry(await res.json(), entry.week, { allowUnlabeled: true });
    if (!week) return null;
    return extractLineupStarters(week, entry.franchiseId).map((p) => p.id);
  } catch {
    return null;
  }
}

const sameStarters = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * Did the owner save a different lineup on MFL after hitting Submit here?
 * Only on evidence: a known base, a readable current lineup, and a real
 * change. MFL holding the held lineup already is not a conflict, and an empty
 * or unreadable answer never blocks a send — a missed lineup is the worse miss.
 */
export function changedOnMflSince(
  base: readonly string[] | undefined,
  current: readonly string[] | null,
  held: readonly string[],
): boolean {
  if (!base || !current || current.length === 0) return false;
  return !sameStarters(current, base) && !sameStarters(current, held);
}

/** How an entry ends or continues. */
export type RetryOutcome = 'sent' | 'refused' | 'still-down' | 'superseded';

export function retryOutcome(result: SubmitLineupResult): RetryOutcome {
  if (result.ok) return 'sent';
  return isTransientSubmitFailure(result) ? 'still-down' : 'refused';
}

export function retryPushPayload(
  outcome: Exclude<RetryOutcome, 'still-down'>,
  entry: Pick<QueuedLineup, 'leagueId' | 'week'>,
  error?: string,
): PushPayload {
  const league = getLeagueById(entry.leagueId);
  const navSlug = league?.navSlug ?? '';
  const base = {
    url: `/lineup?week=${entry.week}`,
    tag: `lineup-retry-w${entry.week}`,
    icon: leaguePushIcon(navSlug),
    badge: leaguePushBadge(navSlug),
  };
  if (outcome === 'superseded') {
    return {
      title: `We kept your newer Week ${entry.week} lineup`,
      body: 'You changed your lineup on MFL after submitting here, so we did not send the older one. Tap to double-check it.',
      ...base,
    };
  }
  return outcome === 'sent'
    ? {
        title: `Your Week ${entry.week} lineup is set`,
        body: 'MFL is back, and the lineup you submitted while it was down has now gone through. Tap to double-check it.',
        ...base,
      }
    : {
        title: `Your Week ${entry.week} lineup was not set`,
        body: `MFL came back but turned the lineup down${error ? `: ${error}` : '.'} Tap to set it again.`,
        ...base,
      };
}

/** One pass over every held lineup. Called by the cron every minute. */
export async function processQueuedLineups(now: Date = new Date()): Promise<{ sent: number; refused: number; superseded: number; waiting: number; dropped: number }> {
  const tally = { sent: 0, refused: 0, superseded: 0, waiting: 0, dropped: 0 };
  const redis = await getRedis();
  if (!redis) return tally;
  const key = encryptionKey();
  const members = ((await redis.smembers(INDEX_KEY)) ?? []) as string[];
  for (const member of members) {
    const [leagueId, franchiseId] = member.split(':');
    const entry = await redis.get<QueuedLineup>(queueKey(leagueId, franchiseId)).catch(() => null);
    const cookie = entry && key ? unseal(entry.cookie, key) : null;
    if (!entry || entry.v !== 1 || !cookie) {
      // Lapsed (TTL) or unreadable: nothing to send on the owner's behalf.
      await redis.srem(INDEX_KEY, member);
      tally.dropped++;
      continue;
    }
    if (now.getTime() - Date.parse(entry.lastTriedAt) < RETRY_SPACING_MS) {
      tally.waiting++;
      continue;
    }
    const onMfl = await readMflStarters(entry);
    const superseded = changedOnMflSince(entry.baseStarters, onMfl, entry.starters);
    const result: SubmitLineupResult = superseded ? { ok: true } : await submitLineupToMfl({
      week: entry.week,
      starters: entry.starters,
      leagueId: entry.leagueId,
      year: entry.year,
      ownerCookie: cookie,
      mflHost: entry.mflHost,
      irEligibleStatuses: entry.irEligibleStatuses,
    });
    const outcome: RetryOutcome = superseded ? 'superseded' : retryOutcome(result);
    // The send can take 15 s, and the owner may have submitted again meanwhile.
    // If the entry was cancelled or replaced, it is no longer ours to touch:
    // writing ours back would send the OLDER lineup over the newer one, and
    // deleting would drop a newer lineup nobody has sent.
    const current = await redis.get<QueuedLineup>(queueKey(leagueId, franchiseId)).catch(() => null);
    if (!current || current.queuedAt !== entry.queuedAt) {
      tally.dropped++;
      continue;
    }
    if (outcome === 'still-down') {
      const next: QueuedLineup = { ...entry, lastTriedAt: now.toISOString(), attempts: entry.attempts + 1, baseStarters: entry.baseStarters ?? onMfl ?? undefined };
      // Keep the original deadline: a day from when the owner hit Submit.
      const left = QUEUE_TTL_SECONDS - Math.floor((now.getTime() - Date.parse(entry.queuedAt)) / 1000);
      await redis.set(queueKey(leagueId, franchiseId), next, { ex: Math.max(60, left) });
      tally.waiting++;
      continue;
    }
    await cancelQueuedLineup(leagueId, franchiseId);
    const error = result.ok ? undefined : result.error;
    await sendPushToFranchise(leagueId, franchiseId, retryPushPayload(outcome, entry, error), 'lineup-deadline').catch(() => undefined);
    tally[outcome]++;
  }
  return tally;
}
