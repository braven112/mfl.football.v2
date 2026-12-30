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
  const known = new Set(sheet.match(/\d+(?:\.\d+)?/g) ?? []);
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
