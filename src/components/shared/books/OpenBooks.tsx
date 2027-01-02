/** The league's money, as every owner sees it: what came in, who paid, and where it went. */
import { useState } from 'react';
import { money, type OpenSeason } from '../../../utils/books/ledger';
import type { OwnerView } from '../../../utils/books/service';
import { EntryLine, TeamLine } from './parts';

const PRIZE_STATE: Record<OpenSeason['prizes'][number]['state'], [string, string]> = {
  received: ['Received', 'success'], sent: ['Sent', 'info'], waiting: ['Not sent yet', 'neutral'], kept: ['Kept for dues', 'info'],
};
const ORDER = { owes: 0, confirm: 1, 'not-charged': 2, paid: 3 };
const PAGE = 20;

export default function OpenBooks({ open }: { open: OwnerView['open'] }) {
  const [picked, setPicked] = useState<number | null>(null);
  const [shown, setShown] = useState(PAGE);
  const books = open?.seasons.find((s) => s.season === picked) ?? open?.seasons[0];
  if (!open || !books) return <p className="ui-card books-card books-pad books-muted">The commissioner hasn't opened the books yet.</p>;
  const team = (id: string) => open.teams.find((t) => t.id === id);
  const costs = books.duesCents - books.poolCents;
  const won = books.prizes.reduce((sum, p) => sum + p.cents, 0) + books.weekly.cents;
  const paid = books.teams.filter((t) => t.status === 'paid').length;
  const rows = [...books.teams].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  return (
    <>
      {open.seasons.length > 1 && (
        <div className="ui-pills" role="group" aria-label="Season">
          {open.seasons.map(({ season }) => (
            <button key={season} type="button" className="ui-pill" aria-pressed={season === books.season} onClick={() => setPicked(season)}>{season}</button>
          ))}
        </div>
      )}
      <section className="ui-card books-card">
        <div className="books-pad">
          <p className="books-total">{money(books.duesCents)}</p>
          <p className="books-muted">in {books.season} dues. Here's where it goes.</p>
        </div>
        {books.poolCents > 0 && <Line label="Prize pool" sub={won ? `${money(won)} won so far` : 'Added as results are final'} cents={books.poolCents} />}
        {books.poolCents > 0 && costs > 0 && <Line label="League costs" sub="Dues left after the prize pool" cents={costs} />}
        <Line label="Still owed" sub={books.teams.length ? `${paid} of ${books.teams.length} teams paid up` : 'By all teams together'} cents={books.owedCents} />
      </section>

      {(books.prizes.length > 0 || books.weekly.count > 0) && (
        <section className="ui-card books-card">
          <h2 className="books-pad">Prizes</h2>
          {books.prizes.map((prize) => {
            const [text, tone] = PRIZE_STATE[prize.state];
            return (
              <TeamLine key={`${prize.label}${prize.franchiseId}`} team={team(prize.franchiseId)} sub={`${prize.label}, ${money(prize.cents)}${prize.keptCents && prize.sendCents ? `. ${money(prize.keptCents)} kept for dues` : ''}`}>
                <span className={`ui-badge ui-badge--${tone} books-badge`}>{text}</span>
              </TeamLine>
            );
          })}
          {books.weekly.count > 0 && <Line label="Weekly high scores" sub={`${books.weekly.count} ${books.weekly.count === 1 ? 'prize' : 'prizes'}, taken off what each winner owes`} cents={books.weekly.cents} />}
        </section>
      )}

      {rows.length > 0 && (
        <section className="ui-card books-card">
          <h2 className="books-pad">Who has paid</h2>
          {rows.map((t) => (
            <TeamLine key={t.franchiseId} team={team(t.franchiseId)} sub={t.balance > 0 ? `${money(t.balance)} toward next dues` : t.status === 'confirm' ? 'Says they paid' : ''}>
              {t.status === 'owes' ? <span className="ui-badge ui-badge--neutral books-badge">Owes {money(t.balance)}</span>
              : t.status === 'confirm' ? <span className="ui-badge ui-badge--warning books-badge">Being confirmed</span>
              : t.status === 'paid' ? <span className="ui-badge ui-badge--success books-badge">Paid</span>
              : null}
            </TeamLine>
          ))}
        </section>
      )}

      {books.entries.length > 0 && (
        <section className="ui-card books-card">
          <h2 className="books-pad">Every payment</h2>
          {books.entries.slice(0, shown).map((entry, index) => <EntryLine key={index} title={team(entry.franchiseId)?.name ?? 'Former team'} entry={{ ...entry, status: 'posted' }} />)}
          {books.entries.length > shown && (
            <div className="books-pad"><button type="button" className="cta cta--ghost" onClick={() => setShown(shown + PAGE)}>Show more</button></div>
          )}
        </section>
      )}
    </>
  );
}

function Line({ label, sub, cents }: { label: string; sub: string; cents: number }) {
  return (
    <div className="books-row">
      <div className="books-row__body"><strong>{label}</strong><small>{sub}</small></div>
      <span className="books-row__amount">{money(cents)}</span>
    </div>
  );
}
