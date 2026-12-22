/**
 * Lineup route factory — one implementation for the per-league lineup API.
 *
 * Phase 2 registry sweep: api/lineup.ts and api/afl-fantasy/lineup.ts were
 * 92% identical, differing only in a hardcoded MFL league id and which
 * year-rollover function they called. Both are now thin instantiations of
 * this factory.
 *
 * League identity is pinned per ROUTE PATH, not resolved from the session's
 * leagueId. That preserves the pre-merge invariant "the endpoint writes to
 * the league whose page calls it": /theleague/lineup gates only on
 * franchiseId (not session league), so a dual-league owner holding an AFL
 * session can legitimately submit a TheLeague lineup through /api/lineup.
 * Session-based resolution would silently retarget that write into the AFL
 * league — a cross-league lineup overwrite. The year clock comes from the
 * registry via getLeagueYearForSlug (TheLeague Feb 14, AFL June 1 — see
 * CLAUDE.md "Year rollover — two independent clocks").
 *
 * GET  ?week=N → { week, rosters } for the session user's franchise
 * GET  ?week=N&check=queued → { week, queued } — is a held lineup still waiting?
 * GET  ?week=N&check=mfl → { week, mflAnswering } — is MFL's lineup record
 *      readable again? Polled by Set Lineup after a failed read, so the owner
 *      learns MFL is back without reloading blindly (lineups.md).
 * POST {week, starters[9]} → submits lineup to MFL with the owner's cookie
 * (never commish credentials), through submitLineupToMfl (lineup-write.ts),
 * which the MFL Football app's /api/mfl-live/lineup shares.
 */

import type { APIRoute } from 'astro';
import { getAuthUser } from './auth';
import { recordInsightAction } from './site-insights';
import { mflFetch } from './mfl-fetch';
import { parseLineupSubmission, submitLineupToMfl } from './lineup-write';
import { getLeagueYearForSlug } from './league-year';
import { invalidateAppBadge } from './app-badge-cache';
import { getCurrentWeekForYear } from './current-week';
import { buildMflExportUrl } from './mfl-url';
import { json } from './api-response';
import { getLeagueBySlug, type CanonicalLeagueSlug } from '../config/leagues';
import { saveLineupOrder } from './lineup-slot-order';
import { payloadCarriesAnyWeek } from './lineup-sources';
import { cancelQueuedLineup, isTransientSubmitFailure, queueLineup, readQueuedLineup } from './lineup-retry-queue';

/** The lineup the page loaded from MFL, or undefined when it did not know. */
function parseBaseStarters(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 9) return undefined;
  return raw.every((id) => typeof id === 'string' && /^\d+$/.test(id)) ? raw : undefined;
}

