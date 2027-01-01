/**
 * Players dropped after Week 14: a one-year signing, no franchise tag, free
 * agents at season's end.
 *
 * https://www.theleague.us/rules#in-season-free-agent-blind-bidding-process
 *
 * MFL stores no flag for this, so it is read off the league year's
 * transactions. The restriction follows the PLAYER: whoever rosters him later,
 * by pickup or by trade, holds the same one-year deal.
 *
 * Plain .mjs so the app and the headless Schefter scan share one rule.
 */
import { parseRosterMove } from '../../scripts/lib/roster-move-parse.mjs';
import { nflWeekStartIsoDate, pacificInstant, shiftIsoDate } from './nfl-week-starts.mjs';

const CUTOFF_WEEK = 14;
const CUTOFF_TIME_PT = { hour: 10, minute: 0 };

// An auction row's second segment is a PRICE, so only these types name a cut.
const DROP_TYPES = new Set(['FREE_AGENT', 'WAIVER', 'BBID_WAIVER']);

export const LATE_SEASON_DROP_MESSAGE =
  'Players dropped after Week 14 can only be signed for one year. They cannot be tagged or extended.';

/**
 * Sunday of Week 14, 10:00am PT.
 * @param {number} leagueYear
 * @returns {Date}
 */
export function lateSeasonDropCutoff(leagueYear) {
  const weekStart = nflWeekStartIsoDate(leagueYear, CUTOFF_WEEK);
  const weekday = new Date(`${weekStart}T00:00:00Z`).getUTCDay();
  return pacificInstant(shiftIsoDate(weekStart, (7 - weekday) % 7), CUTOFF_TIME_PT);
}

/**
 * Ids of every player dropped after the cutoff.
 * @param {ReadonlyArray<{ type?: string, timestamp?: string | number, transaction?: string }>} transactions
 *   raw MFL rows from `leagueYear`'s own feed
 * @param {number} leagueYear
 * @returns {Set<string>}
 */
export function lateSeasonDropIds(transactions, leagueYear) {
  const cutoff = lateSeasonDropCutoff(leagueYear).getTime();
  const ids = new Set();
  for (const row of transactions ?? []) {
    if (!DROP_TYPES.has(String(row?.type))) continue;
    if (!(Number(row.timestamp) * 1000 > cutoff)) continue;
    for (const id of parseRosterMove(row.transaction ?? '').droppedIds) ids.add(id);
  }
  return ids;
}
