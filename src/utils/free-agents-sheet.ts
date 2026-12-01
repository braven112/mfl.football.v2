/**
 * Free Agents → the player sheet's opt-in payload.
 *
 * Free Agents opens the same PlayerDetailsModal as Rosters. Until Dec 2026 it
 * sent none of the opt-in fields, so its sheet was the plain, untabbed one
 * while Rosters had the tabbed sheet with the compact hero row. Brandon asked
 * for the Roster sheet everywhere; this is the Free Agents half, shared by
 * TheLeague's page (src/pages/theleague/players.astro) and every other
 * league's (FreeAgentsPage.astro).
 *
 * A free agent has no contract and no coach columns, so the sheet is Summary +
 * Game log (`tabbed`, the AFL roster's shape) and carries My Rank. Watch and
 * Claim / Bid are the modal's own built-in actions; the hero row lays them out
 * the Roster way for any tabbed sheet.
 *
 * Like the roster lifters (src/utils/rosters/phone-sheet.ts), it READS THE ROW
 * at click time, so the sheet cannot disagree with the table the viewer tapped.
 */

import type { PlayerModalData } from './player-modal-trigger';

/**
 * The row's My Rank, as the table shows it. The free-agent tables render one
 * ranking column per board; the composite (My Rank) wins when present, else
 * the first ranking column. A dash means "unranked" and is no rank at all.
 */
export function liftFreeAgentRank(row: ParentNode | null): string | null {
  if (!row) return null;
  const cell = row.querySelector<HTMLElement>('td.col-ranking-composite')
    ?? row.querySelector<HTMLElement>('td.col-my-rank')
    ?? row.querySelector<HTMLElement>('td.col-group--rankings');
  const text = cell?.textContent?.trim() ?? '';
  return text && text !== '-' ? text : null;
}

export function buildFreeAgentSheetFields(
  row: ParentNode | null,
): Pick<PlayerModalData, 'tabbed' | 'sheetTab' | 'myRank'> {
  return {
    tabbed: true,
    sheetTab: 'summary',
    myRank: liftFreeAgentRank(row),
  };
}
