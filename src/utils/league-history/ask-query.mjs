/**
 * Ask the History — the query engine.
 *
 * An owner types a stats question ("has a team ever started 9-1 with fewer
 * points?"); Claude translates it into a QUERY over this engine and our code
 * computes the answer from `league-history.json`. The model never does the
 * math and never sees a row this engine did not produce, which is the whole
 * point: Roger-style guessing is what this feature exists to replace.
 *
 * Pure, and reads only `indexDataset` (records.mjs), so a game counts exactly
 * the way it counts in the Record Book and on the rivalry pages: consolation
 * games (toilet bowl, the AFL's NIT) are neither regular season nor
 * postseason, and seasons are credited to the OWNER who held the team.
 *
 * Three units, each a flat table the query filters, sorts and limits:
 *
 * - `seasons`: one row per team-season. `w/l/t/pf/pa/games` are counted from
 *   the regular-season games, optionally cut to the first N (`throughGames`)
 *   so "started 9-1" is `throughGames: 10, w: 9, l: 1`. The `final*` fields
 *   and `finish` are the official full-season row and never cut.
 * - `games`: one row per team per game (each game appears twice, once from
 *   each side), with the score, opponent and margin.
 * - `owners`: one row per owner (holding) across their whole career, or the
 *   seasons inside `years`.
 */

import { indexDataset } from './records.mjs';
import { PLAYER_DEFAULT_COLUMNS, PLAYER_FIELDS, PLAYER_UNITS, preparePlayers } from './ask-players.mjs';
import { MOVE_DEFAULT_COLUMNS, MOVE_FIELDS, MOVE_UNITS, prepareMoves } from './ask-moves.mjs';
import { STINT_DEFAULT_COLUMNS, STINT_FIELDS, STINT_TEAM_OWNER_FIELDS, STINT_UNITS, prepareStints } from './ask-stints.mjs';
import { CAREER_COUNT_LABEL, CAREER_DEFAULT_COLUMNS, CAREER_FIELDS, CAREER_UNITS, CAREER_UNIT_WORDS, careerTimeline, prepareCareers } from './ask-careers.mjs';
import {
  TITLE_BUILD_COUNT_LABEL,
  TITLE_BUILD_DEFAULT_COLUMNS,
  TITLE_BUILD_FIELDS,
  TITLE_BUILD_UNITS,
  TITLE_BUILD_UNIT_WORDS,
  prepareTitleBuilds,
  titleBuildChart,
} from './ask-title-builds.mjs';
import {
  COMPETITION_DEFAULT_COLUMNS,
  COMPETITION_FIELDS,
  COMPETITION_SCOPES,
  COMPETITION_UNITS,
  COMPETITION_UNIT_WORDS,
  competitionOwnerRows,
  inCompetition,
  prepareCompetitions,
  describeCompetitions as describeCompetitionsOf,
} from './ask-competitions.mjs';
import {
  RIVALRY_GAME_DEFAULT_COLUMNS,
  RIVALRY_GAME_FIELDS,
  RIVALRY_GAME_UNITS,
  RIVALRY_GAME_UNIT_WORDS,
  rivalryGameRows,
} from './ask-rivalry-games.mjs';

export const TEAM_UNITS = ['seasons', 'games', 'owners'];
export const UNITS = [...TEAM_UNITS, ...PLAYER_UNITS, ...MOVE_UNITS, ...STINT_UNITS, ...TITLE_BUILD_UNITS, ...CAREER_UNITS, ...COMPETITION_UNITS, ...RIVALRY_GAME_UNITS];

const FINISH = { C: 'Champion', R: 'Runner-up', 3: 'Third place', P: 'Playoffs', M: 'Missed playoffs' };
const MADE = new Set(['C', 'R', '3', 'P']);

/**
 * Every field the query can read, by unit: `type` drives validation and the
 * operators allowed, `label` is the column header the answer table shows.
 * The tool schema the model sees is generated from this, so a field exists
 * for the model exactly when it exists here.
 */
