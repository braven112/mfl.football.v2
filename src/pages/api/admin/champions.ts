/**
 * POST /api/admin/champions?league=<slug>
 *   { entries: [{ year, champion, runnerUp? }] }   champion "" clears a season
 *
 * League History's champions editor (src/utils/champions-edit.mjs). For a
 * league whose title race runs outside MFL's playoff brackets, the
 * commissioner names each season's champion here; this validates the edit
 * against the league's own seasons and dispatches
 * .github/workflows/history-champions.yml, which commits it and recomputes
 * the History chain. Seasons MFL's own playoffs decided are refused.
 *
 * Who: the league's commissioner, or a platform admin for any league
 * (resolveAdministeredLeague). Where: a league with League History or the
 * Team Branding editor (where the Owner Map lives).
 */
import type { APIRoute } from 'astro';
import { getAuthUser } from '../../../utils/auth';
import { resolveAdministeredLeague } from '../../../utils/league-admin';
import { loadLeagueData } from '../../../utils/league-data';
import { dispatchWorkflow } from '../../../utils/workflow-dispatch';
import { json, JSON_HEADERS_NO_STORE } from '../../../utils/api-response';
import { championSeasons, validateChampionEdits } from '../../../utils/champions-edit.mjs';

export const prerender = false;

export const POST: APIRoute = async ({ request, url }) => {
  const user = getAuthUser(request);
  const resolved = resolveAdministeredLeague(user, url.searchParams.get('league'));
  if (!resolved.ok) return json({ ok: false, errors: [resolved.error] }, resolved.status, JSON_HEADERS_NO_STORE);
  const league = resolved.league;
  if (!league.features.leagueHistory && !league.features.brandingEditor) {
    return json({ ok: false, errors: ['League History is not turned on for this league.'] }, 403, JSON_HEADERS_NO_STORE);
  }

  let body: { entries?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, errors: ['Body must be JSON.'] }, 400, JSON_HEADERS_NO_STORE);
  }

  const history = await loadLeagueData(`${league.dataPath}/derived/league-history.json`).catch(() => null);
  const seasons = championSeasons(history as Parameters<typeof championSeasons>[0]);
  if (!seasons.length) return json({ ok: false, errors: ['No seasons on file for this league yet.'] }, 409, JSON_HEADERS_NO_STORE);

  const checked = validateChampionEdits(body.entries, seasons);
  if (!checked.ok) return json({ ok: false, errors: checked.errors }, 400, JSON_HEADERS_NO_STORE);

  const res = await dispatchWorkflow('history-champions.yml', {
    inputs: {
      league: league.slug,
      entries: JSON.stringify(checked.entries),
      requested_by: user?.name ?? 'unknown',
    },
  });
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    return json(
      { ok: false, errors: [(detail as { error?: string }).error ?? 'Could not start publishing. Try again.'] },
      502,
      JSON_HEADERS_NO_STORE,
    );
  }
  return json({ ok: true, years: checked.entries.map((e) => e.year) }, 200, JSON_HEADERS_NO_STORE);
};
