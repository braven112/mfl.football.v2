/**
 * The commissioner's team-info file (src/utils/team-info-kit.mjs).
 *
 * GET  /api/admin/team-info?league=<slug>
 *   → the file to download, prefilled with what the site already knows.
 * GET  /api/admin/team-info?league=<slug>&view=notes
 *   → the notes already sent to us, by team (for the page's "sent" list).
 * POST /api/admin/team-info?league=<slug>   { file, publish }
 *   → publish false: the change list, team by team, and nothing saved.
 *     publish true: the same check again, then every name/color edit goes out
 *     as ONE branding-edit workflow run (one commit, one deploy), hometowns
 *     are saved, and notes are kept for the MFL.football team.
 *
 * Same gate as the branding editor: the league's commissioner or a platform
 * admin, on a league with `features.brandingEditor` on.
 */
import type { APIRoute } from 'astro';
import { getAuthUser } from '../../../utils/auth';
import { resolveAdministeredLeague } from '../../../utils/league-admin';
import type { LeagueDefinition } from '../../../config/leagues';
import { getLeagueTeamConfigs } from '../../../utils/league-team-brands';
import { getRedis } from '../../../utils/redis-client';
import { dispatchWorkflow } from '../../../utils/workflow-dispatch';
import { json, JSON_HEADERS_NO_STORE } from '../../../utils/api-response';
import { BRANDING_PENDING_TTL_SEC, brandingPendingKey } from '../../../utils/branding-edit.mjs';
import { buildTeamInfoKit, readTeamInfoUpload } from '../../../utils/team-info-kit.mjs';
import { placeFromText, readHometowns, writeHometowns } from '../../../utils/owner-hometowns';

export const prerender = false;

const MAX_BYTES = 400_000;
const notesKey = (slug: string) => `team-info:notes:${slug}`;

type Gate = { ok: true; league: LeagueDefinition; by: string } | { ok: false; response: Response };

function gate(request: Request, url: URL): Gate {
  const user = getAuthUser(request);
  const resolved = resolveAdministeredLeague(user, url.searchParams.get('league'));
  const fail = (status: number, error: string) => ({
    ok: false as const,
    response: json({ ok: false, errors: [{ message: error }] }, status, JSON_HEADERS_NO_STORE),
  });
  if (!resolved.ok) return fail(resolved.status, resolved.error);
  if (!resolved.league.features.brandingEditor) return fail(403, 'Team details are not turned on for this league.');
  return { ok: true, league: resolved.league, by: user?.name ?? 'unknown' };
}

type Notes = Record<string, Record<string, unknown>>;

async function readNotes(slug: string): Promise<Notes> {
  const redis = await getRedis();
  if (!redis) return {};
  const raw = ((await redis.hgetall(notesKey(slug)).catch(() => null)) ?? {}) as Record<string, unknown>;
  const out: Notes = {};
  for (const [fid, v] of Object.entries(raw)) {
    const parsed = typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { return null; } })() : v;
    if (parsed && typeof parsed === 'object') out[fid] = parsed as Record<string, unknown>;
  }
  return out;
}

const hometownLabels = (stored: Awaited<ReturnType<typeof readHometowns>>) =>
  Object.fromEntries(Object.entries(stored).map(([fid, h]) => [fid, { name: h.name, region: h.region }]));

export const GET: APIRoute = async ({ request, url }) => {
  const g = gate(request, url);
  if (!g.ok) return g.response;
  const notes = await readNotes(g.league.slug);
  if (url.searchParams.get('view') === 'notes') {
    return json({ ok: true, notes }, 200, JSON_HEADERS_NO_STORE);
  }
  const kit = buildTeamInfoKit({
    leagueSlug: g.league.slug,
    leagueName: g.league.name,
    teams: getLeagueTeamConfigs(g.league.slug),
    hometowns: hometownLabels(await readHometowns(g.league.slug)),
    notes,
  });
  return new Response(`${JSON.stringify(kit, null, 2)}\n`, {
    status: 200,
    headers: {
      ...JSON_HEADERS_NO_STORE,
      'Content-Disposition': `attachment; filename="${g.league.slug}-team-info.json"`,
    },
  });
};

