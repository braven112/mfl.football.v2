/**
 * League records that fall during a season, announced the day they fall
 * (Brandon, 2026-12-20, Archie's: "milestones to his Slack bot").
 *
 * Two records:
 *
 *   - high-week: the highest single-week team score in the league's history
 *     (League History dataset, every season on record), beaten in a week of
 *     the current season. Real weeks only: a league with filler pairings late
 *     in the season (registry `realGamesThroughWeek`) counts Weeks 1-N, the
 *     same weeks its Record Book shows (Brandon, 2026-12-20).
 *   - skins-payout: the biggest single Skins payout per team of the season
 *     (registry `skins`; the ledger exists only for the current season, so the
 *     copy says "of the season", never "ever").
 *
 * PURE: the caller hands in the dataset, the current season's weekly results
 * and the last week known FINAL. A week is never judged before it is final:
 * a partial week's leader is not a record.
 */

import { skinsLedger } from '../../src/utils/skins.mjs';

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const pts = (n) => Number(n).toFixed(2);
const cents = (n) =>
  Number.isInteger(Number(n))
    ? `$${Number(n).toLocaleString('en-US')}`
    : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** How many recent final weeks a run checks: a missed day still gets its post. */
export const LOOKBACK_WEEKS = 2;

/**
 * Every team-week score once: the dataset's games (a doubleheader lists a team
 * twice in a week with one score) plus the current season's weekly results,
 * which carry every team even in a week with no game.
 *
 * @returns {Array<{ year: number, week: number, franchiseId: string, points: number }>}
 */
export function teamWeekScores(ds, { year, weeklyResults }) {
  const seen = new Map();
  const add = (y, w, f, p) => {
    const points = Number(p) || 0;
    if (!(points > 0)) return;
    const key = `${y}|${w}|${f}`;
    if (!seen.has(key)) seen.set(key, { year: y, week: w, franchiseId: f, points: round2(points) });
  };
  for (const g of ds?.games ?? []) {
    add(g[0], g[1], g[2], g[3]);
    add(g[0], g[1], g[4], g[5]);
  }
  for (const wk of weeklyResults?.weeks ?? []) {
    for (const [f, p] of Object.entries(wk.scores ?? {})) add(year, Number(wk.week), f, p);
  }
  return [...seen.values()];
}

/** Every final week of the current season, as `{ week, scores }`. */
function finalWeeks(weeklyResults, finalThroughWeek) {
  return (weeklyResults?.weeks ?? [])
    .map((w) => ({ week: Number(w.week), scores: w.scores ?? {} }))
    .filter((w) => w.week <= finalThroughWeek && Object.values(w.scores).some((p) => Number(p) > 0))
    .map((w) => ({ week: w.week, scores: Object.fromEntries(Object.entries(w.scores).map(([f, p]) => [f, Number(p) || 0])) }));
}

/**
 * Records set in the last LOOKBACK_WEEKS final weeks of `year`.
 *
 * - ds: the League History dataset.
 * - weeklyResults: the current season's weekly-results.json.
 * - finalThroughWeek: the last week whose scores are final.
 * - skinsRules: registry `skins`, or null.
 * - realThroughWeek: the last real week of every season (registry
 *   `realGamesThroughWeek`), or null for every week.
 *
 * @param {{
 *   ds: any,
 *   year: number,
 *   weeklyResults: any,
 *   finalThroughWeek: number,
 *   skinsRules?: any,
 *   nameOf: (franchiseId: string, year: number) => string,
 *   realThroughWeek?: number | null,
 * }} args
 * @returns {Array<LeagueRecord>}
 *
 * @typedef {{
 *   key: string,
 *   kind: 'high-week' | 'skins-payout',
 *   year: number,
 *   week: number,
 *   franchiseIds: string[],
 *   headline: string,
 *   body: string,
 * }} LeagueRecord
 */
