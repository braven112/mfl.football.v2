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
  const redis = await getRedis();
  if (redis) {
    const at = Date.now();
    const fields = Object.fromEntries(Object.entries(edits).map(([fid, edit]) => [fid, JSON.stringify({ edit, at, by })]));
    await redis.hset(brandingPendingKey(slug), fields).catch(() => undefined);
    await redis.expire(brandingPendingKey(slug), BRANDING_PENDING_TTL_SEC).catch(() => undefined);
  }
  return null;
}
