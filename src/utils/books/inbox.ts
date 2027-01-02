/**
 * Receipts in and out of the books: what arrives from the commissioner's Gmail
 * script or a screenshot, what is added without asking, and what waits for a
 * tap. The matching itself is receipts.ts.
 */
import type { LeagueDefinition } from '../../config/leagues';
import { isProductionDeploy } from '../deploy-environment';
import { loadLeagueData } from '../league-data';
import type { OwnerTenuresFile } from '../../types/owner-tenures';
import { booksSeasons, money, type BooksEntry, type BooksSettings } from './ledger';
import { gmailScript, GMAIL_MANIFEST } from './gmail-script';
import { readScreenshot, SCREENSHOT_TYPES } from './read-screenshot';
import {
  isMatched, matchReceipt, matchTeam, payerKey, readReceipt, screenshotReceipts,
  type InboxMessage, type KnownPayer, type Match, type MatchContext, type Receipt,
} from './receipts';
import {
  booksClock, booksTeams, commissionerView, counted, logged, newEntry, notify, refuse, requireSettings,
  type CommissionerView,
} from './service';
import {
  claimedElsewhere, claimReceipt, readReceipts, readSettings, rememberPayers, updateEntries, writeInbox, writeReceipts,
} from './store';

// ── The list to match ─────────────────────────────────────────────────────

export interface ReceiptRow {
  receipt: Receipt;
  /** The team it looks like, for the commissioner to check. */
  franchiseId: string | null;
}

export interface CommissionerBooks extends CommissionerView {
  matching: {
    rows: ReceiptRow[];
    /** Set aside as not for this league. */
    aside: Receipt[];
    gmail: { connectedAt: string; lastSeen: string | null; unread: string[] } | null;
    /** False on a preview, which keeps its own books. */
    live: boolean;
  };
}

async function ownerNames(league: LeagueDefinition): Promise<Record<string, string[]>> {
  const file = await loadLeagueData<OwnerTenuresFile>(`${league.dataPath}/derived/owner-tenures.json`).catch(() => null);
  const names: Record<string, string[]> = {};
  for (const owner of (file?.owners ?? []) as Array<{ isCurrent: boolean; currentFranchiseId: string | null; displayName: string | null }>) {
    if (!owner.isCurrent || !owner.currentFranchiseId || !owner.displayName) continue;
    (names[owner.currentFranchiseId] ??= []).push(...owner.displayName.split(/\s*(?:&|\/|,| and )\s*/));
  }
  return names;
}

function contextFor(league: LeagueDefinition, settings: BooksSettings, held: BooksEntry[], payers: Record<string, KnownPayer>, owners: Record<string, string[]>): MatchContext {
  const clock = booksClock(league);
  const entries = counted(held, settings, clock.latest);
  return { entries, season: booksSeasons(entries, clock.latest, clock.leagueYear).season, settings, payers, owners };
}

export async function commissionerBooks(league: LeagueDefinition): Promise<CommissionerBooks> {
  const [view, { receipts, payers, inbox }, owners] = await Promise.all([commissionerView(league), readReceipts(league.slug), ownerNames(league)]);
  const open = receipts.filter((r) => !isMatched(r, receipts, view.entries));
  const elsewhere = await claimedElsewhere(league.slug, open.map((r) => r.id));
  const waiting = open.filter((r) => !elsewhere.has(r.id)).sort((a, b) => b.at.localeCompare(a.at));
  const ctx = { entries: view.entries, season: view.season, settings: view.form, payers, owners };
  return {
    ...view,
    matching: {
      rows: waiting.filter((r) => !r.dismissed).map((receipt) => ({ receipt, franchiseId: matchReceipt(receipt, ctx).franchiseId })),
      aside: waiting.filter((r) => r.dismissed),
      gmail: inbox && { connectedAt: inbox.connectedAt, lastSeen: inbox.lastSeen ?? null, unread: Object.values(inbox.unread ?? {}) },
      live: isProductionDeploy(),
    },
  };
}

// ── Booking a receipt ─────────────────────────────────────────────────────

const bookedBy = (receipt: Receipt) => (receipt.source === 'email' ? 'Matched to an email' : 'Matched to a screenshot');

