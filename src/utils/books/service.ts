/**
 * What the accounting pages and /api/books do with a league's books: keep the
 * season's winnings in step with its results, build the two views, and run
 * each action. The maths is ledger.ts; the storage is store.ts.
 */
import type { LeagueDefinition } from '../../config/leagues';
import { getCurrentSeasonYear } from '../league-year';
import { getLeagueTeams } from '../league-config';
import { normalizeFranchiseId } from '../franchise-id.mjs';
import { fetchPayoutSeasonData } from '../accounting-season-loader';
import { planPayouts } from '../accounting-payouts.mjs';
import type { PayoutSeasonData } from '../accounting-season-data';
import { nflWeekFor } from '../nfl-week-starts.mjs';
import { sendPushToFranchise } from '../push-sender';
import { leaguePushBadge, leaguePushIcon } from '../push-notify-trade';
import {
  duesSeason, defaultDueDate, METHOD_LABELS, money, parseDollars, parseSettings, PAY_METHODS, payOptions, payoutIdFor,
  prizesToSend, reconcilePrizes, teamBooks,
  type BooksEntry, type BooksSettings, type PayMethod, type PayOption, type PlanLine, type PrizeToSend, type Settle, type TeamBooks,
} from './ledger';
import { planMflStart, startedFrom, type MflStart } from './mfl-start';
import { fetchAccountingLedger } from '../mfl-accounting';
import { readEntries, readSettings, updateEntries, writeSettings } from './store';

export interface BooksTeam {
  id: string;
  name: string;
  icon: string;
}

