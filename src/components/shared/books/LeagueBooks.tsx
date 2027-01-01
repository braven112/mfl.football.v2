/** The commissioner's books: dues, winnings, every entry, and setup. */
import { useState, type FormEvent } from 'react';
import { METHOD_LABELS, money, PAY_METHODS } from '../../../utils/books/ledger';
import type { CommissionerView } from '../../../utils/books/service';
import { formValues, useBooks } from './api';
import MflStartCard from './MflStartCard';
import { EntryLine, longDate, Note, TeamLine } from './parts';

export type Api = ReturnType<typeof useBooks<CommissionerView>>;
const TABS = ['Dues', 'Winnings', 'Activity', 'Setup'] as const;
type Tab = (typeof TABS)[number];

export default function LeagueBooks({ leagueSlug, initial }: { leagueSlug: string; initial: CommissionerView }) {
  const api = useBooks(leagueSlug, initial);
  const { settings } = api.data;
  const [tab, setTab] = useState<Tab>(settings ? 'Dues' : 'Setup');

  return (
    <div className="books">
      {settings && (
        <div className="ui-tabs books-tabs" role="tablist" aria-label="League books">
          {TABS.map((name) => (
            <button key={name} type="button" role="tab" aria-selected={tab === name} className="ui-tab books-tab" onClick={() => setTab(name)}>
              {name}
            </button>
          ))}
        </div>
      )}
      <Note note={api.note} />
      {!api.data.winningsCurrent && (
        <p className="books-note books-note--error">The latest results couldn't be read, so winnings may be behind.</p>
      )}
      {tab === 'Dues' && <Dues api={api} leagueSlug={leagueSlug} />}
      {tab === 'Winnings' && <Winnings api={api} />}
      {tab === 'Activity' && <Activity api={api} />}
      {tab === 'Setup' && <Setup api={api} leagueSlug={leagueSlug} onSaved={() => setTab('Dues')} />}
    </div>
  );
}

const FILTERS = ['All', 'Not paid', 'Paid'] as const;
const ORDER = { confirm: 0, owes: 1, 'not-charged': 2, paid: 3 };

