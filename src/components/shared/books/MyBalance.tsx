/** An owner's balance, how to pay it, and how it was worked out. */
import { useState } from 'react';
import { METHOD_LABELS, money, type PayOption, type PrizeToSend } from '../../../utils/books/ledger';
import type { OwnerView } from '../../../utils/books/service';
import { useBooks } from './api';
import OpenBooks from './OpenBooks';
import { EntryLine, longDate, Note } from './parts';

const prizeNote = ({ prize, sendCents: send, sent, receivedAt, missingAt }: PrizeToSend) => {
  const kept = prize.keptCents ?? 0;
  if (!send) return 'Kept for your dues';
  const rest = kept ? `, ${money(kept)} kept for your dues` : '';
  if (receivedAt) return `You got ${money(send)}${rest}`;
  if (missingAt) return `The commissioner knows your ${money(send)} hasn't arrived${rest}`;
  return sent ? `${money(send)} sent to you${rest}` : `${money(send)} on its way from the commissioner${rest}`;
};

const TABS = [['mine', 'My balance'], ['league', 'League books']] as const;
export type BalanceTab = (typeof TABS)[number][0];
type Api = ReturnType<typeof useBooks<OwnerView>>;

export default function MyBalance({ leagueSlug, initial, startTab = 'mine' }: { leagueSlug: string; initial: OwnerView; startTab?: BalanceTab }) {
  const api = useBooks(leagueSlug, initial, 'mine');
  const [tab, setTab] = useState<BalanceTab>(startTab);
  return (
    <div className="books">
      <div className="ui-tabs books-tabs" role="tablist" aria-label="Balance and league books">
        {TABS.map(([id, text]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className="ui-tab books-tab" onClick={() => setTab(id)}>{text}</button>
        ))}
      </div>
      {tab === 'mine' ? <Mine api={api} /> : <OpenBooks open={api.data.open} />}
    </div>
  );
}

function Mine({ api }: { api: Api }) {
  const { books, dueDate, pay, entries, prizes } = api.data;
  const [chosen, setChosen] = useState<PayOption | null>(null);
  const owes = books.balance < 0;

  const say = async (method: string) => {
    if (await api.run('claim', { action: 'claim', method })) setChosen(null);
  };

  return (
    <>
      <section className="ui-card books-card books-pad">
        <p className="books-total">{money(books.balance)}</p>
        <p className="books-muted">
          {books.pending ? 'waiting to be confirmed'
          : owes ? `you owe${dueDate ? `, due ${longDate(dueDate)}` : ''}`
          : books.balance > 0 ? 'credit, used on your next dues'
          : books.status === 'paid' ? "you're all paid up"
          : 'nothing owed right now'}
        </p>

        {books.pending && (
          <>
            <p className="books-wait"><strong>Waiting for the commissioner.</strong> You'll get a notification when your payment is confirmed.</p>
            <button type="button" className="cta cta--ghost" disabled={!!api.busy} onClick={() => api.run('cancel', { action: 'cancel-claim' })}>
              I haven't paid yet
            </button>
          </>
        )}

        {owes && !books.pending && !chosen && (
          <div className="books-stack">
            {pay.map((option, index) => {
              const className = `cta ${index ? 'cta--ghost' : 'cta--primary'}`;
              const text = `Pay ${money(option.cents)} with ${METHOD_LABELS[option.method]}`;
              return option.href ? (
                <a key={option.method} className={className} href={option.href} target="_blank" rel="noopener noreferrer" onClick={() => setChosen(option)}>{text}</a>
              ) : (
                <button key={option.method} type="button" className={className} onClick={() => setChosen(option)}>{text}</button>
              );
            })}
            <button type="button" className="cta cta--ghost" onClick={() => setChosen({ method: 'other', cents: -books.balance, to: '' })}>
              I paid another way
            </button>
          </div>
        )}

        {owes && !books.pending && chosen && (
          <div className="books-stack books-ask">
            <h2>{chosen.method === 'other' ? `Did you already send ${money(chosen.cents)}?` : `Did your ${METHOD_LABELS[chosen.method]} payment go through?`}</h2>
            {chosen.to && <p className="books-muted">{money(chosen.cents)} to <strong>{chosen.to}</strong></p>}
            <div className="books-actions">
              <button type="button" className="cta cta--ghost" onClick={() => setChosen(null)}>Not yet</button>
              <button type="button" className="cta cta--primary" disabled={!!api.busy} onClick={() => say(chosen.method)}>
                {api.busy ? 'Saving…' : 'Yes, I paid'}
              </button>
            </div>
          </div>
        )}
        <Note note={api.note} />
      </section>

      {prizes.length > 0 && (
        <section className="ui-card books-card">
          <h2 className="books-pad">Your prizes</h2>
          {prizes.map((item) => (
            <div key={item.prize.id} className="books-confirm">
              <div className="books-row">
                <div className="books-row__body"><strong>{item.prize.label}</strong><small>{prizeNote(item)}</small></div>
                <span className="books-row__amount">{money(item.prize.cents)}</span>
              </div>
              {item.sent && !item.receivedAt && (
                <div className="books-actions">
                  <button type="button" className="cta cta--ghost" disabled={!!api.busy || !!item.missingAt} onClick={() => api.run(item.prize.id, { action: 'prize-missing', id: item.prize.id })}>
                    {item.missingAt ? 'Reported' : 'Not here yet'}
                  </button>
                  <button type="button" className="cta cta--primary" disabled={!!api.busy} onClick={() => api.run(item.prize.id, { action: 'prize-received', id: item.prize.id })}>I got it</button>
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      <section className="ui-card books-card">
        <h2 className="books-pad">How we got here</h2>
        {entries.filter((e) => !(e.kind === 'prize' && e.settle === 'send' && !e.keptCents) && !e.refId).map((entry) => (
          <EntryLine key={entry.id} entry={entry.keptCents ? { ...entry, cents: entry.keptCents, label: `${entry.label}, kept for dues` } : entry} />
        ))}
        {entries.length === 0 && <p className="books-muted books-pad">{api.data.ready ? 'No charges or payments yet.' : "The commissioner hasn't set up dues yet."}</p>}
      </section>
    </>
  );
}
