/**
 * Auto-sub cron — in-process, every minute (vercel.json).
 *
 * Most ticks return at once: `autoSubDecision` runs a check only on the minute
 * that is exactly one of AUTO_SUB_CHECKPOINT_MINUTES before some kickoff
 * (75 down to 4), read from the committed full-season schedules. On those
 * ticks `runAutoSub` reads MFL live and swaps. Thursday, Monday, Wednesday,
 * holiday and international games need nothing special: every kickoff is in
 * the schedule, so every one gets its checkpoints.
 *
 * In-process rather than a GitHub bridge on purpose: GitHub delivers scheduled
 * and dispatched runs late (docs/claude/rules/storage-and-build.md), and a
 * swap that lands after the lock is no swap at all.
 *
 * Required env: CRON_SECRET (fails closed). The stored logins are keyed off
 * PUSH_CREDENTIAL_KEY / JWT_SECRET (auto-sub-store.ts), already set.
 */

import type { APIRoute } from 'astro';
import { getRedis } from '../../../utils/redis-client';
import { autoSubDecision } from '../../../utils/auto-sub-rules';
import { loadAllKickoffs } from '../../../utils/nfl-kickoffs';
import { runAutoSub } from '../../../utils/auto-sub-run';

/** A run that overlaps the next minute's would read and push twice. */
const LOCK_KEY = 'autosub:cron:lock';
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

  const now = new Date();
  const decision = autoSubDecision(now, await loadAllKickoffs());
  if (!decision.run) return json({ ok: true, skipped: 'no checkpoint this minute' });

  const redis = await getRedis();
  if (redis) {
    const claimed = await redis.set(LOCK_KEY, Date.now(), { nx: true, ex: LOCK_SECONDS });
    if (!claimed) return json({ ok: true, skipped: 'previous run still going' });
  }
  try {
    const run = await runAutoSub(now);
    return json({
      ok: true,
      kickoff: decision.kickoff,
      leagues: run.leagues,
      skipped: run.skipped,
      teams: run.teams.length,
      swaps: run.teams.reduce((n, t) => n + t.swaps, 0),
      misses: run.teams.reduce((n, t) => n + t.misses, 0),
    });
  } finally {
    await redis?.del(LOCK_KEY).catch(() => undefined);
  }
};
