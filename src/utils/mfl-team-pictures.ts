/**
 * Put a team's logo on the league's MFL site: `import?TYPE=franchises`, which
 * MFL documents as "names, graphics, contact information, and more" and takes
 * from the commissioner's own sign-in only.
 *
 * MFL answers OK to fields it then ignores (docs/claude/insights/domains/
 * mfl-api.md, waiver order), so its answer proves nothing: every write is read
 * back, and ONE team goes first. If that team doesn't come back with the new
 * picture and every team name intact, no other team is touched.
 */
import type { LeagueDefinition } from '../config/leagues';
import { escapeHtml } from './escape-html.mjs';
import { leagueYearFor } from './accounting-request';
import { describeMflFailure, mflFetch } from './mfl-fetch';
import { readMflImportResult } from './mfl-import-result';
import { asArray } from './mfl-normalize';
import { buildMflExportUrl } from './mfl-url';

export interface TeamPictures {
  icon: string;
  logo: string;
}
export type PicturesByTeam = Record<string, TeamPictures>;

export interface MflCookies {
  mflUserCookie: string;
  mflCommishCookie?: string;
}

interface MflTeams {
  names: Record<string, string>;
  pictures: PicturesByTeam;
}

export const picturesXml = (rows: PicturesByTeam) =>
  `<franchises>${Object.entries(rows)
    .map(([id, p]) => `<franchise id="${escapeHtml(id)}" icon="${escapeHtml(p.icon)}" logo="${escapeHtml(p.logo)}" />`)
    .join('')}</franchises>`;

const hostOf = (league: LeagueDefinition) => `https://${league.mflHost.replace(/^https?:\/\//, '')}`;

/** The league's teams as MFL has them now, or null when MFL couldn't be read. */
export async function readMflTeams(league: LeagueDefinition, cookies: MflCookies): Promise<MflTeams | null> {
  const url = buildMflExportUrl({ type: 'league', leagueId: league.id, year: leagueYearFor(league), host: hostOf(league) });
  const res = await mflFetch({ url, method: 'GET', ...cookies }).catch(() => null);
  const body = res?.ok ? await res.json().catch(() => null) : null;
  const teams = asArray<Record<string, string>>(body?.league?.franchises?.franchise);
  if (!teams.length) return null;
  return {
    names: Object.fromEntries(teams.map((t) => [t.id, t.name ?? ''])),
    pictures: Object.fromEntries(teams.map((t) => [t.id, { icon: t.icon ?? '', logo: t.logo ?? '' }])),
  };
}

export interface PicturesResult {
  /** Teams MFL now shows with the new picture. */
  done: string[];
  error?: string;
}

async function writeOnce(league: LeagueDefinition, rows: PicturesByTeam, cookies: MflCookies): Promise<string | null> {
  // OVERLAY=1 is not optional: without it MFL erases every field this doesn't send, names included.
  const url = `${hostOf(league)}/${leagueYearFor(league)}/import?TYPE=franchises&L=${encodeURIComponent(league.id)}&OVERLAY=1`;
  try {
    const res = await mflFetch({
      url, method: 'POST', ...cookies, timeoutMs: 20_000,
      body: new URLSearchParams({ DATA: picturesXml(rows) }).toString(),
    });
    const answer = readMflImportResult(await res.text(), res.status);
    if (!answer.refused) return null;
    console.warn('[mfl-team-pictures] refused:', answer.error ?? answer.reason);
    return 'MFL turned this down. It only takes pictures from the league’s commissioner, so sign in here with that MFL login and try again.';
  } catch (err) {
    return describeMflFailure(err).message;
  }
}

/** Write the pictures, one team first, and report what MFL really shows afterward. */
export async function writeMflPictures(
  league: LeagueDefinition,
  rows: PicturesByTeam,
  before: MflTeams,
  cookies: MflCookies,
  pause = 1500,
): Promise<PicturesResult> {
  const ids = Object.keys(rows).sort();
  const done: string[] = [];
  for (const batch of [ids.slice(0, 1), ids.slice(1)]) {
    if (!batch.length) continue;
    const refused = await writeOnce(league, Object.fromEntries(batch.map((id) => [id, rows[id]])), cookies);
    if (refused) return { done, error: refused };

    let landed: string[] = [];
    let after: MflTeams | null = null;
    for (let look = 0; look < 3 && landed.length < batch.length; look++) {
      if (look) await new Promise((r) => setTimeout(r, pause));
      after = (await readMflTeams(league, cookies)) ?? after;
      landed = batch.filter((id) => after?.pictures[id]?.icon === rows[id].icon && after.pictures[id].logo === rows[id].logo);
    }
    done.push(...landed);
    if (!after) return { done, error: 'MFL stopped answering, so we can’t tell if that worked. Check the league on MFL before trying again.' };
    if (Object.entries(before.names).some(([id, name]) => after!.names[id] !== name)) {
      return { done, error: 'Stopped: a team name on MFL changed while we were saving. Check the team names on MFL.' };
    }
    if (landed.length < batch.length) {
      return { done, error: `MFL didn’t save ${batch.length - landed.length === 1 ? 'one team’s picture' : `${batch.length - landed.length} teams’ pictures`}. Try again in a few minutes.` };
    }
  }
  return { done };
}