export const POST: APIRoute = async ({ request, url }) => {
  const g = gate(request, url);
  if (!g.ok) return g.response;

  const text = await request.text();
  if (text.length > MAX_BYTES) {
    return json({ ok: false, errors: [{ message: 'That file is too big for a team file.' }] }, 413, JSON_HEADERS_NO_STORE);
  }
  let body: { file?: unknown; publish?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return json({ ok: false, errors: [{ message: 'Bad request.' }] }, 400, JSON_HEADERS_NO_STORE);
  }

  const slug = g.league.slug;
  const [stored, notes] = await Promise.all([readHometowns(slug), readNotes(slug)]);
  const result = readTeamInfoUpload(body.file, {
    leagueSlug: slug,
    teams: getLeagueTeamConfigs(slug),
    hometowns: hometownLabels(stored),
    notes,
    resolvePlace: placeFromText,
  });
  if (!result.ok) return json({ ok: false, errors: result.errors }, 400, JSON_HEADERS_NO_STORE);

  const summary = result.teams.map((t) => ({ franchiseId: t.franchiseId, team: t.team, changes: t.changes }));
  if (body.publish !== true) return json({ ok: true, published: false, teams: summary }, 200, JSON_HEADERS_NO_STORE);
  if (summary.length === 0) return json({ ok: true, published: true, teams: [] }, 200, JSON_HEADERS_NO_STORE);

  // Names and colors: one workflow run, one commit, one deploy.
  const batch: Record<string, Record<string, unknown>> = {};
  for (const t of result.teams) if (t.patch) batch[t.franchiseId] = t.patch;
  if (Object.keys(batch).length) {
    const res = await dispatchWorkflow('branding-edit.yml', {
      inputs: { league: slug, batch: JSON.stringify(batch), requested_by: g.by },
    });
    if (!res.ok) {
      const detail = await res.json().catch(() => ({}));
      const message = (detail as { error?: string }).error ?? 'Could not start publishing. Try again.';
      return json({ ok: false, errors: [{ message }] }, 502, JSON_HEADERS_NO_STORE);
    }
  }

  const redis = await getRedis();
  if (redis) {
    if (Object.keys(batch).length) {
      const at = Date.now();
      const fields = Object.fromEntries(
        Object.entries(batch).map(([fid, edit]) => [fid, JSON.stringify({ edit, at, by: g.by })]),
      );
      await redis.hset(brandingPendingKey(slug), fields).catch(() => undefined);
      await redis.expire(brandingPendingKey(slug), BRANDING_PENDING_TTL_SEC).catch(() => undefined);
    }
    // Notes for us: merged over what was sent before, never expire.
    const noteRows = result.teams.filter((t) => t.note);
    if (noteRows.length) {
      const sentAt = new Date().toISOString();
      const fields = Object.fromEntries(
        noteRows.map((t) => [t.franchiseId, JSON.stringify({ ...(notes[t.franchiseId] ?? {}), ...t.note, sentAt, sentBy: g.by })]),
      );
      await redis.hset(notesKey(slug), fields).catch(() => undefined);
    }
  }

  // Hometowns: the owner map's own store.
  const towns = result.teams.flatMap((t) => (t.hometown ? [{ franchiseId: t.franchiseId, place: t.hometown.place }] : []));
  if (towns.length) {
    const saved = await writeHometowns(slug, towns as Parameters<typeof writeHometowns>[1]).catch(() => false);
    if (!saved) {
      return json(
        { ok: false, errors: [{ message: 'Names and colors are publishing, but hometowns could not be saved. Upload the file again in a few minutes.' }] },
        503,
        JSON_HEADERS_NO_STORE,
      );
    }
  }

  return json({ ok: true, published: true, teams: summary }, 200, JSON_HEADERS_NO_STORE);
};
