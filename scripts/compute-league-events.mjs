#!/usr/bin/env node
/**
 * Compute League Events
 *
 * Resolves all league event definitions into concrete dates for the current year.
 * Outputs a JSON file that the schefter scanner can read without importing TypeScript.
 *
 * Run: node scripts/compute-league-events.mjs
 * Output: src/data/theleague/resolved-events.json
 */

import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calendarDaysUntil } from './lib/roger-reminder-window.mjs';
import { writeJsonIfChanged } from './lib/canonical-json.mjs';
import {
  getNflWeekStart,
  throwbackEventId,
  DEFAULT_THROWBACK_WEEKS,
} from './lib/throwback-reminder.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';
import { laborDay } from '../src/utils/labor-day.mjs';
import { augustCutdownDay } from '../src/utils/august-cutdown-date.mjs';
import { nflWeekEndIsoDate } from '../src/utils/nfl-week-starts.mjs';
import { CHAMPIONSHIP_WEEK, PLAYOFFS_START_WEEK } from '../src/utils/fantasy-bracket.mjs';
import { THROWBACK_WEEKS } from '../src/data/theleague/throwback-weeks.mjs';
import { AFL_THROWBACK_WEEKS } from '../src/data/afl-fantasy/throwback-weeks.mjs';

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const outputPath = path.join(projectRoot, 'src', 'data', 'theleague', 'resolved-events.json');
const aflOutputPath = path.join(projectRoot, 'data', 'afl-fantasy', 'resolved-events.json');

// ── Date computation (mirrors league-event-resolver.ts) ──

function getNthDayOfMonth(year, month, dayOfWeek, nth) {
  const first = new Date(year, month, 1);
  const firstDow = first.getDay();
  let diff = dayOfWeek - firstDow;
  if (diff < 0) diff += 7;
  return new Date(year, month, 1 + diff + (nth - 1) * 7);
}

/**
 * Start of NFL week `week`, shifted by `offsetDays`.
 *
 * Every in-season rule below is expressed this way. It used to be
 * `LaborDay + 3 + (N-1)*7` inlined nine times, which assumes the NFL opens on
 * the Thursday after Labor Day and never moves a week. It does both: 2026
 * opened Wednesday Sep 9 and moved week 12 to Wednesday for Thanksgiving, so
 * Roger told the league the season started a day after it had.
 */
function weekStart(year, week, offsetDays = 0) {
  const d = getNflWeekStart(year, week);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offsetDays);
}

