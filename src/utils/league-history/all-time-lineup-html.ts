/**
 * The All-Time Tournament lineup's rows and player list as HTML strings: one
 * builder for the server's first paint and every client re-render, so the two
 * cannot disagree. Styles: `att-*` in AllTimeLineupEditor.astro.
 */
import { buildPlayerCellHTML, escapeHtml } from '../player-cell-html';
import { LINEUP_CAP, secondChanceGain } from './all-time-lineup.mjs';
import { positionLabel } from './all-time-team.mjs';
import type { AllTimeIdentity } from './all-time-data';
import type { LineupSlot, PoolPlayer } from './all-time-tournament-store';

export type EditorPlayer = Omit<PoolPlayer, 'weeks'>;
type Identities = Record<string, AllTimeIdentity>;

export const fmt1 = (n: number) => n.toFixed(1);

const WIDTH = 240;

/** Every real game as a dot on one 0-to-`top` line, with a tick at the average: bunched is steady, scattered is boom or bust. */
function gameDots(p: EditorPlayer, top: number) {
  const x = (score: number) => (4 + (Math.max(0, Math.min(top, score)) / top) * (WIDTH - 8)).toFixed(1);
  const dots = p.games.map((g) => `<circle cx="${x(g)}" cy="7" r="3"/>`).join('');
  return `<svg class="att-dots" viewBox="0 0 ${WIDTH} 14" preserveAspectRatio="none" aria-hidden="true"><path class="att-dots__line" d="M4 7H${WIDTH - 4}"/>${dots}<path class="att-dots__avg" d="M${x(p.avg)} 1V13"/></svg>`;
}

function playerBody(p: EditorPlayer, identities: Identities, top: number) {
  const id = identities[p.pid];
  return (
    buildPlayerCellHTML({
      name: p.name,
      position: positionLabel(p.position),
      nflTeam: id?.nflTeam,
      headshot: id?.headshot,
      mflId: p.pid,
      espnId: id?.nflEspnId ?? undefined,
      size: 'compact',
      className: 'att-player__cell',
    }) +
    `<span class="att-player__avg"><b>${fmt1(p.avg)}</b><span class="att-muted">${p.year}</span></span>` +
    `<span class="att-player__spread">${gameDots(p, top)}<span class="att-muted">±${fmt1(p.spread)}, ${fmt1(p.low)} to ${fmt1(p.high)}</span></span>`
  );
}

/** One lineup spot: a button that opens the player list for it. */
export function lineupRowHTML(slot: LineupSlot, index: number, player: EditorPlayer | undefined, second: boolean, identities: Identities, top: number) {
  const label = `<span class="att-spot__slot">${escapeHtml(slot.label)}${second ? '<span class="att-spot__second">2nd chance</span>' : ''}</span>`;
  return `<li><button type="button" class="att-player att-spot" data-spot="${index}">${label}${
    player ? playerBody(player, identities, top) : '<span class="att-muted">Pick a player</span>'
  }</button></li>`;
}

/** One player season in the list. `taken`: this player already holds another spot. */
export function choiceRowHTML(p: EditorPlayer, state: { taken: boolean; current: boolean }, identities: Identities, top: number) {
  const mark = state.current ? 'aria-current="true"' : state.taken ? 'disabled' : '';
  return `<li><button type="button" class="att-player att-choice" data-key="${escapeHtml(p.key)}" ${mark}>${playerBody(p, identities, top)}${
    state.taken ? '<span class="att-choice__taken att-muted">Already in your lineup</span>' : ''
  }</button></li>`;
}

/** The cap meter: the lineup's total, what is left, and how full the bar is. */
export function capMeter(players: Array<EditorPlayer | undefined>) {
  const total = players.reduce((n, p) => n + Math.round((p?.avg ?? 0) * 10), 0) / 10;
  const room = Math.round((LINEUP_CAP - total) * 10) / 10;
  return {
    total: fmt1(total),
    room: room < 0 ? `${fmt1(-room)} over the cap` : `${fmt1(room)} left`,
    over: room < 0,
    fill: `${Math.min(100, (total / LINEUP_CAP) * 100)}%`,
  };
}

/** The second-chance choices: the lineup, each with what a second draw is worth to him. */
export const secondOptionsHTML = (players: Array<EditorPlayer | undefined>, second: string | null) =>
  players
    .filter((p): p is EditorPlayer => Boolean(p))
    .map(
      (p) =>
        `<option value="${escapeHtml(p.key)}"${p.key === second ? ' selected' : ''}>${escapeHtml(p.name)}, +${fmt1(secondChanceGain(p.games))} on average</option>`,
    )
    .join('');
