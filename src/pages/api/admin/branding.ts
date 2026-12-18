/**
 * GET/PUT /api/admin/branding?league=<slug>
 *
 * The commissioner branding editor's back end. GET returns every team's
 * editable identity as currently PUBLISHED, plus any edits still on their way
 * to the site. PUT validates one team's edit and dispatches
 * .github/workflows/branding-edit.yml, which commits it; the next deploy
 * carries it everywhere (~2-3 minutes). Branding is read at build time in
 * hundreds of places, so the committed config stays the single source of
 * truth — there is deliberately no live override.
 *
 * Who: the league's commissioner, or a platform admin for any league
 * (src/utils/league-admin.ts). Where: only a league with
 * `features.brandingEditor` on.
 */

import type { APIRoute } from 'astro';
import { getAuthUser } from '../../../utils/auth';
import { resolveAdministeredLeague } from '../../../utils/league-admin';
import type { LeagueDefinition } from '../../../config/leagues';
import { getLeagueTeamConfigs } from '../../../utils/league-team-brands';
import { getRedis } from '../../../utils/redis-client';
import { dispatchWorkflow } from '../../../utils/workflow-dispatch';
import { json, JSON_HEADERS_NO_STORE } from '../../../utils/api-response';
import { placeFromText, readHometowns, writeHometown } from '../../../utils/owner-hometowns';
import {
  EDITABLE_FIELDS,
  BRANDING_LIMITS,
  BRANDING_PENDING_TTL_SEC,
  brandingPendingKey,
  validateBrandingEdit,
} from '../../../utils/branding-edit.mjs';

export const prerender = false;

/** Edits in flight, by franchise. Cleared once the published config matches. */
const pendingKey = brandingPendingKey;
const PENDING_TTL_SEC = BRANDING_PENDING_TTL_SEC;

type Gate = { ok: true; league: LeagueDefinition; by: string } | { ok: false; response: Response };

function gate(request: Request, url: URL): Gate {
  const user = getAuthUser(request);
  const resolved = resolveAdministeredLeague(user, url.searchParams.get('league'));
  const fail = (status: number, error: string) => ({
    ok: false as const,
    response: json({ ok: false, error, errors: [error] }, status, JSON_HEADERS_NO_STORE),
  });
  if (!resolved.ok) return fail(resolved.status, resolved.error);
  if (!resolved.league.features.brandingEditor) return fail(403, 'The branding editor is not turned on for this league.');
  return { ok: true, league: resolved.league, by: user?.name ?? 'unknown' };
}

/** The editable slice of each team, as published. */
function publishedTeams(slug: string) {
  return getLeagueTeamConfigs(slug).map((t: Record<string, unknown>) => {
    const out: Record<string, unknown> = { franchiseId: t.franchiseId, division: t.division ?? '' };
    for (const f of EDITABLE_FIELDS) if (t[f] !== undefined) out[f] = t[f];
    return out;
  });
}

type Pending = { edit: Record<string, unknown>; at: number; by: string };

function parsePending(raw: unknown): Pending | null {
  const v = typeof raw === 'string' ? (() => { try { return JSON.parse(raw); } catch { return null; } })() : raw;
  return v && typeof v === 'object' && (v as Pending).edit ? (v as Pending) : null;
}

/**
 * An edit has landed once every field it set reads back from the published
 * config. Aliases are a SUBSET check: a rename in the same save appends the
 * old name to them on publish (applyBrandingEdit), so the published list is
 * the edit's list plus one.
 */
function landed(edit: Record<string, unknown>, team: Record<string, unknown> | undefined): boolean {
  if (!team) return false;
  return Object.entries(edit).every(([k, v]) => {
    if (v === null) return team[k] === undefined;
    if (k === 'aliases' && Array.isArray(v)) {
      const published = Array.isArray(team[k]) ? (team[k] as unknown[]) : [];
      return v.every((a) => published.includes(a));
    }
    return JSON.stringify(team[k]) === JSON.stringify(v);
  });
}

