/** Server read behind late-season-drop.mjs: the synced feed plus MFL's last few days. */
import { getLeagueById } from '../config/leagues';
import type { MFLRawTransaction } from '../types/contract-eligibility';
import { lateSeasonDropCutoff, lateSeasonDropIds } from './late-season-drop.mjs';
import { loadLeagueData } from './league-data';
import { getCachedRecentTransactions, mergeTransactionRows } from './mfl-transactions-cache';

export interface LateSeasonDrops {
  ids: Set<string>;
  /** False when a source could not be read, so a missing id proves nothing. */
  complete: boolean;
}

export async function loadLateSeasonDrops(
  leagueId: string,
  leagueYear: number,
  now: Date = new Date(),
): Promise<LateSeasonDrops> {
  if (now < lateSeasonDropCutoff(leagueYear)) return { ids: new Set(), complete: true };

  const dataPath = getLeagueById(leagueId)?.dataPath;
  const [feed, live] = await Promise.all([
    dataPath
      ? loadLeagueData<any>(`${dataPath}/mfl-feeds/${leagueYear}/transactions.json`).catch(() => null)
      : null,
    getCachedRecentTransactions(String(leagueYear), leagueId),
  ]);
  const raw = feed?.transactions?.transaction;
  const synced: MFLRawTransaction[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return {
    ids: lateSeasonDropIds(mergeTransactionRows(synced, live), leagueYear),
    complete: Boolean(feed && live),
  };
}