export const FIELDS = {
  seasons: {
    year: { type: 'number', label: 'Season' },
    team: { type: 'string', label: 'Team', desc: "the team's name that season" },
    owner: { type: 'string', label: 'Owner' },
    division: { type: 'string', label: 'Division' },
    conference: { type: 'string', label: 'Conference', desc: "the conference the team's division belonged to that season (e.g. American League, National League); empty in a league without conferences" },
    games: { type: 'number', label: 'GP', desc: 'regular-season games counted (all of them, or the first throughGames)' },
    w: { type: 'number', label: 'W', desc: 'wins in the counted games' },
    l: { type: 'number', label: 'L', desc: 'losses in the counted games' },
    t: { type: 'number', label: 'T', desc: 'ties in the counted games' },
    winPct: { type: 'number', label: 'Win %', desc: '(w + t/2) / games' },
    pf: { type: 'number', label: 'PF', desc: 'points scored in the counted games' },
    pa: { type: 'number', label: 'PA', desc: 'points allowed in the counted games' },
    pointDiff: { type: 'number', label: 'Diff', desc: 'pf - pa' },
    avgPf: { type: 'number', label: 'PF/G', desc: 'pf per counted game' },
    highGame: { type: 'number', label: 'High', desc: 'best single score in the counted games' },
    lowGame: { type: 'number', label: 'Low', desc: 'worst single score in the counted games' },
    finalW: { type: 'number', label: 'Final W', desc: 'official full regular-season wins' },
    finalL: { type: 'number', label: 'Final L', desc: 'official full regular-season losses' },
    finalT: { type: 'number', label: 'Final T' },
    finalPf: { type: 'number', label: 'Season PF', desc: "official full regular-season points-for (MFL's own number)" },
    rank: { type: 'number', label: 'Seed', desc: 'final regular-season standings rank, 1 = best' },
    finish: { type: 'string', label: 'Finish', desc: 'Champion | Runner-up | Third place | Playoffs | Missed playoffs ("" while the season is in progress)' },
    madePlayoffs: { type: 'boolean', label: 'Playoffs' },
    champion: { type: 'boolean', label: 'Champion' },
    wonDivision: { type: 'boolean', label: 'Won division' },
    playoffW: { type: 'number', label: 'PO W', desc: 'postseason wins (consolation games excluded)' },
    playoffL: { type: 'number', label: 'PO L' },
    complete: { type: 'boolean', label: 'Complete', desc: 'false only for the season still being played' },
  },
  games: {
    year: { type: 'number', label: 'Season' },
    week: { type: 'number', label: 'Week' },
    kind: { type: 'string', label: 'Type', desc: 'regular | playoffs | consolation. Consolation games are left out unless you filter on kind' },
    team: { type: 'string', label: 'Team' },
    owner: { type: 'string', label: 'Owner' },
    opponent: { type: 'string', label: 'Opponent' },
    opponentOwner: { type: 'string', label: 'Opp. owner' },
    score: { type: 'number', label: 'Score' },
    oppScore: { type: 'number', label: 'Opp.' },
    margin: { type: 'number', label: 'Margin', desc: 'score - oppScore (negative = a loss)' },
    combined: { type: 'number', label: 'Combined', desc: 'score + oppScore' },
    result: { type: 'string', label: 'Result', desc: 'W | L | T' },
    gameNumber: { type: 'number', label: 'Game #', desc: "this team's nth regular-season game that year (null for postseason)" },
  },
  owners: {
    owner: { type: 'string', label: 'Owner' },
    team: { type: 'string', label: 'Latest team' },
    seasons: { type: 'number', label: 'Seasons' },
    w: { type: 'number', label: 'W', desc: 'official regular-season wins' },
    l: { type: 'number', label: 'L' },
    t: { type: 'number', label: 'T' },
    winPct: { type: 'number', label: 'Win %' },
    pf: { type: 'number', label: 'PF', desc: 'official regular-season points-for' },
    titles: { type: 'number', label: 'Titles' },
    finals: { type: 'number', label: 'Title games' },
    playoffApps: { type: 'number', label: 'Playoff trips' },
    playoffW: { type: 'number', label: 'PO W' },
    playoffL: { type: 'number', label: 'PO L' },
    divisionTitles: { type: 'number', label: 'Div. titles' },
    firstYear: { type: 'number', label: 'First' },
    lastYear: { type: 'number', label: 'Last' },
    active: { type: 'boolean', label: 'Active', desc: 'owns a team in the latest season' },
  },
  ...PLAYER_FIELDS,
  ...MOVE_FIELDS,
  ...STINT_FIELDS,
  ...TITLE_BUILD_FIELDS,
  ...CAREER_FIELDS,
  ...COMPETITION_FIELDS,
  ...RIVALRY_GAME_FIELDS,
};

const OPS = {
  eq: (a, b) => norm(a) === norm(b),
  ne: (a, b) => norm(a) !== norm(b),
  // A missing value is not a number: null >= -3 is true in JS (null → 0).
  gt: (a, b) => a != null && a > b,
  gte: (a, b) => a != null && a >= b,
  lt: (a, b) => a != null && a < b,
  lte: (a, b) => a != null && a <= b,
  in: (a, b) => Array.isArray(b) && b.some((v) => norm(v) === norm(a)),
  contains: (a, b) => String(a ?? '').toLowerCase().includes(String(b ?? '').toLowerCase()),
};
const OP_WORDS = { eq: '=', ne: '≠', gt: '>', gte: '≥', lt: '<', lte: '≤', in: 'in', contains: 'contains' };
const norm = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v);

export const MAX_LIMIT = 25;

const r2 = (n) => Math.round(n * 100) / 100;

/** The model-facing JSON schema for one query, generated from FIELDS. */
export function querySchema() {
  const allFields = [...new Set(Object.values(FIELDS).flatMap((f) => Object.keys(f)))];
  const fieldDoc = UNITS.map(
    (u) =>
      `${u}: ` +
      Object.entries(FIELDS[u])
        .map(([k, f]) => `${k} (${f.type}${f.desc ? `, ${f.desc}` : ''})`)
        .join('; '),
  ).join('\n');
  return {
    type: 'object',
    description: `Fields by unit:\n${fieldDoc}`,
    properties: {
      unit: { type: 'string', enum: UNITS },
      throughGames: {
        type: 'integer',
        minimum: 1,
        description: 'seasons only: count just the first N regular-season games (e.g. 10 for "started 9-1"). Omit for the whole regular season.',
      },
      competition: {
        type: 'string',
        enum: COMPETITION_SCOPES,
        description:
          'competition units only: which all-play table to count. "Premier League", "D-League", "AFL Cup", "tiers" (both tiers, the Premier League / D-League era) or "all" (default). For competitionOwners it decides which seasons and titles go into each owner\'s totals.',
      },
      years: {
        type: 'object',
        properties: { from: { type: 'integer' }, to: { type: 'integer' } },
        description: 'Limit to seasons in this range (inclusive). For owners, their totals cover only these seasons.',
      },
      where: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string', enum: allFields },
            op: { type: 'string', enum: Object.keys(OPS) },
            value: {},
          },
          required: ['field', 'op', 'value'],
        },
        description: 'All conditions must hold. Name matches are case-insensitive; use contains for partial names.',
      },
      sort: {
        type: 'array',
        items: {
          type: 'object',
          properties: { field: { type: 'string', enum: [...allFields, 'count'] }, dir: { type: 'string', enum: ['asc', 'desc'] } },
          required: ['field', 'dir'],
        },
        description: 'With groupBy, sort the groups: by count, a groupBy field, or a summarize field (its total per group). Grouped queries sort by count, highest first, unless told otherwise.',
      },
      groupBy: {
        type: 'array',
        items: { type: 'string', enum: allFields },
        description:
          'Combine the matching rows into one row per distinct value of these fields, with count = how many there were (a trade or a game counts once, not once per side) and, for each summarize field, its total per group. Use it for "most trades in one day" (trades, groupBy date), "most pickups in a week" (pickups, groupBy year and week), "who traded most" (trades, groupBy owner). total is then the number of groups.',
      },
      having: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            field: { type: 'string', enum: [...allFields, 'count'] },
            op: { type: 'string', enum: ['eq', 'ne', 'gt', 'gte', 'lt', 'lte'] },
            value: { type: 'number' },
          },
          required: ['field', 'op', 'value'],
        },
        description: 'groupBy only: keep the groups whose count (or summarize total) passes, e.g. count gte 4 for "days with 4 or more trades".',
      },
      limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, description: `Rows to return (default 10, max ${MAX_LIMIT}). total always counts every match.` },
      columns: {
        type: 'array',
        items: { type: 'string', enum: allFields },
        description: 'Columns to show, in order. Defaults to a sensible set for the unit.',
      },
      summarize: {
        type: 'array',
        items: { type: 'string', enum: allFields },
        description: 'Numeric fields to summarize (min, max, avg, sum) over every matching row.',
      },
      chart: {
        type: 'string',
        enum: allFields,
        description:
          'A numeric field to chart for the answer: the top ten on one scale, and every matching row season by season with how the record grew. Set it on the query you will show when the answer is a ranking or a record.',
      },
    },
    required: ['unit'],
  };
}

