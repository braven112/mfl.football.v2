/**
 * POST /api/admin/team-logos?league=<slug> — the commissioner's side of the
 * team-logo drive (`TeamLogoBoard.astro` on Team Branding).
 *
 *   { action: 'look', look }                          save the league's look and date
 *   { action: 'approve' | 'return' | 'remove', franchiseId, icon, note? }
 *   { action: 'takedown', franchiseId }               holiday only: the team goes back to its regular logo
 *   { action: 'publish' }                             every approved logo, as one deploy
 *   { action: 'mfl' }                                 put every live logo on the league's MFL site
 *   { action: 'mfl-undo' }                            put MFL's old pictures back
 *
 * `&holiday=halloween` works on that holiday's logos instead. They never go to MFL.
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
import { readMflTeams, writeMflPictures, type PicturesByTeam } from '../../../utils/mfl-team-pictures';
import { getMFLCookiesFromRequest } from '../../../utils/session';
import { cleanLogoText } from '../../../utils/team-logo-prompt';
import { cleanLook, isOurs, logoPatch, findHoliday, logoStatus, NOTE_MAX, publishedIcon, waitingForMfl, type LogoSubmission, type MflPicture } from '../../../utils/team-logo-round';
import { readLogoDrive, removeLogoSubmission, updateLogoSubmissions, writeLogoLook, writeMflRecord } from '../../../utils/team-logo-store';

export const prerender = false;

const NEWER = 'This team just confirmed a newer logo. Reload the page to see it.';
const UNAVAILABLE = 'That can’t be saved right now. Try again in a few minutes.';

export const POST: APIRoute = async ({ request, url }) => {
  const done = (body = {}) => json({ ok: true, ...body }, 200, JSON_HEADERS_NO_STORE);
  const fail = (status: number, error: string) => json({ ok: false, error }, status, JSON_HEADERS_NO_STORE);

  const user = getAuthUser(request);
  const resolved = resolveAdministeredLeague(user, url.searchParams.get('league'));
  if (!resolved.ok) return fail(resolved.status, resolved.error);
  const { slug, features } = resolved.league;
  if (!features.brandingEditor) return fail(403, 'Team logos are not turned on for this league.');

  const wanted = url.searchParams.get('holiday');
  const holiday = findHoliday(resolved.league, wanted);
  if (wanted && !holiday) return fail(400, 'Your league doesn’t have a skin for that holiday.');

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return fail(400, 'Bad request.');

  try {
    if (body.action === 'look') {
      const look = cleanLook(body.look);
      return (await writeLogoLook(slug, look)) ? done({ look }) : fail(503, UNAVAILABLE);
    }

    const teams = getLeagueTeamConfigs(slug) as Array<Record<string, unknown> & { franchiseId: string }>;
    const { submissions, onMfl } = await readLogoDrive(slug, holiday?.id);

    if (body.action === 'publish') {
      const edits: Record<string, Record<string, unknown>> = {};
      const sent: Record<string, LogoSubmission> = {};
      const publishedAt = new Date().toISOString();
      for (const team of teams) {
        const sub = submissions[team.franchiseId];
        if (!sub || logoStatus(sub, publishedIcon(team, holiday)) !== 'approved') continue;
        const checked = validateBrandingEdit(logoPatch(sub, team, holiday), { leagueSlug: slug, current: team });
        if (!checked.ok) return fail(400, `${String(team.name)}: ${checked.errors.join(' ')}`);
        edits[team.franchiseId] = checked.patch;
        sent[team.franchiseId] = { ...sub, publishedAt, replaced: String(publishedIcon(team, holiday) ?? '') };
      }
      const count = Object.keys(edits).length;
      if (!count) return fail(400, 'No approved logos are waiting.');
      const failed = await publishBrandingBatch(slug, edits, user?.name ?? 'unknown');
      if (failed) return fail(502, failed);
      await updateLogoSubmissions(slug, sent, holiday?.id);
      return done({ count });
    }

    if (body.action === 'mfl' || body.action === 'mfl-undo') {
      if (holiday) return fail(400, 'Holiday logos stay on this site. MFL keeps the regular ones.');
      // MFL takes these from its own commissioner, so it is the caller's MFL sign-in or nothing.
      const { mflUserId, mflIsCommish } = getMFLCookiesFromRequest(request);
      if (!mflUserId) return fail(401, 'Your MFL sign-in has run out. Sign out, sign in again, then try this.');
      const cookies = { mflUserCookie: mflUserId, ...(mflIsCommish ? { mflCommishCookie: mflIsCommish } : {}) };
      const now = await readMflTeams(resolved.league, cookies);
      if (!now) return fail(502, 'MFL isn’t answering right now. Nothing was changed. Try again in a few minutes.');

      const rows: PicturesByTeam = {};
      const record: Record<string, MflPicture | null> = {};
      if (body.action === 'mfl') {
        for (const [id, art] of Object.entries(waitingForMfl(teams, submissions, onMfl))) {
          const there = now.pictures[id];
          if (!there) continue;
          rows[id] = { icon: art, logo: art };
          // A second logo from us: what to go back to is still MFL's own picture.
          const sent = onMfl[id];
          record[id] = isOurs(sent, there.icon)
            ? { art, was: sent.was, landed: false, prior: there.icon }
            : { art, was: there, landed: false };
        }
      } else {
        for (const [id, sent] of Object.entries(onMfl)) {
          // Someone has changed it on MFL since: theirs stays.
          if (isOurs(sent, now.pictures[id]?.icon ?? '')) rows[id] = sent.was;
          else record[id] = null;
        }
      }
      if (!Object.keys(rows).length) {
        await writeMflRecord(slug, record);
        return body.action === 'mfl' ? fail(400, 'MFL already has every live logo.') : done({ count: 0 });
      }
      // The old pictures are saved before anything is replaced.
      if (!(await writeMflRecord(slug, record))) return fail(503, UNAVAILABLE);
      const out = await writeMflPictures(resolved.league, rows, now, cookies);
      await writeMflRecord(
        slug,
        Object.fromEntries(out.done.map((id) => [id, body.action === 'mfl' ? { ...record[id]!, landed: true, prior: undefined } : null])),
      );
      if (out.error) return fail(502, out.done.length ? `${out.done.length} saved on MFL. ${out.error}` : out.error);
      return done({ count: out.done.length });
    }

    const franchiseId = String(body.franchiseId ?? '');
    const sub = submissions[franchiseId];

    if (body.action === 'takedown') {
      const team = teams.find((t) => t.franchiseId === franchiseId);
      const live = team && publishedIcon(team, holiday);
      if (!holiday || !live) return fail(400, 'That team has no holiday logo on the site.');
      const failed = await publishBrandingBatch(slug, { [franchiseId]: { [holiday.fields.icon]: null, [holiday.fields.iconDark]: null } }, user?.name ?? 'unknown');
      if (failed) return fail(502, failed);
      // A newer one still waiting for review stays.
      if (sub?.icon === live) await removeLogoSubmission(slug, franchiseId, holiday.id);
      return done();
    }
    if (!sub) return fail(404, 'That team has no logo waiting.');
    if (sub.icon !== body.icon) return fail(409, NEWER);

    if (body.action === 'remove') return (await removeLogoSubmission(slug, franchiseId, holiday?.id)) ? done() : fail(503, UNAVAILABLE);
    if (body.action !== 'approve' && body.action !== 'return') return fail(400, 'Unknown action.');

    const { note: _old, publishedAt: _sent, replaced: _was, ...rest } = sub;
    const note = cleanLogoText(body.note, NOTE_MAX);
    const next: LogoSubmission =
      body.action === 'approve' ? { ...rest, status: 'approved' } : { ...rest, status: 'returned', ...(note ? { note } : {}) };
    const changed = await updateLogoSubmissions(slug, { [franchiseId]: next }, holiday?.id);
    if (!changed) return fail(503, UNAVAILABLE);
    return changed.length ? done() : fail(409, NEWER);
  } catch (err) {
    console.error('[team-logos] failed:', err instanceof Error ? err.message : err);
    return fail(503, UNAVAILABLE);
  }
};
