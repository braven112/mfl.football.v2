/**
 * TheLeague Front Office → the player sheet's actions.
 *
 * Front Office cards each carry their own action button for a player
 * (Veteran extension's +1 / +2 yrs and Extend, Franchise Tag's Tag, the
 * extension candidates' Extend, Cuts' Cut). Brandon (2026-12-01): those
 * actions belong in the player sheet, as on Rosters. The sheet never writes
 * here: each action closes the sheet and presses the card's OWN button, so
 * every confirm step, cap check and MFL write stays exactly where it lives
 * today. Nothing to keep in step with a second copy of those flows.
 *
 * Collected across the whole page by player id, so the sheet offers every
 * action the page has for him, whichever card was tapped.
 */

import type { PlayerModalData, SheetAction, SheetActionApi } from './player-modal-trigger';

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

  // Cut: the card's own button, which opens its own confirm.
  const cut = root.querySelector<HTMLButtonElement>(`.fo-cut-btn[data-cut-player-id="${id}"]`);
  if (cut && !cut.disabled) {
    const dead = Number(cut.dataset.cutDead);
    out.push({
      action: {
        id: 'fo-cut',
        label: 'Cut player',
        desc: Number.isFinite(dead) && dead > 0
          ? `Dead money ${new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(dead)}`
          : 'Release him to the free-agent pool',
        icon: 'icon-user-times',
        tone: 'danger',
      },
      run: () => {
        reveal(cut);
        cut.click();
      },
    });
  }

  return out;
}

/**
 * The sheet fields for one Front Office player: a "Contract options" menu in
 * the hero row and the same list under More actions. No actions → nothing
 * added, so a player with none gets the plain sheet.
 */
export function buildFrontOfficeSheetFields(
  root: ParentNode,
  data: PlayerModalData,
): Pick<PlayerModalData, 'quickActions' | 'moreActions' | 'onAction'> {
  const found = data.id ? collectFrontOfficeActions(root, String(data.id)) : [];
  if (!found.length) return {};
  const actions = found.map((f) => f.action);
  const byId = new Map(found.map((f) => [f.action.id, f.run] as const));
  return {
    quickActions: [{ id: 'fo-menu', label: 'Contract options', icon: 'icon-menu', menu: actions }],
    moreActions: actions,
    onAction: (actionId: string, sheet: SheetActionApi) => {
      const run = byId.get(actionId);
      if (!run) return;
      sheet.close();
      run();
    },
  };
}