const DEFAULT_COLUMNS = {
  seasons: ['year', 'team', 'owner', 'w', 'l', 'pf', 'finish'],
  games: ['year', 'week', 'team', 'score', 'opponent', 'oppScore', 'result'],
  owners: ['owner', 'seasons', 'w', 'l', 'titles', 'playoffApps'],
  ...PLAYER_DEFAULT_COLUMNS,
  ...MOVE_DEFAULT_COLUMNS,
  ...STINT_DEFAULT_COLUMNS,
  ...TITLE_BUILD_DEFAULT_COLUMNS,
  ...CAREER_DEFAULT_COLUMNS,
  ...COMPETITION_DEFAULT_COLUMNS,
  ...RIVALRY_GAME_DEFAULT_COLUMNS,
};

/**
 * Index once per dataset: the rows of every unit that do not depend on a
 * query's window. `seasons` rows depend on throughGames, so they are built per
 * call from the cached per-team game lists.
 */
const cache = new WeakMap();
function prepare(ds) {
  if (cache.has(ds)) return cache.get(ds);
  const ix = indexDataset(ds, { groupBy: 'owner' });
  const latestYear = ix.ds.seasons.at(-1)?.y ?? null;
  const latestHoldings = new Set(Object.values(ix.ds.seasons.at(-1)?.teams ?? {}).map((t) => t.h));

  const ownerOf = (y, f) => ix.entity(ix.entityOf(y, f));
  const teamName = (y, f) => ix.team(y, f)?.n ?? f;

  // Team-games, numbered within each team-season's regular season.
  const byTeamSeason = new Map();
  const gameRows = [];
  for (const g of ix.teamGames) {
    const key = `${g.y}|${g.f}`;
    if (!byTeamSeason.has(key)) byTeamSeason.set(key, []);
    const list = byTeamSeason.get(key);
    const gameNumber = g.kind === 'regular' ? list.filter((x) => x.kind === 'regular').length + 1 : null;
    list.push(g);
    const owner = ownerOf(g.y, g.f);
    const opp = ownerOf(g.y, g.of);
    gameRows.push({
      year: g.y,
      week: g.wk,
      kind: g.kind,
      team: teamName(g.y, g.f),
      owner: owner.name,
      opponent: teamName(g.y, g.of),
      opponentOwner: opp.name,
      score: g.s,
      oppScore: g.os,
      margin: r2(g.s - g.os),
      combined: r2(g.s + g.os),
      result: g.tie ? 'T' : g.won ? 'W' : 'L',
      gameNumber,
      // Both sides of one game share this, so a grouped count counts the game once.
      _event: `${g.y}|${g.wk}|${[g.f, g.of].sort().join('-')}`,
      _franchiseId: g.f,
      _ownerSlug: owner.ownerSlug,
    });
  }

  const teamSeasons = [];
  for (const s of ds.seasons) {
    for (const [f, t] of Object.entries(s.teams)) {
      const owner = ownerOf(s.y, f);
      teamSeasons.push({
        y: s.y,
        f,
        t,
        owner,
        done: !!s.done,
        games: byTeamSeason.get(`${s.y}|${f}`) ?? [],
      });
    }
  }

  // Every name each owner's teams went by: a rebrand (Poker in the Rear was
  // the Generals for 2014) is still the same team, because records follow the
  // owner. teamFilter() reads this.
  const namesByOwner = new Map();
  for (const ts of teamSeasons) {
    if (!namesByOwner.has(ts.owner.name)) namesByOwner.set(ts.owner.name, new Map());
    const names = namesByOwner.get(ts.owner.name);
    if (!names.has(ts.t.n)) names.set(ts.t.n, []);
    names.get(ts.t.n).push(ts.y);
  }

  const prepared = { ix, latestYear, latestHoldings, gameRows, teamSeasons, namesByOwner };
  cache.set(ds, prepared);
  return prepared;
}

