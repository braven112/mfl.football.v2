/**
 * One registry league's live read for one week, per franchise: points so
 * far, projected points still to come, the full-game projection of its
 * starters, and how many starters are still to finish.
 *
 * Shared by /api/playoff-live (the bracket pages' refresh) and the
 * combined-score playoff page's first paint, so both read MFL the same way.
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
    teams[id] = { live: Math.round(live * 100) / 100, remaining: round1(remaining), projected: round1(projected), playersLeft, starters: rows.length };
  }
  return { ok: true, teams };
}

function round1(x: number) {
  return Math.round(x * 10) / 10;
}
