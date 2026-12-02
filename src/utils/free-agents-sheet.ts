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
 * A free agent has no contract, so the sheet is Summary + Game log (`tabbed`,
 * the AFL roster's shape) and carries My Rank and This week. Watch and
 * Claim / Bid are the modal's own built-in actions; the hero row lays them out
 * the Roster way for any tabbed sheet.
 *
 * Like the roster lifters (src/utils/rosters/phone-sheet.ts), it READS THE ROW
 * at click time, so the sheet cannot disagree with the table the viewer tapped.
 */

import type { PlayerModalData, SheetFact, ThisWeekData } from './player-modal-trigger';
import { normalizeTeamCode } from './nfl-logo';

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

/**
 * One NFL club's game this week, as the page ships it. Built on the server by
 * `loadFreeAgentWeekContext` (free-agents-week-server.ts) from the same odds,
 * weather and points-allowed data the roster rows use.
 */
export interface FaWeekTeam {
  /** "vs TB" / "@ KC". */
  opp: string;
  /** This club's line, signed the way the roster rows sign it. */
  spread?: string | null;
  ou?: string | null;
  /** "41° · Partly Cloudy". */
  wx?: string | null;
  /** Points the opponent allows, by fantasy position: [rank, avg]. */
  fpa?: Record<string, [number, number]>;
}

export interface FaWeekContext {
  week: number;
  /** Keyed by club code, under both MFL's and ESPN's spelling. */
  teams: Record<string, FaWeekTeam>;
}

const NO_CLUB = new Set(['FA', 'FA*', 'NFL']);

/** The id of the page's JSON island; read per call (ClientRouter swaps it). */
export const FA_WEEK_CONTEXT_ID = 'fa-week-context';

/**
 * Summary › This week for a free agent, with the roster sheet's labels so the
 * two read the same. A club the slate does not list is on a bye; no context at
 * all (the load failed, or no slate) means no section.
 */
export function freeAgentThisWeek(
  ctx: FaWeekContext | null | undefined,
  team: string | null | undefined,
  position: string | null | undefined,
): ThisWeekData | null {
  if (!ctx?.teams || !team) return null;
  const code = String(team).toUpperCase();
  const club = normalizeTeamCode(code);
  // An unsigned player (MFL's FA / FA*, drawn as the NFL shield) has no club,
  // so he has no game — which is not the same as a bye.
  if (!club || NO_CLUB.has(code) || NO_CLUB.has(club)) return null;
  const game = ctx.teams[code] ?? ctx.teams[club];
  if (!game) return { rows: [], empty: 'Bye week — no game this week.' };

  const rows: SheetFact[] = [];
  const push = (label: string, value: string | null | undefined) => {
    if (value) rows.push({ label, value });
  };
  push('Opponent', game.opp);
  push('Spread', game.spread);
  const fpa = game.fpa?.[String(position ?? '').toUpperCase()];
  if (fpa) {
    push('Opp rank vs pos', `#${fpa[0]}`);
    push('Opp avg allowed', fpa[1].toFixed(1));
  }
  push('O/U', game.ou);
  push('Weather', game.wx);
  return { rows };
}

/** The page's This week context, or null when it shipped none. */
export function readFreeAgentWeekContext(doc: Document = document): FaWeekContext | null {
  const el = doc.getElementById(FA_WEEK_CONTEXT_ID);
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as FaWeekContext | null;
  } catch {
    return null;
  }
}

export function buildFreeAgentSheetFields(
  row: ParentNode | null,
  data?: Pick<PlayerModalData, 'nflTeam' | 'position'>,
  week?: FaWeekContext | null,
): Pick<PlayerModalData, 'tabbed' | 'sheetTab' | 'myRank' | 'thisWeek' | 'hideFreeAgentContract'> {
  return {
    tabbed: true,
    hideFreeAgentContract: true,
    sheetTab: 'summary',
    myRank: liftFreeAgentRank(row),
    thisWeek: freeAgentThisWeek(week, data?.nflTeam, data?.position),
  };
}