function seasonRows(p, throughGames, pools) {
  return p.teamSeasons.map(({ y, f, t, owner, done, games }) => {
    const regular = games.filter((g) => g.kind === 'regular');
    const counted = throughGames ? regular.slice(0, throughGames) : regular;
    let w = 0, l = 0, ties = 0, pf = 0, pa = 0;
    let high = null, low = null;
    for (const g of counted) {
      if (g.tie) ties++;
      else if (g.won) w++;
      else l++;
      pf += g.s;
      pa += g.os;
      high = high === null ? g.s : Math.max(high, g.s);
      low = low === null ? g.s : Math.min(low, g.s);
    }
    const post = games.filter((g) => g.kind === 'playoffs');
    const n = counted.length;
    // An in-progress season has no finish yet: the ledger's 'M' is a
    // placeholder, not "missed the playoffs".
    const code = done ? t.r : null;
    return {
      year: y,
      team: t.n,
      owner: owner.name,
      division: t.d ?? '',
      conference: (pools && t.d != null && pools[y]?.[t.d]) || '',
      games: n,
      w,
      l,
      t: ties,
      winPct: n ? r2((w + ties / 2) / n) : 0,
      pf: r2(pf),
      pa: r2(pa),
      pointDiff: r2(pf - pa),
      avgPf: n ? r2(pf / n) : 0,
      highGame: high,
      lowGame: low,
      finalW: t.w,
      finalL: t.l,
      finalT: t.t,
      finalPf: t.pf,
      rank: t.rk,
      finish: code ? FINISH[code] ?? '' : '',
      madePlayoffs: code ? MADE.has(code) : false,
      champion: code === 'C',
      wonDivision: !!t.wd,
      playoffW: post.filter((g) => g.won).length,
      playoffL: post.filter((g) => g.lost).length,
      complete: done,
      _franchiseId: f,
      _ownerSlug: owner.ownerSlug,
    };
  });
}

function ownerRows(p, years) {
  const by = new Map();
  for (const ts of p.teamSeasons) {
    if (!inYears(ts.y, years)) continue;
    const key = ts.owner.key;
    if (!by.has(key)) {
      by.set(key, {
        owner: ts.owner.name,
        team: ts.t.n,
        seasons: 0, w: 0, l: 0, t: 0, pf: 0,
        titles: 0, finals: 0, playoffApps: 0, playoffW: 0, playoffL: 0, divisionTitles: 0,
        firstYear: ts.y, lastYear: ts.y,
        active: p.latestHoldings.has(key),
        _franchiseId: ts.f,
        _ownerSlug: ts.owner.ownerSlug,
      });
    }
    const o = by.get(key);
    const code = ts.done ? ts.t.r : null;
    o.seasons++;
    o.w += ts.t.w;
    o.l += ts.t.l;
    o.t += ts.t.t;
    o.pf = r2(o.pf + ts.t.pf);
    if (code === 'C') o.titles++;
    if (code === 'C' || code === 'R') o.finals++;
    if (code && MADE.has(code)) o.playoffApps++;
    if (ts.t.wd && ts.done) o.divisionTitles++;
    for (const g of ts.games) {
      if (g.kind !== 'playoffs') continue;
      if (g.won) o.playoffW++;
      else if (g.lost) o.playoffL++;
    }
    if (ts.y >= o.lastYear) {
      o.lastYear = ts.y;
      o.team = ts.t.n;
      o._franchiseId = ts.f;
    }
    o.firstYear = Math.min(o.firstYear, ts.y);
  }
  return [...by.values()].map((o) => {
    const n = o.w + o.l + o.t;
    return { ...o, winPct: n ? r2((o.w + o.t / 2) / n) : 0 };
  });
}

const inYears = (y, years) => !years || ((years.from == null || y >= years.from) && (years.to == null || y <= years.to));

/** Throws a QueryError the model can read and correct. */
export class QueryError extends Error {}

/** Validate and normalize a model-written query. */
export function normalizeQuery(q) {
  if (!q || typeof q !== 'object') throw new QueryError('query must be an object');
  const unit = q.unit;
  if (!UNITS.includes(unit)) throw new QueryError(`unit must be one of ${UNITS.join(', ')}`);
  const fields = FIELDS[unit];
  const check = (field, where) => {
    if (!fields[field]) throw new QueryError(`${where}: "${field}" is not a field of ${unit}. Fields: ${Object.keys(fields).join(', ')}`);
  };
  const where = (Array.isArray(q.where) ? q.where : []).map((c) => {
    check(c?.field, 'where');
    if (!OPS[c.op]) throw new QueryError(`where: op must be one of ${Object.keys(OPS).join(', ')}`);
    const type = fields[c.field].type;
    let value = c.value;
    if (type === 'number' && c.op !== 'in') {
      value = Number(value);
      if (!Number.isFinite(value)) throw new QueryError(`where: ${c.field} needs a number`);
    }
    if (type === 'boolean') value = value === true || value === 'true';
    return { field: c.field, op: c.op, value };
  });
  const groupBy = [...new Set(Array.isArray(q.groupBy) ? q.groupBy : [])];
  for (const f of groupBy) check(f, 'groupBy');
  const summarize = (Array.isArray(q.summarize) ? q.summarize : []).filter((f) => {
    check(f, 'summarize');
    return fields[f].type === 'number';
  });
  // A grouped row carries its keys, its count and each summarize total.
  const groupField = (f, where) => {
    if (f === 'count' || groupBy.includes(f) || summarize.includes(f)) return;
    throw new QueryError(`${where}: a grouped query can use count, its groupBy fields (${groupBy.join(', ')}) or its summarize fields${summarize.length ? ` (${summarize.join(', ')})` : ''}`);
  };
  const sort = (Array.isArray(q.sort) ? q.sort : []).map((s) => {
    if (groupBy.length) groupField(s?.field, 'sort');
    else if (s?.field === 'count') throw new QueryError('sort: count needs groupBy');
    else check(s?.field, 'sort');
    return { field: s.field, dir: s.dir === 'asc' ? 'asc' : 'desc' };
  });
  if (groupBy.length && !sort.length) sort.push({ field: 'count', dir: 'desc' });
  if (Array.isArray(q.having) && q.having.length && !groupBy.length) throw new QueryError('having needs groupBy');
  const having = (Array.isArray(q.having) ? q.having : []).map((c) => {
    groupField(c?.field, 'having');
    if (!['eq', 'ne', 'gt', 'gte', 'lt', 'lte'].includes(c.op)) throw new QueryError('having: op must be eq, ne, gt, gte, lt or lte');
    const value = Number(c.value);
    if (!Number.isFinite(value)) throw new QueryError(`having: ${c.field} needs a number`);
    return { field: c.field, op: c.op, value };
  });
  for (const c of q.columns ?? []) check(c, 'columns');
  const columns = groupBy.length
    ? [...groupBy, 'count', ...summarize]
    : (Array.isArray(q.columns) && q.columns.length ? q.columns : DEFAULT_COLUMNS[unit]).filter((c) => fields[c]);
  const throughGames = unit === 'seasons' && Number.isInteger(q.throughGames) && q.throughGames > 0 ? q.throughGames : null;
  const years = q.years && typeof q.years === 'object'
    ? { from: Number.isFinite(q.years.from) ? q.years.from : null, to: Number.isFinite(q.years.to) ? q.years.to : null }
    : null;
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number.isInteger(q.limit) ? q.limit : 10));
  let chart = null;
  if (q.chart != null && q.chart !== '' && !groupBy.length) {
    check(q.chart, 'chart');
    if (fields[q.chart].type !== 'number') throw new QueryError(`chart: ${q.chart} is not a number`);
    chart = q.chart;
  }
  const competition = COMPETITION_UNITS.includes(unit) && COMPETITION_SCOPES.includes(q.competition) && q.competition !== 'all' ? q.competition : null;
  return { unit, throughGames, competition, years, where, groupBy, having, sort, limit, columns, summarize, chart };
}

