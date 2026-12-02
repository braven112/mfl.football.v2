/**
 * TheLeague Front Office → the player sheet's actions.
 *
 * Front Office cards each carry their own action button for a player
 * (Veteran extension's +1 / +2 yrs and Extend, Franchise Tag's Tag, the
 * extension candidates' Extend). Brandon (2026-12-01): those actions belong
 * in the player sheet, as on Rosters. For those the sheet never writes: each
 * closes the sheet and presses the card's OWN button, so every confirm step,
 * cap check and declaration stays exactly where it lives today.
 *
 * Cut is the exception (Brandon, 2026-12-02): the Cuts card has no button of
 * its own any more, so the sheet IS the cut flow: Cut, then Confirm cut
 * naming the dead money, then `/api/cut-player`.
 *
 * Collected across the whole page by player id, so the sheet offers every
 * action the page has for him, whichever card was tapped.
 */

import type { PlayerModalData, SheetAction, SheetActionApi } from './player-modal-trigger';
import { formatSalaryCompact } from './contract-actions-client';

interface FoAction {
  action: SheetAction;
  run: () => void;
}

const cssId = (id: string) => id.replace(/[^0-9A-Za-z_-]/g, '');

/** The card's own confirm appears beside its button, so bring it on screen. */
const reveal = (el: Element) => el.scrollIntoView({ block: 'center', behavior: 'smooth' });

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Every Front Office action on the page for one player, in card order. */
export function collectFrontOfficeActions(root: ParentNode, playerId: string): FoAction[] {
  const id = cssId(playerId);
  if (!id) return [];
  const out: FoAction[] = [];

  // Veteran extension: one action per term, each picks the term then files.
  const vxcRow = root.querySelector<HTMLElement>(`[data-vxc-row][data-player-id="${id}"]`);
  const extend = vxcRow?.querySelector<HTMLButtonElement>('[data-vxc-extend]');
  if (vxcRow && extend && !extend.disabled) {
    vxcRow.querySelectorAll<HTMLButtonElement>('[data-vxc-term]').forEach((term) => {
      const years = term.dataset.vxcTerm ?? '';
      const price = vxcRow.querySelector(`[data-vxc-price="${cssId(years)}"] .vxc__new`);
      out.push({
        action: {
          id: `fo-vxc-${years}`,
          label: `Veteran extension, +${years} ${years === '1' ? 'yr' : 'yrs'}`,
          desc: text(price) || undefined,
          icon: 'icon-coin',
        },
        run: () => {
          reveal(vxcRow);
          term.click();
          extend.click();
        },
      });
    });
  }

  // Franchise tag and the extension candidates' Extend share one button class.
  root.querySelectorAll<HTMLButtonElement>(`.fo-declare-btn[data-player-id="${id}"]`).forEach((btn, i) => {
    if (btn.disabled) return;
    const kind = btn.dataset.declare ?? '';
    const isTag = kind === 'franchise';
    out.push({
      action: {
        id: `fo-declare-${kind || i}`,
        label: isTag ? 'Franchise tag' : 'Extension',
        desc: isTag ? '1 year at the higher of 120% or position average' : 'Extend his contract',
        icon: isTag ? 'icon-franchise-tag' : 'icon-coin',
      },
      run: () => {
        reveal(btn);
        btn.click();
      },
    });
  });

  return out;
}

/** What the Cuts card knows about cutting one player, or null. */
export interface CutRowInfo {
  row: HTMLElement;
  name: string;
  dead: number;
}

/** The player's row on the Cuts card, unless he has already been cut. */
export function findCutRow(root: ParentNode, playerId: string): CutRowInfo | null {
  const id = cssId(playerId);
  if (!id) return null;
  const row = root.querySelector<HTMLElement>(`[data-cut-row][data-cut-player-id="${id}"]`);
  if (!row || row.dataset.cutDone === 'true') return null;
  const dead = Number(row.dataset.cutDead);
  return { row, name: row.dataset.cutPlayerName || 'this player', dead: Number.isFinite(dead) ? dead : 0 };
}

