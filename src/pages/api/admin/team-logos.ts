/**
 * POST /api/admin/team-logos?league=<slug> — the commissioner's side of the
 * team-logo drive (`TeamLogoBoard.astro` on Team Branding).
 *
 *   { action: 'look', look }                          save the league's look and date
 *   { action: 'approve' | 'return' | 'remove', franchiseId, icon, note? }
 *   { action: 'publish' }                             every approved logo, as one deploy
 *
 * `icon` is the picture the commissioner was looking at: if the owner has sent
 * a newer one since, the answer is 409 rather than approving art nobody saw.
 *
 * Same gate as the branding editor: this league's commissioner, or a platform
 * admin, on a league with `features.brandingEditor`.
 */
import type { APIRoute } from 'astro';
import { getAuthUser } from '../../../utils/auth';
import { resolveAdministeredLeague } from '../../../utils/league-admin';
import { json, JSON_HEADERS_NO_STORE } from '../../../utils/api-response';
import { getLeagueTeamConfigs } from '../../../utils/league-team-brands';
import { validateBrandingEdit } from '../../../utils/branding-edit.mjs';
import { publishBrandingBatch } from '../../../utils/branding-publish';
import { cleanLogoText } from '../../../utils/team-logo-prompt';
import { cleanLook, logoPatch, logoStatus, NOTE_MAX, type LogoSubmission } from '../../../utils/team-logo-round';
import { readLogoDrive, removeLogoSubmission, writeLogoLook, writeLogoSubmissions } from '../../../utils/team-logo-store';

export const prerender = false;

const UNAVAILABLE = 'That can’t be saved right now. Try again in a few minutes.';

export const POST: APIRoute = async ({ request, url }) => {
  const done = (body = {}) => json({ ok: true, ...body }, 200, JSON_HEADERS_NO_STORE);
  const fail = (status: number, error: string) => json({ ok: false, error }, status, JSON_HEADERS_NO_STORE);

  const user = getAuthUser(request);
  const resolved = resolveAdministeredLeague(user, url.searchParams.get('league'));
  if (!resolved.ok) return fail(resolved.status, resolved.error);
  const { slug, features } = resolved.league;
  if (!features.brandingEditor) return fail(403, 'Team logos are not turned on for this league.');

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(400, 'Bad request.');

  try {
    if (body.action === 'look') {
      const look = cleanLook(body.look);
      return (await writeLogoLook(slug, look)) ? done({ look }) : fail(503, UNAVAILABLE);
    }

    const teams = getLeagueTeamConfigs(slug) as Array<Record<string, unknown> & { franchiseId: string }>;
    const { submissions } = await readLogoDrive(slug);

    if (body.action === 'publish') {
      const edits: Record<string, Record<string, unknown>> = {};
      const sent: Record<string, LogoSubmission> = {};
      const publishedAt = new Date().toISOString();
      for (const team of teams) {
        const sub = submissions[team.franchiseId];
        if (!sub || logoStatus(sub, team.icon) !== 'approved') continue;
        const checked = validateBrandingEdit(logoPatch(sub, team), { leagueSlug: slug, current: team });
        if (!checked.ok) return fail(400, `${String(team.name)}: ${checked.errors.join(' ')}`);
        edits[team.franchiseId] = checked.patch;
        sent[team.franchiseId] = { ...sub, publishedAt };
      }
      const count = Object.keys(edits).length;
      if (!count) return fail(400, 'No approved logos are waiting.');
      const failed = await publishBrandingBatch(slug, edits, user?.name ?? 'unknown');
      if (failed) return fail(502, failed);
      await writeLogoSubmissions(slug, sent);
      return done({ count });
    }

    const franchiseId = String(body.franchiseId ?? '');
    const sub = submissions[franchiseId];
    if (!sub) return fail(404, 'That team has no logo waiting.');
    if (sub.icon !== body.icon) return fail(409, 'This team just sent a newer logo. Reload the page to see it.');

    if (body.action === 'remove') return (await removeLogoSubmission(slug, franchiseId)) ? done() : fail(503, UNAVAILABLE);
    if (body.action !== 'approve' && body.action !== 'return') return fail(400, 'Unknown action.');

    const { note: _old, publishedAt: _sent, ...rest } = sub;
    const note = cleanLogoText(body.note, NOTE_MAX);
    const next: LogoSubmission =
      body.action === 'approve' ? { ...rest, status: 'approved' } : { ...rest, status: 'returned', ...(note ? { note } : {}) };
    return (await writeLogoSubmissions(slug, { [franchiseId]: next })) ? done() : fail(503, UNAVAILABLE);
  } catch (err) {
    console.error('[team-logos] failed:', err instanceof Error ? err.message : err);
    return fail(503, UNAVAILABLE);
  }
};