export function createLineupRoute(slug: CanonicalLeagueSlug): { GET: APIRoute; POST: APIRoute } {
  const league = getLeagueBySlug(slug);
  if (!league) throw new Error(`createLineupRoute: unknown league slug '${slug}'`);

  const POST: APIRoute = async ({ request }) => {
    try {
      const user = getAuthUser(request);
      if (!user?.id) return json({ error: 'Authentication required. Please sign in.' }, 401);
      if (!user.franchiseId) return json({ error: 'No franchise associated with your account.' }, 403);

      const body = await request.json();
      const parsed = parseLineupSubmission(body, 9);
      if (!parsed.ok) return json({ error: parsed.error }, 400);

      const year = getLeagueYearForSlug(league.slug);
      const submission = {
        ...parsed.value,
        leagueId: league.id,
        year,
        ownerCookie: user.id,
        mflHost: league.mflHost,
        irEligibleStatuses: league.irEligibleInjuryStatuses,
      };
      const result = await submitLineupToMfl(submission);
      // MFL unavailable (not MFL saying no): hold the lineup and keep sending
      // it until MFL answers (lineup-retry-queue.ts). The owner is told it has
      // NOT gone through yet, and may still try again themselves.
      if (isTransientSubmitFailure(result)) {
        const queued = await queueLineup({
          ...submission,
          franchiseId: user.franchiseId,
          // What the page read off MFL, so a retry can tell whether the owner
          // has set a newer lineup there since. Ignored unless well-formed.
          baseStarters: parseBaseStarters(body?.baseStarters),
        });
        if (queued) {
          return json({
            queued: true,
            error: "MyFantasyLeague isn't responding, so your lineup has NOT been submitted yet. We'll keep trying and send it once MFL is back. You can also tap Submit to try again yourself. Check back here to make sure it went through.",
          }, 202);
        }
      }
      if (!result.ok) {
        const { ok: _ok, status, ...failure } = result;
        return json(failure, status);
      }

      // A lineup this owner had left broken or unsubmitted was one of the
      // numbers on their app icon. Fire-and-forget: a stale badge must never
      // fail a lineup MFL has already accepted.
      void invalidateAppBadge(league.id, user.franchiseId);
      // A newer lineup went through: a held older one must never follow it.
      await cancelQueuedLineup(league.id, user.franchiseId);
      // MFL keeps the nine as a set; the page posts them in SLOT order, so
      // this is where the owner's WR-vs-FLEX arrangement is kept
      // (utils/lineup-slot-order.ts). Never throws.
      await saveLineupOrder(
        { leagueId: league.id, year, week: parsed.value.week, franchiseId: user.franchiseId },
        parsed.value.starters,
      );
      await recordInsightAction(user, 'lineup_submit');
      return json({ success: true, message: 'Lineup submitted successfully.' });
    } catch (error) {
      console.error('[lineup] Submit error:', error);
      return json({ error: 'Internal server error. Please try again.' }, 500);
    }
  };

  const GET: APIRoute = async ({ request }) => {
    try {
      const user = getAuthUser(request);
      if (!user?.id) return json({ error: 'Authentication required.' }, 401);
      if (!user.franchiseId) return json({ error: 'No franchise.' }, 403);

      const year = getLeagueYearForSlug(league.slug);

      const url = new URL(request.url);
      const weekParam = url.searchParams.get('week');
      const week = weekParam ? parseInt(weekParam, 10) : getCurrentWeekForYear(year);

      if (isNaN(week) || week < 1 || week > 22) {
        return json({ error: 'Invalid week.' }, 400);
      }

      // Is a lineup we are holding still waiting? Polled by an open page so
      // "NOT submitted yet" never outlives the moment it stops being true.
      if (url.searchParams.get('check') === 'queued') {
        const held = await readQueuedLineup(league.id, user.franchiseId);
        return json({ week, queued: held?.week === week });
      }

      // The recovery probe: one small public export, no owner cookie. "MFL
      // answered with a week" is the same test the page uses to call a read
      // failed, so the two can't disagree about whether MFL is back.
      if (url.searchParams.get('check') === 'mfl') {
        const probeUrl = buildMflExportUrl({
          type: 'weeklyResults',
          leagueId: league.id,
          year,
          params: { W: week },
        });
        const probeRes = await fetch(probeUrl, { signal: AbortSignal.timeout(6000) }).catch(() => null);
        const probe = probeRes?.ok ? await probeRes.json().catch(() => null) : null;
        return json({ week, mflAnswering: payloadCarriesAnyWeek(probe) });
      }

      // Fetch rosters from MFL to get current starters
      const rostersUrl = buildMflExportUrl({
        type: 'rosters',
        leagueId: league.id,
        year,
        params: { FRANCHISE: user.franchiseId },
      });
      const rostersRes = await mflFetch({
        url: rostersUrl,
        method: 'GET',
        mflUserCookie: user.id,
        timeoutMs: 10_000,
      });
      const rostersData = await rostersRes.json();

      return json({ week, rosters: rostersData });
    } catch (error) {
      console.error('[lineup] GET error:', error);
      return json({ error: 'Failed to fetch lineup data.' }, 500);
    }
  };

  return { GET, POST };
}