export function newLeagueRecords({ ds, year, weeklyResults, finalThroughWeek, skinsRules = null, nameOf, realThroughWeek = null }) {
  if (!Number.isFinite(finalThroughWeek) || finalThroughWeek < 1) return [];
  const out = [];
  const from = Math.max(1, finalThroughWeek - LOOKBACK_WEEKS + 1);
  const firstSeason = ds?.firstSeason ?? year;

  // ── Highest single-week score ──
  const real = (w) => realThroughWeek == null || w <= realThroughWeek;
  const all = teamWeekScores(ds, { year, weeklyResults }).filter((t) => real(t.week) && (t.year < year || t.week <= finalThroughWeek));
  const before = (y, w) => all.filter((t) => t.year < y || (t.year === y && t.week < w));
  for (let week = from; week <= finalThroughWeek; week++) {
    const thisWeek = all.filter((t) => t.year === year && t.week === week);
    if (!thisWeek.length) continue;
    const prior = before(year, week);
    if (!prior.length) continue; // a league's very first week sets nothing worth a post
    const old = prior.reduce((a, b) => (b.points > a.points ? b : a));
    const top = thisWeek.reduce((a, b) => (b.points > a.points ? b : a));
    if (!(top.points > old.points)) continue;
    const team = nameOf(top.franchiseId, year);
    out.push({
      key: `high-week:${year}-${week}:${top.franchiseId}`,
      kind: 'high-week',
      year,
      week,
      franchiseIds: [top.franchiseId],
      headline: `${team} set the league record for points in a week`,
      body:
        `${team} scored ${pts(top.points)} in Week ${week}, the most by any team in a single week since records began in ${firstSeason}. ` +
        `The old mark: ${pts(old.points)} by ${nameOf(old.franchiseId, old.year)} (Week ${old.week}, ${old.year}).`,
    });
  }

  // ── Biggest Skins payout of the season ──
  if (skinsRules) {
    const ledger = skinsLedger(skinsRules, finalWeeks(weeklyResults, finalThroughWeek));
    for (const w of ledger.weeks) {
      if (w.week < from || !w.winners.length) continue;
      const earlier = ledger.weeks.filter((x) => x.week < w.week && x.winners.length);
      if (!earlier.length) continue;
      const best = Math.max(...earlier.map((x) => x.payoutEach));
      if (!(w.payoutEach > best)) continue;
      const names = w.winners.map((x) => nameOf(x.franchiseId, year));
      const who = names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.length} teams`;
      out.push({
        key: `skins-payout:${year}-${w.week}`,
        kind: 'skins-payout',
        year,
        week: w.week,
        franchiseIds: w.winners.map((x) => x.franchiseId),
        headline: names.length === 1 ? `${names[0]} takes the biggest Skins payout of the season` : `Biggest Skins payout of the season in Week ${w.week}`,
        body:
          `${who} cleared the ${pts(w.bar)} bar in Week ${w.week}${names.length === 1 ? ' alone' : ''} and ${names.length === 1 ? 'takes' : 'each take'} ${cents(w.payoutEach)} of the ${cents(w.pot)} pot${w.carriedIn ? ` (${cents(w.carriedIn)} of it carried over)` : ''}, ` +
          `the biggest single payout this season. The previous high: ${cents(best)}.`,
      });
    }
  }
  return out;
}

/**
 * The chat message: headline, the facts, the link LAST on its own line.
 * @param {LeagueRecord} record
 * @param {string | null} [url]
 */
export function recordText(record, url = null) {
  const lines = [`${record.kind === 'high-week' ? 'LEAGUE RECORD' : 'SEASON RECORD'}: ${record.headline}.`, record.body];
  if (url) lines.push(url);
  return lines.join('\n');
}

/**
 * The news-feed post. Deterministic id, so a re-run merges into the same post.
 * @param {{ league: { navSlug: string }, record: LeagueRecord, now: Date, link?: string }} args
 */
export function buildRecordPost({ league, record, now, link = undefined }) {
  return {
    id: `sf_record_${league.navSlug}_${record.key.replace(/[^a-z0-9]+/gi, '_')}`,
    timestamp: now.toISOString(),
    type: 'transaction',
    transactionSubType: 'milestone',
    tier: record.kind === 'high-week' ? 'breaking' : 'standard',
    headline: record.headline,
    body: record.body,
    authorId: 'claude',
    franchiseIds: record.franchiseIds,
    league: league.navSlug,
    link,
    linkLabel: link ? (record.kind === 'high-week' ? 'See the Record Book →' : 'See the race and the Skins →') : undefined,
    // The feed labels the chip by tier (schefter-feed.ts): 'game' reads
    // "League record", 'season' reads "Season honor".
    milestone: {
      badgeId: record.kind,
      badgeName: record.kind === 'high-week' ? 'Most points in a week' : 'Biggest Skins payout',
      icon: record.kind === 'high-week' ? '🏆' : '💰',
      tier: record.kind === 'high-week' ? 'game' : 'season',
      awardKey: record.kind,
      award: { year: record.year, week: record.week },
    },
  };
}
