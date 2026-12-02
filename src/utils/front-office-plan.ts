/**
 * TheLeague Front Office → the GM office plan, the same one Rosters keeps.
 *
 * Brandon (2026-12-02): the Front Office's veteran extension and franchise
 * tag follow the guide (/guides/veteran-extensions) screen for screen. So a
 * player sheet's "Veteran extension" or "Franchise tag" opens the SAME
 * Contract Declaration Modal steps Rosters opens (years, then terms with the
 * formula and salary projection), "Add Extension" / "Apply Franchise Tag"
 * adds the move to the owner's saved plan (/api/gm-plan, shared with
 * Rosters), and the plan bar and its Review & submit sheet (RosterSimTray)
 * file it. Nothing is filed until Submit.
 *
 * ONE OF EACH PIECE. The wizard is `createCdmWizard` (cdm-wizard.ts), the
 * move shape and the filing order are gm-plan.ts, the cap math is
 * `calculateCapChargesWithActions` and sim-summary.ts, the POSTs are
 * contract-actions-client.ts. This module only wires them to the Front
 * Office's roster, which arrives as JSON from FrontOfficePlan.astro.
 *
 * LIFECYCLE. `initFrontOfficePlan` runs on every `astro:page-load` and gates
 * on `[data-fo-plan]`, a node the ClientRouter swap replaces. Document-level
 * listeners are replaced, never stacked; per-element listeners die with the
 * DOM they were bound to.
 */

import { createCdmWizard } from './cdm-wizard';
import {
  DECLARATION_TYPE_LABELS,
  calculateFranchiseTag,
  calculateTeamOption,
  calculateVeteranExtension,
  formatSalaryCompact,
  getReferenceSalary,
  submitStagedActions,
} from './contract-actions-client';
import { calculateAge } from './age-utils';
import { calculateCapChargesWithActions, calculateCutPenalty } from './salary-calculations';
import { planToSave, restorablePlan, submittableMoves, type PlanAction } from './rosters/gm-plan';
import {
  addSimDeadMoney,
  applySimActionsToRows,
  buildCapByYear,
  renderSimSurfaces,
  summarizeSimMoves,
  type SimActions,
  type SimRow,
} from './rosters/sim-summary';

export interface FrontOfficePlanRow {
  id: string;
  name: string;
  position: string;
  salary: number;
  contractYears: number;
  contractInfo?: string;
  status?: string;
  headshot?: string;
  nflTeam?: string;
  nflLogo?: string;
  birthdate?: number | null;
}

export interface FrontOfficePlanConfig {
  leagueId: string;
  franchiseId: string;
  franchiseName: string;
  capLimit: number;
  /** First = this league year. */
  salaryYears: number[];
  extensionSeason: string;
  /** Flat per-season averages, keyed by season (the shape Rosters ships). */
  salaryAverages: Record<string, unknown>;
  deadMoneyByYear: number[];
  roster: FrontOfficePlanRow[];
}

type Kind = 'extension' | 'franchise';

interface Opener {
  open: (playerId: string, kind: Kind, extras?: { yearOptions?: number[] }) => boolean;
}

/** The live page's opener, or null when the page has no plan (not the owner's view). */
let current: Opener | null = null;

/** True when this page can open the guide's extension / tag steps. */
export function frontOfficePlanReady(): boolean {
  return current !== null && !!document.querySelector('[data-fo-plan]');
}

/** Open the guide's steps for one of the owner's players. False when it cannot. */
export function openFrontOfficePlanStep(
  playerId: string,
  kind: Kind,
  extras?: { yearOptions?: number[] },
): boolean {
  if (!frontOfficePlanReady()) return false;
  return current!.open(playerId, kind, extras);
}