/** The entry a receipt becomes: the team's own claim confirmed, or a new payment. */
function bookedEntry(entries: BooksEntry[], by: string, receipt: Receipt, match: Pick<Match, 'franchiseId' | 'cents' | 'pending'>, season: number): BooksEntry {
  const more = { receiptId: receipt.id, method: receipt.method, ...(receipt.cents !== match.cents ? { sentCents: receipt.cents } : {}) };
  if (match.pending) return logged(match.pending, by, bookedBy(receipt), { ...more, status: 'posted' });
  // Undone and matched again is a new entry; the undone one keeps its own history.
  const before = entries.filter((e) => e.id.startsWith(`receipt:${receipt.id}#`)).length;
  return {
    ...newEntry(by, bookedBy(receipt), {
      id: `receipt:${receipt.id}#${before + 1}`, season, franchiseId: match.franchiseId!, kind: 'payment', cents: match.cents, label: 'Payment', status: 'posted', ...more,
    }),
    at: receipt.at,
  };
}

const replace = (entries: BooksEntry[], entry: BooksEntry) => [...entries.filter((e) => e.id !== entry.id), entry];

const thank = (league: LeagueDefinition, paid: BooksEntry[]) =>
  Promise.all(paid.map((e) => notify(league, e.franchiseId, 'Payment confirmed', `Your ${money(e.cents)} payment is in the books.`, '/my-balance')));

/**
 * Keep the receipts that are new, and book the ones nobody needs to look at.
 * The rest wait on the commissioner's list.
 */
export async function takeReceipts(league: LeagueDefinition, incoming: Receipt[]): Promise<{ fresh: number; booked: number }> {
  const { slug } = league;
  const settings = await requireSettings(slug);
  const { receipts, payers } = await readReceipts(slug);
  const held = new Set(receipts.map((r) => r.id));
  const fresh = incoming.filter((r) => !held.has(r.id));
  if (!fresh.length) return { fresh: 0, booked: 0 };
  await writeReceipts(slug, fresh);

  const owners = await ownerNames(league);
  const all = [...receipts, ...fresh];
  const booked: BooksEntry[] = [];
  await updateEntries(slug, async (current) => {
    let entries = current;
    for (const receipt of fresh) {
      if (isMatched(receipt, all, entries)) continue;
      const ctx = contextFor(league, settings, entries, payers, owners);
      const match = matchReceipt(receipt, ctx);
      if (!match.sure || !(await claimReceipt(slug, receipt.id))) continue;
      const entry = bookedEntry(entries, 'Automatic', receipt, match, ctx.season);
      booked.push(entry);
      entries = replace(entries, entry);
    }
    return booked;
  });
  await thank(league, booked);
  return { fresh: fresh.length, booked: booked.length };
}

// ── From the commissioner's Gmail ─────────────────────────────────────────

const hash = async (text: string) =>
  Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).toString('hex');

/** Whether this is the key in the league's own script. Hashes are compared, so timing tells nothing about the key. */
export async function inboxKeyFits(league: LeagueDefinition, key: unknown): Promise<boolean> {
  if (typeof key !== 'string' || key.length < 32) return false;
  const { inbox } = await readReceipts(league.slug);
  return Boolean(inbox) && inbox!.keyHash === (await hash(key));
}

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

export async function takeMail(league: LeagueDefinition, raw: unknown): Promise<{ fresh: number; booked: number }> {
  const receipts: Receipt[] = [];
  const unread: Record<string, string> = {};
  for (const item of (Array.isArray(raw) ? raw : []).slice(0, 50)) {
    const message: InboxMessage = {
      id: text(item?.id, 64), from: text(item?.from, 300), subject: text(item?.subject, 300), snippet: text(item?.snippet, 600), at: text(item?.at, 40), auth: text(item?.auth, 4000),
    };
    if (!/^[\w-]+$/.test(message.id)) continue;
    const read = readReceipt(message);
    if (read && 'receipt' in read) receipts.push(read.receipt);
    else if (read) unread[message.id] = read.unread;
  }
  const result = await takeReceipts(league, receipts);
  const { inbox } = await readReceipts(league.slug);
  if (inbox) await writeInbox(league.slug, { ...inbox, lastSeen: new Date().toISOString(), unread });
  const waiting = result.fresh - result.booked;
  if (result.fresh) {
    const parts = [result.booked && `${result.booked} added`, waiting && `${waiting} to check`].filter(Boolean).join(', ');
    await Promise.all(league.adminFranchiseIds.map((id) => notify(league, id, 'Payments came in', `${parts}.`, '/admin/accounting')));
  }
  return result;
}

// ── The commissioner's taps ───────────────────────────────────────────────

