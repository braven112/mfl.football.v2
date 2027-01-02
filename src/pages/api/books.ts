/**
 * /api/books?league=<slug>: the league's own books (src/utils/books/).
 *
 * GET  the commissioner's view, the caller's own with &view=mine, or with
 *      &view=mfl-start what starting from MFL's books would add.
 * POST one action. The OWNER_ACTIONS act on the caller's own team; every other action needs the league's commissioner.
 *
 * The team always comes from the session, and `league` is a check against it:
 * both leagues have a franchise 0001.
 */
import type { APIRoute } from 'astro';
import { getLeagueBySlug } from '../../config/leagues';
import { json, JSON_HEADERS_NO_STORE } from '../../utils/api-response';
import { franchiseIdForLeague, getAuthUser } from '../../utils/auth';
import { canAdministerLeague } from '../../utils/league-admin';
import { checkRateLimit } from '../../utils/rate-limit';
import { commissionerBooks, runReceiptAction } from '../../utils/books/inbox';
import { BooksActionError, mflStart, ownerView, runCommissionerAction, runOwnerAction } from '../../utils/books/service';
import { BooksBusyError, BooksUnavailableError } from '../../utils/books/store';

export const prerender = false;

const reply = (body: unknown, status = 200) => json(body, status, JSON_HEADERS_NO_STORE);

const OWNER_ACTIONS = ['claim', 'cancel-claim', 'prize-received', 'prize-missing'];

const handle: APIRoute = async ({ request, url }) => {
  const user = getAuthUser(request);
  if (!user) return reply({ error: 'Sign in to open the books.' }, 401);
  const league = getLeagueBySlug(url.searchParams.get('league') ?? '');
  if (!league?.features.accounting) return reply({ error: 'This league has no books here.' }, 400);

  const posting = request.method === 'POST';
  const input = posting ? await request.json().catch(() => null) : null;
  if (posting && typeof input?.action !== 'string') return reply({ error: 'Nothing to do.' }, 400);
  const asOwner = posting ? OWNER_ACTIONS.includes(input.action) : url.searchParams.get('view') === 'mine';

  try {
    if (asOwner) {
      const franchiseId = franchiseIdForLeague(user, league.id);
      if (!franchiseId) return reply({ error: 'You are not signed in to a team in this league.' }, 403);
      if (posting) await runOwnerAction(league, franchiseId, user.name, input);
      return reply({ view: await ownerView(league, franchiseId) });
    }
    if (!canAdministerLeague(user, league)) return reply({ error: 'Only the commissioner can open these books.' }, 403);
    if (!posting && url.searchParams.get('view') === 'mfl-start') {
      const { entries, ...start } = await mflStart(league, user.name);
      return reply({ start: { ...start, adds: entries.length } });
    }
    if (input?.action === 'remind') {
      const limit = await checkRateLimit('books-remind', league.slug, 2, 3600);
      if (!limit.allowed) return reply({ error: 'You just sent reminders. Give people an hour.' }, 429);
    }
    if (input?.action === 'read-screenshot') {
      const limit = await checkRateLimit('books-screenshot', league.slug, 30, 3600);
      if (!limit.allowed) return reply({ error: 'That is a lot of screenshots. Try again in an hour.' }, 429);
    }
    if (!posting) return reply({ view: await commissionerBooks(league) });
    const done = (await runReceiptAction(league, user.name, input, url.origin)) ?? { message: await runCommissionerAction(league, user.name, input) };
    return reply({ ...done, view: await commissionerBooks(league) });
  } catch (error) {
    if (error instanceof BooksActionError) return reply({ error: error.message }, 409);
    if (error instanceof BooksBusyError || error instanceof BooksUnavailableError) return reply({ error: error.message }, 503);
    console.error('[books] request failed:', error);
    return reply({ error: 'Something went wrong, and nothing was changed.' }, 500);
  }
};

export const GET = handle;
export const POST = handle;
