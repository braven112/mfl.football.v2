/**
 * Auto-sub — one run of the swap job, for every league that has the feature
 * and at least one owner who opted in. Called by `api/cron/auto-sub.ts` on
 * the minute ticks `autoSubDecision` picks (fixed checkpoints before each
 * kickoff).
 *
 * Per league: read this week's saved lineups (weeklyResults), the live
 * rosters, MFL's injury report and this week's NFL kickoffs, all LIVE — a
 * swap must never be decided on a stale picture. Any of those missing skips
 * the league for this tick; the next checkpoint retries. Then, per opted-in
 * team, `planAutoSubs` names the swaps and the misses, the swaps go to MFL in
 * ONE lineup write with the owner's own stored login, and every outcome is
 * pushed once.
 *
 * Writes go through `submitLineupToMfl` — the one lineup writer — so MFL's
 * error-as-HTTP-200 is read the same way as on Set Lineup
 * (docs/claude/rules/lineups.md). Staging and preview deployments refuse
 * MFL writes and pushes at the transport, so only production swaps.
 */

import { ALL_LEAGUES, type LeagueDefinition } from '../config/leagues';
import { getLeagueYearForSlug } from './league-year';
import { getCurrentWeekForYear } from './current-week';
import { getPlayerMap, preloadPlayerIdentity } from './player-map';
import { normalizeTeamCode } from './nfl-logo';
import { parseInjuries } from './live/mfl-players';
import { findWeekResultsEntry, extractLineupStarters } from './lineup-sources';
import { deriveLineupSlots, normalizeLineupPosition, type LineupSlotLayout } from './lineup-slots';
import { loadLeagueData } from './league-data';
import { submitLineupToMfl } from './lineup-write';
import { sendPushToFranchise, type PushPayload } from './push-sender';
import { leaguePushBadge, leaguePushIcon } from './push-notify-trade';
import { loadTeamNameMap } from './owner-trade-reports';
import {
  describeMiss,
  planAutoSubs,
  type AutoSubMiss,
  type AutoSubPlayer,
  type AutoSubSwap,
} from './auto-sub-rules';
import { claimOutcome, listEnabledFranchises, readCredential, readSettings } from './auto-sub-store';

export interface AutoSubTeamResult {
  league: string;
  franchiseId: string;
  swaps: number;
  misses: number;
  wrote: boolean;
  error?: string;
}

export interface AutoSubRunResult {
  leagues: string[];
  skipped: { league: string; reason: string }[];
  teams: AutoSubTeamResult[];
}

function asArray<T>(v: T | T[] | null | undefined): T[] {
  if (Array.isArray(v)) return v;
  return v ? [v] : [];
}

async function fetchJson(url: string): Promise<any | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const body = await res.json();
    // MFL answers a throttled or malformed request with HTTP 200 + { error }.
    if (!body || typeof body !== 'object' || 'error' in body) return null;
    return body;
  } catch {
    return null;
  }
}

/** NFL team → kickoff (epoch seconds) for one week's `nflSchedule` export. */
export function kickoffsByTeam(payload: any): Map<string, number> {
  const out = new Map<string, number>();
  for (const game of asArray<any>(payload?.nflSchedule?.matchup)) {
    const kickoff = parseInt(game?.kickoff, 10) || 0;
    if (!kickoff) continue;
    for (const t of asArray<any>(game?.team)) {
      if (t?.id) out.set(normalizeTeamCode(String(t.id)), kickoff);
    }
  }
  return out;
}

/** Franchise id → player ids on the ACTIVE roster (MFL status ROSTER). */
export function activeRosters(payload: any): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const f of asArray<any>(payload?.rosters?.franchise)) {
    if (!f?.id) continue;
    const ids = new Set<string>();
    for (const p of asArray<any>(f.player)) {
      if (p?.id && (p.status === 'ROSTER' || p.status === undefined)) ids.add(String(p.id));
    }
    out.set(String(f.id), ids);
  }
  return out;
}