/**
 * Run one query. Returns the table the answer shows: column headers, the
 * first `limit` rows, how many rows matched in all, and a plain-words
 * description of exactly what was counted (the receipt under every answer).
 */
/**
 * @typedef {{ cells: Array<string | number | boolean | null>, franchiseId: string | null, ownerSlug: string | null, year: number | null }} AnswerRow
 * @typedef {{ min: number, max: number, avg: number, sum: number }} FieldSummary
 * @typedef {{ field: string, label: string, asc: boolean, orderedBy?: string, rows: Array<any>, population: Array<Array<number|string|null>> }} ChartBoard
 * @typedef {{ query: any, description: string, total: number, columns: Array<{ key: string, label: string }>, rows: AnswerRow[], summary: Record<string, FieldSummary | null>, chart: ChartBoard | null }} QueryResult
 * @param {any} ds league-history.json
 * @param {any} rawQuery
 * @param {{ players?: any, moves?: any, keepers?: any, pickTrades?: any, salaries?: any, competitions?: any, league?: string, pools?: any }} [extra] league-history-players.json (player units), league-history-moves.json (trades, pickups, drafts, auctions; with the players, the stint units), keeper-history.json and pick-trades.json where the league has them (ask-stints.mjs), and the all-play competition's sources (ask-competitions.mjs)
 * @returns {QueryResult}
 */
export function runQuery(ds, rawQuery, extra = {}) {
  const q = normalizeQuery(rawQuery);
  const p = prepare(ds);
  const isPlayer = PLAYER_UNITS.includes(q.unit);
  const isMove = MOVE_UNITS.includes(q.unit);
  const isStint = STINT_UNITS.includes(q.unit);
  const isBuild = TITLE_BUILD_UNITS.includes(q.unit);
  const isCareer = CAREER_UNITS.includes(q.unit);
  const isCompetition = COMPETITION_UNITS.includes(q.unit);
  if (isCompetition && !extra.competitions) throw new QueryError('This league has no all-play side competition on record.');
  if (isPlayer && !extra.players) throw new QueryError('Player stats are not available for this league.');
  if (isMove && !extra.moves) throw new QueryError('Trades, drafts and pickups are not available for this league.');
  if ((isStint || isBuild || isCareer) && !(extra.moves && extra.players)) throw new QueryError('Player stints and pick histories are not available for this league.');
  const pp = (isPlayer || isMove || isStint || isBuild || isCareer) && extra.players ? preparePlayers(p, extra.players) : null;
  const pm = isMove ? prepareMoves(p, pp, extra.moves, extra.league ?? ds.league ?? null) : null;
  const ps = isStint ? prepareStints(p, pp, extra.moves, { keepers: extra.keepers, pickTrades: extra.pickTrades }) : null;
  const pb = isBuild ? prepareTitleBuilds(p, pp, extra.moves, { keepers: extra.keepers, pickTrades: extra.pickTrades }) : null;
  const pk = isCareer || isStint ? prepareCareers(p, pp, extra.moves, { keepers: extra.keepers, pickTrades: extra.pickTrades, salaries: extra.salaries ?? null }) : null;
  const pc = isCompetition ? competitionsOf(ds, extra.competitions) : null;
  let rows =
    RIVALRY_GAME_UNITS.includes(q.unit)
      ? rivalryGameRows(p, { players: extra.players ?? null, pools: extra.pools ?? null })
      : q.unit === 'competitionOwners'
      ? competitionOwnerRows(pc, p.latestHoldings, q.competition, (y) => inYears(y, q.years))
      : isCompetition
        ? pc[q.unit].filter((r) => inCompetition(r, q.competition))
        : q.unit === 'seasons'
      ? seasonRows(p, q.throughGames, extra.pools || null)
      : q.unit === 'owners'
        ? ownerRows(p, q.years)
        : q.unit === 'games'
          ? p.gameRows
          : isMove
            ? pm[q.unit]
            : isStint
              ? ps[q.unit]
              : isBuild
                ? pb[q.unit]
              : isCareer
                ? pk[q.unit]
                : pp[q.unit];
  // A stint spans seasons: a years window keeps every stint that overlaps it.
  if (q.unit === 'stints' || q.unit === 'careers') rows = rows.filter((r) => inYears(r.year, { from: null, to: q.years?.to ?? null }) && inYears(r.lastYear, { from: q.years?.from ?? null, to: null }));
  else if (q.unit !== 'owners' && q.unit !== 'playerCareers' && q.unit !== 'competitionOwners') rows = rows.filter((r) => inYears(r.year, q.years));
  const filtersOn = (f) => q.where.some((c) => c.field === f);
  // Consolation games count nowhere unless asked for by name (records.mjs).
  if (q.unit === 'games' && !filtersOn('kind')) rows = rows.filter((r) => r.kind !== 'consolation');
  // A player-week counts like the team's week: no consolation, no dead weeks,
  // and only what he scored in the lineup, unless the question says otherwise.
  if (q.unit === 'playerWeeks' && !filtersOn('kind')) rows = rows.filter((r) => r.kind === 'regular' || r.kind === 'playoffs');
  if (q.unit === 'playerWeeks' && !filtersOn('started')) rows = rows.filter((r) => r.started);
  // A cut window ("first 10 games") only makes sense for a team that played
  // that many; a team 6 games into this season has not "started 9-1" or not.
  if (q.unit === 'seasons' && q.throughGames) rows = rows.filter((r) => r.games >= q.throughGames);
  for (const c of q.where) rows = rows.filter(teamFilter(p, q.unit, c) ?? ((r) => OPS[c.op](r[c.field], c.value)));
  /** @type {Record<string, FieldSummary | null>} */
  const summary = {};
  for (const f of q.summarize) {
    const vals = rows.map((r) => r[f]).filter((v) => Number.isFinite(v));
    summary[f] = vals.length
      ? { min: Math.min(...vals), max: Math.max(...vals), avg: r2(vals.reduce((a, b) => a + b, 0) / vals.length), sum: r2(vals.reduce((a, b) => a + b, 0)) }
      : null;
  }
  const matched = rows.length;
  if (q.groupBy.length) rows = groupRows(rows, q).filter((g) => q.having.every((c) => OPS[c.op](g[c.field], c.value)));
  if (q.sort.length) {
    rows = rows.slice().sort((a, b) => {
      for (const s of q.sort) {
        const d = cmp(a[s.field], b[s.field]);
        if (d) return s.dir === 'asc' ? d : -d;
      }
      return 0;
    });
  }
  const shown = rows.slice(0, q.limit);
  return {
    query: q,
    description: describeQuery(q),
    total: rows.length,
    ...(q.groupBy.length ? { matched } : {}),
    columns: q.columns.map((c) => ({ key: c, label: columnLabel(q, c) })),
    rows: shown.map((r) => ({
      cells: q.columns.map((c) => r[c] ?? null),
      franchiseId: r._franchiseId ?? null,
      ownerSlug: r._ownerSlug ?? null,
      year: r.year ?? null,
    })),
    summary,
    // The title-build units draw their own stacked chart (ask-title-builds.mjs); one player's path (careers, stints, pickupImpact) draws as his career timeline.
    chart: isBuild && !q.groupBy.length
      ? titleBuildChart(q.unit, rows, pb[q.unit])
      : (pk && !q.groupBy.length && q.unit !== 'titleRosters' && q.unit !== 'pickChains' ? careerTimeline(rows, pk) : null) ?? (q.chart ? chartBoard(q, rows) : null),
  };
}

