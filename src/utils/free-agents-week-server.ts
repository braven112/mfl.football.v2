/**
 * Free Agents → the player sheet's "This week" context (server half).
 *
 * Rosters fills the sheet's This week from its own Coach columns
 * (`liftThisWeek`, src/utils/rosters/phone-sheet.ts). The free-agent tables
 * have no such columns, so the page ships the same facts once, per NFL club,
 * and the sheet looks the tapped player's club up at click time
 * (`freeAgentThisWeek`, src/utils/free-agents-sheet.ts).
 *
 * Same sources as Rosters, so the two sheets cannot disagree: odds and weather
 * through `loadLiveOddsData` (the one door every league uses, coach-data.ts),
 * and points allowed by position through `nfl-matchups`. ~32 clubs × a handful
 * of short strings, so the payload is a few KB.
 *
 * Never fatal: a failed load returns null and the sheet simply has no This
 * week, which is what every Free Agents sheet showed before.
 */

import { getCurrentWeek } from './current-week';
import { resolveStatsSeasonYear } from './stats-season.mjs';
import { loadLiveOddsData, type GameOdds } from './rosters/live-odds';
import { loadFantasyPointsAllowed, preloadFantasyPointsAllowed, getOpponentFpa } from './nfl-matchups';
import { normalizeTeamCode } from './nfl-logo';
import { teamSpread } from './rosters/phone-row';
import type { FaWeekContext, FaWeekTeam } from './free-agents-sheet';

/** Positions the free-agent tables carry; DEF has no points-allowed line. */
const FPA_POSITIONS = ['QB', 'RB', 'WR', 'TE', 'PK'] as const;

const overUnder = (m: GameOdds): string | null => {
  const t = String(m.overUnder ?? '').trim();
  return t && t !== 'N/A' ? t : null;
};

const weather = (m: GameOdds): string | null => {
  if (!m.weather) return null;
  const t = m.weather.temperature;
  const temp = typeof t === 'number' ? `${Math.round(t)}°` : '';
  const sky = m.weather.displayValue ?? '';
  return [temp, sky].filter(Boolean).join(' · ') || null;
};

export async function loadFreeAgentWeekContext(testDate?: Date | null): Promise<FaWeekContext | null> {
  try {
    const week = getCurrentWeek();
    const nflYear = resolveStatsSeasonYear(testDate ?? undefined);
    const [oddsMap] = await Promise.all([
      loadLiveOddsData(week),
      preloadFantasyPointsAllowed(nflYear).catch(() => undefined),
      preloadFantasyPointsAllowed(nflYear - 1).catch(() => undefined),
    ]);
    if (!oddsMap || !Object.keys(oddsMap).length) return null;
    const fpa = loadFantasyPointsAllowed(nflYear) ?? loadFantasyPointsAllowed(nflYear - 1);

    const teams: Record<string, FaWeekTeam> = {};
    for (const [key, m] of Object.entries(oddsMap)) {
      if (!m) continue;
      const club = normalizeTeamCode(key);
      const opp = normalizeTeamCode(m.opponent);
      const entry: FaWeekTeam = {
        opp: `${m.isHome ? 'vs' : '@'} ${opp}`,
        spread: teamSpread(m.spread, club, normalizeTeamCode)?.text ?? null,
        ou: overUnder(m),
        wx: weather(m),
      };
      const byPos: Record<string, [number, number]> = {};
      for (const pos of FPA_POSITIONS) {
        const f = getOpponentFpa(fpa, opp, pos);
        if (f) byPos[pos] = [f.rank, Math.round(f.avg * 10) / 10];
      }
      if (Object.keys(byPos).length) entry.fpa = byPos;
      // Store under every spelling a free-agent row might carry (MFL's JAC /
      // WAS and ESPN's JAX / WSH), so the client lookup is a plain read.
      for (const code of new Set([key.toUpperCase(), club])) teams[code] = entry;
    }
    return { week, teams };
  } catch (err) {
    console.error('[free-agents] This week context failed; the sheet will omit it', err);
    return null;
  }
}
