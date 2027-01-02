/**
 * Starting a league's books from the ones it kept on MFL: what last season left
 * over, this season's dues, and everything MFL has recorded since.
 *
 * Pure. Every id comes from MFL's own record, so running it again adds only
 * what is new and never brings back an entry the commissioner undid.
 */
import type { AccountingRecord } from '../mfl-accounting';
import type { BooksEntry, PayMethod } from './ledger';

const METHOD_WORDS: Array<[RegExp, PayMethod]> = [
  [/venmo/i, 'venmo'],
  [/pay\s?pal/i, 'paypal'],
  [/cash\s?app/i, 'cashapp'],
  [/zelle/i, 'zelle'],
];
/** What MFL's own job writes for a week's winner. The site adds those itself. */
const WEEKLY_PRIZE = /\bweek \d+ high score/i;

const openingId = (year: number, franchiseId: string) => `opening:${year}:${franchiseId}`;

/** The season a league's books were already started from, if they were. */
export const startedFrom = (entries: BooksEntry[]): number | null =>
  entries.find((e) => e.id.startsWith('opening:'))?.season ?? null;

export interface MflStartRow {
  franchiseId: string;
  /** All in cents, positive in the team's favor. */
  left: number;
  dues: number;
  since: number;
  balance: number;
}

export interface MflStart {
  /** The season being brought up to date; `left` is from the one before. */
  season: number;
  rows: MflStartRow[];
  /** Payments written in both years' books, counted once. */
  twice: Array<{ franchiseId: string; cents: number; label: string }>;
  entries: BooksEntry[];
}

export function planMflStart(options: {
  held: BooksEntry[];
  teams: string[];
  before: AccountingRecord[];
  during: AccountingRecord[];
  season: number;
  duesCents: number;
  /** True when the site adds this season's weekly prizes. */
  siteAddsWeekly: boolean;
  by: string;
  now: string;
}): MflStart {
  const { held, teams, before, during, season, duesCents, siteAddsWeekly, by, now } = options;
  const heldIds = new Set(held.map((e) => e.id));
  const cents = (record: AccountingRecord) => Math.round(record.amount * 100);
  const same = (a: AccountingRecord, b: AccountingRecord) =>
    a.franchiseId === b.franchiseId && cents(a) === cents(b) && a.description.trim() === b.description.trim();
  const make = (entry: Omit<BooksEntry, 'status' | 'by' | 'log' | 'at'>, at = now): BooksEntry => ({
    ...entry, status: 'posted', at, by, log: [{ at: now, by, action: 'Brought in from MFL' }],
  });

  const wanted = during.filter((r) => teams.includes(r.franchiseId) && cents(r) !== 0 && !(siteAddsWeekly && WEEKLY_PRIZE.test(r.description)));
  const twice = wanted.filter((r) => before.some((b) => same(b, r)));
  const fresh = wanted.filter((r) => !twice.includes(r));

  const entries: BooksEntry[] = [];
  const rows = teams.map((franchiseId): MflStartRow => {
    const left = before.filter((r) => r.franchiseId === franchiseId).reduce((sum, r) => sum + cents(r), 0);
    const mine = fresh.filter((r) => r.franchiseId === franchiseId);
    if (left) {
      entries.push(make({
        id: openingId(season - 1, franchiseId), season: season - 1, franchiseId,
        kind: left > 0 ? 'credit' : 'charge', cents: left, label: `Left over from ${season - 1}`,
      }));
    }
    entries.push(make({ id: `dues:${season}:${franchiseId}`, season, franchiseId, kind: 'dues', cents: -duesCents, label: `${season} dues` }));
    for (const record of mine) {
      const amount = cents(record);
      entries.push(make({
        id: `mfl:${season}:${record.id ?? `${franchiseId}-${record.timestamp ?? 0}-${amount}`}`, season, franchiseId, kind: amount > 0 ? 'payment' : 'charge', cents: amount,
        label: record.description.trim() || 'From MFL',
        ...(amount > 0 ? { method: METHOD_WORDS.find(([word]) => word.test(record.description))?.[1] ?? ('other' as const) } : {}),
      }, record.timestamp ? new Date(record.timestamp * 1000).toISOString() : now));
    }
    const since = mine.reduce((sum, r) => sum + cents(r), 0);
    return { franchiseId, left, dues: -duesCents, since, balance: left - duesCents + since };
  });

  return {
    season,
    rows,
    twice: twice.map((r) => ({ franchiseId: r.franchiseId, cents: cents(r), label: r.description.trim() })),
    entries: entries.filter((e) => !heldIds.has(e.id)),
  };
}
