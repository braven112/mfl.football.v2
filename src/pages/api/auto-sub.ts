/**
 * Auto-sub settings — GET / POST for the signed-in owner's own team.
 *
 * GET  /api/auto-sub?league=<slug>  → { enabled, backups, credential }
 * POST /api/auto-sub?league=<slug>  { enabled: boolean, backups: { starterId: backupId } }
 *
 * League and franchise come from the SESSION; `?league=` is a CHECK, never an
 * input (both leagues have a franchise 0001 — see CLAUDE.md "Rankings are
 * per-league"). Turning auto-sub on, or saving while it is on, first proves the
 * session's MFL login is live RIGHT NOW and then stores it encrypted, because
 * the swap runs with no one signed in and MFL refuses commissioner writes for
 * another team under lockout. A dead login answers `requiresReauth`, and the
 * panel asks the owner to sign in again. Turning it off deletes the stored
 * login. The cookie itself is never returned.
 */

import type { APIRoute } from 'astro';
import { getAuthUser, isCommissionerOrAdmin } from '../../utils/auth';
import { getLeagueById, leagueHasFeature } from '../../config/leagues';
import { getLeagueYearForSlug } from '../../utils/league-year';
import { json, unauthorized } from '../../utils/api-response';
import { checkRateLimit } from '../../utils/rate-limit';
import { isMflCookieLive } from '../../utils/my-leagues';
import { recordInsightAction } from '../../utils/site-insights';
import {
  credentialCapturedAt,
  deleteCredential,
  isCredentialStoreConfigured,
  readSettings,
  sanitizeBackups,
  storeCredential,
  writeSettings,
} from '../../utils/auto-sub-store';

function resolveContext(request: Request) {
  const user = getAuthUser(request);
  if (!user?.id) return unauthorized({ error: 'Sign in to use auto-sub.' });
  if (!user.franchiseId) return unauthorized({ error: 'This session has no team.' });
  const league = user.leagueId ? getLeagueById(user.leagueId) : null;
  if (!league) return unauthorized({ error: 'This session has no recognized league.' });
  const requested = new URL(request.url).searchParams.get('league');
  if (requested && requested !== league.slug) {
    return json({ ok: false, error: 'You are signed in to a different league. Sign in to this league to use auto-sub.', leagueMismatch: true }, 409);
  }
  if (!leagueHasFeature(league.slug, 'autoSub')) {
    return json({ ok: false, error: 'Auto-sub is not available in this league.' }, 404);
  }
  // Admin-only for now (Brandon, 2026-12-06), while the first real swaps are
  // tested on his own teams.
  if (!isCommissionerOrAdmin(user)) {
    return json({ ok: false, error: 'Auto-sub is not available yet.' }, 404);
  }
  return { user, league, franchiseId: user.franchiseId };
}

export const GET: APIRoute = async ({ request }) => {
  const ctx = resolveContext(request);
  if (ctx instanceof Response) return ctx;
  const [settings, capturedAt] = await Promise.all([
    readSettings(ctx.league.id, ctx.franchiseId),
    credentialCapturedAt(ctx.league.id, ctx.franchiseId),
  ]);
  return json(
    {
      ok: true,
      enabled: settings.enabled,
      backups: settings.backups,
      updatedAt: settings.updatedAt || null,
      credential: { stored: Boolean(capturedAt), capturedAt },
      available: isCredentialStoreConfigured(),
    },
    200,
  );
};

export const POST: APIRoute = async ({ request }) => {
  const ctx = resolveContext(request);
  if (ctx instanceof Response) return ctx;

  const limit = await checkRateLimit('auto-sub-write', `${ctx.league.id}:${ctx.franchiseId}`, 60, 300);
  if (!limit.allowed) return json({ ok: false, error: 'Too many changes. Try again in a few minutes.' }, 429);

  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'Expected a JSON body.' }, 400);
  }
  if (typeof body?.enabled !== 'boolean') {
    return json({ ok: false, error: 'Expected { enabled: boolean, backups: object }.' }, 400);
  }
  const enabled: boolean = body.enabled;
  const backups = sanitizeBackups(body.backups);

  if (enabled) {
    if (!isCredentialStoreConfigured()) {
      return json({ ok: false, error: 'Auto-sub is not switched on for the site yet. Check back soon.' }, 503);
    }
    // Step-up: the stored login must be one that works right now.
    const year = getLeagueYearForSlug(ctx.league.slug);
    const live = await isMflCookieLive(ctx.user.id, year).catch(() => false);
    if (!live) {
      return json({ ok: false, requiresReauth: true, error: 'Your MFL sign-in has expired. Sign in again to turn on auto-sub.' }, 401);
    }
    const stored = await storeCredential(ctx.league.id, ctx.franchiseId, ctx.user.id);
    if (!stored) return json({ ok: false, error: 'Could not save your auto-sub settings. Try again.' }, 503);
  }

  const saved = await writeSettings(ctx.league.id, ctx.franchiseId, { enabled, backups });
  if (!saved) return json({ ok: false, error: 'Could not save your auto-sub settings. Try again.' }, 503);
  if (!enabled) await deleteCredential(ctx.league.id, ctx.franchiseId);

  await recordInsightAction(ctx.user, 'auto_sub_save').catch(() => undefined);
  return json({ ok: true, enabled: saved.enabled, backups: saved.backups, updatedAt: saved.updatedAt });
};