/** What one counted row is, per unit, for a grouped count's column header. */
const COUNT_LABEL = {
  seasons: 'Seasons',
  games: 'Games',
  owners: 'Owners',
  trades: 'Trades',
  pickups: 'Pickups',
  draftPicks: 'Picks',
  auctions: 'Auction wins',
  stints: 'Stints',
  titleRosters: 'Players',
  pickChains: 'Picks',
  rivalryGames: 'Games',
  ...TITLE_BUILD_COUNT_LABEL,
  ...CAREER_COUNT_LABEL,
};

function columnLabel(q, c) {
  if (q.groupBy.length && c === 'count') return COUNT_LABEL[q.unit] ?? 'Count';
  if (q.groupBy.length && q.summarize.includes(c) && !q.groupBy.includes(c)) return `Total ${FIELDS[q.unit][c].label}`;
  return FIELDS[q.unit][c].label;
}

/**
 * One row per distinct value of q.groupBy: its keys, `count` (distinct
 * `_event`s, so each trade or game counts once though it has a row per side)
 * and each summarize field's total. A link (team, owner, season) survives only
 * when every row in the group agrees on it.
 */
function groupRows(rows, q) {
  const groups = new Map();
  for (const r of rows) {
    const key = JSON.stringify(q.groupBy.map((f) => norm(r[f] ?? null)));
    let g = groups.get(key);
    if (!g) {
      g = { row: {}, events: new Set(), n: 0, sums: {}, links: { _franchiseId: r._franchiseId, _ownerSlug: r._ownerSlug, year: r.year } };
      for (const f of q.groupBy) g.row[f] = r[f] ?? null;
      for (const f of q.summarize) g.sums[f] = 0;
      groups.set(key, g);
    }
    g.n++;
    g.events.add(r._event ?? g.n);
    for (const f of q.summarize) if (Number.isFinite(r[f])) g.sums[f] += r[f];
    for (const k of Object.keys(g.links)) if (g.links[k] !== (r[k] ?? undefined)) g.links[k] = undefined;
  }
  return [...groups.values()].map((g) => {
    const out = { ...g.row, count: g.events.size };
    for (const f of q.summarize) if (!q.groupBy.includes(f)) out[f] = r2(g.sums[f]);
    if (g.links._franchiseId) out._franchiseId = g.links._franchiseId;
    if (g.links._ownerSlug) out._ownerSlug = g.links._ownerSlug;
    if (out.year === undefined && g.links.year != null) out.year = g.links.year;
    return out;
  });
}

/**
 * A team-name field and the owner field that says whose team it was, per unit.
 * Filtering on a team name matches that owner's team under EVERY name it used,
 * so "Poker in the Rear" also finds its 2014 season as the Generals.
 */
const TEAM_OWNER_FIELD = { team: 'owner', opponent: 'opponentOwner', partner: 'partnerOwner', ...STINT_TEAM_OWNER_FIELDS };
const NAME_OPS = new Set(['eq', 'ne', 'in', 'contains']);

