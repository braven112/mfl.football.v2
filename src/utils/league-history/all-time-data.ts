/**
 * What the all-time team needs beyond the League History dataset, read once
 * for the two pages that show it: the franchise page and the leaderboard.
 *
 * Every file is optional. A league without the player file or the lineup
 * setting has no all-time teams (`players` or `slots` null), and a league with
 * no identity file reads as no photos, never a broken page.
 */
import type { CanonicalLeagueSlug } from '../../config/leagues';
import { getLeagueBySlug } from '../../config/leagues';
import { combinedPlayoffWeekKeys } from '../combined-playoff-core.mjs';
import { loadLeagueData } from '../league-data';
import { getGlobalPlayerMap, getPlayerMap, preloadPlayerIdentity } from '../player-map';
import { lineupSlots } from './all-time-team.mjs';

export interface AllTimeIdentity {
  headshot?: string;
  nflEspnId?: string | null;
  nflTeam?: string;
}

const safeMap = (read: () => Map<string, any>) => {
  try {
    return read();
  } catch {
    return new Map<string, any>();
  }
};

/** `years`: every season the page may cover; the latest one's lineup setting is used. */
export async function loadAllTimeData(leagueSlug: CanonicalLeagueSlug, years: number[], latestYear = years.at(-1)) {
  const league = getLeagueBySlug(leagueSlug)!;
  const [players, leagueSettings] = await Promise.all([
    loadLeagueData<any>(`${league.dataPath}/derived/league-history-players.json`).catch(() => null),
    latestYear ? loadLeagueData<any>(`${league.dataPath}/mfl-feeds/${latestYear}/league.json`).catch(() => null) : null,
    latestYear ? preloadPlayerIdentity([latestYear]).catch(() => undefined) : undefined,
  ]);
  // A combined-score playoff (Archie's) has no playoff games to find in the
  // history, so its playoff weeks come from the league's rules and frozen fields
  // (Brandon, 2026-12-21: "Archies does have playoff weeks ... use those").
  const rules = league.combinedPlayoff;
  const fields = Object.fromEntries(
    await Promise.all(
      years
        .filter((y) => rules && y >= (rules.qualifiersSince ?? 0))
        .map(async (y) => [y, await loadLeagueData<any>(`src/data/playoff-fields/${league.slug}-${y}.json`).catch(() => null)]),
    ),
  );
  const past = rules ? await loadLeagueData<any>(`src/data/playoff-fields/${league.slug}-past.json`).catch(() => null) : null;

  // Today's feed first (an active player's ESPN headshot), then every season
  // the league has played (a retired player's MFL photo and real position).
  const currentPlayers = latestYear ? safeMap(() => getPlayerMap(latestYear)) : new Map<string, any>();
  const pastPlayers = safeMap(() => getGlobalPlayerMap(leagueSlug));

  return {
    players,
    slots: lineupSlots((leagueSettings?.league ?? leagueSettings)?.starters),
    positionOf: (pid: string): string | undefined => pastPlayers.get(pid)?.position,
    playoffWeeksOf: (franchiseId: string, inView: number[]): Set<string> =>
      combinedPlayoffWeekKeys({ rules, seeding: league.standingsSeeding, fields, past, franchiseId, years: inView }),
    /** Only the picked players' photos travel to the page. */
    identitiesFor(lineups: Iterable<Array<{ player: { pid: string } | null }>>): Record<string, AllTimeIdentity> {
      const out: Record<string, AllTimeIdentity> = {};
      for (const lineup of lineups) {
        for (const { player } of lineup) {
          const id = player ? (currentPlayers.get(player.pid) ?? pastPlayers.get(player.pid)) : undefined;
          if (player && id) out[player.pid] = { headshot: id.headshot, nflEspnId: id.nflEspnId, nflTeam: id.nflTeam };
        }
      }
      return out;
    },
  };
}
