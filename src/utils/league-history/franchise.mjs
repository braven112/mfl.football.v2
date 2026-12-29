/**
 * League History franchise page — one franchise slot's whole story, computed
 * from an indexed League History dataset (records.mjs indexDataset). Pure, and
 * built only from the dataset, so any league with a dataset gets the page
 * (Brandon, 2026-10-25: the franchise pages are part of the history product).
 *
 * Which seasons are the franchise's is team-seasons.mjs: the current owner's
 * whole career, across franchise ids, or (`ownerOnly` false) every season this
 * id played, whoever held it, with `owners` listing the holdings that ran it.
 * Each season carries the `franchiseId` it was played at. Records count
 * regular season and playoff games, never consolation games, the Record
 * Book's "all games" scope.
 *
 * The head-to-head table reads rivalry.mjs, the site's one head-to-head
 * definition: in the current owner's view each row is the games against that
 * opponent's current owner, the rivalry page's own record for the pair.
 */

import { startedDataset } from './records.mjs';
import { headToHeadBySlot } from './rivalry.mjs';
import { teamSeasons } from './team-seasons.mjs';

const record = (w, l, t) => `${w}-${l}${t ? `-${t}` : ''}`;
const winPct = (w, l, t) => {
  const g = w + l + t;
  return g ? (w + t / 2) / g : 0;
};

/** The name and logo each franchise id carried in its latest season. */
function latestLooks(ds) {
  const out = new Map();
  for (const s of ds.seasons) {
    for (const [f, t] of Object.entries(s.teams)) out.set(f, { name: t.n ?? f, icon: t.i ?? null, year: s.y });
  }
  return out;
}

/** Every franchise id in the dataset, newest name first: `[{ franchiseId, name, icon, active }]`. */
export function franchiseList(dataset) {
  const ds = startedDataset(dataset);
  const looks = latestLooks(ds);
  const latest = ds.seasons.at(-1)?.y;
  return [...looks.entries()]
    .map(([franchiseId, l]) => ({ franchiseId, name: l.name, icon: l.icon, active: l.year === latest }))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}

/**
 * The franchise's history, or null when the dataset never saw this id.
 * `ownerOnly` is the current owner's seasons and games, at every id they held
 * (Brandon, 2026-10-25: both views).
 */
