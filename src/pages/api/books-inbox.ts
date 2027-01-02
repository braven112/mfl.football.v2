/**
 * POST /api/books-inbox?league=<slug>: payment emails from the script a
 * commissioner runs in their own Google account (src/utils/books/gmail-script.ts).
 *
 * There is no session here. The key in the body opens one thing: adding
 * receipts to this league's list. It reads nothing back.
 */
import type { APIRoute } from 'astro';
import { getLeagueBySlug } from '../../config/leagues';
import { json, JSON_HEADERS_NO_STORE } from '../../utils/api-response';
import { inboxKeyFits, takeMail } from '../../utils/books/inbox';
import { checkRateLimit } from '../../utils/rate-limit';

export const prerender = false;

const MAX_BYTES = 400_000;
const reply = (body: unknown, status = 200) => json(body, status, JSON_HEADERS_NO_STORE);

export const POST: APIRoute = async ({ request, url }) => {
  const league = getLeagueBySlug(url.searchParams.get('league') ?? '');
  if (!league?.features.accounting) return reply({ error: 'This league has no books here.' }, 400);
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return reply({ error: 'Too much at once.' }, 413);
  let body: { key?: unknown; messages?: unknown } | null = null;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply({ error: 'Send JSON.' }, 400);
  }
  try {
    if (!(await inboxKeyFits(league, body?.key))) return reply({ error: 'This script is no longer connected. Set it up again from your league books.' }, 401);
    const limit = await checkRateLimit('books-inbox', league.slug, 30, 3600);
    if (!limit.allowed) return reply({ error: 'Too often. Every 15 minutes is enough.' }, 429);
    return reply({ ok: true, ...(await takeMail(league, body?.messages)) });
  } catch (error) {
    console.error('[books] inbox failed:', error);
    return reply({ error: 'The books could not be updated. The next run tries again.' }, 503);
  }
};
