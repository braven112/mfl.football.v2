/** Payments seen in an email or a screenshot, waiting for the commissioner to say whose they are. */
import { useRef, useState, type ChangeEvent } from 'react';
import { METHOD_LABELS, money } from '../../../utils/books/ledger';
import { matchTeam, type Receipt } from '../../../utils/books/receipts';
import { compressImage } from '../../../utils/compress-image';
import type { Api } from './LeagueBooks';
import { longDate } from './parts';

const SHOWN = 10;

const base64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export default function MatchPayments({ api }: { api: Api }) {
  const { rows, aside } = api.data.matching;
  const [all, setAll] = useState(false);
  return (
    <section className="ui-card books-card">
      <div className="books-pad">
        <h2>{rows.length ? `Payments to match (${rows.length})` : 'Match payments'}</h2>
        <p className="books-muted">
          {rows.length ? 'Check the team, then add it. That person is matched for you next time.' : 'Take a screenshot of your Venmo, PayPal, Cash App or Zelle history and the payments are read for you.'}
        </p>
        <ScreenshotButton api={api} />
      </div>
      {(all ? rows : rows.slice(0, SHOWN)).map(({ receipt, franchiseId }) => <Row key={receipt.id} api={api} receipt={receipt} suggested={franchiseId} />)}
      {!all && rows.length > SHOWN && (
        <div className="books-pad"><button type="button" className="cta cta--ghost" onClick={() => setAll(true)}>Show {rows.length - SHOWN} more</button></div>
      )}
      {aside.length > 0 && (
        <details className="books-pad books-aside">
          <summary>Not for this league ({aside.length})</summary>
          {aside.map((receipt) => (
            <div key={receipt.id} className="books-row">
              <ReceiptText receipt={receipt} />
              <button type="button" className="cta cta--ghost books-small" disabled={!!api.busy} onClick={() => api.run(receipt.id, { action: 'return-receipt', id: receipt.id })}>Put back</button>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

function ReceiptText({ receipt }: { receipt: Receipt }) {
  return (
    <div className="books-row__body">
      <strong>{receipt.payer}</strong>
      <small>{METHOD_LABELS[receipt.method]}, {longDate(receipt.at.slice(0, 10))}{receipt.note ? `, "${receipt.note}"` : ''}</small>
    </div>
  );
}

function Row({ api, receipt, suggested }: { api: Api; receipt: Receipt; suggested: string | null }) {
  const { teams, entries, season, form } = api.data;
  const [picked, setPicked] = useState<string | null>(null);
  const franchiseId = picked ?? suggested;
  const match = matchTeam(receipt, franchiseId, { entries, season, settings: form, payers: {}, owners: {} });
  const send = (more: object) => api.run(receipt.id, { action: 'match-receipt', id: receipt.id, franchiseId, ...more });
  const off = !!api.busy || !franchiseId;
  return (
    <div className="books-confirm">
      <div className="books-row">
        <ReceiptText receipt={receipt} />
        <span className="books-row__amount">{money(receipt.cents)}</span>
      </div>
      <div className="books-match books-form--list">
        <label>
          Team
          <select value={franchiseId ?? ''} onChange={(event) => setPicked(event.target.value)}>
            <option value="" disabled>Pick a team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </label>
        {match.sameAs && <p className="books-muted">The {match.sameAs.season} books already have {money(match.sameAs.cents)} from this team: "{match.sameAs.label}".</p>}
        {match.cents !== receipt.cents && !match.sameAs && <p className="books-muted">{money(match.cents)} counts toward dues. The rest covers the PayPal fee.</p>}
      </div>
      <div className="books-actions">
        {match.sameAs ? (
          <>
            <button type="button" className="cta cta--ghost" disabled={off} onClick={() => send({})}>Add it too</button>
            <button type="button" className="cta cta--primary" disabled={off} onClick={() => send({ entryId: match.sameAs!.id })}>Same payment</button>
          </>
        ) : (
          <>
            <button type="button" className="cta cta--ghost" disabled={!!api.busy} onClick={() => api.run(receipt.id, { action: 'dismiss-receipt', id: receipt.id })}>Not for this league</button>
            <button type="button" className="cta cta--primary" disabled={off} onClick={() => send({})}>{match.pending ? 'Confirm' : 'Add'} {money(match.cents)}</button>
          </>
        )}
      </div>
    </div>
  );
}

function ScreenshotButton({ api }: { api: Api }) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    setError('');
    for (const file of files) {
      try {
        const { blob } = await compressImage(file);
        if (!(await api.run('screenshot', { action: 'read-screenshot', type: blob.type, data: await base64(blob) }))) return;
      } catch {
        setError("That picture couldn't be opened. Try another screenshot.");
        return;
      }
    }
  };
  return (
    <>
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={pick} />
      <button type="button" className={`cta ${api.data.matching.rows.length ? 'cta--ghost' : 'cta--primary'}`} disabled={!!api.busy} onClick={() => input.current?.click()}>
        {api.busy === 'screenshot' ? 'Reading the screenshot…' : 'Add from a screenshot'}
      </button>
      {error && <p className="books-note books-note--error" role="alert">{error}</p>}
      <p className="books-muted">The picture is read by AI and isn't kept. Nothing counts until you add it.</p>
    </>
  );
}
