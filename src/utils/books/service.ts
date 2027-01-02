/**
 * What the accounting pages and /api/books do with a league's books: keep the
 * season's winnings in step with its results, build the two views, and run
 * each action. The maths is ledger.ts; the storage is store.ts.
 */
import type { LeagueDefinition } from '../../config/leagues';
import { getCurrentSeasonYear, getLeagueYearForLeague } from '../league-year';
import { getLeagueTeams } from '../league-config';
import { normalizeFranchiseId } from '../franchise-id.mjs';
import { fetchPayoutSeasonData } from '../accounting-season-loader';
import { planPayouts } from '../accounting-payouts.mjs';
import type { PayoutSeasonData } from '../accounting-season-data';
import { nflWeekFor } from '../nfl-week-starts.mjs';
import { sendPushToFranchise } from '../push-sender';
import { leaguePushBadge, leaguePushIcon } from '../push-notify-trade';
import {
  booksSeasons, METHOD_LABELS, openSeason, money, parseDollars, parseLines, parseSettings, PAY_METHODS, payOptions, payoutIdFor, withKeptDues, withoutEarlyDues,
  prizesToSend, reconcilePrizes, teamBooks,
  type BooksEntry, type BooksSettings, type OpenSeason, type PayMethod, type PayOption, type PlanLine, type PrizeToSend, type Settle, type TeamBooks, type TypedLine,
} from './ledger';
import { planMflStart, startedFrom, type MflStart } from './mfl-start';
import { fetchAccountingLedger } from '../mfl-accounting';
import { claimReceipt, readEntries, readSettings, releaseReceipt, updateEntries, writeSettings } from './store';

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
  /** The season the page opens on, and the ones it can switch to. */
  season: number;
  seasons: number[];
  /** When the newest season's dues are due; null once that has passed. */
  dueDate: string | null;
  /** The day the next season shows up. */
  nextOpens: string;
  entries: BooksEntry[];
  winnings: { season: number; prizes: PrizeToSend[]; weekly: { count: number; cents: number }; waiting: boolean };
  prizeTable: Array<{ label: string; cents: number }>;
  winningsCurrent: boolean;
}

function startingSettings(league: LeagueDefinition, now: Date): BooksSettings {
  return {
    duesCents: (league.dues?.amount ?? 0) * 100,
    due: league.dues?.due ?? '09-01',
    reminders: true,
    payTo: {},
    paypalFeeCents: (league.dues?.paypalFee ?? 0) * 100,
    weeklySettle: 'credit',
    keepDues: true,
    openBooks: 'names',
    prizesFrom: getCurrentSeasonYear(now),
  };
}

