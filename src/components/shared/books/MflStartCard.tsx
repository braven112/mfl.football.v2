/** Start the books from MFL's: see every balance first, then bring them in. */
import { useState } from 'react';
import { money } from '../../../utils/books/ledger';
import type { MflStart } from '../../../utils/books/mfl-start';
import type { Api } from './LeagueBooks';
import { signed, TeamLine } from './parts';

type Start = Omit<MflStart, 'entries'> & { adds: number };

/** What MFL's books would add. Reading it changes nothing. */
export function useMflStart(leagueSlug: string) {
  const [start, setStart] = useState<Start | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const look = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/books?league=${leagueSlug}&view=mfl-start`);
      const result = await response.json().catch(() => null);
      if (!result?.start) throw new Error(result?.error ?? "MFL's books couldn't be read. Try again in a minute.");
      setStart(result.start);
    } catch (problem) {
      setError(problem instanceof TypeError ? 'No connection. Check it and try again.' : (problem as Error).message);
    } finally {
      setLoading(false);
    }
  };
  return { start, setStart, loading, error, look };
}

export default function MflStartCard({ api, leagueSlug, onDone }: { api: Api; leagueSlug: string; onDone?: () => void }) {
  const { start, setStart, loading, error, look } = useMflStart(leagueSlug);
  const team = (id: string) => api.data.teams.find((t) => t.id === id);
  const bringIn = async () => {
    if (await api.run('mfl', { action: 'start-from-mfl' })) {
      setStart(null);
      onDone?.();
    }
  };

  return (
    <section className="ui-card books-card">
      <div className="books-pad">
        <h2>Bring in your MFL books</h2>
        <p className="books-muted">
          {start
            ? `What was left from ${start.season - 1}, minus ${start.season} dues, plus payments since.`
            : "Picks up last season's balances and this season's entries. You see every number before anything is added."}
        </p>
        {error && <p className="books-note books-note--error" role="alert">{error}</p>}
        {!start && (
          <button type="button" className="cta cta--ghost" disabled={loading} onClick={look}>{loading ? 'Reading MFL…' : 'Check MFL'}</button>
        )}
        {start?.twice.map((t) => (
          <p key={`${t.franchiseId}${t.label}`} className="books-wait">
            {team(t.franchiseId)?.name}: {money(t.cents)} "{t.label}" is in both years on MFL, so it's counted once.
          </p>
        ))}
      </div>
      {start && (
        <>
          {start.rows.map((row) => (
            <TeamLine
              key={row.franchiseId}
              team={team(row.franchiseId)}
              sub={`${money(row.left)} ${row.left < 0 ? 'owed' : 'left'}, ${signed(row.dues)} dues${row.since ? `, ${signed(row.since)} since` : ''}`}
            >
              <span className="books-row__amount">{row.balance ? signed(row.balance) : 'Even'}</span>
            </TeamLine>
          ))}
          <div className="books-pad">
            {start.adds > 0 ? (
              <div className="books-actions">
                <button type="button" className="cta cta--ghost" onClick={() => setStart(null)}>Not now</button>
                <button type="button" className="cta cta--primary" disabled={!!api.busy} onClick={bringIn}>{api.busy === 'mfl' ? 'Adding…' : 'Bring them in'}</button>
              </div>
            ) : (
              <p className="books-muted">All of this is already in your books.</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
