/**
 * A team's own history, as facts a column can quote (Brandon, 2026-12-20:
 * Archie's playoff articles cite each contender's past — career record, past
 * finishes, best weeks — because a combined-points playoff has no
 * head-to-head games to give a series record).
 *
 * Pure: reads a League History dataset (`league-history.json`, dataset.mjs).
 *
 * Identity: a team is its HOLDING (the dataset's `h`), never its franchise id.
 * Archie's renumbers franchises between seasons (registry
 * `renumbersFranchises`), so the same id can be two different teams in two
 * years; the holding follows the owner across slots, the way every History
 * page credits a career.
 *
 * `lastWeek` (optional) ends each season's REAL games: a league whose weeks
 * after it are filler head-to-head pairings (registry `realGamesThroughWeek`,
 * Archie's: Week 14) passes it, and nothing after it counts, records or
 * points (Brandon, 2026-12-20: "real games only"). The League History dataset
 * already drops those games; the filter keeps a dataset built before that
 * honest too.
 */
import { ordinal } from '../ordinal.mjs';

const round2 = (n) => Math.round(Number(n) * 100) / 100;

/**
 * Every team-week score once. A doubleheader week lists a team in two games
 * with the same score; it is one week, so it counts once.
 *
 * @param {object} ds League History dataset
 * @returns {Map<string, { year: number, week: number, franchiseId: string, points: number }>}
 */
function teamWeeks(ds) {
  const out = new Map();
  for (const g of ds.games ?? []) {
    const [y, w, a, as, b, bs] = g;
    for (const [f, p] of [[a, as], [b, bs]]) {
      const key = `${y}|${w}|${f}`;
      if (!out.has(key)) out.set(key, { year: y, week: w, franchiseId: f, points: Number(p) || 0 });
    }
  }
  return out;
}

/**
 * History for the teams of the dataset's latest season.
 *
 * @param {object} ds League History dataset
 * @param {{ lastWeek?: number | null }} [opts]
 * @returns {{
 *   leagueRecordWeek: { points: number, year: number, week: number, name: string, holding: string } | null,
 *   firstSeason: number | null,
 *   titlesOnRecord: boolean,
 *   teams: Map<string, TeamHistory>,
 * }}
 *
 * @typedef {{
 *   holding: string,
 *   since: number,
 *   seasons: number,
 *   record: { wins: number, losses: number, ties: number },
 *   pastSeasons: Array<{ year: number, name: string, wins: number, losses: number, ties: number, pointsRank: number | null, teamsThatYear: number, result: string }>,
 *   bestWeek: { points: number, year: number, week: number } | null,
 *   holdsLeagueRecord: boolean,
 *   titles: number[],
 *   runnerUps: number[],
 *   playoffYears: number[],
 * }} TeamHistory
 */