/** Which season is open, and when its dues are due, by the league's own clock. */
export function booksClock(league: LeagueDefinition, now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: league.officialClock.zone }).format(now);
  const leagueYear = getLeagueYearForLeague(league, now);
  const { month, day } = league.leagueYearRollover ?? { month: 2, day: 14 };
  const opens = league.dues?.opens ?? `${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const latest = league.dues?.opens && today >= `${leagueYear + 1}-${opens}` ? leagueYear + 1 : leagueYear;
  // Dues cannot be due before the season they pay for is in the books.
  const due = (monthDay: string) => (monthDay > opens ? monthDay : opens);
  const dueDate = (settings: BooksSettings) => `${latest}-${due(settings.due)}`;
  return {
    today, leagueYear, latest, due, dueDate,
    nextOpens: `${latest + 1}-${opens}`,
    /** The due date while it is still ahead; a date gone by says nothing useful. */
    upcoming: (settings: BooksSettings) => (dueDate(settings) >= today ? dueDate(settings) : null),
  };
}

/** The entries as they count today: nothing charged early, and prizes net of dues. */
export const counted = (held: BooksEntry[], settings: BooksSettings, latest: number) => withKeptDues(withoutEarlyDues(held, latest), settings);

export async function commissionerView(league: LeagueDefinition, now = new Date()): Promise<CommissionerView> {
  const settings = await readSettings(league.slug);
  const clock = booksClock(league, now);
  const { entries: held, winningsCurrent } = await entriesWithWinnings(league, settings);
  const saved = settings ?? startingSettings(league, now);
  const entries = counted(held, saved, clock.latest);
  const form = { ...saved, due: clock.due(saved.due) };
  const { season, seasons } = booksSeasons(entries, clock.latest, clock.leagueYear);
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
    seasons,
    dueDate: clock.upcoming(form),
    nextOpens: clock.nextOpens,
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
  /** Null once it has passed, or while the balance is from an earlier season. */
  dueDate: string | null;
  books: TeamBooks;
  entries: BooksEntry[];
  prizes: PrizeToSend[];
  pay: PayOption[];
  /** The whole league's books, newest season first; null until they are set up. */
  open: { teams: BooksTeam[]; seasons: OpenSeason[] } | null;
}

function openBooks(league: LeagueDefinition, settings: BooksSettings, entries: BooksEntry[], clock: ReturnType<typeof booksClock>): OwnerView['open'] {
  const { seasons, season: current } = booksSeasons(entries, clock.latest, clock.leagueYear);
  const teams = booksTeams(league.slug);
  // A season nobody was charged for has nothing to open.
  const charged = seasons.filter((year) => entries.some((e) => e.kind === 'dues' && e.status === 'posted' && e.season === year));
  return {
    teams,
    seasons: charged.reverse().map((year) =>
      openSeason(entries, year, {
        teams: teams.map((t) => t.id), poolCents: (league.payouts?.prizePool ?? 0) * 100, current: year === current, names: settings.openBooks === 'names',
      })),
  };
}

export async function ownerView(league: LeagueDefinition, franchiseId: string): Promise<OwnerView> {
  const settings = await readSettings(league.slug);
  const { entries } = await entriesWithWinnings(league, settings);
  const clock = booksClock(league);
  const everyone = counted(entries, settings ?? startingSettings(league, new Date()), clock.latest);
  const all = everyone.filter((e) => e.franchiseId === franchiseId);
  const { season } = booksSeasons(entries, clock.latest, clock.leagueYear);
  const books = teamBooks(all, franchiseId, season);
  const team = booksTeams(league.slug).find((t) => t.id === franchiseId) ?? { id: franchiseId, name: 'Your team', icon: '' };
  const sentPrizes = [...new Set(all.filter((e) => e.kind === 'prize').map((e) => e.season))].flatMap((year) => prizesToSend(all, year));
  return {
    team,
    ready: Boolean(settings),
    dueDate: settings && season === clock.latest ? clock.upcoming(settings) : null,
    books,
    entries: all.filter((e) => e.status === 'posted').sort((a, b) => b.at.localeCompare(a.at)),
    prizes: sentPrizes,
    pay: settings ? payOptions(settings, -books.balance, `${team.name} ${season}`) : [],
    open: settings ? openBooks(league, settings, everyone, clock) : null,
  };
}

// ── Notifications ─────────────────────────────────────────────────────────

export function notify(league: LeagueDefinition, franchiseId: string, title: string, body: string, url: string) {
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
export async function remindTeams(league: LeagueDefinition, settings: BooksSettings, held: BooksEntry[]) {
  const clock = booksClock(league);
  const entries = counted(held, settings, clock.latest);
  const { season } = booksSeasons(entries, clock.latest, clock.leagueYear);
  const upcoming = season === clock.latest ? clock.upcoming(settings) : null;
  const due = upcoming ? ` Dues are due ${longDate(upcoming)}.` : '';
  const owing = booksTeams(league.slug)
    .map((team) => teamBooks(entries, team.id, season))
    .filter((team) => team.status === 'owes');
  const results = await Promise.all(
    owing.map((team) =>
      notify(league, team.franchiseId, 'League dues', `You owe ${money(team.balance)}.${due}`, '/my-balance'),
    ),
  );
  return { owing: owing.length, reached: results.filter((r) => r.sent > 0).length };
}

// ── Actions ───────────────────────────────────────────────────────────────

/** A refusal the person can act on; the message is shown as written. */
export class BooksActionError extends Error {}
export const refuse = (message: string): never => {
  throw new BooksActionError(message);
};

export const logged = (entry: BooksEntry, by: string, action: string, change: Partial<BooksEntry>): BooksEntry => {
  const at = new Date().toISOString();
  return { ...entry, ...change, log: [...entry.log, { at, by, action }] };
};

export const newEntry = (by: string, action: string, entry: Omit<BooksEntry, 'at' | 'by' | 'log'>): BooksEntry => {
  const at = new Date().toISOString();
  return { ...entry, at, by, log: [{ at, by, action }] };
};

const need = (entries: BooksEntry[], id: unknown): BooksEntry =>
  entries.find((e) => e.id === id) ?? refuse('That entry is no longer there. Refresh the page.');

const parseMethod = (raw: unknown): PayMethod =>
  PAY_METHODS.find((method) => method === raw) ?? refuse('Pick how it was paid.');

export const requireSettings = async (slug: string): Promise<BooksSettings> =>
  (await readSettings(slug)) ?? refuse('Save the setup first.');

export interface OwnerActionInput {
  action: 'claim' | 'cancel-claim' | 'prize-received' | 'prize-missing';
  method?: unknown;
  /** The prize, for the two prize answers. */
  id?: unknown;
}

const notifyCommissioners = (league: LeagueDefinition, title: string, body: string) =>
  Promise.all(league.adminFranchiseIds.map((id) => notify(league, id, title, body, '/admin/accounting')));

/** The winner says whether a prize marked sent has arrived. */
async function answerPrize(league: LeagueDefinition, franchiseId: string, by: string, input: OwnerActionInput) {
  const arrived = input.action === 'prize-received';
  let told: BooksEntry | undefined;
  await updateEntries(league.slug, (entries) => {
    const payout = entries.find((e) => e.id === payoutIdFor(String(input.id)) && e.franchiseId === franchiseId && e.status === 'posted');
    if (!payout) return refuse('That prize is not marked sent. Refresh the page.');
    if (payout.receivedAt || (!arrived && payout.missingAt)) return [];
    const now = new Date().toISOString();
    told = logged(payout, by, arrived ? 'Received' : "Says it hasn't arrived", arrived ? { receivedAt: now, missingAt: undefined } : { missingAt: now });
    return [told];
  });
  if (!told || arrived) return;
  const name = booksTeams(league.slug).find((t) => t.id === franchiseId)?.name ?? 'A team';
  await notifyCommissioners(league, `${name} is missing a prize`, `${money(told.cents)} for ${told.label.replace(/ sent$/, '')} hasn't arrived. Check that it went through.`);
}