function Dues({ api, leagueSlug }: { api: Api; leagueSlug: string }) {
  const { teams, books, settings, season } = api.data;
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All');
  const team = (id: string) => teams.find((t) => t.id === id);
  const count = (status: string) => books.filter((b) => b.status === status).length;
  const waiting = books.filter((b) => b.pending);
  const owing = count('owes');
  const owed = books.reduce((sum, b) => sum + Math.max(0, -b.balance), 0);
  const uncharged = books.filter((b) => !b.charged).length;
  const rows = [...books]
    .sort((a, b) => ORDER[a.status] - ORDER[b.status])
    .filter((b) => filter === 'All' || (filter === 'Paid') === (b.status === 'paid'));

  if (!settings) return null;
  return (
    <>
      <section className="ui-card books-card books-pad">
        <p className="books-total">{money(owed)}</p>
        <p className="books-muted">still owed, due {longDate(settings.dueDate)}</p>
        <div className="books-meter" aria-hidden="true">
          {[...books].sort((a, b) => ORDER[b.status] - ORDER[a.status]).map((b) => (
            <span key={b.franchiseId} className={`books-meter__tick books-meter__tick--${b.status}`} />
          ))}
        </div>
        <p className="books-muted books-counts">
          <span>{count('paid')} paid</span>
          <span>{waiting.length} to confirm</span>
          <span>{owing} not paid</span>
        </p>
        {uncharged > 0 && (
          <button type="button" className="cta cta--primary" disabled={!!api.busy} onClick={() => api.run('charge', { action: 'charge-dues' })}>
            {api.busy === 'charge' ? 'Charging…' : `Charge ${uncharged} ${uncharged === 1 ? 'team' : 'teams'} ${money(settings.duesCents)}`}
          </button>
        )}
      </section>

      {!api.data.entries.some((e) => e.kind === 'dues') && <MflStartCard api={api} leagueSlug={leagueSlug} />}

      {waiting.length > 0 && (
        <section className="ui-card books-card">
          <div className="books-pad">
            <h2>They say they paid</h2>
            <p className="books-muted">Check your app, then confirm.</p>
          </div>
          {waiting.map(({ pending }) => (
            <div key={pending!.id} className="books-confirm">
              <TeamLine team={team(pending!.franchiseId)} sub={METHOD_LABELS[pending!.method ?? 'other']}>
                <span className="books-row__amount">{money(pending!.sentCents ?? pending!.cents)}</span>
              </TeamLine>
              <div className="books-actions">
                <button type="button" className="cta cta--ghost" disabled={!!api.busy} onClick={() => api.run(pending!.id, { action: 'reject-payment', id: pending!.id })}>
                  Not received
                </button>
                <button type="button" className="cta cta--primary" disabled={!!api.busy} onClick={() => api.run(pending!.id, { action: 'confirm-payment', id: pending!.id })}>
                  Confirm
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="ui-card books-card">
        <div className="books-pad">
          <h2>All teams</h2>
          <div className="ui-pills" role="group" aria-label="Filter teams">
            {FILTERS.map((name) => (
              <button key={name} type="button" className="ui-pill" aria-pressed={filter === name} onClick={() => setFilter(name)}>
                {name}
              </button>
            ))}
          </div>
        </div>
        {rows.length === 0 && <p className="books-muted books-pad">{filter === 'Paid' ? 'Nobody has paid yet.' : 'Everyone has paid.'}</p>}
        {rows.map((b) => (
          <TeamLine
            key={b.franchiseId}
            team={team(b.franchiseId)}
            sub={
              b.status === 'confirm' ? 'Says they paid'
              : b.status === 'not-charged' ? `${season} dues not charged yet`
              : b.status === 'owes' ? (b.charged ? 'Dues not paid' : 'Owes from before')
              : b.lastPayment ? `${money(b.lastPayment.cents)}, ${METHOD_LABELS[b.lastPayment.method ?? 'other']}`
              : 'Nothing owed'
            }
          >
            {b.status === 'owes' ? <span className="ui-badge ui-badge--neutral books-badge">Owes {money(b.balance)}</span>
            : b.status === 'confirm' ? <span className="ui-badge ui-badge--warning books-badge">Confirm</span>
            : b.balance > 0 ? <span className="ui-badge ui-badge--info books-badge">{money(b.balance)} credit</span>
            : b.status === 'paid' ? <span className="ui-badge ui-badge--success books-badge">Paid</span>
            : null}
          </TeamLine>
        ))}
      </section>

      {owing > 0 && (
        <div className="books-stack">
          <button type="button" className="cta cta--primary" disabled={!!api.busy} onClick={() => api.run('remind', { action: 'remind' })}>
            {api.busy === 'remind' ? 'Sending…' : `Remind ${owing} ${owing === 1 ? 'team' : 'teams'}`}
          </button>
          <p className="books-muted books-center">
            {settings.reminders ? 'They also get reminders two weeks, one week and one day before, on the day, then weekly once late.' : 'Automatic reminders are off in Setup.'}
          </p>
        </div>
      )}
      <AddEntry api={api} />
    </>
  );
}

type EntryType = 'payment' | 'charge' | 'credit';

function AddEntry({ api }: { api: Api }) {
  const [type, setType] = useState<EntryType>('payment');
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const { franchiseId, amount, label, method } = formValues(form);
    const body = type === 'payment'
      ? { action: 'record-payment', franchiseId, amount, method }
      : { action: 'add-entry', kind: type, franchiseId, amount, label };
    if (await api.run('add', body)) form.reset();
  };
  return (
    <section className="ui-card books-card books-pad">
      <h2>Add to the books</h2>
      <div className="ui-pills" role="group" aria-label="What to add">
        {([['payment', 'Payment'], ['charge', 'Charge'], ['credit', 'Credit']] as const).map(([value, text]) => (
          <button key={value} type="button" className="ui-pill" aria-pressed={type === value} onClick={() => setType(value)}>
            {text}
          </button>
        ))}
      </div>
      <form className="books-form" onSubmit={submit}>
        <label>
          Team
          <select name="franchiseId" required defaultValue="">
            <option value="" disabled>Pick a team</option>
            {api.data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        <label>
          Amount
          <input name="amount" inputMode="decimal" placeholder="$25" required />
        </label>
        {type === 'payment' ? (
          <label>
            Paid with
            <select name="method" defaultValue="venmo">
              {PAY_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
            </select>
          </label>
        ) : (
          <label>
            What it's for
            <input name="label" maxLength={80} placeholder={type === 'charge' ? 'Draft pick deposit' : 'Refund'} required />
          </label>
        )}
        <button type="submit" className="cta cta--ghost" disabled={!!api.busy}>{api.busy === 'add' ? 'Adding…' : `Add ${type}`}</button>
      </form>
    </section>
  );
}

function Winnings({ api }: { api: Api }) {
  const { winnings, teams } = api.data;
  const left = winnings.prizes.filter((p) => !p.sent).reduce((sum, p) => sum + p.prize.cents, 0);
  const total = winnings.prizes.reduce((sum, p) => sum + p.prize.cents, 0);
  return (
    <>
      <section className="ui-card books-card books-pad">
        <p className="books-total">{money(left)}</p>
        <p className="books-muted">
          {winnings.prizes.length ? `left to send, of ${money(total)} in ${winnings.season} prizes` : `${winnings.season} prizes show up here once the results are final`}
        </p>
        <p>The site works out who won from the league's rules and adds it for you.</p>
      </section>
      {winnings.prizes.length > 0 && (
        <section className="ui-card books-card">
          <h2 className="books-pad">Prizes to send</h2>
          {winnings.prizes.map(({ prize, sent }) => (
            <TeamLine key={prize.id} team={teams.find((t) => t.id === prize.franchiseId)} sub={`${prize.label.replace(/^\d{4} /, '')}, ${money(prize.cents)}`}>
              {sent ? (
                <button type="button" className="cta cta--ghost books-small" disabled={!!api.busy} onClick={() => api.run(prize.id, { action: 'undo-entry', id: `payout:${prize.id}` })}>
                  Undo sent
                </button>
              ) : (
                <button type="button" className="cta cta--primary books-small" disabled={!!api.busy} onClick={() => api.run(prize.id, { action: 'mark-sent', id: prize.id })}>
                  Mark sent
                </button>
              )}
            </TeamLine>
          ))}
          {winnings.waiting && <p className="books-muted books-pad">Some prizes are still waiting on results.</p>}
        </section>
      )}
      {winnings.weekly.count > 0 && (
        <section className="ui-card books-card books-pad books-split">
          <div>
            <h2>Weekly high scores</h2>
            <p className="books-muted">Taken off what each team owes</p>
          </div>
          <strong className="books-row__amount">{money(winnings.weekly.cents)}</strong>
        </section>
      )}
      <p className="books-muted">You send the money in your own app. Mark sent only updates the books, and you can undo it.</p>
    </>
  );
}

const PAGE = 30;

function Activity({ api }: { api: Api }) {
  const { entries, teams } = api.data;
  const [shown, setShown] = useState(PAGE);
  if (!entries.length) return <p className="ui-card books-card books-pad books-muted">Nothing in the books yet.</p>;
  return (
    <section className="ui-card books-card">
      <div className="books-pad">
        <h2>Every entry</h2>
        <p className="books-muted">Nothing is ever deleted. Undo takes an entry out of the balances.</p>
      </div>
      {entries.slice(0, shown).map((entry) => (
        <EntryLine key={entry.id} entry={entry} title={teams.find((t) => t.id === entry.franchiseId)?.name ?? 'Former team'}>
          {entry.status !== 'pending' && (
            <button
              type="button"
              className="cta cta--ghost books-small"
              disabled={!!api.busy}
              onClick={() => api.run(entry.id, { action: entry.status === 'posted' ? 'undo-entry' : 'restore-entry', id: entry.id })}
            >
              {entry.status === 'posted' ? 'Undo' : 'Put back'}
            </button>
          )}
        </EntryLine>
      ))}
      {entries.length > shown && (
        <div className="books-pad">
          <button type="button" className="cta cta--ghost" onClick={() => setShown(shown + PAGE)}>Show more</button>
        </div>
      )}
    </section>
  );
}

const dollars = (cents: number) => (cents ? String(cents / 100) : '');

function Setup({ api, leagueSlug, onSaved }: { api: Api; leagueSlug: string; onSaved: () => void }) {
  const { form: saved, settings, prizeTable, season, books } = api.data;
  const charged = books.filter((b) => b.charged).length;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { dues, dueDate, reminders, weeklySettle, paypalFee, ...payTo } = formValues(event.currentTarget);
    const body = { action: 'save-settings', settings: { dues, dueDate, reminders: reminders === 'on', weeklySettle, paypalFee, payTo } };
    if ((await api.run('save', body)) && !settings) onSaved();
  };
  return (
    <form className="books" onSubmit={submit}>
      <section className="ui-card books-card books-pad">
        <h2>Dues</h2>
        <div className="books-form">
          <label>Per team<input name="dues" inputMode="decimal" defaultValue={dollars(saved.duesCents)} placeholder="$50" required /></label>
          <label>Due date<input name="dueDate" type="date" defaultValue={saved.dueDate} required /></label>
        </div>
        <label className="books-check">
          <input name="reminders" type="checkbox" defaultChecked={saved.reminders} />
          <span>Remind teams automatically<small>Two weeks, one week and one day before, on the day, then weekly once late</small></span>
        </label>
      </section>

      <section className="ui-card books-card books-pad">
        <h2>Where owners pay you</h2>
        <p className="books-muted">Money goes straight to you. This site never holds it. Leave out any app you don't use.</p>
        <div className="books-form">
          <label>Venmo username<input name="venmo" defaultValue={saved.payTo.venmo} placeholder="@name" autoCapitalize="none" autoCorrect="off" /></label>
          <label>PayPal.me name<input name="paypal" defaultValue={saved.payTo.paypal} placeholder="name" autoCapitalize="none" autoCorrect="off" /></label>
          <label>Cash App $cashtag<input name="cashapp" defaultValue={saved.payTo.cashapp} placeholder="$name" autoCapitalize="none" autoCorrect="off" /></label>
          <label>Zelle email or phone<input name="zelle" defaultValue={saved.payTo.zelle} maxLength={80} autoCapitalize="none" autoCorrect="off" /></label>
          <label>PayPal fee per $25<input name="paypalFee" inputMode="decimal" defaultValue={dollars(saved.paypalFeeCents)} placeholder="$0" /></label>
        </div>
      </section>

      {prizeTable.length > 0 && (
        <section className="ui-card books-card">
          <div className="books-pad">
            <h2>Prizes</h2>
            <p className="books-muted">From the league's rules. Winners are worked out from the results.</p>
            <div className="books-form">
              <label>
                Weekly prizes
                <select name="weeklySettle" defaultValue={saved.weeklySettle}>
                  <option value="credit">Take them off what the team owes</option>
                  <option value="send">I'll send the money</option>
                </select>
              </label>
            </div>
          </div>
          {prizeTable.map((prize) => (
            <div key={prize.label} className="books-row">
              <div className="books-row__body"><strong>{prize.label}</strong></div>
              <span className="books-row__amount">{money(prize.cents)}</span>
            </div>
          ))}
        </section>
      )}

      <button type="submit" className="cta cta--primary" disabled={!!api.busy}>{api.busy === 'save' ? 'Saving…' : 'Save setup'}</button>
      {settings && <MflStartCard api={api} leagueSlug={leagueSlug} onDone={onSaved} />}
      {settings && charged > 0 && (
        <div className="books-stack">
          <p className="books-muted">Charged the wrong amount? Undo the {season} dues, save the right amount, then charge again. Payments stay.</p>
          <button type="button" className="cta cta--ghost" disabled={!!api.busy} onClick={() => api.run('undo-dues', { action: 'undo-dues' })}>
            Undo the {season} dues charge
          </button>
        </div>
      )}
    </form>
  );
}