function resolveDate(rule, year) {
  switch (rule) {
    case 'third-thursday-march': return getNthDayOfMonth(year, 2, 4, 3);
    case 'august-cutdown': return augustCutdownDay(year);
    case 'nfl-kickoff':
      return weekStart(year, 1);
    case 'friday-before-week-11':
      // TheLeague's trading deadline: the Friday of the week BEFORE week 11.
      return weekStart(year, 11, -6);
    case 'afl-trade-deadline': {
      // AFL trade deadline: the day before NFL week 11 opens — the Wednesday
      // between weeks 10 and 11 in a normal Thursday-anchored season. Read off
      // week 11's PUBLISHED start, never counted forward from kickoff, so a
      // week the NFL moves carries the deadline with it.
      //
      // This was `kickoff + 10*7 - 8` until Aug 2026, derived as "TheLeague's
      // friday-before-week-11 minus 2 days". That anchor belongs to a
      // different league's rule and landed a full week early: for 2026 it gave
      // Wed Nov 11 (the Wednesday between Weeks 9 and 10) while
      // /afl-fantasy/calendar rendered Wed Nov 18.
      // Mirrors the `afl-trade-deadline` rule in
      // src/utils/league-event-resolver.ts — same name on both sides on purpose.
      return weekStart(year, 11, -1);
    }
    case 'final-regular-week-last-day': {
      // The final regular-season week's last day (its Monday night), the date
      // both leagues' "Regular Season Ends" event now carries. No entry in this
      // script uses it; it is carried so the two resolvers answer every rule
      // id identically (see the trade-deadline note above).
      const [y, m, d] = nflWeekEndIsoDate(year, PLAYOFFS_START_WEEK - 1).split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    case 'after-week-16':
      // TheLeague's in-season FA closes "After the conclusion of Week 16",
      // i.e. when championship week opens. Derived, not the literal 17.
      return weekStart(year, CHAMPIONSHIP_WEEK);
    case 'playoffs-start':
      return weekStart(year, PLAYOFFS_START_WEEK);
    case 'championship-week':
      return weekStart(year, CHAMPIONSHIP_WEEK);
    case 'championship-week-last-day': {
      // Carried so the two resolvers answer every rule id identically.
      const [y, m, d] = nflWeekEndIsoDate(year, CHAMPIONSHIP_WEEK).split('-').map(Number);
      return new Date(y, m - 1, d);
    }
    case 'second-sunday-february':
      // Super Bowl Sunday (AFL IR-to-active deadline). NFL moved to 2nd Sunday in Feb starting 2022.
      return getNthDayOfMonth(year, 1, 0, 2);
    case 'saturday-before-labor-day-weekend': {
      // AFL American League live draft — the Saturday a FULL WEEK before
      // Labor Day (laborDay - 9), not the Saturday of the holiday weekend.
      // Must stay in lockstep with the same-named rule in
      // src/utils/league-event-resolver.ts, which drives /afl-fantasy/calendar.
      const ld = laborDay(year);
      return new Date(ld.getFullYear(), ld.getMonth(), ld.getDate() - 9);
    }
    case 'sunday-before-labor-day-weekend': {
      // AFL National League email draft — the Sunday right after the AL
      // draft Saturday above (laborDay - 8). Mirrors league-event-resolver.ts.
      const ld = laborDay(year);
      return new Date(ld.getFullYear(), ld.getMonth(), ld.getDate() - 8);
    }
    default: return new Date(year, 0, 1);
  }
}

// ── Event definitions (mirrors league-events.ts) ──

const EVENTS = [
  { id: 'team-purchase-deadline', name: 'Team Purchase Deadline', startRule: { type: 'fixed', month: 2, day: 1 }, tier: 'minor' },
  { id: 'tagging-period', name: 'Tagging Period', startRule: { type: 'fixed', month: 2, day: 1 }, tier: 'minor' },
  { id: 'last-day-release', name: 'Last Day to Release Players', startRule: { type: 'fixed', month: 2, day: 14 }, tier: 'minor' },
  { id: 'new-season-starts', name: 'New Season Starts', startRule: { type: 'fixed', month: 2, day: 15 }, tier: 'standard' },
  { id: 'tag-offer-period', name: 'Offer Period on Tagged Players', startRule: { type: 'fixed', month: 2, day: 15 }, tier: 'minor' },
  { id: 'tag-matching-period', name: 'Tag Matching Period', startRule: { type: 'fixed', month: 3, day: 1 }, tier: 'minor' },
  { id: 'offseason-fa-opens', name: 'Offseason Free Agency Opens', startRule: { type: 'computed', rule: 'third-thursday-march' }, tier: 'major' },
  { id: 'nfl-draft', name: 'NFL Draft', startRule: { type: 'fixed', month: 4, day: 23 }, tier: 'standard' },
  { id: 'rookie-draft', name: 'Rookie Draft', startRule: { type: 'computed', rule: 'rookie-draft' }, tier: 'major' },
  { id: 'declare-rookie-contracts', name: 'Declare Contracts / Cut to 22', startRule: { type: 'computed', rule: 'august-cutdown' }, tier: 'standard' },
  { id: 'offseason-fa-closes', name: 'Offseason FA Closes', startRule: { type: 'computed', rule: 'august-cutdown' }, tier: 'standard' },
  // Kickoff still resolves — it anchors every in-season rule below and shows
  // on /calendar — but it no longer generates a Roger touch. It is not a
  // deadline: nothing is owed, nobody can miss it, and the league finds out
  // from the NFL. Owner call, 2026-09-10, after Roger announced it a day late.
  { id: 'nfl-season-starts', name: 'NFL Season Starts', startRule: { type: 'computed', rule: 'nfl-kickoff' }, tier: 'standard', remind: false },
  { id: 'trading-deadline', name: 'Trading Deadline', startRule: { type: 'computed', rule: 'friday-before-week-11' }, tier: 'major', audience: 'league' },
  { id: 'in-season-fa-ends', name: 'In-Season FA Ends', startRule: { type: 'computed', rule: 'after-week-16' }, tier: 'minor' },
  { id: 'playoffs-start', name: 'Playoffs Begin', startRule: { type: 'computed', rule: 'playoffs-start' }, tier: 'major' },
  { id: 'league-championship', name: 'League Championship', startRule: { type: 'computed', rule: 'championship-week' }, tier: 'major' },
];

// ── Throwback Week events ──
// Both leagues run one now: TheLeague in Week 4, the AFL in Week 8. Each
// reads ITS OWN registry list, so the two can never be conflated into one
// date — the AFL's week is deliberately not TheLeague's.
// The week number is a per-league constant and lives in the registry
// (`throwbackWeeks`), read here through its .mjs accessor — IMPORTED, not
// scraped. It used to be parsed out of throwback-config.ts because that file
// is TypeScript and this script is node; moving the list to the registry made
// the parse unnecessary, and a real import cannot quietly fall back to a
// stale mirror the way the regex could. The DATE is still computed, never
// hardcoded: NFL Week N starts kickoff Thursday + (N-1)*7 days (see
// scripts/lib/throwback-reminder.mjs). tier: major → full 14d/7d/2d/day-of
// Roger touch schedule.

function throwbackEventsFor(weeks) {
  return (weeks?.length ? weeks : DEFAULT_THROWBACK_WEEKS).map(week => ({
    id: throwbackEventId(week),
    name: `Throwback Week (NFL Week ${week})`,
    startRule: { type: 'computed', rule: 'nfl-week-start', week },
    tier: 'major',
    // A league-wide post, not a per-owner nag: the whole point of Throwback
    // Week is that everybody sees everybody else's era. Announced at the 2-day
    // touch because an NFL week starts on a Thursday, so 2 days out IS the
    // Tuesday that opens the fantasy week — the natural moment to kick it off
    // and to say how many owners have still not picked.
    audience: 'league',
    announceTouch: '2d',
  }));
}

async function loadThrowbackEvents() {
  return throwbackEventsFor(THROWBACK_WEEKS);
}

async function loadAflThrowbackEvents() {
  // No DEFAULT_THROWBACK_WEEKS fallback here on purpose: that mirror exists
  // for TheLeague's historical scrape path, and silently emitting Week 4 for
  // the AFL would put its Throwback Week on the wrong date entirely.
  return AFL_THROWBACK_WEEKS.map(week => ({
    id: throwbackEventId(week),
    name: `Throwback Week (NFL Week ${week})`,
    startRule: { type: 'computed', rule: 'nfl-week-start', week },
    tier: 'major',
    // A league-wide post, not a per-owner nag: the whole point of Throwback
    // Week is that everybody sees everybody else's era. Announced at the 2-day
    // touch because an NFL week starts on a Thursday, so 2 days out IS the
    // Tuesday that opens the fantasy week — the natural moment to kick it off
    // and to say how many owners have still not picked.
    audience: 'league',
    announceTouch: '2d',
  }));
}

// ── AFL Fantasy event definitions ──
// Sourced from docs/claude/afl-rules.md "Important Dates" + src/data/afl-fantasy/league-events.json.
// Tier policy mirrors TheLeague: major = 14d/7d/2d/day-of touches, standard = 7d/day-of, minor = day-of only.

const [aflDuesMonth, aflDuesDay] = LEAGUES['afl-fantasy'].dues.due.split('-').map(Number);

const AFL_EVENTS = [
  { id: 'afl-league-dues', name: 'AFL League Dues', startRule: { type: 'fixed', month: aflDuesMonth, day: aflDuesDay }, tier: 'major' },
  { id: 'afl-keeper-deadline', name: 'AFL Keeper Deadline', startRule: { type: 'fixed', month: 7, day: 15 }, tier: 'major' },
  { id: 'afl-trade-deadline', name: 'AFL Trade Deadline', startRule: { type: 'computed', rule: 'afl-trade-deadline' }, tier: 'major', audience: 'league' },
  // The AFL drafts are NOT a fixed calendar date. Until Aug 2026 this list
  // carried an `afl-draft-window-opens` event pinned to a hardcoded Aug 20
  // (copied from the "Annual draft window: August 20 – August 25" line in
  // docs/claude/afl-rules.md), while the league actually drafts on the
  // Labor-Day-anchored weekend the calendar page renders. Roger therefore
  // posted "One week until AFL Annual Draft Window" on Aug 13 2026 for
  // drafts that were 16 and 17 days out — and linked to a calendar that
  // said Aug 29/30. Both draft events now resolve from the SAME rules as
  // src/data/afl-fantasy/league-events.json. Never re-pin these to a date.
  { id: 'afl-al-draft', name: 'AFL American League Draft', startRule: { type: 'computed', rule: 'saturday-before-labor-day-weekend' }, tier: 'major' },
  // NL is `standard` on purpose: it lands the day after the AL draft, so a
  // full major ramp would double every touch into the same GroupMe thread.
  { id: 'afl-nl-draft', name: 'AFL National League Draft', startRule: { type: 'computed', rule: 'sunday-before-labor-day-weekend' }, tier: 'standard' },
  { id: 'afl-ir-deadline', name: 'AFL IR-to-Active Deadline', startRule: { type: 'computed', rule: 'second-sunday-february' }, tier: 'standard' },
  { id: 'afl-nfl-season-starts', name: 'NFL Season Starts', startRule: { type: 'computed', rule: 'nfl-kickoff' }, tier: 'standard', remind: false },
];

// ── NFL Draft date resolution (mirrors league-year-config.ts) ──
//
// Order matches buildOverrides() in src/data/theleague/league-year-config.ts:
//   1. nfl-draft-dates-fetched.json  (ESPN, authoritative — wins when present)
//   2. HARDCODED_OVERRIDES in league-year-config.ts  (offline fallback)
//   3. 4th Thursday of April  (last-resort estimate; wrong for 2027)
// Never add a fourth source here — update one of the two files instead.

const FETCHED_DATES_PATH = path.join(projectRoot, 'src', 'data', 'theleague', 'nfl-draft-dates-fetched.json');
const LEAGUE_YEAR_CONFIG_PATH = path.join(projectRoot, 'src', 'data', 'theleague', 'league-year-config.ts');

function parseIsoDateLocal(value) {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function readFetchedDraftDate(year) {
  try {
    const json = JSON.parse(readFileSync(FETCHED_DATES_PATH, 'utf8'));
    const value = json?.dates?.[String(year)];
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

function readHardcodedDraftDate(year) {
  try {
    const src = readFileSync(LEAGUE_YEAR_CONFIG_PATH, 'utf8');
    const block = src.match(/HARDCODED_OVERRIDES[^=]*=\s*\{([\s\S]*?)\n\};/);
    if (!block) return null;
    // Strip line comments so prose containing braces/quotes cannot confuse the scan.
    const body = block[1].replace(/\/\/.*$/gm, '');
    const re = /(\d{4})\s*:\s*\{[^{}]*?nflDraftDate\s*:\s*'(\d{4}-\d{2}-\d{2})'/g;
    for (let m = re.exec(body); m; m = re.exec(body)) {
      if (Number(m[1]) === year) return m[2];
    }
    return null;
  } catch {
    return null;
  }
}

function getNflDraftDate(year) {
  const value = readFetchedDraftDate(year) ?? readHardcodedDraftDate(year);
  if (value) return parseIsoDateLocal(value);
  return getNthDayOfMonth(year, 3, 4, 4);
}

// ── Resolve dates ──

function resolveEvents(year, eventList = EVENTS) {
  const now = new Date();

  // NFL Draft date — resolved from the SAME two sanctioned sources as
  // league-year-config.ts (fetched JSON wins, then the hardcoded fallback).
  // This used to unconditionally use the 4th-Thursday calculation while the
  // comment claimed it read league-year-config, making this a silent third
  // source of truth — exactly what CLAUDE.md forbids. It matched by luck in
  // years where the heuristic happens to be right, and would have shipped a
  // wrong Rookie Draft date to Roger in 2027 (May 1 instead of May 8).
  const nflDraftDate = getNflDraftDate(year);

  return eventList.map(event => {
    let startDate;

    if (event.startRule.type === 'fixed') {
      startDate = new Date(year, event.startRule.month - 1, event.startRule.day);
    } else if (event.startRule.type === 'computed') {
      if (event.startRule.rule === 'rookie-draft') {
        // Saturday after next week post-NFL Draft
        const dayOfWeek = nflDraftDate.getDay();
        const daysUntilNextSaturday = (6 - dayOfWeek + 7) % 7 + 7;
        startDate = new Date(nflDraftDate.getFullYear(), nflDraftDate.getMonth(), nflDraftDate.getDate() + daysUntilNextSaturday);
      } else if (event.startRule.rule === 'nfl-week-start') {
        // Computed NFL week start (e.g. Throwback Week): the week's real
        // first kickoff from the published schedule — never a hardcoded
        // calendar date, and never counted forward from kickoff.
        startDate = getNflWeekStart(year, event.startRule.week);
      } else {
        startDate = resolveDate(event.startRule.rule, year);
      }
    }

    const daysUntil = calendarDaysUntil(startDate, now);
    const isPast = daysUntil < -1; // Allow day-of posts

    return {
      id: event.id,
      name: event.name,
      tier: event.tier,
      // Who the deadline is FOR, which decides how it reaches the league.
      // Omitted (the default) means it is an obligation on individual owners:
      // push tells each of them, and the chat only names the ones push could
      // not reach. `audience: 'league'` means the opposite — a trade deadline
      // is a market signal to the room, useless as a private nudge and worth
      // saying out loud even mid-season. See scripts/lib/reminder-fallback.mjs
      // and docs/claude/rules/roger.md.
      ...(event.audience ? { audience: event.audience } : {}),
      // `remind: false` — resolve the date, announce nothing. For events that
      // are calendar landmarks rather than deadlines (NFL kickoff): the anchor
      // other rules count from, and a row on /calendar, but no push and no
      // GroupMe post. Only ever written explicitly; a missing flag means the
      // event reminds, so nothing goes quiet by accident.
      ...(event.remind === false ? { remind: false } : {}),
      // Which touch a league-audience event announces on. Omitted = 7d (a
      // week out, which is what a deadline wants). Throwback Week overrides
      // it to 2d so the post lands on the Tuesday that opens the NFL week.
      ...(event.announceTouch ? { announceTouch: event.announceTouch } : {}),
      startDate: startDate.toISOString(),
      daysUntil,
      isPast,
    };
  });
}

// ── Main ──

const now = new Date();
const year = now.getMonth() >= 1 ? now.getFullYear() : now.getFullYear() - 1;

const throwbackEvents = await loadThrowbackEvents();
const resolved = resolveEvents(year, [...EVENTS, ...throwbackEvents]);
const output = {
  computedAt: now.toISOString(),
  leagueYear: year,
  events: resolved,
};

// `writeJsonIfChanged`, not a plain write: this file is rewritten from
// scratch on every scan and its only per-run field is `computedAt`, so a plain
// write produced a one-line diff every time — which committed to `main`, which
// is a production build (91% of the Vercel bill). Ignoring the timestamp during
// the compare means a quiet scan touches nothing and costs nothing, while a
// real change still writes the fresh stamp. Nothing reads `computedAt`.
writeJsonIfChanged(outputPath, JSON.stringify(output, null, 2) + '\n', {
  ignoreKeys: ['computedAt'],
});
console.log(`Resolved ${resolved.length} TheLeague events for ${year}:`);
resolved.forEach(e => {
  const status = e.isPast ? '(past)' : `${e.daysUntil}d away`;
  console.log(`  ${e.id}: ${new Date(e.startDate).toLocaleDateString()} — ${status} [${e.tier}]`);
});

// AFL — emit a parallel resolved-events.json so the schefter scanner's Roger
// reminders fire on AFL deadlines using the same touch logic.
const aflThrowbackEvents = await loadAflThrowbackEvents();
const aflResolved = resolveEvents(year, [...AFL_EVENTS, ...aflThrowbackEvents]);
const aflOutput = {
  computedAt: now.toISOString(),
  leagueYear: year,
  events: aflResolved,
};
await fs.mkdir(path.dirname(aflOutputPath), { recursive: true });
// Same skip-if-unchanged write as TheLeague above — see the note there.
writeJsonIfChanged(aflOutputPath, JSON.stringify(aflOutput, null, 2) + '\n', {
  ignoreKeys: ['computedAt'],
});
console.log(`\nResolved ${aflResolved.length} AFL events for ${year}:`);
aflResolved.forEach(e => {
  const status = e.isPast ? '(past)' : `${e.daysUntil}d away`;
  console.log(`  ${e.id}: ${new Date(e.startDate).toLocaleDateString()} — ${status} [${e.tier}]`);
});
