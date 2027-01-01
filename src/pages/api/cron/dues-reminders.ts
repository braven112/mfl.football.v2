/**
 * Vercel Cron → once a day: add any winnings the results now decide, and send
 * the dues reminders that fall today (reminderDue in src/utils/books/ledger.ts).
 *
 * In-process like push-watch: no workflow, no commit, no build.
 */
import type { APIRoute } from 'astro';
import { ALL_LEAGUES } from '../../../config/leagues';
import { json, JSON_HEADERS_NO_STORE } from '../../../utils/api-response';
import { reminderDue } from '../../../utils/books/ledger';
import { remindTeams, syncWinnings } from '../../../utils/books/service';
import { claimReminderDay, readSettings } from '../../../utils/books/store';

export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ error: 'CRON_SECRET not configured' }, 503);
  if (request.headers.get('authorization') !== `Bearer ${secret}`) return json({ error: 'Unauthorized' }, 401);

  const ran: Record<string, unknown> = {};
  for (const league of ALL_LEAGUES.filter((l) => l.features.accounting)) {
    try {
      const settings = await readSettings(league.slug);
      if (!settings) continue;
      const entries = await syncWinnings(league, settings);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: league.officialClock.zone }).format(new Date());
      ran[league.slug] =
        reminderDue(settings, today) && (await claimReminderDay(league.slug, today))
          ? await remindTeams(league, settings, entries)
          : 'no reminder today';
    } catch (error) {
      console.error(`[dues-reminders] ${league.slug} failed:`, error);
      ran[league.slug] = 'failed';
    }
  }
  const failed = Object.values(ran).includes('failed');
  return json({ ok: !failed, ran }, failed ? 500 : 200, JSON_HEADERS_NO_STORE);
};
