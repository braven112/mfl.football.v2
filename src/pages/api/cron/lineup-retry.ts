/**
 * Lineup retry cron — in-process, every minute (vercel.json).
 *
 * Re-sends the lineups MFL could not take when their owners hit Submit
 * (utils/lineup-retry-queue.ts). Most ticks find the queue empty and return
 * after one Redis read. In-process rather than a GitHub bridge for the same
 * reason as auto-sub: GitHub delivers scheduled runs late, and a lineup that
 * lands after kickoff is no lineup at all.
 *
 * Required env: CRON_SECRET (fails closed).
 */

import type { APIRoute } from 'astro';
import { getRedis } from '../../../utils/redis-client';
import { processQueuedLineups } from '../../../utils/lineup-retry-queue';

/** A run that overlaps the next minute's would send the same lineup twice. */
const LOCK_KEY = 'lineup:retry:cron:lock';
const LOCK_SECONDS = 55;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ error: 'CRON_SECRET not configured' }, 503);
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return json({ error: 'Unauthorized' }, 401);
  }

  const redis = await getRedis();
  if (!redis) return json({ ok: true, skipped: 'no redis' });
  const claimed = await redis.set(LOCK_KEY, Date.now(), { nx: true, ex: LOCK_SECONDS });
  if (!claimed) return json({ ok: true, skipped: 'previous run still going' });
  try {
    const tally = await processQueuedLineups(new Date());
    return json({ ok: true, ...tally });
  } catch (error) {
    console.error('[lineup-retry] run failed:', error);
    return json({ error: 'run failed' }, 500);
  } finally {
    await redis.del(LOCK_KEY).catch(() => undefined);
  }
};
