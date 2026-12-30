/**
 * Checks a drafted paragraph against the fact sheet it was written from. The
 * first real Championship Preview draft (2026-12-30) had every score right and
 * still told a season backwards: a Week 13 low "bounced back" from by a streak
 * in Weeks 3-9. Scores, weeks, records and days must be printed on the sheet,
 * and a season story must run in week order.
 */
const WEEKS = /\bweeks?\s+(\d{1,2})(?:\s*(?:-|–|to|through|and)\s*(?:week\s+)?(\d{1,2}))?\b/gi;
const DAYS = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/gi;
const text = (html) => String(html ?? '').replace(/<[^>]*>/g, ' ');

/** Every "Week 5" / "Weeks 3-9" in a text, in reading order. */
export function weekSpans(s) {
  return [...text(s).matchAll(WEEKS)].map((m) => ({ from: +m[1], to: +(m[2] ?? m[1]), said: m[0] }));
}

/** Scores, records, weeks and day names the sheet does not print. */
export function unprintedFacts(paragraph, sheet) {
  const body = text(paragraph);
  const bare = body.replace(WEEKS, ' ');
  // "133.2" is how a sheet's 133.24 is said out loud.
  const known = new Set((sheet.match(/\d+(?:\.\d+)?/g) ?? []).flatMap((n) => [n, String(Number(n)), Number(n).toFixed(1)]));
  const records = new Set(sheet.replace(WEEKS, ' ').match(/\b\d+-\d+(?:-\d+)?\b/g) ?? []);
  const weeks = new Set(weekSpans(sheet).flatMap((w) => Array.from({ length: Math.max(1, w.to - w.from + 1) }, (_, i) => w.from + i)));
  const days = new Set((sheet.match(DAYS) ?? []).map((d) => d.toLowerCase()));
  const out = [];
  for (const n of bare.match(/\d+\.\d+/g) ?? []) if (!known.has(n)) out.push(n);
  for (const r of bare.match(/(?<![\d.-])\d{1,2}-\d{1,2}(?:-\d{1,2})?(?!\.?\d|-)/g) ?? []) if (!records.has(r)) out.push(r);
  for (const w of weekSpans(body)) if (!weeks.has(w.from) || !weeks.has(w.to)) out.push(w.said);
  for (const d of body.match(DAYS) ?? []) if (!days.has(d.toLowerCase())) out.push(d);
  return out;
}

/**
 * Where a season story steps back in time: a week that ended before one
 * already told. A streak that contains the last week told is fine.
 * @returns {Array<{ index: number, said: string, after: number }>}
 */
export function outOfOrder(paragraphs) {
  const out = [];
  let latest = 0;
  paragraphs.forEach((p, index) => {
    for (const w of weekSpans(p)) {
      if (w.to < latest) out.push({ index, said: w.said, after: latest });
      else latest = Math.max(latest, w.from);
    }
  });
  return out;
}

/**
 * Names a sentence may not use: a real player or a league team the sheet never
 * mentions, and a player given a position he does not play.
 *
 * @param {string} sentence
 * @param {string} sheet
 * @param {{ players?: Map<string, Set<string>>, teams?: string[][] }} known
 *   players: "First Last" → his positions; teams: every name each team goes by
 */
export function unprintedNames(sentence, sheet, { players = new Map(), teams = [] } = {}) {
  const body = text(sentence).replace(/\s+/g, ' ');
  const out = [];
  for (const run of body.match(/[A-Z][\w.'-]*(?: [A-Z][\w.'-]*)+/g) ?? []) {
const words = run.replace(/'s\b/g, '').split(' ');
    words.push(words.pop().replace(/(?<!\b(?:Jr|Sr))\.$/, ''));
    for (let i = 0; i < words.length; i++) {
      for (const size of [4, 3, 2]) {
        const name = words.slice(i, i + size).join(' ');
        if (words.length < i + size || !players.has(name)) continue;
        if (!sheet.includes(name)) out.push(`${name} is not on the fact sheet`);
        i += size - 1;
        break;
      }
    }
  }
  for (const [, position, name] of body.matchAll(/\b(QB|RB|WR|TE|PK|K),? ((?:[A-Z][\w.'-]*\s?){2,4})/g)) {
    const words = name.trim().split(' ');
    const known = [4, 3, 2].map((n) => words.slice(0, n).join(' ').replace(/(?:'s|[,.])$/, '')).find((n) => players.has(n));
    const plays = known && players.get(known);
    if (plays && !plays.has(position === 'K' ? 'PK' : position)) out.push(`${known} plays ${[...plays].join('/')}, not ${position}`);
  }
  for (const names of teams) {
    const said = names.find((n) => n && new RegExp(`(?<![\\w])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`).test(body));
    if (said && !names.some((n) => n && sheet.includes(n))) out.push(`${said} is not on the fact sheet`);
  }
  return out;
}

/** `players` for unprintedNames, from MFL's players.json. */
export function playerPositions(playersJson) {
  const out = new Map();
  for (const p of [playersJson?.players?.player ?? []].flat()) {
    if (!['QB', 'RB', 'WR', 'TE', 'PK'].includes(p?.position)) continue;
    const name = String(p.name ?? '').split(', ').reverse().join(' ').trim();
    if (!name.includes(' ')) continue;
    out.set(name, (out.get(name) ?? new Set()).add(p.position));
  }
  return out;
}
