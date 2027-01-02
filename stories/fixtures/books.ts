import { openSeason, payOptions, prizesToSend, teamBooks, type BooksEntry, type BooksSettings } from '../../src/utils/books/ledger';
import type { CommissionerBooks } from '../../src/utils/books/inbox';
import type { BooksTeam, OwnerView } from '../../src/utils/books/service';

/** A 2027 season partway through collecting $50 dues. */
const teams: BooksTeam[] = [
  { id: '0001', name: 'Pacific Pigskins', icon: '/assets/theleague/icons/0001.png' },
  { id: '0002', name: 'Da Dangsters', icon: '/assets/theleague/icons/0002.png' },
  { id: '0003', name: 'Maverick', icon: '/assets/theleague/icons/0003.png' },
  { id: '0004', name: 'Midwestside Connection', icon: '/assets/theleague/icons/0004.png' },
];

const settings: BooksSettings = {
  duesCents: 5000,
  due: '02-01',
  reminders: true,
  payTo: { venmo: 'commish', paypal: 'commish', cashapp: 'commish' },
  paypalFeeCents: 100,
  weeklySettle: 'credit',
  keepDues: true,
  openBooks: 'names',
  prizesFrom: 2026,
};

const entry = (franchiseId: string, kind: BooksEntry['kind'], cents: number, label: string, more: Partial<BooksEntry> = {}): BooksEntry => ({
  id: `${kind}:${franchiseId}:${label}`,
  season: 2027,
  franchiseId,
  kind,
  cents,
  label,
  status: 'posted',
  at: '2027-01-15T18:00:00.000Z',
  by: 'Commissioner',
  log: [],
  ...more,
});

const entries: BooksEntry[] = [
  ...teams.map((team) => entry(team.id, 'dues', -5000, '2027 dues')),
  entry('0001', 'prize', 300, '2026 Weekly High Score - Week 1', { season: 2026, settle: 'credit' }),
  entry('0003', 'prize', 20000, '2026 League Champion', { season: 2026, settle: 'send' }),
  entry('0002', 'payment', 5000, 'Dues payment', { method: 'venmo', status: 'pending' }),
  entry('0003', 'payment', 5000, 'Dues payment', { method: 'paypal', sentCents: 5200 }),
];

export const commissioner: CommissionerBooks = {
  teams,
  settings,
  form: settings,
  season: 2027,
  seasons: [2026, 2027],
  dueDate: '2027-02-01',
  nextOpens: '2028-01-01',
  entries,
  winnings: { season: 2026, prizes: prizesToSend(entries, 2026), weekly: { count: 1, cents: 300 }, waiting: false },
  prizeTable: [{ label: 'League Champion', cents: 20000 }, { label: 'Weekly high score', cents: 300 }],
  winningsCurrent: true,
  matching: {
    rows: [
      { receipt: { id: 'mail:1', source: 'email', method: 'venmo', payer: 'Pat Example', cents: 5000, at: '2027-01-14T18:00:00.000Z', domain: 'venmo.com' }, franchiseId: '0004' },
    ],
    aside: [],
    gmail: { connectedAt: '2027-01-10T18:00:00.000Z', lastSeen: '2027-01-15T18:00:00.000Z', unread: [] },
    live: true,
  },
};

export const commissionerBeforeSetup: CommissionerBooks = { ...commissioner, settings: null, entries: [] };

export const owner = (franchiseId: string): OwnerView => {
  const mine = entries.filter((e) => e.franchiseId === franchiseId);
  const books = teamBooks(mine, franchiseId, 2027);
  return {
    team: teams.find((team) => team.id === franchiseId)!,
    ready: true,
    dueDate: '2027-02-01',
    books,
    entries: mine.filter((e) => e.status === 'posted'),
    prizes: prizesToSend(mine, 2026),
    pay: payOptions(settings, -books.balance, '2027 dues'),
    open: {
      teams,
      seasons: [openSeason(entries, 2027, { teams: teams.map((t) => t.id), poolCents: 15000, current: true, names: true })],
    },
  };
};
