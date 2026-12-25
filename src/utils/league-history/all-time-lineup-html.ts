/**
 * The All-Time Tournament's own pieces of the Set Lineup page as HTML strings:
 * one builder for the server's first paint and every client re-render, so the
 * two cannot disagree. Styles: AllTimeLineupPanel.astro.
 */
import type { LineupPlayer } from '../../types/lineups';
import { escapeHtml } from '../player-cell-html';
import { LINEUP_CAP, secondChanceGain } from './all-time-lineup.mjs';

const fmt1 = (n: number) => n.toFixed(1);
const WIDTH = 240;

/**
 * Every real game as a dot on one 0-to-`top` line, with a tick at the average:
 * bunched is steady, scattered is boom or bust. For the player sheet.
 */
export function gameDotsHTML(p: LineupPlayer, top: number): string {
  const s = p.season;
  if (!s?.games.length) return '';
  const x = (score: number) => (4 + (Math.max(0, Math.min(top, score)) / top) * (WIDTH - 8)).toFixed(1);
  const dots = s.games.map((g) => `<circle cx="${x(g)}" cy="7" r="3"/>`).join('');
  return `<div class="att-games"><svg class="att-dots" viewBox="0 0 ${WIDTH} 14" preserveAspectRatio="none" aria-hidden="true"><path class="att-dots__line" d="M4 7H${WIDTH - 4}"/>${dots}<path class="att-dots__avg" d="M${x(p.projection ?? 0)} 1V13"/></svg><span class="att-games__text">${s.year}, ${fmt1(s.low)} to ${fmt1(s.high)}</span></div>`;
}

/** The right side of a starter row: which season, how much he swings, and his average (or the game he drew). */
export function seasonGameHTML(p: LineupPlayer): string {
  const s = p.season!;
  return (
    `<div class="lineup-slot__opp"><span class="ui-badge ui-badge--warning att-second-badge">2nd chance</span><span class="lineup-slot__opp-prefix">${s.year}${s.week ? `, Week ${s.week}` : ''}</span></div>` +
    `<div class="lineup-slot__meta">${s.week ? '' : `<span class="lineup-slot__time">±${fmt1(s.spread)}</span>`}<span class="lineup-slot__proj">${fmt1(p.projection ?? 0)}</span></div>`
  );
}

/** What a screen reader hears for the same row. */
export const seasonLabel = (p: LineupPlayer) =>
  p.season!.week
    ? `${p.season!.year}, Week ${p.season!.week}, scored ${fmt1(p.projection ?? 0)}`
    : `${p.season!.year}, averages ${fmt1(p.projection ?? 0)}, from ${fmt1(p.season!.low)} to ${fmt1(p.season!.high)}`;

/** The cap meter: the lineup's total, what is left, and how full the bar is. */
export function capMeter(players: Array<LineupPlayer | null | undefined>) {
  const total = players.reduce((n, p) => n + Math.round((p?.projection ?? 0) * 10), 0) / 10;
  const room = Math.round((LINEUP_CAP - total) * 10) / 10;
  return {
    total: fmt1(total),
    room: room < 0 ? `${fmt1(-room)} over the cap` : `${fmt1(room)} left`,
    over: room < 0,
    fill: `${Math.min(100, (total / LINEUP_CAP) * 100)}%`,
  };
}

/** The second-chance choices: the lineup, each with the points a second draw adds on average. */
export const secondOptionsHTML = (players: Array<LineupPlayer | null | undefined>, second: string | null) =>
  players
    .filter((p): p is LineupPlayer => Boolean(p?.season))
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}"${p.id === second ? ' selected' : ''}>${escapeHtml(p.name)} (+${fmt1(secondChanceGain(p.season!.games))})</option>`,
    )
    .join('');

/** The bench: each other player's best season, best first. */
export function benchSeasons(roster: LineupPlayer[], seatedIds: Array<string | null>): LineupPlayer[] {
  const pidOf = new Map(roster.map((p) => [p.id, p.season!.pid]));
  const seen = new Set(seatedIds.map((id) => (id ? pidOf.get(id) : undefined)));
  return [...roster]
    .sort((a, b) => (b.projection ?? 0) - (a.projection ?? 0))
    .filter((p) => !seen.has(p.season!.pid) && seen.add(p.season!.pid));
}