export async function runOwnerAction(league: LeagueDefinition, franchiseId: string, by: string, input: OwnerActionInput) {
  const settings = await requireSettings(league.slug);
  if (input.action === 'prize-received' || input.action === 'prize-missing') return answerPrize(league, franchiseId, by, input);
  if (input.action === 'cancel-claim') {
    await updateEntries(league.slug, (entries) =>
      entries
        .filter((e) => e.franchiseId === franchiseId && e.kind === 'payment' && e.status === 'pending')
        .map((e) => logged(e, by, 'Taken back', { status: 'void', voidReason: 'undo' })),
    );
    return;
  }
  const method = parseMethod(input.method);
  let owed = 0;
  await updateEntries(league.slug, (held) => {
    const clock = booksClock(league);
    const entries = counted(held, settings, clock.latest);
    const { season } = booksSeasons(entries, clock.latest, clock.leagueYear);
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
  await notifyCommissioners(league, `${name} paid`, `${money(owed)} by ${METHOD_LABELS[method]}. Check it arrived, then confirm.`);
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
  /** The season on screen; the one the books open on when none is named. */
  const seasonFor = (entries: BooksEntry[]): number => {
    const clock = booksClock(league);
    const { season, seasons } = booksSeasons(entries, clock.latest, clock.leagueYear);
    if (input.season === undefined) return season;
    return seasons.find((year) => year === input.season) ?? refuse('That season is not in these books.');
  };

  const readLines = (raw: unknown): TypedLine[] => {
    const lines = parseLines(raw, booksTeams(slug));
    const wrong = lines.find((line) => line.error);
    return wrong ? refuse(`${wrong.error}: "${wrong.text}"`) : lines;
  };
  /** The id is the line itself, so pasting the same list twice adds it once. */
  const lineEntries = (entries: BooksEntry[], lines: TypedLine[], season: number): BooksEntry[] => {
    const held = new Set(entries.map((e) => e.id));
    const times = new Map<string, number>();
    return lines.flatMap(({ franchiseId, kind, method, cents, label }) => {
      if (kind === 'payment' && teamBooks(entries, franchiseId!, season).pending) {
        return refuse(`${booksTeams(slug).find((t) => t.id === franchiseId)?.name} already said it paid. Confirm that payment first.`);
      }
      const key = `typed:${season}:${franchiseId}:${kind}:${method ?? ''}:${cents}:${label!.toLowerCase()}`;
      const nth = (times.get(key) ?? 0) + 1;
      times.set(key, nth);
      const id = `${key}:${nth}`;
      if (held.has(id)) return [];
      return [newEntry(by, 'Added', {
        id, season, franchiseId: franchiseId!, kind: kind!, cents: kind === 'charge' ? -cents! : cents!,
        label: label!, status: 'posted', ...(method ? { method } : {}),
      })];
    });
  };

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
      let charged = 0;
      await updateEntries(slug, (entries) => {
        const season = seasonFor(entries);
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
      const lines = readLines(input.lines);
      const plan = await mflStart(league, by);
      let added = 0;
      await updateEntries(slug, (entries) => {
        const held = new Set(entries.map((e) => e.id));
        const fresh = plan.entries.filter((e) => !held.has(e.id));
        const writes = [...fresh, ...lineEntries([...entries, ...fresh], lines, plan.season)];
        added = writes.length;
        return writes;
      });
      if (!added) return 'Nothing new to add.';
      return `Your ${plan.season} books are ready. ${added} ${added === 1 ? 'entry was' : 'entries were'} added.`;
    }
    case 'undo-dues': {
      await requireSettings(slug);
      let season = 0;
      await updateEntries(slug, (entries) => {
        season = seasonFor(entries);
        return entries
          .filter((e) => e.kind === 'dues' && e.season === season && e.status === 'posted')
          .map((e) => logged(e, by, 'Charge undone', { status: 'void', voidReason: 'batch' }));
      });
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
      await requireSettings(slug);
      await updateEntries(slug, (entries) => {
        const season = seasonFor(entries);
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
      await requireSettings(slug);
      await updateEntries(slug, (entries) => [
        newEntry(by, 'Added', { id: `${kind}:${crypto.randomUUID()}`, season: seasonFor(entries), franchiseId, kind, cents: kind === 'charge' ? -amount : amount, label, status: 'posted' }),
      ]);
      return kind === 'charge' ? 'Charge added.' : 'Credit added.';
    }
    case 'add-lines': {
      await requireSettings(slug);
      const lines = readLines(input.lines);
      if (!lines.length) return refuse('Add at least one line.');
      let added = 0;
      await updateEntries(slug, (entries) => {
        const writes = lineEntries(entries, lines, seasonFor(entries));
        added = writes.length;
        return writes;
      });
      const skipped = lines.length - added;
      return `Added ${added}.${skipped ? ` ${skipped} ${skipped === 1 ? 'was' : 'were'} added before.` : ''}`;
    }
    case 'undo-entry': {
      let receiptId: string | undefined;
      await updateEntries(slug, (entries) => {
        const entry = need(entries, input.id);
        if (entry.status !== 'posted') return refuse('That entry was already undone.');
        if (entry.kind === 'prize' && entries.some((e) => e.refId === entry.id && e.status === 'posted')) {
          return refuse('This prize is marked sent. Undo that first.');
        }
        receiptId = entry.receiptId;
        return [logged(entry, by, 'Undone', { status: 'void', voidReason: 'undo' })];
      });
      // The receipt goes back on the list to match, here and in the commissioner's other league.
      if (receiptId) await releaseReceipt(slug, receiptId);
      return;
    }
    case 'restore-entry':
      await updateEntries(slug, async (entries) => {
        const entry = need(entries, input.id);
        if (entry.status !== 'void') return refuse('That entry is already in the books.');
        if (entry.receiptId) {
          if (entries.some((e) => e.receiptId === entry.receiptId && e.status === 'posted')) return refuse('That payment is already in the books under another entry.');
          if (!(await claimReceipt(slug, entry.receiptId))) return refuse('That payment was added in your other league. Undo it there first.');
        }
        return [logged(entry, by, 'Put back', { status: 'posted', voidReason: undefined })];
      });
      return;
    case 'mark-sent': {
      const settings = await requireSettings(slug);
      let sent: BooksEntry | undefined;
      await updateEntries(slug, (raw) => {
        const entries = counted(raw, settings, booksClock(league).latest);
        const prize = need(entries, input.id);
        const cents = (prize.keptCents ?? 0) - prize.cents;
        if (prize.kind !== 'prize' || prize.status !== 'posted' || prize.settle !== 'send') return refuse('That prize is not waiting to be sent.');
        const held = entries.find((e) => e.id === payoutIdFor(prize.id));
        if (held?.status === 'posted') return [];
        // The amount on the button is what was sent; the books may have moved since.
        if (input.cents !== -cents || !cents) return refuse('The amount to send changed. Refresh the page and check it.');
        sent = held
          ? logged(held, by, 'Marked sent', { cents, status: 'posted', voidReason: undefined, receivedAt: undefined, missingAt: undefined })
          : newEntry(by, 'Marked sent', {
              id: payoutIdFor(prize.id), season: prize.season, franchiseId: prize.franchiseId, kind: 'payout',
              cents, label: `${prize.label} sent`, status: 'posted', refId: prize.id,
            });
        return [sent];
      });
      if (sent) await notify(league, sent.franchiseId, 'Your prize was sent', `${money(sent.cents)} for ${sent.label.replace(/ sent$/, '')}. Tap when it arrives.`, '/my-balance');
      return;
    }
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
