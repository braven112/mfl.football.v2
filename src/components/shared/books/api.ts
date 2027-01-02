import { useState } from 'react';

/** A form's fields by name. */
export function formValues(form: HTMLFormElement): Record<string, string> {
  const values: Record<string, string> = {};
  new FormData(form).forEach((value, name) => { values[name] = String(value); });
  return values;
}

export interface Reply<V> {
  view: V;
  message?: string;
  /** Only from connecting Gmail. */
  script?: { code: string; manifest: string };
}

/** One call to /api/books at a time, and what came back. */
export function useBooks<V>(leagueSlug: string, initial: V, view?: 'mine') {
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);

  /** `busyKey` names the button that was pressed. Resolves to the reply when it worked. */
  const run = async (busyKey: string, body: object): Promise<Reply<V> | null> => {
    if (busy) return null;
    setBusy(busyKey);
    setNote(null);
    try {
      const response = await fetch(`/api/books?league=${leagueSlug}${view ? `&view=${view}` : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.view) throw new Error(result?.error ?? 'That did not go through. Try again.');
      setData(result.view);
      if (result.message) setNote({ text: result.message, error: false });
      return result;
    } catch (error) {
      const offline = error instanceof TypeError;
      setNote({ text: offline ? 'No connection. Check it and try again.' : (error as Error).message, error: true });
      return null;
    } finally {
      setBusy(null);
    }
  };
  return { data, busy, note, run };
}
