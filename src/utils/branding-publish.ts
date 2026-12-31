/**
 * Publish many teams' branding edits as ONE workflow run: one commit, one
 * deploy. Used by the team-info file and the team-logo drive.
 */
import { BRANDING_PENDING_TTL_SEC, brandingPendingKey } from './branding-edit.mjs';
import { getRedis } from './redis-client';
import { dispatchWorkflow } from './workflow-dispatch';

/** `edits` must already be validated (`validateBrandingEdit`). Returns what went wrong, or null. */
export async function publishBrandingBatch(
  slug: string,
  edits: Record<string, Record<string, unknown>>,
  by: string,
): Promise<string | null> {
  if (!Object.keys(edits).length) return null;
  const res = await dispatchWorkflow('branding-edit.yml', {
    inputs: { league: slug, batch: JSON.stringify(edits), requested_by: by },
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    return (detail as { error?: string }).error ?? 'Could not start publishing. Try again.';
  }
  // The branding editor marks these teams "Publishing" until the deploy lands.
  await markPublishing(slug, edits, by);
  return null;
}

export type PendingEdit = { edit: Record<string, unknown>; at: number; by: string };

export function parsePending(raw: unknown): PendingEdit | null {
  const v = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw;
  return v && typeof v === 'object' && (v as PendingEdit).edit ? (v as PendingEdit) : null;
}

/** A deploy takes minutes, so an edit older than this has landed or failed. */
const STILL_PUBLISHING_MS = 60 * 60 * 1000;

/** Record edits as on their way. One made while an earlier one is still publishing adds to it. */
export async function markPublishing(
  slug: string,
  edits: Record<string, Record<string, unknown>>,
  by: string,
): Promise<Record<string, PendingEdit>> {
  const at = Date.now();
  const redis = await getRedis();
  const key = brandingPendingKey(slug);
  const before = ((await redis?.hgetall(key).catch(() => null)) ?? {}) as Record<string, unknown>;
  const pending = Object.fromEntries(
    Object.entries(edits).map(([fid, edit]) => {
      const old = parsePending(before[fid]);
      return [fid, { edit: old && at - old.at < STILL_PUBLISHING_MS ? { ...old.edit, ...edit } : edit, at, by }];
    }),
  );
  if (redis) {
    await redis.hset(key, Object.fromEntries(Object.entries(pending).map(([fid, p]) => [fid, JSON.stringify(p)]))).catch(() => undefined);
    await redis.expire(key, BRANDING_PENDING_TTL_SEC).catch(() => undefined);
  }
  return pending;
}