export function teamHistories(ds, { lastWeek = null } = {}) {
  const seasons = [...(ds?.seasons ?? [])].sort((a, b) => a.y - b.y);
  const current = seasons[seasons.length - 1];
  const empty = { leagueRecordWeek: null, firstSeason: ds?.firstSeason ?? null, titlesOnRecord: false, teams: new Map() };
  if (!current) return empty;

  const real = (week) => lastWeek == null || week <= lastWeek;
  const holdingOf = (y, f) => seasons.find((s) => s.y === y)?.teams?.[f]?.h ?? null;

  // Records from the games themselves, real weeks only.
  /** @type {Map<string, { wins: number, losses: number, ties: number }>} key holding|year */
  const recs = new Map();
  const rec = (k) => {
    if (!recs.has(k)) recs.set(k, { wins: 0, losses: 0, ties: 0 });
    return recs.get(k);
  };
  for (const g of ds.games ?? []) {
    const [y, w, a, as, b, bs, , tieFlag] = g;
    if (!real(w)) continue;
    const ha = holdingOf(y, a);
    const hb = holdingOf(y, b);
    // A level score is a tie unless the dataset flags it as settled by a tiebreak (dataset.mjs).
    const tie = as === bs && tieFlag !== 1;
    if (ha) {
      const r = rec(`${ha}|${y}`);
      if (tie) r.ties += 1; else r.wins += 1;
    }
    if (hb) {
      const r = rec(`${hb}|${y}`);
      if (tie) r.ties += 1; else r.losses += 1;
    }
  }

  // Points per team-season (real weeks, each week once) → that season's rank.
  const weeks = [...teamWeeks(ds).values()];
  /** @type {Map<number, Map<string, number>>} */
  const seasonPoints = new Map();
  for (const tw of weeks) {
    if (!real(tw.week)) continue;
    if (!seasonPoints.has(tw.year)) seasonPoints.set(tw.year, new Map());
    const m = seasonPoints.get(tw.year);
    m.set(tw.franchiseId, (m.get(tw.franchiseId) ?? 0) + tw.points);
  }
  const pointsRank = (y, f) => {
    const m = seasonPoints.get(y);
    if (!m?.has(f)) return null;
    const mine = m.get(f);
    return 1 + [...m.values()].filter((p) => p > mine).length;
  };

  // Best single week, real weeks only.
  let leagueBest = null;
  /** @type {Map<string, { points: number, year: number, week: number }>} */
  const bestByHolding = new Map();
  for (const tw of weeks) {
    if (!real(tw.week)) continue;
    const h = holdingOf(tw.year, tw.franchiseId);
    if (!h || !(tw.points > 0)) continue;
    const mine = bestByHolding.get(h);
    if (!mine || tw.points > mine.points) bestByHolding.set(h, { points: round2(tw.points), year: tw.year, week: tw.week });
    if (!leagueBest || tw.points > leagueBest.points) {
      const name = seasons.find((s) => s.y === tw.year)?.teams?.[tw.franchiseId]?.n ?? tw.franchiseId;
      leagueBest = { points: round2(tw.points), year: tw.year, week: tw.week, name, holding: h };
    }
  }

  const teams = new Map();
  for (const [franchiseId, t] of Object.entries(current.teams ?? {})) {
    const holding = t.h;
    if (!holding) continue;
    const mine = [];
    for (const s of seasons) {
      for (const [f, row] of Object.entries(s.teams ?? {})) {
        if (row.h === holding) mine.push({ s, f, row });
      }
    }
    if (!mine.length) continue;
    const record = { wins: 0, losses: 0, ties: 0 };
    for (const { s } of mine) {
      const r = recs.get(`${holding}|${s.y}`);
      if (r) {
        record.wins += r.wins;
        record.losses += r.losses;
        record.ties += r.ties;
      }
    }
    const pastSeasons = mine
      .filter(({ s }) => s.y !== current.y)
      .map(({ s, f, row }) => {
        const r = recs.get(`${holding}|${s.y}`) ?? { wins: 0, losses: 0, ties: 0 };
        return {
          year: s.y,
          name: row.n,
          ...r,
          pointsRank: pointsRank(s.y, f),
          teamsThatYear: Object.keys(s.teams ?? {}).length,
          result: row.r ?? 'M',
        };
      });
    const yearsWith = (codes) => mine.filter(({ row }) => codes.includes(row.r)).map(({ s }) => s.y);
    const best = bestByHolding.get(holding) ?? null;
    teams.set(franchiseId, {
      holding,
      since: mine[0].s.y,
      seasons: mine.length,
      record,
      pastSeasons,
      bestWeek: best,
      holdsLeagueRecord: Boolean(leagueBest && leagueBest.holding === holding),
      titles: yearsWith(['C']),
      runnerUps: yearsWith(['R']),
      playoffYears: yearsWith(['C', 'R', '3', 'P']),
    });
  }
  // Has any season crowned a champion? Until a league's champions are on
  // record (Archie's: entered by the commissioner), a column must not read a
  // missing title as "never won one".
  const titlesOnRecord = seasons.some((s) => Object.values(s.teams ?? {}).some((t) => t.r === 'C'));
  return { leagueRecordWeek: leagueBest, firstSeason: seasons[0].y, titlesOnRecord, teams };
}

const fmtRecord = (r) => `${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ''}`;

/**
 * One fact-sheet line for a team's history, or null when there is nothing a
 * column could say (a team in its first season with no best week).
 *
 * @param {TeamHistory | undefined} h
 * @param {{ currentYear: number, realThroughWeek?: number | null }} opts
 */
export function teamHistoryLine(h, { currentYear, realThroughWeek = null } = /** @type {any} */ ({})) {
  if (!h) return null;
  const parts = [];
  parts.push(h.seasons <= 1 ? `First season in the league (${currentYear})` : `In the league since ${h.since} (${ordinal(h.seasons)} season)`);
  if (h.seasons > 1) {
    parts.push(`all-time record ${fmtRecord(h.record)}${realThroughWeek ? ` (regular season, Weeks 1-${realThroughWeek}, this season included)` : ' (this season included)'}`);
  }
  if (h.titles.length) parts.push(`league champion ${h.titles.join(', ')}`);
  if (h.runnerUps.length) parts.push(`runner-up ${h.runnerUps.join(', ')}`);
  const otherPlayoffs = h.playoffYears.filter((y) => !h.titles.includes(y) && !h.runnerUps.includes(y));
  if (otherPlayoffs.length) parts.push(`also made the playoffs ${otherPlayoffs.join(', ')}`);
  if (h.pastSeasons.length) {
    const best = [...h.pastSeasons].filter((s) => s.pointsRank).sort((a, b) => a.pointsRank - b.pointsRank)[0];
    const last = h.pastSeasons[h.pastSeasons.length - 1];
    if (best) parts.push(`best past season ${best.year}: ${fmtRecord(best)}, ${ordinal(best.pointsRank)} of ${best.teamsThatYear} in points${best.name ? ` (as ${best.name})` : ''}`);
    if (last && last !== best) parts.push(`last season (${last.year}): ${fmtRecord(last)}${last.pointsRank ? `, ${ordinal(last.pointsRank)} of ${last.teamsThatYear} in points` : ''}`);
  }
  if (h.bestWeek) {
    // Where only the regular season is counted, say so: "best week ever" told
    // the column a team's Week 15 of 199.92 never happened (Archie's, 2026).
    const scope = realThroughWeek ? 'regular-season ' : '';
    parts.push(`best ${scope}week ever ${h.bestWeek.points.toFixed(2)} (Week ${h.bestWeek.week}, ${h.bestWeek.year})${h.holdsLeagueRecord ? `, the league's ${scope}record` : ''}`);
  }
  return `${parts.join('; ')}.`;
}