function teamFilter(p, unit, c) {
  const ownerField = TEAM_OWNER_FIELD[c.field];
  if (!ownerField || !NAME_OPS.has(c.op) || !FIELDS[unit][ownerField]) return null;
  const positive = c.op === 'ne' ? 'eq' : c.op;
  const owners = new Set();
  for (const [owner, names] of p.namesByOwner) {
    if ([...names.keys()].some((n) => OPS[positive](n, c.value))) owners.add(owner);
  }
  const hit = (r) => OPS[positive](r[c.field], c.value) || owners.has(r[ownerField]);
  return c.op === 'ne' ? (r) => !hit(r) : hit;
}

/**
 * Owners whose teams went by more than one name, for the model's prompt:
 * "Garrett Fronk: Poker in the Rear (2012-2013, 2015), Generals (2014)".
 * @returns {string[]}
 */
export function teamRenames(ds) {
  const p = prepare(ds);
  const out = [];
  for (const [owner, names] of p.namesByOwner) {
    if (names.size < 2) continue;
    const list = [...names].sort((a, b) => a[1][0] - b[1][0]).map(([n, ys]) => `${n} (${yearSpans(ys)})`);
    out.push(`${owner}: ${list.join(', ')}`);
  }
  return out;
}

function yearSpans(years) {
  const ys = [...new Set(years)].sort((a, b) => a - b);
  const spans = [];
  for (const y of ys) {
    const last = spans.at(-1);
    if (last && y === last[1] + 1) last[1] = y;
    else spans.push([y, y]);
  }
  return spans.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}

const CHART_TOP = 10;
const CHART_POPULATION = 1500;

/**
 * The matching rows as a Record Book board (records.mjs), so record-charts.mjs
 * draws an answer exactly the way it draws a record: `rows` is the top ten by
 * the charted field (ranked, ties sharing a rank), `population` every matching
 * row as `[value, year, week, name, null]`. A big population (every player
 * week) is thinned to CHART_POPULATION, always keeping the top ten and every
 * row that set a new best on its way to the record, so the progression line
 * stays exact.
 * @returns {{ field: string, label: string, asc: boolean, orderedBy?: string, rows: Array<any>, population: Array<Array<number|string|null>> } | null}
 */
function chartBoard(q, rows) {
  const field = q.chart;
  // The chart must show the games the answer is about. When the query ranks
  // by something else (importance, then closest margin; the closest title
  // games charted by margin), re-ranking by the charted field drew the
  // OPPOSITE list: "most interesting game" answered with a 0.92-point title
  // game under a chart of the ten biggest blowouts. So only a query sorted by
  // the charted field first is a record board; any other keeps the query's
  // own order, the rows the answer cites, and draws no record progression.
  const ordered = q.sort.length > 0 && q.sort[0].field !== field;
  const own = q.sort.find((s) => s.field === field);
  const asc = own ? own.dir === 'asc' : false;
  const valued = rows.filter((r) => Number.isFinite(r[field]));
  if (valued.length < 2) return null;
  // `rows` arrive in the query's sorted order (runQuery sorts before charting).
  const ranked = ordered ? valued : valued.slice().sort((a, b) => (asc ? a[field] - b[field] : b[field] - a[field]));
  const integers = valued.every((r) => Number.isInteger(r[field]));
  const display = (v) =>
    field === 'winPct'
      ? v.toFixed(3).replace(/^0(?=\.)/, '')
      : v.toLocaleString('en-US', { minimumFractionDigits: integers ? 0 : 2, maximumFractionDigits: integers ? 0 : 2 });
  const nameOf = (r) => r.player ?? r.team ?? r.owner ?? '';
  const ownerOf = (r) => (r.player ? r.team ?? r.lastTeam ?? null : r.team && r.owner ? r.owner : null);
  const contextOf = (r) => [r.year, r.week != null ? `Week ${r.week}` : null].filter((x) => x != null).join(' ');

  const top = [];
  ranked.slice(0, CHART_TOP).forEach((r, i) => {
    const prev = top[i - 1];
    top.push({
      value: r[field],
      display: display(r[field]),
      name: nameOf(r),
      owner: ownerOf(r),
      context: contextOf(r),
      year: r.year ?? null,
      rank: !ordered && prev && prev.value === r[field] ? prev.rank : i + 1,
      franchiseId: r._franchiseId ?? null,
      entity: { key: null },
    });
  });

  let keep = valued;
  if (valued.length > CHART_POPULATION) {
    const must = new Set(ranked.slice(0, CHART_TOP));
    const better = (a, b) => (asc ? a < b : a > b);
    let best = null;
    const chrono = valued.slice().sort((a, b) => (a.year ?? 0) - (b.year ?? 0) || (a.week ?? 0) - (b.week ?? 0));
    for (const r of chrono) {
      if (best === null || better(r[field], best)) {
        best = r[field];
        must.add(r);
      }
    }
    const stride = valued.length / Math.max(1, CHART_POPULATION - must.size);
    keep = [...must];
    for (let i = 0; i < valued.length; i += stride) {
      const r = valued[Math.floor(i)];
      if (!must.has(r)) keep.push(r);
    }
  }
  return {
    field,
    label: FIELDS[q.unit][field].label,
    asc,
    // Set when the board keeps the query's order: what it is ranked by.
    ...(ordered ? { orderedBy: FIELDS[q.unit][q.sort[0].field]?.label ?? q.sort[0].field } : {}),
    rows: top,
    population: keep.map((r) => [r[field], r.year ?? null, r.week ?? null, nameOf(r), null]),
  };
}

const cmp = (a, b) => {
  if (a == null && b == null) return 0;
  if (a == null) return -1;
  if (b == null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b));
};

/** The competition units' rows, once per (dataset, sources) pair. */
const competitionCache = new WeakMap();
function competitionsOf(ds, data) {
  let byDs = competitionCache.get(data);
  if (!byDs) competitionCache.set(data, (byDs = new WeakMap()));
  if (!byDs.has(ds)) byDs.set(ds, prepareCompetitions(prepare(ds), data, dataAsOf(ds)));
  return byDs.get(ds);
}

