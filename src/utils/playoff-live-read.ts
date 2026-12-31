/**
 * One registry league's live read for one week, per franchise: points so
 * far, projected points still to come, the full-game projection of its
 * starters, and how many starters are still to finish.
 *
 * Shared by /api/playoff-live (the bracket pages' refresh) and the
 * combined-score playoff page's first paint and (readOutlookLive) the outlook's, so all read MFL the same way.
 * Starters only: a bench row would inflate the projection with points that
 * cannot score (live-scoring-view.ts, computeTeamTotals).
 *
 * `ok: false` when the live read failed, so a caller never mistakes an
 * outage for "nobody has scored" (docs/claude/rules/lineups.md).
 */
import type { LeagueDefinition } from '../config/leagues';
import { loadLiveScoringPayload } from './live-scoring-source';
import { loadLeagueProjections } from './broadcast-live-source';
import { projectPlayerRemaining } from './live-win-probability';
import type { LiveTeamRead } from './playoff-outlook';

export interface FranchiseWeekLive {
  live: number;
  remaining: number;
  projected: number;
  /** Starters whose NFL game is not over yet. */
  playersLeft: number;
  /** Starters MFL listed for this week; 0 = no lineup read, so never "done". */
  starters: number;
}

export async function readLeagueWeekLive(
  league: LeagueDefinition,
  year: number,
  week: number,
): Promise<{ ok: boolean; teams: Record<string, FranchiseWeekLive> }> {
  const [payload, projections] = await Promise.all([
    loadLiveScoringPayload({ leagueId: league.id, year, week }),
    loadLeagueProjections(
      {
        id: league.id,
        name: league.name,
        franchiseId: '',
        franchiseName: '',
        registered: league,
        host: league.mflHost,
        isSession: false,
      } as any,
      week,
      '',
      year,
    ),
  ]);
  if (!payload.ok) return { ok: false, teams: {} };

  const teams: Record<string, FranchiseWeekLive> = {};
  const ids = new Set([...Object.keys(payload.scores ?? {}), ...Object.keys(payload.players ?? {})]);
  for (const id of ids) {
    const rows = payload.players?.[id] ?? [];
    let remaining = 0;
    let projected = 0;
    let playersLeft = 0;
    for (const row of rows) {
      const full = projections.get(row.id) ?? row.projected ?? 0;
      projected += full;
      remaining += projectPlayerRemaining({ live: row.live, projected: full, secondsRemaining: row.secondsRemaining });
      if ((row.secondsRemaining ?? 0) > 0) playersLeft += 1;
    }
    const live = Number(payload.scores?.[id] ?? rows.reduce((s, r) => s + r.live, 0)) || 0;
    teams[id] = { live: Math.round(live * 100) / 100, remaining: round2(remaining), projected: round2(projected), playersLeft, starters: rows.length };
  }
  return { ok: true, teams };
}

/**
 * The same read for a page's FIRST paint, so a hero never prints a season-only
 * percentage and then changes it. Capped: past `capMs` (or on a failed read)
 * the page renders without it and the browser's refresh fills it in.
 */
export async function readOutlookLive(
  league: LeagueDefinition | undefined,
  year: number,
  week: number | null,
  capMs = 1500,
): Promise<Record<string, LiveTeamRead> | null> {
  if (!league || week === null) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), capMs);
  });
  const read = readLeagueWeekLive(league, year, week)
    .then((r) => (r.ok ? r.teams : null))
    .catch(() => null);
  return Promise.race([read, cap]).finally(() => clearTimeout(timer));
}

function round2(x: number) {
  return Math.round(x * 100) / 100;
}