export const GET: APIRoute = async ({ request, url }) => {
  const g = gate(request, url);
  if (!g.ok) return g.response;
  const teams = publishedTeams(g.league.slug);
  const byId = new Map(teams.map((t) => [t.franchiseId as string, t]));

  const pending: Record<string, Pending> = {};
  const redis = await getRedis();
  if (redis) {
    const all = ((await redis.hgetall(pendingKey(g.league.slug)).catch(() => null)) ?? {}) as Record<string, unknown>;
    for (const [fid, raw] of Object.entries(all)) {
      const p = parsePending(raw);
      if (!p) continue;
      if (landed(p.edit, byId.get(fid))) {
        await redis.hdel(pendingKey(g.league.slug), fid).catch(() => undefined);
      } else pending[fid] = p;
    }
  }
  // Each team's location (the owner map's store), "City, ST", for the form.
  const hometowns = Object.fromEntries(
    Object.entries(await readHometowns(g.league.slug)).map(([fid, h]) => [fid, `${h.name}, ${h.region}`]),
  );
  return json({ ok: true, league: g.league.slug, teams, pending, hometowns, limits: BRANDING_LIMITS }, 200, JSON_HEADERS_NO_STORE);
};

export const PUT: APIRoute = async ({ request, url }) => {
  const g = gate(request, url);
  if (!g.ok) return g.response;

  let body: { franchiseId?: unknown; edit?: unknown; hometown?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, errors: ['Body must be JSON.'] }, 400, JSON_HEADERS_NO_STORE);
  }
  const franchiseId = typeof body.franchiseId === 'string' ? body.franchiseId : '';
  const current = getLeagueTeamConfigs(g.league.slug).find((t: Record<string, unknown>) => t.franchiseId === franchiseId);
  if (!current) return json({ ok: false, errors: ['Unknown team.'] }, 400, JSON_HEADERS_NO_STORE);

  // Location: saved straight to the owner map's store (not a config commit),
  // so it is live at once. "" clears it. Checked before anything is written.
  let hometown: { place: ReturnType<typeof placeFromText>; label: string } | null = null;
  if (typeof body.hometown === 'string') {
    const text = body.hometown.trim().slice(0, 120);
    const place = text ? placeFromText(text) : null;
    if (text && !place) {
      return json(
        { ok: false, errors: [`"${text}" isn't a place we know. Use "City, ST" (US) or "City, Country".`] },
        400,
        JSON_HEADERS_NO_STORE,
      );
    }
    hometown = { place, label: place ? `${place[0]}, ${place[1]}` : '' };
  }
  const editGiven = body.edit && typeof body.edit === 'object' && Object.keys(body.edit as object).length > 0;
  if (!editGiven && hometown) {
    const saved = await writeHometown(g.league.slug, franchiseId, hometown.place, 'commissioner').catch(() => false);
    if (!saved) return json({ ok: false, errors: ['Location could not be saved right now. Try again.'] }, 503, JSON_HEADERS_NO_STORE);
    return json({ ok: true, franchiseId, hometown: hometown.label }, 200, JSON_HEADERS_NO_STORE);
  }

  const checked = validateBrandingEdit(body.edit as Record<string, unknown>, { leagueSlug: g.league.slug, current });
  if (!checked.ok) return json({ ok: false, errors: checked.errors }, 400, JSON_HEADERS_NO_STORE);

  const res = await dispatchWorkflow('branding-edit.yml', {
    inputs: {
      league: g.league.slug,
      franchise: franchiseId,
      patch: JSON.stringify(checked.patch),
      requested_by: g.by,
    },
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    return json(
      { ok: false, errors: [(detail as { error?: string }).error ?? 'Could not start publishing — try again.'] },
      502,
      JSON_HEADERS_NO_STORE,
    );
  }

  const pending: Pending = { edit: checked.patch, at: Date.now(), by: g.by };
  const redis = await getRedis();
  if (redis) {
    await redis.hset(pendingKey(g.league.slug), { [franchiseId]: JSON.stringify(pending) }).catch(() => undefined);
    await redis.expire(pendingKey(g.league.slug), PENDING_TTL_SEC).catch(() => undefined);
  }
  if (hometown) {
    const saved = await writeHometown(g.league.slug, franchiseId, hometown.place, 'commissioner').catch(() => false);
    if (!saved) {
      return json(
        { ok: false, errors: ['Names and colors are publishing, but the location could not be saved. Try again.'] },
        503,
        JSON_HEADERS_NO_STORE,
      );
    }
  }
  return json({ ok: true, franchiseId, pending, hometown: hometown?.label }, 200, JSON_HEADERS_NO_STORE);
};
