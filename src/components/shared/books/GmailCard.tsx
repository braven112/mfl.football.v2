/** Connect Gmail: a script the commissioner runs in their own Google account, so there is no one to trust with an inbox. */
import { useState } from 'react';
import type { Api } from './LeagueBooks';

export default function GmailCard({ api }: { api: Api }) {
  const { gmail, live } = api.data.matching;
  const [script, setScript] = useState<{ code: string; manifest: string } | null>(null);
  const connect = async () => {
    const reply = await api.run('gmail', { action: 'connect-gmail' });
    if (reply?.script) setScript(reply.script);
  };
  const seen = gmail?.lastSeen;
  return (
    <section className="ui-card books-card books-pad">
      <h2>Match payments from Gmail</h2>
      <p className="books-muted">
        When Venmo, PayPal, Cash App or your bank emails you that money arrived, it goes in your books. A small script in your own Google account does the reading. Only the sender, subject and preview line of payment emails are passed on.
      </p>
      {!live && <p className="books-note books-wait">This is a preview with its own test books. Connect Gmail on the live site.</p>}
      {gmail && !script && (
        <p className={`books-note${seen ? '' : ' books-wait'}`} suppressHydrationWarning>
          {seen ? `Connected. Last checked ${new Date(seen).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : "Waiting for the script's first run."}
        </p>
      )}
      {gmail && gmail.unread.length > 0 && (
        <div className="books-note books-wait">
          These emails couldn't be read, so add them yourself:
          <ul>{gmail.unread.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      )}
      {script && (
        <ol className="books-steps">
          <li>Make sure your payment emails go to this Gmail. You can change the address in each app's settings.</li>
          <li><a className="cta-link" href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">Open a new Google script</a>, delete what's there and paste this.<Copy label="Copy the script" text={script.code} /></li>
          <li>Open Project Settings (the gear), turn on "Show appsscript.json", then open that file in the editor and replace it with this.<Copy label="Copy the settings" text={script.manifest} /></li>
          <li>Save both files. In the script, pick <strong>start</strong> at the top and press Run.</li>
          <li>Google says it hasn't checked this app, because it's your own. Choose Advanced, continue, and allow it to view your email.</li>
        </ol>
      )}
      <button type="button" className="cta cta--ghost" disabled={!!api.busy} onClick={connect}>
        {api.busy === 'gmail' ? 'Getting it ready…' : gmail ? 'Get a new script' : 'Connect Gmail'}
      </button>
      {gmail && <p className="books-muted">A new script turns off the old one.</p>}
      {gmail && (
        <button type="button" className="cta cta--ghost" disabled={!!api.busy} onClick={async () => { if (await api.run('gmail-off', { action: 'disconnect-gmail' })) setScript(null); }}>
          Disconnect Gmail
        </button>
      )}
    </section>
  );
}

function Copy({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const copy = () => navigator.clipboard.writeText(text).then(() => setState('done'), () => setState('failed'));
  return (
    <>
      <button type="button" className="cta cta--ghost books-small" onClick={copy}>{state === 'done' ? 'Copied' : label}</button>
      {state === 'failed' && <textarea className="books-copy" readOnly rows={4} value={text} aria-label={label} onFocus={(event) => event.target.select()} />}
    </>
  );
}
