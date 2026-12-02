/**
 * TheLeague Front Office → the player sheet's actions.
 *
 * Brandon (2026-12-01): a player's Front Office actions belong in the player
 * sheet, as on Rosters. Since 2026-12-02 the cards carry no buttons of their
 * own: Veteran extension and Franchise tag open the guide's steps
 * (/guides/veteran-extensions) and add the move to the saved plan, which the
 * plan bar's Review & submit files (front-office-plan.ts).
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
import { frontOfficePlanReady, openFrontOfficePlanStep } from './front-office-plan';

interface FoAction {
  action: SheetAction;
  run: () => void;
}

const cssId = (id: string) => id.replace(/[^0-9A-Za-z_-]/g, '');

/** The card's own confirm appears beside its button, so bring it on screen. */
const reveal = (el: Element) => el.scrollIntoView({ block: 'center', behavior: 'smooth' });

/** Every Front Office action on the page for one player, in card order. */
export function collectFrontOfficeActions(root: ParentNode, playerId: string): FoAction[] {
  const id = cssId(playerId);
  if (!id) return [];
  const out: FoAction[] = [];

  // Veteran extension and franchise tag run the guide's steps into the plan
  // (front-office-plan.ts), the same Contract Declaration Modal as Rosters.
  if (frontOfficePlanReady()) {
    const vxcRow = root.querySelector<HTMLElement>(`[data-vxc-row][data-player-id="${id}"]`);
    if (vxcRow && vxcRow.dataset.vxcCanFile === 'true') {
      const yearOptions = (vxcRow.dataset.vxcTerms ?? '')
        .split(',')
        .map(Number)
        .filter((n) => n > 0);
      out.push({
        action: {
          id: 'fo-vxc',
          label: 'Veteran extension',
          desc: yearOptions.length > 1 ? 'Extend contract 1 to 2 years' : 'Extend contract 1 year',
          icon: 'icon-coin',
        },
        run: () => void openFrontOfficePlanStep(playerId, 'extension', { yearOptions }),
      });
    }
    if (root.querySelector(`tr[data-fo-tag][data-player-id="${id}"]`)) {
      out.push({
        action: {
          id: 'fo-tag',
          label: 'Franchise tag',
          desc: '1 year at the higher of 120% or position average',
          icon: 'icon-franchise-tag',
        },
        run: () => void openFrontOfficePlanStep(playerId, 'franchise'),
      });
    }
  }

  // Any card that still carries its own declare button (none on the Front
  // Office since 2026-12-02; kept for a page that renders one).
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
  opts: { primary?: 'cut' | 'extension' | 'franchise' } = {},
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

  const primaryId = opts.primary === 'extension' ? 'fo-vxc' : opts.primary === 'franchise' ? 'fo-tag' : null;
  const primary = opts.primary === 'cut' ? cutAction : others.find((a) => a.id === primaryId) ?? null;
  const rest = all.filter((a) => a !== primary);
  const quickActions: SheetAction[] = primary ? [primary, ...menu(rest)] : menu(all);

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