/**
 * The competition's history for the model's prompt (ask-competitions.mjs
 * describeCompetitions), or '' for a league without one.
 */
export function competitionStory(ds, data) {
  return data ? describeCompetitionsOf(competitionsOf(ds, data), data.competitionSettings) : '';
}

const UNIT_WORDS = {
  ...COMPETITION_UNIT_WORDS,
  ...RIVALRY_GAME_UNIT_WORDS,
  seasons: 'team-seasons',
  games: 'team-games',
  owners: 'owners',
  playerWeeks: 'player-weeks',
  playerSeasons: 'player-seasons (regular season, by team)',
  playerCareers: 'player careers (regular season and playoffs, as a starter)',
  trades: 'trades (one row per side)',
  pickups: 'waiver and free-agent pickups',
  draftPicks: 'draft picks',
  auctions: 'auction wins',
  stints: 'player stints (one player on one team, continuously)',
  titleRosters: "champions' rosters (every player who started for the title team that season)",
  pickChains: 'traded draft picks, followed through every trade',
  ...TITLE_BUILD_UNIT_WORDS,
  ...CAREER_UNIT_WORDS,
};

/** "Team-seasons, first 10 regular-season games, where W = 9 and L = 1, sorted by PF (lowest first)". */
export function describeQuery(q) {
  const parts = [UNIT_WORDS[q.unit][0].toUpperCase() + UNIT_WORDS[q.unit].slice(1)];
  if (q.throughGames) parts.push(`first ${q.throughGames} regular-season games`);
  if (q.competition) parts.push(q.competition === 'tiers' ? 'Premier League and D-League' : q.competition);
  else if (q.unit === 'seasons') parts.push('regular season');
  if (q.years) {
    const { from, to } = q.years;
    parts.push(from && to ? (from === to ? `${from}` : `${from} to ${to}`) : from ? `${from} on` : to ? `through ${to}` : '');
  }
  const fields = FIELDS[q.unit];
  if (q.where.length) {
    parts.push(
      'where ' +
        q.where
          .map((c) => `${fields[c.field].label} ${OP_WORDS[c.op]} ${Array.isArray(c.value) ? c.value.join(' or ') : c.value}${TEAM_OWNER_FIELD[c.field] && NAME_OPS.has(c.op) && fields[TEAM_OWNER_FIELD[c.field]] ? ' (under any name)' : ''}`)
          .join(' and '),
    );
  }
  if (q.groupBy?.length) {
    const once = q.unit === 'trades' ? ', each trade counted once' : q.unit === 'games' ? ', each game counted once' : '';
    parts.push(`grouped by ${q.groupBy.map((f) => fields[f].label).join(' and ')}${once}`);
    if (q.having?.length) parts.push('keeping groups where ' + q.having.map((c) => `${columnLabel(q, c.field)} ${OP_WORDS[c.op]} ${c.value}`).join(' and '));
  }
  const filtersOn = (f) => q.where.some((c) => c.field === f);
  if (RIVALRY_GAME_UNITS.includes(q.unit)) parts.push('regular season and playoffs (consolation games excluded)');
  if ((q.unit === 'games' || q.unit === 'playerWeeks') && !filtersOn('kind')) parts.push('regular season and playoffs (consolation games excluded)');
  if (q.unit === 'playerWeeks' && !filtersOn('started')) parts.push('starters only');
  if (q.sort.length) {
    parts.push(
      'sorted by ' + q.sort.map((s) => `${q.groupBy?.length ? columnLabel(q, s.field) : fields[s.field].label} (${s.dir === 'asc' ? 'lowest' : 'highest'} first)`).join(', then '),
    );
  }
  return parts.filter(Boolean).join(', ');
}

/**
 * How far the record goes: the last week with a final score in the latest
 * season, and whether that season is still being played. Every answer carries
 * it, because "has anyone started 9-1?" asked mid-season depends on whether
 * this week's games are in yet (Brandon, 2026-10-26). Games enter the record
 * once MFL has them final; a week still being played is not counted.
 * @returns {{ year: number | null, week: number | null, inProgress: boolean }}
 */
export function dataAsOf(ds) {
  const latest = ds.seasons.at(-1);
  if (!latest) return { year: null, week: null, inProgress: false };
  let week = null;
  for (const g of ds.games) if (g[0] === latest.y && (week === null || g[1] > week)) week = g[1];
  return { year: latest.y, week, inProgress: !latest.done };
}

/** "Counted through 2026 Week 6 (the season is still being played)". */
export function describeAsOf(asOf) {
  if (!asOf?.year || !asOf.inProgress) return '';
  return asOf.week
    ? `Counted through ${asOf.year} Week ${asOf.week}; games still being played are not in yet`
    : `The ${asOf.year} season has no final games yet`;
}

/**
 * The league's conferences for the model's prompt, from the seeding pools
 * (seeding-pools.ts): their names, the short form owners use ("AL", "NL"),
 * and which divisions sat in each. '' for a league without conferences.
 * @param {Record<number, Record<string, string>> | false | null | undefined} pools
 */
export function describeConferences(pools) {
  if (!pools) return '';
  /** @type {Map<string, Set<string>>} */
  const byName = new Map();
  for (const map of Object.values(pools)) {
    for (const [division, conference] of Object.entries(map ?? {})) {
      if (!byName.has(conference)) byName.set(conference, new Set());
      byName.get(conference).add(division);
    }
  }
  if (byName.size < 2) return '';
  const short = (name) => name.split(/\s+/).filter(Boolean).map((w) => w[0].toUpperCase()).join('');
  const list = [...byName].map(([name, divs]) => `${name} ("${short(name)}"; divisions ${[...divs].join(', ')})`).join('; ');
  return `- This league has conferences: ${list}. A conference named or abbreviated in a question ("${short([...byName.keys()][1])} team", "best in the ${[...byName.keys()][0]}") means that conference, never a division: filter seasons on conference (the conference the team's division belonged to that season), and group by team or owner for the best over a span. Conferences are not divisions; never say the league has no such conference.`;
}
