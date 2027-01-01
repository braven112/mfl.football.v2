/**
 * POST /api/team-logo/submit?league=<slug>
 *   { franchiseId, icon, iconDark?, master }  (each image as base64)
 *
 * An owner sends in their finished logo; the league's commissioner approves it
 * on Team Branding before it goes live. An owner may send their OWN team's
 * only. The commissioner, or a platform admin, may send any team's: that is
 * how a missing logo gets filled in, and it needs no second approval.
 *
 * The browser has already prepared the files (`TeamLogoPage.astro`). The
 * same checks run again here on the decoded pixels, against the look the
 * league saved, so a hand-made request meets the same rules.
 *
 * `&holiday=halloween` sends the logo for a holiday the league wears.
 *
 * The league comes from the session; `?league=` is a check, never an input,
 * except for a platform admin (both leagues have a franchise 0001).
 */
import type { APIRoute } from 'astro';
import { franchiseIdForLeague, getAuthUser } from '../../../utils/auth';
import { getLeagueBySlug } from '../../../config/leagues';
import { canAdministerLeague } from '../../../utils/league-admin';
import { json, JSON_HEADERS_NO_STORE } from '../../../utils/api-response';
import { getLeagueTeamConfigs } from '../../../utils/league-team-brands';
import { checkRateLimit } from '../../../utils/rate-limit';
import { declaredSize, looksLikeImage } from '../../../utils/logo-trace';
import { canSend, checkLogo, ICON_SIDE, MASTER_SIDE, type Pixels } from '../../../utils/logo-check';
import { readLogoDrive, writeLogoSubmissions } from '../../../utils/team-logo-store';
import { findHoliday, type LogoSubmission } from '../../../utils/team-logo-round';

export const prerender = false;

/** All three files as base64, under Vercel's 4.5 MB request limit. */
const MAX_BODY = 4_300_000;
const PER_HOUR = 20;

interface Picture {
  bytes: Buffer;
  pixels: Pixels;
  type: string;
  ext: string;
}

async function readPicture(data: unknown, maxSide: number): Promise<Picture | null> {
  if (typeof data !== 'string' || !data) return null;
  const bytes = Buffer.from(data, 'base64');
  if (!looksLikeImage(bytes)) return null;
  // Checked before decoding: a tiny file can declare a picture big enough to run the server out of memory.
  const size = declaredSize(bytes);
  if (!size || size.width > maxSide || size.height > maxSide) return null;
  const { readImage } = await import('@neplex/vectorizer');
  const image = await readImage(bytes).catch(() => null);
  if (!image || image.width > maxSide || image.height > maxSide) return null;
  const ext = bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpg' : 'webp';
  return {
    bytes,
    pixels: { data: image.pixels, width: image.width, height: image.height },
    ext,
    type: ext === 'jpg' ? 'image/jpeg' : `image/${ext}`,
  };
}

export const POST: APIRoute = async ({ request, url }) => {
  const fail = (status: number, error: string, extra = {}) => json({ ok: false, error, ...extra }, status, JSON_HEADERS_NO_STORE);

  const user = getAuthUser(request);
  if (!user) return fail(401, 'Sign in to confirm your logo.');
  const league = getLeagueBySlug(url.searchParams.get('league') ?? '');
  if (!league?.features.brandingEditor) return fail(403, 'Team logos are not turned on for this league.');
  const admin = canAdministerLeague(user, league);
  const own = franchiseIdForLeague(user, league.id);
  if (!admin && !own) return fail(403, "You're signed in to a different league than this page.");

  const wanted = url.searchParams.get('holiday');
  const holiday = findHoliday(league, wanted);
  if (wanted && !holiday) return fail(400, 'Your league doesn’t have a skin for that holiday.');

  const text = await request.text();
  if (text.length > MAX_BODY) return fail(413, 'That logo is too big to save. Try a simpler version.');
  let body: { franchiseId?: unknown; icon?: unknown; iconDark?: unknown; master?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, 'Bad request.');
  }
  const franchiseId = String(body.franchiseId ?? '');
  if (!getLeagueTeamConfigs(league.slug).some((t: { franchiseId?: string }) => t.franchiseId === franchiseId)) {
    return fail(400, 'Unknown team.');
  }
  if (!admin && franchiseId !== own) return fail(403, 'You can only confirm a logo for your own team.');
  if (!process.env.BLOB_READ_WRITE_TOKEN) return fail(503, 'Logos can’t be saved right now. Try again later.');
  if (!admin && !(await checkRateLimit('team-logo', `${league.slug}:${franchiseId}`, PER_HOUR, 3600)).allowed) {
    return fail(429, 'That’s a lot of logos for one hour. Try again a little later.');
  }

  const drive = await readLogoDrive(league.slug, holiday?.id).catch(() => null);
  if (!drive) return fail(503, 'Logos can’t be saved right now. Try again in a few minutes.');

  const [icon, iconDark, master] = await Promise.all([
    readPicture(body.icon, ICON_SIDE),
    readPicture(body.iconDark, ICON_SIDE),
    readPicture(body.master, MASTER_SIDE),
  ]);
  if (!icon || !master || (body.iconDark && !iconDark)) return fail(400, 'Those files couldn’t be read. Choose your logo again.');

  const { ground } = drive.look;
  const checks = checkLogo({ icon: icon.pixels, master: master.pixels, iconDark: iconDark?.pixels }, ground);
  if (!canSend(checks)) return fail(422, 'This logo doesn’t pass every check yet.', { checks });

  try {
    const { put } = await import('@vercel/blob');
    const at = Date.now();
    const save = async (name: string, p: Picture) =>
      (await put(`branding/${league.slug}/${franchiseId}/${holiday ? `${holiday.id}-` : ''}logo-${name}-${at}.${p.ext}`, p.bytes, { access: 'public', contentType: p.type })).url;
    const [iconUrl, masterUrl, darkUrl] = await Promise.all([
      save('icon', icon),
      save('master', master),
      iconDark ? save('dark', iconDark) : undefined,
    ]);
    const submission: LogoSubmission = {
      icon: iconUrl,
      master: masterUrl,
      ...(darkUrl ? { iconDark: darkUrl } : {}),
      status: admin ? 'approved' : 'submitted',
      from: admin ? 'commissioner' : 'owner',
      at: new Date(at).toISOString(),
    };
    const warning = checks.find((c) => c.status === 'warn');
    if (warning) submission.warning = warning.detail;
    if (!(await writeLogoSubmissions(league.slug, { [franchiseId]: submission }, holiday?.id))) {
      return fail(503, 'Logos can’t be saved right now. Try again later.');
    }
    return json({ ok: true, status: submission.status }, 200, JSON_HEADERS_NO_STORE);
  } catch (err) {
    console.error('[team-logo] submit failed:', err instanceof Error ? err.message : err);
    return fail(502, 'Your logo didn’t go through. Try again.');
  }
};