async function layoutFor(league: LeagueDefinition, year: number): Promise<LineupSlotLayout> {
  const data = await loadLeagueData<any>(`${league.dataPath}/mfl-feeds/${year}/league.json`).catch(() => null);
  return deriveLineupSlots(data?.league?.starters);
}

const label = (p: AutoSubPlayer | undefined, fallbackId: string) =>
  p ? `${normalizeLineupPosition(p.position)}, ${p.name}` : `Player ${fallbackId}`;

function payloadBase(league: LeagueDefinition, week: number, tagSuffix: string): Pick<PushPayload, 'url' | 'tag' | 'icon' | 'badge'> {
  return {
    // Bare: the service worker resolves it against the league's own domain.
    url: `/lineup?week=${week}`,
    tag: `auto-sub-${league.slug}-w${week}-${tagSuffix}`,
    icon: leaguePushIcon(league.navSlug),
    badge: leaguePushBadge(league.navSlug),
  };
}

export function swapPayload(
  league: LeagueDefinition,
  week: number,
  teamName: string,
  swap: AutoSubSwap,
  players: ReadonlyMap<string, AutoSubPlayer>,
): PushPayload {
  const out = players.get(swap.outId);
  const inn = players.get(swap.inId);
  return {
    title: `Auto-sub: ${inn?.name ?? 'your backup'} is in`,
    body: `${label(out, swap.outId)} is ${swap.status}, so ${label(inn, swap.inId)} now starts for ${teamName} in Week ${week}.`,
    ...payloadBase(league, week, `swap-${swap.outId}`),
  };
}

export function missPayload(
  league: LeagueDefinition,
  week: number,
  miss: AutoSubMiss,
  players: ReadonlyMap<string, AutoSubPlayer>,
): PushPayload {
  const out = players.get(miss.outId);
  return {
    title: `${out?.name ?? 'A starter'} is ${miss.status}. No auto-sub made`,
    body: `${describeMiss(miss.reason)} Set your Week ${week} lineup before his game locks.`,
    ...payloadBase(league, week, `miss-${miss.outId}`),
  };
}

export function failurePayload(league: LeagueDefinition, week: number, reason: 'signin' | 'mfl', detail?: string): PushPayload {
  return reason === 'signin'
    ? {
        title: 'Auto-sub needs you to sign in again',
        body: `A starter is ruled out, but your MFL sign-in has expired, so auto-sub could not swap in your backup. Sign in and set your Week ${week} lineup.`,
        ...payloadBase(league, week, 'signin'),
      }
    : {
        title: 'Auto-sub could not update your lineup',
        body: `MFL refused the swap${detail ? ` (${detail})` : ''}. Set your Week ${week} lineup before kickoff.`,
        ...payloadBase(league, week, 'mfl'),
      };
}

async function push(league: LeagueDefinition, franchiseId: string, payload: PushPayload) {
  await sendPushToFranchise(league.id, franchiseId, payload, 'auto-sub').catch(() => undefined);
}