export interface ReceiptReply {
  message?: string;
  /** Shown once: what to paste into Google. */
  script?: { code: string; manifest: string };
}

/** Runs one of these actions, or returns null when it is not one of them. */
export async function runReceiptAction(league: LeagueDefinition, by: string, input: any, origin: string): Promise<ReceiptReply | null> {
  const { slug } = league;
  const find = (receipts: Receipt[]) => receipts.find((r) => r.id === input.id) ?? refuse('That payment is no longer there. Refresh the page.');

  switch (input?.action) {
    case 'match-receipt': {
      const settings = await requireSettings(slug);
      const { receipts, payers } = await readReceipts(slug);
      const receipt = find(receipts);
      const team = booksTeams(slug).find((t) => t.id === input.franchiseId) ?? refuse('Pick a team.');
      let confirmed: BooksEntry | undefined;
      await updateEntries(slug, async (entries) => {
        if (isMatched(receipt, receipts, entries)) return refuse('That payment is already in the books.');
        const ctx = contextFor(league, settings, entries, payers, {});
        const match = matchTeam(receipt, team.id, ctx);
        const same = input.entryId === undefined ? null : ctx.entries.find((e) => e.id === input.entryId && e.franchiseId === team.id && e.status === 'posted' && !e.receiptId);
        if (same === undefined) return refuse('That entry changed. Refresh the page.');
        const waiting = ctx.entries.find((e) => e.franchiseId === team.id && e.kind === 'payment' && e.status === 'pending');
        if (!same && waiting && !match.pending) return refuse(`${team.name} says it paid ${money(waiting.sentCents ?? waiting.cents)}. Answer that first.`);
        if (!(await claimReceipt(slug, receipt.id))) return refuse('That payment was added in your other league.');
        // `same` came through the counted view, so write the stored entry, not the worked-out one.
        const stored = same && entries.find((e) => e.id === same.id)!;
        if (stored) return [logged(stored, by, bookedBy(receipt), { receiptId: receipt.id })];
        confirmed = bookedEntry(entries, by, receipt, match, ctx.season);
        return [confirmed];
      });
      await rememberPayers(slug, { [payerKey(receipt)]: { franchiseId: team.id, ...(receipt.domain ? { domain: receipt.domain } : {}) } });
      if (!confirmed) return { message: `Matched to ${team.name}. Nothing new was added.` };
      await thank(league, [confirmed]);
      return { message: `${money(confirmed.cents)} added for ${team.name}. ${receipt.payer} will be matched next time.` };
    }
    case 'dismiss-receipt':
    case 'return-receipt': {
      const receipt = find((await readReceipts(slug)).receipts);
      await writeReceipts(slug, [{ ...receipt, dismissed: input.action === 'dismiss-receipt' }]);
      return {};
    }
    case 'connect-gmail': {
      await requireSettings(slug);
      const key = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString('hex');
      await writeInbox(slug, { keyHash: await hash(key), connectedAt: new Date().toISOString() });
      return { script: { code: gmailScript(`${origin}/api/books-inbox?league=${slug}`, key), manifest: GMAIL_MANIFEST } };
    }
    case 'disconnect-gmail':
      await writeInbox(slug, null);
      return { message: 'Gmail is disconnected. You can delete the script in Google too.' };
    case 'read-screenshot': {
      if (!(await readSettings(slug))) return refuse('Save the setup first.');
      const type = SCREENSHOT_TYPES.find((t) => t === input.type) ?? refuse('Use a picture: a PNG or JPEG screenshot.');
      const data = typeof input.data === 'string' && /^[A-Za-z0-9+/=]+$/.test(input.data) && input.data.length < 4_000_000 ? input.data : refuse('That picture is too big.');
      const { today } = booksClock(league);
      const rows = await readScreenshot(type, data, today).catch((error) => {
        console.error('[books] screenshot could not be read:', error);
        return refuse("The screenshot couldn't be read. Try again in a minute.");
      });
      const receipts = screenshotReceipts(rows, today);
      if (!receipts.length) return refuse('No payments to you were found in that screenshot.');
      const { fresh } = await takeReceipts(league, receipts);
      const before = receipts.length - fresh;
      return { message: `Found ${receipts.length} ${receipts.length === 1 ? 'payment' : 'payments'}.${before ? ` ${before} ${before === 1 ? 'was' : 'were'} here already.` : ''}` };
    }
    default:
      return null;
  }
}