export function franchiseHistory(ix, franchiseId, { ownerOnly = false } = {}) {
  const { ds } = ix;
  const looks = latestLooks(ds);
  if (!looks.has(franchiseId)) return null;
  const latestYear = ds.seasons.at(-1)?.y;

  const slots = teamSeasons(ix, franchiseId, { ownerOnly });
  const seasons = [];
  for (const [y, slot] of slots) {
    const s = ix.seasonByYear.get(y);
    const t = s.teams[slot];
    seasons.push({
      y,
      franchiseId: slot,
      name: t.n ?? slot,
      icon: t.i ?? null,
      w: t.w ?? 0,
      l: t.l ?? 0,
      t: t.t ?? 0,
      pf: t.pf ?? null,
      rank: t.rk ?? null,
      division: t.d ?? null,
      // In a season still being played the finish is not known yet.
      r: s.done ? (t.r ?? null) : null,
      wonDivision: s.done && t.wd === 1,
      live: !s.done,
      entityKey: ix.entityOf(y, slot),
      teams: Object.keys(s.teams).length,
    });
  }

  const holding = seasons.at(-1)?.entityKey ?? null;
  const everyOwner = [...teamSeasons(ix, franchiseId, { ownerOnly: false }).keys()];
  const ownSeasons = teamSeasons(ix, franchiseId);
  const done = seasons.filter((s) => !s.live);
  const titles = done.filter((s) => s.r === 'C').map((s) => s.y);
  const finals = done.filter((s) => s.r === 'C' || s.r === 'R').map((s) => s.y);
  const trips = done.filter((s) => s.r && s.r !== 'M').length;
  const divisionTitles = done.filter((s) => s.wonDivision).map((s) => s.y);

  // Games: the Record Book's all-games scope (no consolation games).
  const games = ix.teamGames.filter((g) => g.kind !== 'consolation' && g.f === slots.get(g.y));
  const tally = (list) => {
    let w = 0;
    let l = 0;
    let t = 0;
    for (const g of list) {
      if (g.tie) t += 1;
      else if (g.won) w += 1;
      else l += 1;
    }
    return { w, l, t, record: record(w, l, t), pct: winPct(w, l, t) };
  };
  const regular = tally(games.filter((g) => g.kind === 'regular'));
  const playoffs = tally(games.filter((g) => g.kind === 'playoffs'));
  const pointsFor = games.reduce((n, g) => n + g.s, 0);

  // Owners who ran the slot, in order of their first season here.
  const byOwner = new Map();
  for (const s of seasons) {
    if (!byOwner.has(s.entityKey)) byOwner.set(s.entityKey, { key: s.entityKey, years: [], w: 0, l: 0, t: 0, titles: 0 });
    const o = byOwner.get(s.entityKey);
    o.years.push(s.y);
    o.w += s.w;
    o.l += s.l;
    o.t += s.t;
    if (s.r === 'C') o.titles += 1;
  }
  const owners = [...byOwner.values()].map((o) => ({
    entity: ix.entity(o.key),
    from: o.years[0],
    to: o.years.at(-1),
    seasons: o.years.length,
    record: record(o.w, o.l, o.t),
    titles: o.titles,
    current: o.years.at(-1) === latestYear,
  }));

  // Head to head. The current owner's view is rivalry.mjs's record against
  // each slot's current owner, so a row always matches the rivalry page it
  // links to; the all-owners view is every game against each franchise id.
  let vs;
  if (ownerOnly && holding) vs = headToHeadBySlot(ix, holding);
  else {
    vs = new Map();
    for (const g of games) {
      if (!vs.has(g.of)) vs.set(g.of, []);
      vs.get(g.of).push(g);
    }
  }
  const headToHead = [...vs.entries()]
    .map(([opponentId, list]) => {
      const t = tally(list);
      const look = looks.get(opponentId);
      const last = list.at(-1);
      return {
        opponentId,
        name: look?.name ?? opponentId,
        icon: look?.icon ?? null,
        active: look?.year === latestYear,
        ...t,
        games: list.length,
        playoffGames: list.filter((g) => g.kind === 'playoffs').length,
        last: { y: last.y, wk: last.wk, won: last.won, tie: last.tie, s: last.s, os: last.os },
      };
    })
    .sort((a, b) => b.games - a.games || b.pct - a.pct);

  const best = (list, value) => list.reduce((top, g) => (top && value(top) >= value(g) ? top : g), null);
  // A forfeit (0.00, no lineup set) counts as a game but is no performance.
  const scoring = games.filter((g) => g.s > 0 && g.os > 0);
  const highGame = best(scoring, (g) => g.s);
  const bigWin = best(
    scoring.filter((g) => g.won),
    (g) => g.s - g.os,
  );
  const bestSeason = best(
    done.filter((s) => s.w + s.l + s.t > 0),
    (s) => winPct(s.w, s.l, s.t) + (s.pf ?? 0) / 1e7,
  );
  // The current owner's view links to the rivalry with the opponent's owner, at
  // the id they hold today; null when that team has left the league.
  const opponentToday = (g) => {
    if (!ownerOnly) return g.of;
    const rival = ix.entityOf(g.y, g.of);
    return (
      Object.keys(ds.seasons.at(-1).teams).find(
        (f) => ix.entityOf(latestYear, f) === rival && teamSeasons(ix, f).get(g.y) === g.of,
      ) ?? null
    );
  };
  const gameLine = (g) =>
    g && {
      y: g.y,
      wk: g.wk,
      s: g.s,
      os: g.os,
      opponentId: opponentToday(g),
      // The name that year: an earlier id's opponent may be this very franchise id.
      opponent: ix.team(g.y, g.of)?.n ?? g.of,
      playoffs: g.kind === 'playoffs',
    };

  const now = looks.get(franchiseId);
  const latestSeason = seasons.at(-1);
  return {
    franchiseId,
    ownerOnly,
    /** Whether the two views differ: another owner ran the slot, or this owner's own season that year was at another id. */
    viewsDiffer: everyOwner.some((y) => ownSeasons.get(y) !== franchiseId),
    /** Whether the slot ever had another owner. */
    hadOtherOwners: everyOwner.some((y) => ix.entityOf(y, franchiseId) !== holding),
    franchiseFirstYear: everyOwner[0] ?? null,
    name: now.name,
    icon: now.icon,
    active: now.year === latestYear,
    division: latestSeason?.division ?? null,
    firstYear: seasons[0]?.y ?? null,
    lastYear: latestSeason?.y ?? null,
    owner: owners.find((o) => o.current)?.entity ?? null,
    seasons,
    titles,
    finals,
    trips,
    divisionTitles,
    regular,
    playoffs,
    games: games.length,
    pointsFor,
    pointsPerGame: games.length ? pointsFor / games.length : 0,
    owners,
    headToHead,
    highs: {
      game: gameLine(highGame),
      win: gameLine(bigWin),
      season: bestSeason && { y: bestSeason.y, record: record(bestSeason.w, bestSeason.l, bestSeason.t), pf: bestSeason.pf, r: bestSeason.r },
    },
  };
}