export async function runAutoSubForLeague(league: LeagueDefinition, now: Date = new Date()): Promise<{ skipped?: string; teams: AutoSubTeamResult[] }> {
  const enabled = await listEnabledFranchises(league.id);
  if (enabled.length === 0) return { skipped: 'no owner has auto-sub on', teams: [] };

  const year = getLeagueYearForSlug(league.slug, now);
  const week = getCurrentWeekForYear(year);
  const base = `https://api.myfantasyleague.com/${year}/export`;
  const [schedule, injuriesPayload, results, rosters, layout] = await Promise.all([
    fetchJson(`${base}?TYPE=nflSchedule&W=${week}&JSON=1`),
    fetchJson(`${base}?TYPE=injuries&JSON=1`),
    fetchJson(`${base}?TYPE=weeklyResults&L=${league.id}&W=${week}&JSON=1`),
    fetchJson(`${base}?TYPE=rosters&L=${league.id}&JSON=1`),
    layoutFor(league, year),
    preloadPlayerIdentity([year]).catch(() => undefined),
  ]);
  if (!schedule || !injuriesPayload || !results || !rosters) {
    return { skipped: 'an MFL read failed; the next checkpoint retries', teams: [] };
  }

  const kickoffByTeam = kickoffsByTeam(schedule);
  const injuries = new Map([...parseInjuries(injuriesPayload)].map(([id, v]) => [id, v.status]));
  const rosterByFranchise = activeRosters(rosters);
  const weekEntry = findWeekResultsEntry(results, week, { allowUnlabeled: true });
  const identity = getPlayerMap(year);
  const players = new Map<string, AutoSubPlayer>();
  for (const [id, p] of identity) {
    players.set(id, { id, name: p.name, position: normalizeLineupPosition(p.position), nflTeam: normalizeTeamCode(p.nflTeam) });
  }
  const names = new Map([...(await loadTeamNameMap(league.id))].map(([name, id]) => [id, name]));
  const nowS = Math.floor(now.getTime() / 1000);

  const teams: AutoSubTeamResult[] = [];
  for (const franchiseId of enabled) {
    const settings = await readSettings(league.id, franchiseId);
    if (!settings.enabled) continue;
    const starters = extractLineupStarters(weekEntry, franchiseId).map((s) => s.id);
    // No lineup on file: there is nothing of the owner's to edit.
    if (starters.length === 0) continue;

    const plan = planAutoSubs({
      starters,
      activeRoster: rosterByFranchise.get(franchiseId) ?? new Set(),
      backups: settings.backups,
      players,
      injuries,
      kickoffByTeam,
      layout,
      now: nowS,
    });
    const result: AutoSubTeamResult = { league: league.slug, franchiseId, swaps: 0, misses: plan.misses.length, wrote: false };
    teams.push(result);

    for (const miss of plan.misses) {
      if (await claimOutcome(league.id, year, week, `${franchiseId}:miss:${miss.outId}:${miss.reason}`)) {
        await push(league, franchiseId, missPayload(league, week, miss, players));
      }
    }
    if (plan.swaps.length === 0) continue;

    const cred = await readCredential(league.id, franchiseId);
    if (!cred) {
      result.error = 'no stored sign-in';
      if (await claimOutcome(league.id, year, week, `${franchiseId}:signin`)) {
        await push(league, franchiseId, failurePayload(league, week, 'signin'));
      }
      continue;
    }

    const write = await submitLineupToMfl({
      week,
      starters: plan.starters,
      leagueId: league.id,
      year,
      ownerCookie: cred.cookie,
      mflHost: league.mflHost,
      irEligibleStatuses: league.irEligibleInjuryStatuses,
    });
    if (!write.ok) {
      result.error = write.error;
      // A transport refusal (staging) is not the owner's problem — stay quiet.
      if (!write.blocked && (await claimOutcome(league.id, year, week, `${franchiseId}:mfl:${plan.swaps.map((s) => s.outId).join(',')}`))) {
        await push(league, franchiseId, failurePayload(league, week, 'mfl', write.error));
      }
      continue;
    }

    result.wrote = true;
    result.swaps = plan.swaps.length;
    const teamName = names.get(franchiseId) ?? 'your team';
    for (const swap of plan.swaps) {
      if (await claimOutcome(league.id, year, week, `${franchiseId}:swap:${swap.outId}:${swap.inId}`)) {
        await push(league, franchiseId, swapPayload(league, week, teamName, swap, players));
      }
    }
  }
  return { teams };
}

export async function runAutoSub(now: Date = new Date()): Promise<AutoSubRunResult> {
  const leagues = ALL_LEAGUES.filter((l) => l.features.autoSub);
  const out: AutoSubRunResult = { leagues: leagues.map((l) => l.slug), skipped: [], teams: [] };
  for (const league of leagues) {
    try {
      const r = await runAutoSubForLeague(league, now);
      if (r.skipped) out.skipped.push({ league: league.slug, reason: r.skipped });
      out.teams.push(...r.teams);
    } catch (err) {
      console.error(`[auto-sub] ${league.slug} run failed:`, err instanceof Error ? err.message : 'unknown');
      out.skipped.push({ league: league.slug, reason: 'run failed' });
    }
  }
  return out;
}
