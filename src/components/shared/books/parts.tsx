import type { ReactNode } from 'react';
import { teamLogoHtml } from '../../../utils/team-logo-html';
import type { BooksEntry } from '../../../utils/books/ledger';
import { METHOD_LABELS, money, type TypedLine } from '../../../utils/books/ledger';
import type { BooksTeam } from '../../../utils/books/service';

export const longDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

export const signed = (cents: number) => `${cents < 0 ? '−' : '+'}${money(cents)}`;

export function Note({ note }: { note: { text: string; error: boolean } | null }) {
  return (
    <p className={`books-note${note?.error ? ' books-note--error' : ''}`} role="status" hidden={!note}>
      {note?.text}
    </p>
  );
}

/** A team, a line under its name, and whatever sits on the right. */
export function TeamLine({ team, sub, children }: { team?: BooksTeam; sub: ReactNode; children?: ReactNode }) {
  const name = team?.name ?? 'Former team';
  return (
    <div className="books-row">
      <span className="books-row__logo" dangerouslySetInnerHTML={{ __html: teamLogoHtml({ icon: team?.icon, name, size: 40 }) }} />
      <div className="books-row__body">
        <strong>{name}</strong>
        <small>{sub}</small>
      </div>
      {children}
    </div>
  );
}

export function EntryLine({ entry, title, children }: { entry: Pick<BooksEntry, 'label' | 'at' | 'cents' | 'status' | 'voidReason'>; title?: string; children?: ReactNode }) {
  const undone = entry.status === 'void';
  return (
    <div className={`books-row${undone ? ' books-row--undone' : ''}`}>
      <div className="books-row__body">
        <strong>{title ?? entry.label}</strong>
        <small>
          {title ? `${entry.label}, ` : ''}
          {/* The day is the reader's own, which the server cannot know. */}
          <span suppressHydrationWarning>{shortDate(entry.at)}</span>
          {undone && `, ${entry.voidReason === 'rejected' ? 'not received' : 'undone'}`}
          {entry.status === 'pending' && ', waiting to be confirmed'}
        </small>
      </div>
      <span className="books-row__amount">{signed(entry.cents)}</span>
      {children}
    </div>
  );
}

/** What a pasted list will add, line by line, or what is wrong with it. */
export function PastedLines({ lines, teams }: { lines: TypedLine[]; teams: BooksTeam[] }) {
  return lines.map((line, index) =>
    line.error ? (
      <p key={index} className="books-note books-note--error">{line.error}: {line.text}</p>
    ) : (
      <TeamLine key={index} team={teams.find((t) => t.id === line.franchiseId)} sub={`${line.method ? METHOD_LABELS[line.method] : line.kind === 'charge' ? 'Charge' : 'Credit'}, ${line.label}`}>
        <span className="books-row__amount">{signed(line.kind === 'charge' ? -line.cents! : line.cents!)}</span>
      </TeamLine>
    ),
  );
}