export function booksTeams(slug: string): BooksTeam[] {
  return getLeagueTeams(slug)
    .map((team: any) => ({
      id: normalizeFranchiseId(team.franchiseId) as string,
      name: String(team.name ?? ''),
      icon: String(team.icon ?? ''),
    }))
    .filter((team) => team.id)
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ── Winnings ──────────────────────────────────────────────────────────────

const asArray = (value: any): any[] => (value == null ? [] : Array.isArray(value) ? value : [value]);

/** A week's scores are final two days after it ends, once corrections land. */
const SETTLE_MS = 2 * 86_400_000;

/**
 * The season's prizes that are decided, and whether that is all of them.
 *
 * The feeds show a winner while games are still being played, so a weekly prize
 * waits for its week to be over and every other prize for the last bracket week.
 */
export function decidedPrizes(
  league: Pick<LeagueDefinition, 'payouts'>,
  season: number,
  data: PayoutSeasonData,
  now: Date,
): { lines: PlanLine[]; waiting: number; complete: boolean } {
  const prizes = league.payouts?.prizes ?? [];
  const weekNow = nflWeekFor(season, new Date(now.getTime() - SETTLE_MS));
  const bracketWeeks = Object.values(data.brackets ?? {})
    .flatMap((bracket: any) => asArray(bracket?.playoffBracket?.playoffRound))
    .map((round) => Number(round?.week))
    .filter((week) => week > 0);
  const bracketsDone = bracketWeeks.length > 0 && weekNow > Math.max(...bracketWeeks);

  const plan = planPayouts({
    year: season,
    payouts: {
      ...league.payouts,
      prizes: prizes.filter((prize) => bracketsDone || prize.source.kind === 'weekly-high'),
    } as any,
    data: { ...data, weeklyScores: asArray(data.weeklyScores).filter((entry) => Number(entry?.week) < weekNow) } as any,
    existingRecords: [],
  });
  const lines = plan.lines as PlanLine[];
  const decided = new Set(lines.map((line) => line.key));
  return {
    lines,
    waiting: prizes.filter((prize) => !decided.has(prize.key)).length,
    complete: bracketsDone && plan.unresolved.length === 0,
  };
}

/** Add what the league's rules say each team has won. Returns the entries as they now stand. */
export async function syncWinnings(league: LeagueDefinition, settings: BooksSettings, now = new Date()): Promise<BooksEntry[]> {
  let entries = await readEntries(league.slug);
  if (!league.payouts) return entries;
  const weekly = new Set(league.payouts.prizes.filter((p) => p.source.kind === 'weekly-high').map((p) => p.key));
  const settleFor = (key: string): Settle => (weekly.has(key) ? settings.weeklySettle : 'send');

  for (let season = settings.prizesFrom; season <= getCurrentSeasonYear(now); season += 1) {
    const { lines, complete } = decidedPrizes(league, season, await fetchPayoutSeasonData(league, season), now);
    const reconcile = (current: BooksEntry[]) =>
      reconcilePrizes({ entries: current, lines, season, settleFor, complete, now: now.toISOString() });
    if (reconcile(entries).length) entries = await updateEntries(league.slug, reconcile);
  }
  return entries;
}

/** The books must still open when a results feed cannot be read. */
async function entriesWithWinnings(league: LeagueDefinition, settings: BooksSettings | null) {
  if (!settings) return { entries: await readEntries(league.slug), winningsCurrent: true };
  try {
    return { entries: await syncWinnings(league, settings), winningsCurrent: true };
  } catch (error) {
    console.error('[books] winnings could not be updated:', error);
    return { entries: await readEntries(league.slug), winningsCurrent: false };
  }
}

// ── Views ─────────────────────────────────────────────────────────────────

export interface CommissionerView {
  teams: BooksTeam[];
  settings: BooksSettings | null;
  /** What the setup form opens with: the saved settings, or the league's rules. */
  form: BooksSettings;
  season: number;
  books: TeamBooks[];
  entries: BooksEntry[];
  winnings: { season: number; prizes: PrizeToSend[]; weekly: { count: number; cents: number }; waiting: boolean };
  prizeTable: Array<{ label: string; cents: number }>;
  winningsCurrent: boolean;
}

function startingSettings(league: LeagueDefinition, now: Date): BooksSettings {
  return {
    duesCents: (league.dues?.amount ?? 0) * 100,
    dueDate: defaultDueDate(league.dues?.due ?? '09-01', now),
    reminders: true,
    payTo: {},
    paypalFeeCents: (league.dues?.paypalFee ?? 0) * 100,
    weeklySettle: 'credit',
    prizesFrom: getCurrentSeasonYear(now),
  };
}

export async function commissionerView(league: LeagueDefinition, now = new Date()): Promise<CommissionerView> {
  const settings = await readSettings(league.slug);
  const { entries, winningsCurrent } = await entriesWithWinnings(league, settings);
  const form = settings ?? startingSettings(league, now);
  const season = duesSeason(form);
  const teams = booksTeams(league.slug);
  const won = getCurrentSeasonYear(now);
  const credited = entries.filter(
    (e) => e.kind === 'prize' && e.settle === 'credit' && e.status === 'posted' && e.season === won,
  );
  const prizes = prizesToSend(entries, won);
  const seasonPrizes = (league.payouts?.prizes ?? []).filter((p) => p.source.kind !== 'weekly-high');
  return {
    teams,
    settings,
    form,
    season,
    books: teams.map((team) => teamBooks(entries, team.id, season)),
    entries: [...entries].sort((a, b) => b.at.localeCompare(a.at)),
    winnings: {
      season: won,
      prizes,
      weekly: { count: credited.length, cents: credited.reduce((sum, e) => sum + e.cents, 0) },
      waiting: seasonPrizes.some((prize) => !entries.some((e) => e.kind === 'prize' && e.season === won && e.label.startsWith(`${won} ${prize.label}`))),
    },
    prizeTable: (league.payouts?.prizes ?? []).map((prize) => ({ label: prize.label, cents: Math.round(prize.amount * 100) })),
    winningsCurrent,
  };
}

export interface OwnerView {
  team: BooksTeam;
  ready: boolean;
  dueDate: string | null;
  books: TeamBooks;
  entries: BooksEntry[];
  prizes: PrizeToSend[];
  pay: PayOption[];
}

export async function ownerView(league: LeagueDefinition, franchiseId: string): Promise<OwnerView> {
  const settings = await readSettings(league.slug);
  const all = (await entriesWithWinnings(league, settings)).entries.filter((e) => e.franchiseId === franchiseId);
  const season = settings ? duesSeason(settings) : getCurrentSeasonYear();
  const books = teamBooks(all, franchiseId, season);
  const team = booksTeams(league.slug).find((t) => t.id === franchiseId) ?? { id: franchiseId, name: 'Your team', icon: '' };
  const sentPrizes = [...new Set(all.filter((e) => e.kind === 'prize').map((e) => e.season))].flatMap((year) => prizesToSend(all, year));
  return {
    team,
    ready: Boolean(settings),
    dueDate: settings?.dueDate ?? null,
    books,
    entries: all.filter((e) => e.status === 'posted').sort((a, b) => b.at.localeCompare(a.at)),
    prizes: sentPrizes,
    pay: settings ? payOptions(settings, -books.balance, `${team.name} ${season}`) : [],
  };
}

// ── Notifications ─────────────────────────────────────────────────────────

function notify(league: LeagueDefinition, franchiseId: string, title: string, body: string, url: string) {
  return sendPushToFranchise(
    league.id,
    franchiseId,
    { title, body, url, tag: 'league-dues', icon: leaguePushIcon(league.navSlug), badge: leaguePushBadge(league.navSlug) },
    'league-dues',
  );
}

const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

/** Remind every team that owes and has not said it paid. */
export async function remindTeams(league: LeagueDefinition, settings: BooksSettings, entries: BooksEntry[]) {
  const season = duesSeason(settings);
  const owing = booksTeams(league.slug)
    .map((team) => teamBooks(entries, team.id, season))
    .filter((team) => team.status === 'owes');
  const results = await Promise.all(
    owing.map((team) =>
      notify(league, team.franchiseId, 'League dues', `You owe ${money(team.balance)}. Dues are due ${longDate(settings.dueDate)}.`, '/my-balance'),
    ),
  );
  return { owing: owing.length, reached: results.filter((r) => r.sent > 0).length };
}

// ── Actions ───────────────────────────────────────────────────────────────

/** A refusal the person can act on; the message is shown as written. */
export class BooksActionError extends Error {}
const refuse = (message: string): never => {
  throw new BooksActionError(message);
};

const logged = (entry: BooksEntry, by: string, action: string, change: Partial<BooksEntry>): BooksEntry => {
  const at = new Date().toISOString();
  return { ...entry, ...change, log: [...entry.log, { at, by, action }] };
};

const newEntry = (by: string, action: string, entry: Omit<BooksEntry, 'at' | 'by' | 'log'>): BooksEntry => {
  const at = new Date().toISOString();
  return { ...entry, at, by, log: [{ at, by, action }] };
};

const need = (entries: BooksEntry[], id: unknown): BooksEntry =>
  entries.find((e) => e.id === id) ?? refuse('That entry is no longer there. Refresh the page.');

const parseMethod = (raw: unknown): PayMethod =>
  PAY_METHODS.find((method) => method === raw) ?? refuse('Pick how it was paid.');

const requireSettings = async (slug: string): Promise<BooksSettings> =>
  (await readSettings(slug)) ?? refuse('Save the setup first.');

export interface OwnerActionInput {
  action: 'claim' | 'cancel-claim';
  method?: unknown;
}

export async function runOwnerAction(league: LeagueDefinition, franchiseId: string, by: string, input: OwnerActionInput) {
  const settings = await requireSettings(league.slug);
  if (input.action === 'cancel-claim') {
    await updateEntries(league.slug, (entries) =>
      entries
        .filter((e) => e.franchiseId === franchiseId && e.kind === 'payment' && e.status === 'pending')
        .map((e) => logged(e, by, 'Taken back', { status: 'void', voidReason: 'undo' })),
    );
    return;
  }
  const method = parseMethod(input.method);
  const season = duesSeason(settings);
  let owed = 0;
  await updateEntries(league.slug, (entries) => {
    const books = teamBooks(entries, franchiseId, season);
    if (books.pending) return refuse('You already said you paid. It is waiting to be confirmed.');
    if (books.balance >= 0) return refuse("You don't owe anything.");
    owed = -books.balance;
    const sentCents = payOptions(settings, owed, '').find((option) => option.method === method)?.cents ?? owed;
    return [
      newEntry(by, 'Says it was sent', {
        id: `payment:${crypto.randomUUID()}`, season, franchiseId, kind: 'payment', cents: owed,
        label: 'Payment', status: 'pending', method, ...(sentCents !== owed ? { sentCents } : {}),
      }),
    ];
  });
  const name = booksTeams(league.slug).find((t) => t.id === franchiseId)?.name ?? 'A team';
  await Promise.all(
    league.adminFranchiseIds.map((id) =>
      notify(league, id, `${name} paid`, `${money(owed)} by ${METHOD_LABELS[method]}. Check it arrived, then confirm.`, '/admin/accounting'),
    ),
  );
}

/**
 * The books as MFL has them: last season's closing balances, this season's
 * dues, and what MFL recorded since. Reads two years of MFL and writes nothing.
 */
export async function mflStart(league: LeagueDefinition, by: string, held?: BooksEntry[]): Promise<MflStart> {
  const settings = await requireSettings(league.slug);
  const entries = held ?? (await readEntries(league.slug));
  // Once started, always from the same year: a later one would count the
  // season in between twice, here and in MFL's closing balance.
  const before = startedFrom(entries) ?? getCurrentSeasonYear() - 1;
  const season = before + 1;
  const [last, current] = await Promise.all(
    [before, season].map((year) => fetchAccountingLedger({ leagueId: league.id, year, mflUserCookie: '' })),
  );
  if (!last.ok || !current.ok) {
    console.error('[books] MFL books could not be read:', last.ok ? '' : last.error, current.ok ? '' : current.error);
    return refuse("MFL's books couldn't be read. Try again in a minute.");
  }
  if (!last.ledger.records.length && !current.ledger.records.length) return refuse(`MFL has no ${before} or ${season} entries for this league.`);
  return planMflStart({
    held: entries,
    teams: booksTeams(league.slug).map((t) => t.id),
    before: last.ledger.records,
    during: current.ledger.records,
    season,
    duesCents: settings.duesCents,
    siteAddsWeekly: season >= settings.prizesFrom && Boolean(league.payouts?.prizes.some((p) => p.source.kind === 'weekly-high')),
    by,
    now: new Date().toISOString(),
  });
}

/** Each returns what to tell the commissioner, or nothing. */
export async function runCommissionerAction(league: LeagueDefinition, by: string, input: any): Promise<string | void> {
  const { slug } = league;
  const team = () =>
    booksTeams(slug).find((t) => t.id === input.franchiseId) ?? refuse('Pick a team.');

  switch (input?.action) {
    case 'save-settings': {
      const saved = await readSettings(slug);
      const parsed = parseSettings(input.settings, saved?.prizesFrom ?? getCurrentSeasonYear());
      if ('error' in parsed) return refuse(parsed.error);
      await writeSettings(slug, parsed.settings);
      return 'Setup saved.';
    }
    case 'charge-dues': {
      const settings = await requireSettings(slug);
      const season = duesSeason(settings);
      let charged = 0;
      await updateEntries(slug, (entries) => {
        const byId = new Map(entries.map((e) => [e.id, e]));
        const writes = booksTeams(slug).flatMap(({ id: franchiseId }) => {
          const id = `dues:${season}:${franchiseId}`;
          const held = byId.get(id);
          const cents = -settings.duesCents;
          if (!held) {
            return [newEntry(by, 'Charged', { id, season, franchiseId, kind: 'dues', cents, label: `${season} dues`, status: 'posted' })];
          }
          // Dues waived for one team stay waived; only a whole undone batch comes back.
          if (held.status !== 'void' || held.voidReason !== 'batch') return [];
          return [logged(held, by, 'Charged again', { cents, status: 'posted', voidReason: undefined })];
        });
        charged = writes.length;
        return writes;
      });
      return charged ? `Charged ${charged} ${charged === 1 ? 'team' : 'teams'} ${money(settings.duesCents)}.` : 'Every team is already charged.';
    }
    case 'start-from-mfl': {
      const plan = await mflStart(league, by);
      let added = 0;
      await updateEntries(slug, (entries) => {
        const held = new Set(entries.map((e) => e.id));
        const writes = plan.entries.filter((e) => !held.has(e.id));
        added = writes.length;
        return writes;
      });
      return added ? `Brought in ${added} ${added === 1 ? 'entry' : 'entries'} from MFL.` : 'Nothing new on MFL.';
    }
    case 'undo-dues': {
      const season = duesSeason(await requireSettings(slug));
      await updateEntries(slug, (entries) =>
        entries
          .filter((e) => e.kind === 'dues' && e.season === season && e.status === 'posted')
          .map((e) => logged(e, by, 'Charge undone', { status: 'void', voidReason: 'batch' })),
      );
      return `The ${season} dues charge was undone.`;
    }
    case 'confirm-payment': {
      let paid: BooksEntry | undefined;
      await updateEntries(slug, (entries) => {
        const entry = need(entries, input.id);
        if (entry.kind !== 'payment' || entry.status !== 'pending') return refuse('That payment was already handled.');
        paid = logged(entry, by, 'Confirmed', { status: 'posted' });
        return [paid];
      });
      await notify(league, paid!.franchiseId, 'Payment confirmed', `Your ${money(paid!.cents)} payment is in the books.`, '/my-balance');
      return;
    }
    case 'reject-payment': {
      let entry: BooksEntry | undefined;
      await updateEntries(slug, (entries) => {
        entry = need(entries, input.id);
        if (entry.kind !== 'payment' || entry.status !== 'pending') return refuse('That payment was already handled.');
        return [logged(entry, by, 'Not received', { status: 'void', voidReason: 'rejected' })];
      });
      await notify(league, entry!.franchiseId, 'Payment not found', `The commissioner couldn't find your ${money(entry!.cents)} payment. Check that it went through.`, '/my-balance');
      return;
    }
    case 'record-payment': {
      const franchiseId = team().id;
      const method = parseMethod(input.method);
      const cents = parseDollars(input.amount) || refuse('Enter the amount, like 50.');
      const season = duesSeason(await requireSettings(slug));
      await updateEntries(slug, (entries) => {
        if (teamBooks(entries, franchiseId, season).pending) return refuse('This team already said it paid. Confirm that payment instead.');
        return [newEntry(by, 'Recorded', { id: `payment:${crypto.randomUUID()}`, season, franchiseId, kind: 'payment', cents, label: 'Payment', status: 'posted', method })];
      });
      return 'Payment recorded.';
    }
    case 'add-entry': {
      const franchiseId = team().id;
      const kind = input.kind === 'charge' || input.kind === 'credit' ? input.kind : refuse('Pick charge or credit.');
      const amount = parseDollars(input.amount) || refuse('Enter the amount, like 25.');
      const label = String(input.label ?? '').trim().slice(0, 80) || refuse('Say what it is for.');
      const season = duesSeason(await requireSettings(slug));
      await updateEntries(slug, () => [
        newEntry(by, 'Added', { id: `${kind}:${crypto.randomUUID()}`, season, franchiseId, kind, cents: kind === 'charge' ? -amount : amount, label, status: 'posted' }),
      ]);
      return kind === 'charge' ? 'Charge added.' : 'Credit added.';
    }
    case 'undo-entry':
      await updateEntries(slug, (entries) => {
        const entry = need(entries, input.id);
        if (entry.status !== 'posted') return refuse('That entry was already undone.');
        if (entry.kind === 'prize' && entries.some((e) => e.refId === entry.id && e.status === 'posted')) {
          return refuse('This prize is marked sent. Undo that first.');
        }
        return [logged(entry, by, 'Undone', { status: 'void', voidReason: 'undo' })];
      });
      return;
    case 'restore-entry':
      await updateEntries(slug, (entries) => {
        const entry = need(entries, input.id);
        if (entry.status !== 'void') return refuse('That entry is already in the books.');
        return [logged(entry, by, 'Put back', { status: 'posted', voidReason: undefined })];
      });
      return;
    case 'mark-sent':
      await updateEntries(slug, (entries) => {
        const prize = need(entries, input.id);
        if (prize.kind !== 'prize' || prize.status !== 'posted' || prize.settle !== 'send') return refuse('That prize is not waiting to be sent.');
        const held = entries.find((e) => e.id === payoutIdFor(prize.id));
        if (held?.status === 'posted') return [];
        if (held) return [logged(held, by, 'Marked sent', { cents: -prize.cents, status: 'posted', voidReason: undefined })];
        return [
          newEntry(by, 'Marked sent', {
            id: payoutIdFor(prize.id), season: prize.season, franchiseId: prize.franchiseId, kind: 'payout',
            cents: -prize.cents, label: `${prize.label} sent`, status: 'posted', refId: prize.id,
          }),
        ];
      });
      return;
    case 'remind': {
      const settings = await requireSettings(slug);
      const { owing, reached } = await remindTeams(league, settings, await readEntries(slug));
      if (!owing) return 'Nobody owes anything.';
      const missed = owing - reached;
      return missed
        ? `Reminded ${reached} of ${owing}. The other ${missed} ${missed === 1 ? 'has' : 'have'} notifications off.`
        : `Reminded ${reached} ${reached === 1 ? 'team' : 'teams'}.`;
    }
    default:
      return refuse('Unknown action.');
  }
}