export function initFrontOfficePlan(): void {
  const host = document.querySelector<HTMLElement>('[data-fo-plan]');
  // The first load runs this twice (the module itself, then astro:page-load);
  // the flag lives on the node a swap replaces, so a new page re-arms it.
  if (host?.dataset.foPlanInit === '1') return;
  current = null;
  const configEl = host?.querySelector<HTMLElement>('[data-fo-plan-config]');
  if (!host || !configEl) return;
  host.dataset.foPlanInit = '1';
  let cfg: FrontOfficePlanConfig;
  try {
    cfg = JSON.parse(configEl.textContent || '{}');
  } catch {
    return;
  }
  if (!cfg.franchiseId || !Array.isArray(cfg.roster)) return;

  const years = cfg.salaryYears;
  const averages = (season: string) => cfg.salaryAverages?.[season] as any;
  const rows: Array<SimRow & FrontOfficePlanRow> = cfg.roster.map((p) => ({
    ...p,
    id: String(p.id),
    displayTag: p.status || 'ACTIVE',
  }));
  const rowById = new Map(rows.map((r) => [String(r.id), r]));
  const onRoster = new Set(rows.map((r) => String(r.id)));
  const baseDead = years.map((_, i) => Number(cfg.deadMoneyByYear?.[i]) || 0);

  /** The plan: one move per player, the same objects Rosters saves. */
  const actions: Record<string, PlanAction> = {};

  const chargesFor = (r: SimRow[], a: SimActions) =>
    calculateCapChargesWithActions(r as any, { salaryYears: years, contractActions: a as any });

  const capState = () => {
    const simRows = applySimActionsToRows(rows, actions as SimActions);
    const charges = chargesFor(simRows, actions as SimActions);
    const dead = addSimDeadMoney(baseDead, actions as SimActions, onRoster);
    const baseCharges = chargesFor(rows, {});
    return {
      charges,
      dead,
      capByYear: buildCapByYear({ years, capLimit: cfg.capLimit, charges, dead, baseCharges, baseDead }),
    };
  };

  // ── Paint ───────────────────────────────────────────────────────────────
  const setText = (sel: string, text: string) =>
    host.querySelectorAll<HTMLElement>(sel).forEach((el) => {
      el.textContent = text;
    });

  const paint = () => {
    const { capByYear } = capState();
    const moves = summarizeSimMoves({
      actions: actions as SimActions,
      baseRows: rows,
      baseDead,
      years,
      chargesFor,
      ownFranchiseId: cfg.franchiseId,
    });
    renderSimSurfaces({
      root: host,
      actions: actions as SimActions,
      moves,
      capByYear,
      buckets: { active: 0, practice: 0, injured: 0 },
    });

    const own = submittableMoves(actions, cfg.franchiseId);
    const heldTag = Object.values(actions).some((a) => a.type === 'franchise') && !own.some((a) => a.type === 'franchise');
    const cuts = own.filter((a) => a.type === 'cut');
    const hasMoves = Object.keys(actions).length > 0;
    host.querySelectorAll<HTMLElement>('[data-sim-clear]').forEach((b) => {
      b.style.display = hasMoves ? 'inline-flex' : 'none';
    });
    host.querySelectorAll<HTMLButtonElement>('[data-sim-submit]').forEach((b) => {
      b.style.display = own.length ? 'inline-flex' : 'none';
      const label = b.querySelector('.submit-franchise-tags-btn__label');
      if (label && !b.classList.contains('is-loading')) {
        label.textContent = `Submit ${own.length} ${own.length === 1 ? 'move' : 'moves'}`;
      }
    });
    setText('[data-plan-sheet-title]', own.length ? 'Review & submit' : 'Your plan');
    setText('[data-plan-review-label]', own.length ? 'Review & submit' : 'Review');
    setText(
      '[data-plan-intro]',
      own.length
        ? 'Nothing is filed until you submit. Here is what each move does.'
        : heldTag
          ? 'Franchise tags can be submitted Feb 1 to Feb 14. Your plan stays saved until then.'
          : 'Nothing is filed until you submit.',
    );
    const confirmWrap = host.querySelector<HTMLElement>('[data-plan-cut-confirm-wrap]');
    const confirmBox = host.querySelector<HTMLInputElement>('[data-plan-cut-confirm]');
    if (confirmWrap) confirmWrap.hidden = cuts.length === 0;
    if (confirmBox && !cuts.length) confirmBox.checked = false;
    const confirmText = host.querySelector<HTMLElement>('[data-plan-cut-confirm-text]');
    if (confirmText && cuts.length) {
      const names = cuts.map((a) => a.playerName || 'the player').join(', ');
      confirmText.textContent = `I understand cutting ${names} releases ${cuts.length === 1 ? 'him' : 'them'} in MFL when I submit, and can’t be undone.`;
    }
    const needsConfirm = cuts.length > 0 && !confirmBox?.checked;
    host.querySelectorAll<HTMLButtonElement>('[data-sim-submit]').forEach((b) => {
      if (!b.classList.contains('is-loading')) b.disabled = needsConfirm;
    });

    // Tell the cards which players are in the plan, so a row can say so.
    document.querySelectorAll<HTMLElement>('[data-plan-move]').forEach((el) => {
      if (!actions[el.dataset.planMove ?? '']) el.hidden = true;
    });
    Object.values(actions).forEach((a) => {
      document
        .querySelectorAll<HTMLElement>(`[data-plan-move="${String(a.playerId).replace(/[^0-9]/g, '')}"]`)
        .forEach((el) => {
          el.hidden = false;
          el.textContent = a.type === 'franchise' ? 'Tag planned' : a.type === 'extension' ? 'Extension planned' : 'Planned';
        });
    });
  };

  // ── Saving (the same store Rosters reads) ───────────────────────────────
  let planReady = false;
  let saveTimer = 0;
  const savePlanNow = async () => {
    window.clearTimeout(saveTimer);
    if (!planReady) return;
    const moves = planToSave(actions, cfg.franchiseId);
    try {
      const res = await fetch('/api/gm-plan', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ moves }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setText('[data-plan-saved]', moves.length ? 'Saved to your account' : '');
    } catch {
      setText('[data-plan-saved]', 'Not saved. It will try again on your next change.');
    }
  };
  const savePlanSoon = () => {
    if (!planReady) return;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void savePlanNow(), 600);
  };

  const changed = () => {
    paint();
    savePlanSoon();
  };

  const restore = async () => {
    try {
      const res = await fetch('/api/gm-plan', { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const saved = Array.isArray(data?.moves) ? data.moves : [];
      const { moves, dropped } = restorablePlan(saved, rows);
      moves.forEach((m) => {
        const id = String(m.playerId);
        if (!actions[id]) actions[id] = { ...m, playerId: id, franchiseId: cfg.franchiseId };
      });
      planReady = true;
      paint();
      if (dropped) {
        setText(
          '[data-plan-saved]',
          `${dropped} saved ${dropped === 1 ? 'move no longer matches' : 'moves no longer match'} the roster and ${dropped === 1 ? 'was' : 'were'} removed`,
        );
      } else if (moves.length) {
        setText('[data-plan-saved]', 'Saved to your account');
      }
    } catch {
      // Saving stays off: writing now could overwrite a plan we failed to read.
      setText('[data-plan-saved]', 'Couldn’t load your saved plan. Changes won’t be saved on this visit.');
    }
  };

  // ── The move, built exactly as Rosters' applyContractAction builds it ───
  let selected: FrontOfficePlanRow | null = null;
  const applyContractAction = (type: string, extensionYears = 1) => {
    const p = selected;
    if (!p) return;
    const id = String(p.id);
    const avg = averages(cfg.extensionSeason);
    let result: Record<string, unknown> | null = null;
    if (type === 'franchise') {
      // One tag per team per year: a tag on someone else replaces it.
      Object.entries(actions).forEach(([k, a]) => {
        if (a.type === 'franchise' && k !== id) delete actions[k];
      });
      result = { ...calculateFranchiseTag(p.salary, p.position, avg), ufaYearIndex: p.contractYears };
    } else if (type === 'extension') {
      // One veteran extension per team per league year.
      Object.entries(actions).forEach(([k, a]) => {
        if (a.type === 'extension' && k !== id) delete actions[k];
      });
      result = calculateVeteranExtension(p.contractYears, p.position, extensionYears, p.salary, avg);
    }
    if (!result) return;
    actions[id] = {
      type,
      playerId: id,
      playerName: p.name,
      playerPosition: p.position,
      originalSalary: p.salary,
      originalYears: p.contractYears,
      originalContractInfo: p.contractInfo || '',
      franchiseId: cfg.franchiseId,
      ...result,
    } as PlanAction;
    changed();
    const label = type === 'franchise' ? 'Franchise tag' : 'Extension';
    const live = host.querySelector<HTMLElement>('[data-rsim-live]');
    if (live) live.textContent = `${label} for ${p.name} added to your plan. Nothing is filed until you submit.`;
  };

  // ── The wizard: the same module Rosters runs ────────────────────────────
  const modal = document.getElementById('contract-declaration-modal');
  const submitBtn = document.getElementById('cdm-submit') as HTMLButtonElement | null;
  if (!modal || !submitBtn) return;
  const backBtn = document.getElementById('cdm-back-btn');
  const formulaToggleEl = document.getElementById('cdm-formula-toggle');
  const formulaBodyEl = document.getElementById('cdm-formula-body');
  if (formulaToggleEl) {
    formulaToggleEl.onclick = () => {
      const expanded = formulaToggleEl.getAttribute('aria-expanded') === 'true';
      formulaToggleEl.setAttribute('aria-expanded', String(!expanded));
      formulaBodyEl?.classList.toggle('expanded', !expanded);
    };
  }

  const cdmState: Record<string, any> = {
    selectedYears: null,
    selectedSalary: null,
    submitType: null,
    playerData: null,
    flowType: null,
    currentStep: 1,
    viaActionSelect: true,
    cutConfirmed: false,
  };
  const noop = () => {};
  const wizard = createCdmWizard({
    cdmState,
    cdmModal: modal,
    cdmSubmitBtn: submitBtn,
    cdmBackBtn: backBtn,
    cdmError: document.getElementById('cdm-error') as HTMLElement,
    cdmSuccess: document.getElementById('cdm-success') as HTMLElement,
    formulaToggleEl,
    formulaBodyEl,
    config: {
      extensionSeason: cfg.extensionSeason,
      salaryYears: years,
      authUser: { franchiseId: cfg.franchiseId, leagueId: cfg.leagueId },
    },
    capLimit: cfg.capLimit,
    salaryYears: years,
    ESCALATION_RATE: 1.1,
    DECLARATION_TYPE_LABELS,
    formatSalaryCompact,
    formatCurrency: (v: any) =>
      new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(v) || 0),
    calculateAge: (b: any) => calculateAge(b),
    calculateFranchiseTag: (salary: any, position: any, season: any) =>
      calculateFranchiseTag(Number(salary) || 0, String(position), averages(String(season))),
    calculateTeamOption: (_salary: any, position: any, season: any) =>
      calculateTeamOption(String(position), averages(String(season))),
    getReferenceSalary: (position: any, type: string, season: any) =>
      getReferenceSalary(averages(String(season)), String(position), type as any),
    calculateCutPenalty: (salary: any, yrs: any) => calculateCutPenalty(Number(salary) || 0, Number(yrs) || 0),
    applyContractAction,
    getCurrentTeam: () => cfg.franchiseId,
    // The CDM's cap table: this roster, with the plan as it stands.
    getLastViewContext: () => {
      const { charges, dead } = capState();
      return { capChargesWithDead: years.map((_, i) => (charges[i] ?? 0) + (dead[i] ?? 0)), capLimitForSeason: cfg.capLimit };
    },
    setSelectedPlayer: noop,
    showTradeSubOptions: noop,
    goToRosterMoveStep: noop,
    toggleCdmWatch: noop,
    isAutocutOwnView: () => false,
    getMarkedOnRoster: () => [],
    computeAutocutSlate: () => ({ cuts: [] }),
    toggleAutocutMark: noop,
    cdmOverlay: modal.querySelector<HTMLElement>('.cdm-overlay'),
    cdmCloseBtn: modal.querySelector<HTMLElement>('.cdm-close'),
    localDeclarations: {},
    declarationsByPlayer: {},
    isDemoActive: () => false,
    updateView: noop,
    applyEligibilityStyling: noop,
  });

  // Back: from the terms, back to the years; from the years, out to the sheet.
  if (backBtn) {
    backBtn.onclick = () => {
      const dot3 = document.getElementById('cdm-step-dot-3');
      if (dot3?.classList.contains('active') && dot3.style.display !== 'none') {
        wizard.goToVetExtYearStep();
      } else {
        wizard.closeDeclarationModal();
      }
    };
  }

  const open = (playerId: string, kind: Kind, extras?: { yearOptions?: number[] }) => {
    const p = rowById.get(String(playerId));
    if (!p) return false;
    selected = p;
    const rawPlayer = {
      id: p.id,
      name: p.name,
      position: p.position,
      nflTeam: p.nflTeam ?? '',
      nflLogo: p.nflLogo ?? '',
      headshot: p.headshot ?? '',
      salary: p.salary,
      years: p.contractYears,
      contractInfo: p.contractInfo ?? '',
      birthdate: p.birthdate ?? null,
      franchiseId: cfg.franchiseId,
      displayTag: p.status ?? 'ACTIVE',
    };
    // Step 1 is the sheet the owner just picked from, so the modal opens on
    // step 2, exactly where Rosters' ⋮ menu lands (the guide's "Step 2 of 3").
    wizard.openDeclarationModal({
      ...rawPlayer,
      eligibility: {
        type: 'action-select',
        playerId: p.id,
        currentSalary: p.salary,
        currentYears: p.contractYears,
        contractInfo: p.contractInfo ?? '',
        isRookieContract: /^(RC|TO)$/i.test(p.contractInfo ?? ''),
        displayTag: rawPlayer.displayTag,
        yearOptions: extras?.yearOptions?.length ? extras.yearOptions : undefined,
      },
      _rawPlayer: rawPlayer,
    });
    if (kind === 'extension') wizard.goToVetExtYearStep();
    else wizard.goToFranchiseTagStep2();
    // The step-1 action list behind it is Rosters' (IR, trade, watch …), none
    // of which this page wires: step 1 is the sheet, so its dot does nothing.
    const dot1 = document.getElementById('cdm-step-dot-1') as HTMLButtonElement | null;
    if (dot1) dot1.disabled = true;
    submitBtn.style.display = '';
    return true;
  };

  // ── The bar and the review sheet ────────────────────────────────────────
  const sheet = host.querySelector<HTMLDialogElement>('[data-rsim-sheet]');
  const status = (text: string, tone: '' | 'is-error' | 'is-done' = '') => {
    const el = host.querySelector<HTMLElement>('[data-plan-status]');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-error', tone === 'is-error');
    el.classList.toggle('is-done', tone === 'is-done');
  };

  const submit = async () => {
    const buttons = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-sim-submit]'));
    if (buttons.some((b) => b.disabled)) return;
    const toFile = submittableMoves(actions, cfg.franchiseId);
    if (!toFile.length) return;
    const cuts = toFile.filter((a) => a.type === 'cut');
    const paperwork = toFile.filter((a) => a.type !== 'cut');
    if (cuts.length && !host.querySelector<HTMLInputElement>('[data-plan-cut-confirm]')?.checked) {
      status('Tick the box to confirm the cut first.', 'is-error');
      return;
    }
    status('');
    buttons.forEach((b) => {
      b.disabled = true;
      b.classList.add('is-loading');
      b.setAttribute('aria-busy', 'true');
    });
    let landed = 0;
    try {
      // Paperwork first, cuts last: each kind is harder to take back than the
      // one before (gm-plan.ts), so a failure stops before a release.
      await submitStagedActions(
        paperwork as any,
        { leagueId: cfg.leagueId, franchiseId: cfg.franchiseId, franchiseName: cfg.franchiseName },
        (a: any) => {
          delete actions[String(a.playerId)];
          landed += 1;
        },
      );
      for (const cut of cuts) {
        const res = await fetch('/api/cut-player', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ playerId: String(cut.playerId), year: years[0] }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status !== 409 && (!res.ok || !data?.success)) {
          throw new Error(data?.message || `Couldn’t release ${cut.playerName || 'that player'}. Nothing after it was filed.`);
        }
        delete actions[String(cut.playerId)];
        landed += 1;
      }
      await savePlanNow();
      status(`Submitted ${landed} ${landed === 1 ? 'move' : 'moves'}. Reloading…`, 'is-done');
      // The cards above read the filed state from the server: reload to show it.
      window.setTimeout(() => window.location.reload(), 1500);
    } catch (err) {
      paint();
      void savePlanNow();
      status(
        `${landed ? `${landed} ${landed === 1 ? 'move was' : 'moves were'} filed. ` : ''}${(err as Error)?.message || 'Something went wrong.'} The rest are still in your plan.`,
        'is-error',
      );
      buttons.forEach((b) => {
        b.disabled = false;
        b.classList.remove('is-loading');
        b.removeAttribute('aria-busy');
      });
    }
  };

  host.addEventListener('click', (e) => {
    const t = e.target as HTMLElement | null;
    if (!t) return;
    if (t.closest('[data-rsim-open]')) {
      sheet?.showModal();
      return;
    }
    if (t.closest('[data-rsim-close]')) {
      sheet?.close();
      return;
    }
    // A tap on the backdrop (the dialog itself, outside its panel) closes it.
    if (t === sheet) {
      sheet.close();
      return;
    }
    const undo = t.closest<HTMLElement>('[data-sim-undo]');
    if (undo) {
      delete actions[undo.dataset.simUndo ?? ''];
      changed();
      return;
    }
    if (t.closest('[data-sim-clear]')) {
      Object.keys(actions).forEach((k) => delete actions[k]);
      changed();
      return;
    }
    if (t.closest('[data-sim-submit]')) void submit();
  });
  host.querySelector<HTMLInputElement>('[data-plan-cut-confirm]')?.addEventListener('change', paint);

  current = { open };
  paint();
  void restore();
}
