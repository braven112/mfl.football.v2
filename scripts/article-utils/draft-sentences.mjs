/**
 * A drafted column as numbered sentences, and back again.
 *
 * Every article type answers in its own JSON shape, so the fact check
 * (fact-check.mjs) works on the text itself: each string in the draft is cut
 * into sentences that remember where they came from, and one sentence can be
 * replaced or removed without touching the rest of the column.
 */

const TAG = /<[^>]*>/g;
/** Words whose full stop does not end a sentence, besides a lone initial ("T.J."). */
const ABBREVIATION = /(?:^|[\s(>"'])(?:No|St|Jr|Sr|vs|Dr|Mr|Mrs|Ms|Mt|Ft|[A-Z]|(?:[A-Z]\.)+[A-Z])\.$/;

export const plain = (html) => String(html ?? '').replace(TAG, ' ').replace(/&#39;|&rsquo;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** Cut a string into sentences. Joined back together they are the same string. */
export function splitSentences(raw) {
  const out = [];
  let from = 0;
  for (const m of raw.matchAll(/[.!?]+["')\]]*(?:<\/[^>]+>)*(?=\s|<|$)\s*/g)) {
    const upTo = raw.slice(from, m.index + 1);
    if (raw[m.index] === '.' && ABBREVIATION.test(plain(upTo))) continue;
    out.push(raw.slice(from, m.index + m[0].length));
    from = m.index + m[0].length;
  }
  if (from < raw.length) out.push(raw.slice(from));
  return out;
}

/** A value that is copy, not a key, a grade or a matchup number. */
const isProse = (key, value) => key === 'headline' || /[A-Za-z]\S*\s+\S*[A-Za-z]/.test(plain(value));

/** The same sentence with new words: its own opening and closing tags stay. */
function reword(raw, text) {
  const lead = raw.match(/^(?:\s*<(?!a\b)[^>]+>)*\s*/)[0];
  const trail = raw.slice(lead.length).match(/(?:\s*<\/(?!a\b)[^>]+>)*\s*$/)[0];
  return `${lead}${text.trim()}${trail}`;
}

const tidy = (html) => {
  let out = html;
  for (let before = null; before !== out;) {
    before = out;
    out = out.replace(/<(\w+)(?:\s[^>]*)?>\s*<\/\1>/g, '');
  }
  return out.replace(/\s+(<\/p>)/g, '$1').trim();
};

/** A paragraph cut down to nothing leaves its list. */
function dropEmpty(value) {
  if (!value || typeof value !== 'object') return;
  for (const [k, v] of Object.entries(value)) {
    if (Array.isArray(v) && v.includes('')) value[k] = v.filter((x) => x !== '');
    dropEmpty(value[k]);
  }
}

/**
 * Open a draft for checking. A sentence keeps its number for good, even when
 * its new words are two sentences; nothing reaches the draft until `write`.
 *
 * @param {any} draft  the writer's parsed JSON
 * @returns {{
 *   sentences: () => Array<{ n: number, path: Array<string | number>, raw: string, text: string }>,
 *   change: (n: number, text: string | null) => void,
 *   write: () => void,
 * }}  `change(n, null)` cuts the sentence.
 */
export function openDraft(draft) {
  const strings = [];
  const all = [];
  const walk = (value, path) => {
    if (typeof value === 'string') {
      const key = path.at(-1);
      if (!isProse(key, value)) return;
      // A headline is one claim, however it is punctuated.
      const parts = (key === 'headline' ? [value] : splitSentences(value)).map((raw) => ({ n: 0, path, raw, text: plain(raw) }));
      strings.push({ path, parts, changed: false });
      for (const part of parts) if (/[A-Za-z0-9]/.test(part.text)) part.n = all.push(part);
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, [...path, Array.isArray(value) ? Number(k) : k]);
    }
  };
  walk(draft, []);
  return {
    sentences: () => all.filter((s) => s.text),
    change(n, text) {
      const part = all[n - 1];
      if (!part) return;
      // Cut to its tags, so a paragraph around it still closes.
      part.raw = text?.trim() ? reword(part.raw, text) : (part.raw.match(TAG) ?? []).join('');
      part.text = plain(part.raw);
      strings.find((s) => s.path === part.path).changed = true;
    },
    write() {
      for (const { path, parts } of strings.filter((s) => s.changed)) {
        const parent = path.slice(0, -1).reduce((o, k) => o[k], draft);
        parent[path.at(-1)] = tidy(parts.map((p) => p.raw).join(''));
      }
      dropEmpty(draft);
    },
  };
}
