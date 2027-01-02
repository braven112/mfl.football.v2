/**
 * Read MFL's league ledger. The league books start from it once
 * (books/mfl-start.ts); nothing here writes to MFL.
 *
 * The read needs no cookie, whatever MFL's docs say, but the api host answers
 * with a 302 that must be followed, which `mflFetch` does. Positive credits the
 * franchise and negative charges it, like our own books. Rules and the real
 * response shape: docs/claude/rules/accounting.md.
 */

import { mflFetch } from './mfl-fetch';
import { buildMflExportUrl } from './mfl-url';

const READ_HOST = process.env.MFL_HOST || 'https://api.myfantasyleague.com';

/** One line of the league ledger. */
export interface AccountingRecord {
  /** Zero-padded franchise id, e.g. "0001". */
  franchiseId: string;
  /** Dollars, in MFL's sign convention: positive credits the franchise. */
  amount: number;
  description: string;
  /** Unix seconds, when MFL reports one. */
  timestamp?: number;
  /** MFL's own record id, when it reports one. Absent on records we just built. */
  id?: string;
}

export interface AccountingLedger {
  records: AccountingRecord[];
  /** franchiseId -> summed amount, in the same sign convention as a record. */
  balances: Record<string, number>;
}

/** "$1,234.56", "(50)", "-25" -> a number. Returns null when unparseable. */
export function parseAmount(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  if (!text) return null;
  // Accounting parentheses mean negative: "(50.00)" is a $50 charge.
  let negate = false;
  if (/^\(.*\)$/.test(text)) {
    negate = true;
    text = text.slice(1, -1);
  }
  text = text.replace(/[$,\s]/g, '');
  if (!/^[+-]?\d*\.?\d+$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  return negate ? -value : value;
}

/** MFL pads franchise ids to four digits; a bare "1" must not be a new team. */
export function normalizeFranchiseId(raw: unknown): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  return /^\d+$/.test(text) ? text.padStart(4, '0') : text;
}

/** MFL collapses a one-element list to a bare object — the classic trap. */
const asArray = <T,>(value: T | T[] | undefined | null): T[] => {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
};

/**
 * Flatten MFL's accounting export into records.
 *
 * THE REAL SHAPE, verified against live MFL (leagues 19621 and 13522,
 * Aug 2026) — a flat list under `entry`, every field a STRING:
 *
 *   { version: "1.0", accounting: { entry: [
 *       { id, franchise_id, amount, description, timestamp } ] } }
 *
 * This was originally written against three GUESSED shapes (`franchise` with
 * nested `transaction`, a flat `transaction` list, a summary-only form), none
 * of which MFL actually returns. Every one of them parsed the real payload to
 * an EMPTY ledger — no error, no warning, just a page reporting that a league
 * with 26 transactions had none. Guessing a response shape from prose docs is
 * what produced that; `entry` is now the documented-and-tested path.
 *
 * The guessed shapes are still accepted below, purely because they cost
 * nothing and MFL's other exports genuinely do vary in form. `entry` is the
 * one with a real-payload test behind it.
 *
 * MFL also collapses a one-element list to a bare object, so a league with a
 * single transaction arrives unwrapped.
 */
export function normalizeAccountingExport(raw: unknown): AccountingLedger {
  const root = (raw as any)?.accounting ?? raw;
  const records: AccountingRecord[] = [];
  const balances: Record<string, number> = {};

  const pushRecord = (franchiseId: string, entry: any) => {
    const amount = parseAmount(entry?.amount ?? entry?.AMOUNT);
    if (amount === null) return;
    const description = String(
      entry?.description ?? entry?.DESCRIPTION ?? entry?.comments ?? ''
    ).trim();
    const rawTimestamp = entry?.timestamp ?? entry?.time ?? entry?.date;
    const timestamp = Number(rawTimestamp);
    records.push({
      franchiseId,
      amount,
      description,
      ...(Number.isFinite(timestamp) && timestamp > 0 ? { timestamp } : {}),
      ...(entry?.id != null ? { id: String(entry.id) } : {}),
    });
  };

  for (const franchise of asArray<any>(root?.franchise)) {
    const franchiseId = normalizeFranchiseId(franchise?.id ?? franchise?.franchise_id);
    if (!franchiseId) continue;
    // A franchise node may carry its own running balance. Prefer MFL's when it
    // states one — it is authoritative over anything we re-add ourselves.
    const stated = parseAmount(franchise?.balance ?? franchise?.amount);
    const entries = asArray<any>(franchise?.transaction ?? franchise?.record);
    for (const entry of entries) pushRecord(franchiseId, entry);
    if (stated !== null && entries.length === 0) balances[franchiseId] = stated;
  }

  // THE REAL SHAPE: a flat `entry` list, each naming its own franchise.
  for (const entry of asArray<any>(root?.entry)) {
    const franchiseId = normalizeFranchiseId(entry?.franchise_id ?? entry?.franchise);
    if (!franchiseId) continue;
    pushRecord(franchiseId, entry);
  }

  // Flat shape: transactions hang off the root and name their own franchise.
  for (const entry of asArray<any>(root?.transaction)) {
    const franchiseId = normalizeFranchiseId(entry?.franchise_id ?? entry?.franchise ?? entry?.id);
    if (!franchiseId) continue;
    pushRecord(franchiseId, entry);
  }

  for (const record of records) {
    balances[record.franchiseId] = (balances[record.franchiseId] ?? 0) + record.amount;
  }

  // Newest first — the order a commissioner reads a ledger in. Records with no
  // timestamp keep their source order at the end rather than sorting to 1970.
  records.sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0));

  return { records, balances };
}

export interface FetchLedgerOptions {
  leagueId: string;
  year: string | number;
  /** Sent when there is one; the export does not need it. */
  mflUserCookie: string;
  mflCommishCookie?: string;
}

export type FetchLedgerResult =
  | { ok: true; ledger: AccountingLedger }
  | { ok: false; error: string };

/**
 * Read the league ledger.
 *
 * The empty-body guard below is a safety net, not an auth check: this endpoint
 * reads fine without a cookie (see the header). What it catches is MFL
 * answering with nothing usable — a maintenance page, a throttle, a redirect
 * that went nowhere. Reporting any of those as "no records" would render a
 * page saying every owner is square, which is the one wrong answer that looks
 * completely normal.
 */
export async function fetchAccountingLedger(
  opts: FetchLedgerOptions
): Promise<FetchLedgerResult> {
  const url = buildMflExportUrl({
    type: 'accounting',
    leagueId: opts.leagueId,
    year: opts.year,
    host: READ_HOST,
  });

  let response: Response;
  try {
    response = await mflFetch({
      url,
      method: 'GET',
      mflUserCookie: opts.mflUserCookie,
      mflCommishCookie: opts.mflCommishCookie,
    });
  } catch (error) {
    return { ok: false, error: `Could not reach MFL: ${(error as Error).message}` };
  }

  if (!response.ok) {
    return { ok: false, error: `MFL returned HTTP ${response.status}` };
  }

  const text = (await response.text()).trim();
  if (!text) {
    return {
      ok: false,
      error: 'MFL returned an empty accounting response. That is not an empty ledger — it usually means MFL is throttling or serving a maintenance page. Try again in a moment.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: `MFL returned a non-JSON accounting response: ${text.slice(0, 120)}` };
  }

  const mflError = (parsed as any)?.error;
  if (mflError) {
    const message = typeof mflError === 'string' ? mflError : mflError?.message ?? 'unknown error';
    return { ok: false, error: `MFL error: ${message}` };
  }

  return { ok: true, ledger: normalizeAccountingExport(parsed) };
}
