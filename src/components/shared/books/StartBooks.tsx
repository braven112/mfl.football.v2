/** Books with nothing in them: last season from MFL, a pasted list, one button. */
import { useEffect, useState } from 'react';
import { balanceCents, money, parseLines } from '../../../utils/books/ledger';
import type { Api } from './LeagueBooks';
import { useMflStart } from './MflStartCard';
import { PastedLines, TeamLine } from './parts';

export default function StartBooks({ api, leagueSlug, onSkip }: { api: Api; leagueSlug: string; onSkip: () => void }) {
  const { start, loading, error, look } = useMflStart(leagueSlug);
  const [text, setText] = useState('');
  const { teams, entries, season } = api.data;
  useEffect(() => { void look(); }, []);

  const lines = parseLines(text, teams);
  const wrong = lines.filter((line) => line.error).length;
  const rows = (start?.rows ?? []).map((row) => ({
    id: row.franchiseId,
    balance: lines.reduce(
      (sum, line) => (line.franchiseId === row.franchiseId && !line.error ? sum + (line.kind === 'charge' ? -line.cents! : line.cents!) : sum),
      // Weekly prizes are already in the books, so they are not in MFL's rows.
      row.balance + balanceCents(entries, row.franchiseId),
    ),
  })).sort((a, b) => a.balance - b.balance);
  const owed = rows.reduce((sum, row) => sum + Math.max(0, -row.balance), 0);

  return (
    <>
      <section className="ui-card books-card books-pad">
        <h2>Your {season} books are empty</h2>
        <p className="books-muted">Start them from MFL: what was left from last season, minus {start?.season ?? season} dues, plus payments since. Nothing is added until you tap Start.</p>
        {loading && <p role="status">Reading MFL…</p>}
        {error && (
          <div className="books-stack">
            <p className="books-note books-note--error" role="alert">{error}</p>
            <button type="button" className="cta cta--ghost" onClick={look}>Try again</button>
          </div>
        )}
      </section>

      {start && (
        <>
          <section className="ui-card books-card books-pad">
            <h2>Payments MFL doesn't have</h2>
            <div className="books-form--list">
              <label>
                Paste them here, one per line
                <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={`${teams[0]?.name ?? 'Team'}, Venmo, 50, Jul 4`} />
              </label>
            </div>
            <PastedLines lines={lines} teams={teams} />
          </section>

          <section className="ui-card books-card">
            <div className="books-pad">
              <h2>Where that leaves everyone</h2>
              <p className="books-muted">{owed ? `${money(owed)} still owed` : 'Nobody owes anything'}</p>
              {start.twice.map((t) => (
                <p key={`${t.franchiseId}${t.label}`} className="books-wait">
                  {teams.find((team) => team.id === t.franchiseId)?.name}: {money(t.cents)} "{t.label}" is in both years on MFL, so it's counted once.
                </p>
              ))}
            </div>
            {rows.map(({ id, balance }) => (
              <TeamLine key={id} team={teams.find((t) => t.id === id)} sub={balance < 0 ? 'Owes' : balance > 0 ? 'Credit' : 'Paid up'}>
                <span className="books-row__amount">{balance ? money(balance) : 'Even'}</span>
              </TeamLine>
            ))}
          </section>

          <button type="button" className="cta cta--primary" disabled={!!api.busy || wrong > 0} onClick={() => api.run('start', { action: 'start-from-mfl', lines: text })}>
            {api.busy === 'start' ? 'Starting…' : wrong ? `Fix ${wrong} ${wrong === 1 ? 'line' : 'lines'}` : `Start the ${start.season} books`}
          </button>
        </>
      )}
      <button type="button" className="cta cta--ghost" onClick={onSkip}>Start from zero instead</button>
    </>
  );
}