const money = (n: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

/** League year the cut endpoint acts on, from the hub's owner-only config. */
function cutYear(): number | undefined {
  try {
    const cfg = JSON.parse(document.getElementById('fo-actions-config')?.textContent || '{}');
    return Number(cfg.year) || undefined;
  } catch {
    return undefined;
  }
}

/** The hub's page-level status line, so the result outlives the sheet. */
function say(message: string, isError = false) {
  const el = document.getElementById('fo-actions-status');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  el.dataset.error = isError ? 'true' : 'false';
}

/**
 * Cut him on MFL. Immediate and irreversible (no approval step), which is why
 * the sheet only calls this from its own second tap, "Confirm cut". 409 means
 * he is already off the roster: the end state is true, so it counts as done.
 */
async function fileCut(playerId: string): Promise<void> {
  const res = await fetch('/api/cut-player', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId: String(playerId), year: cutYear() }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status !== 409 && (!res.ok || !body?.success)) {
    throw new Error(body?.message || `HTTP ${res.status}`);
  }
}

/**
 * The sheet fields for one Front Office player. Cut, when the Cuts card has
 * him, lives only here (Brandon, 2026-12-02: no Cut buttons on the card) and
 * confirms inside the sheet. With `primary: 'cut'` (a sheet opened from the
 * Cuts card) it is the hero's main button and the rest sit in the Contract
 * options menu; elsewhere everything sits in that menu. No actions → nothing
 * added, so a player with none gets the plain sheet.
 */
export function buildFrontOfficeSheetFields(
  root: ParentNode,
  data: PlayerModalData,
  opts: { primary?: 'cut' } = {},
): Pick<PlayerModalData, 'quickActions' | 'moreActions' | 'onAction'> {
  const playerId = data.id ? String(data.id) : '';
  const found = playerId ? collectFrontOfficeActions(root, playerId) : [];
  const cut = playerId ? findCutRow(root, playerId) : null;
  if (!found.length && !cut) return {};

  const cutAction: SheetAction | null = cut
    ? {
        id: 'fo-cut',
        label: 'Cut player',
        desc: cut.dead > 0 ? `Dead money ${money(cut.dead)}` : 'Release him to the free-agent pool',
        icon: 'icon-user-times',
        tone: 'danger',
      }
    : null;
  const others = found.map((f) => f.action);
  const all = cutAction ? [...others, cutAction] : others;
  const byId = new Map(found.map((f) => [f.action.id, f.run] as const));
  const menu = (items: SheetAction[]): SheetAction[] =>
    items.length ? [{ id: 'fo-menu', label: 'Contract options', icon: 'icon-menu', menu: items }] : [];

  const quickActions: SheetAction[] =
    opts.primary === 'cut' && cutAction ? [cutAction, ...menu(others)] : menu(all);

  const fields: Pick<PlayerModalData, 'quickActions' | 'moreActions' | 'onAction'> = {
    quickActions,
    moreActions: all,
    onAction: async (actionId: string, sheet: SheetActionApi) => {
      const paint = (quick: SheetAction[], more: SheetAction[] = all) =>
        sheet.rerender({ ...data, ...fields, quickActions: quick, moreActions: more });

      if (cut && actionId === 'fo-cut') {
        // Step one only asks. The confirm names the dead money, because the
        // cut writes to MFL the moment it is pressed.
        paint(
          [
            {
              id: 'fo-cut-confirm',
              label: cut.dead > 0 ? `Confirm cut · ${formatSalaryCompact(cut.dead)} dead` : 'Confirm cut',
              icon: 'icon-user-times',
              tone: 'danger',
            },
            { id: 'fo-cut-cancel', label: 'Cancel', icon: 'icon-close' },
          ],
          [],
        );
        sheet.announce(`Cut ${cut.name}? This cannot be undone.`);
        return;
      }
      if (cut && actionId === 'fo-cut-cancel') {
        paint(quickActions);
        return;
      }
      if (cut && actionId === 'fo-cut-confirm') {
        paint([{ id: 'fo-cut-busy', label: 'Cutting…', icon: 'icon-user-times', tone: 'danger', disabled: true }], []);
        try {
          await fileCut(playerId);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not cut. Try again.';
          paint(quickActions);
          sheet.announce(msg);
          say(msg, true);
          return;
        }
        cut.row.dataset.cutDone = 'true';
        cut.row.classList.add('fo-cuts__row--done');
        document.dispatchEvent(new CustomEvent('fo:action-filed', { detail: { playerId } }));
        paint([{ id: 'fo-cut-done', label: 'Cut', icon: 'icon-check', disabled: true }], []);
        sheet.announce(`${cut.name} cut.`);
        say(`${cut.name} cut. Reload to see the updated cap.`);
        return;
      }
      const run = byId.get(actionId);
      if (!run) return;
      sheet.close();
      run();
    },
  };
  return fields;
}
