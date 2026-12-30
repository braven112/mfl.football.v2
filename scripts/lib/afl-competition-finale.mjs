/**
 * The AFL's Week 18 finale: the last Pecking Order slot of the season recaps
 * the Premier League / D-League instead of ranking teams (Brandon, 2026-12-29).
 * Top four Premier League money winners, the D-League champion, who goes up,
 * who goes down, then a deep dive on the last-place D-League team, whose name
 * gets changed.
 *
 * AFL-only by design ("a league's own competition stays its own"): a league
 * opts in with registry `seasonFinale`, and another league's finale is its own
 * module. The rules are the constitution's, read through
 * computeCompetitionMovement; the dollars are the registry's payout table.
 *
 * The snapshot carries each team's name and art as they were, because the last
 * section is about a name that is about to change.
 *
 * Pure: scripts/generate-pecking-order.mjs loads the files and calls the model.
 */
import { articlePrompt } from '../article-utils/article-prompts.mjs';
import { buildCachedSystem } from '../article-utils/ai-client.mjs';
import { playerLabel } from './pecking-order-stories.mjs';
import { DLEAGUE, PREMIER, byAllPlay, computeAllPlayThroughCutoff, computeCompetitionMovement } from './afl-competition-standings.mjs';
import { buildAttributor } from '../../src/utils/owner-tenures.mjs';
import { ordinal } from '../../src/utils/ordinal.mjs';

export const FINALE_SECTIONS = ['money', 'dleague', 'up', 'down', 'rename'];
const HEADLINE_MAX = 100;
const LEDE_MAX = 400;

const toArray = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const f1 = (n) => Number(n).toFixed(1);
const f2 = (n) => Number(n).toFixed(2);
const round2 = (n) => Math.round(n * 100) / 100;
export const recordText = (r) => `${r.wins}-${r.losses}${r.ties ? `-${r.ties}` : ''}`;
export const dollars = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** Prize per rank of one competition, from the registry's payout table. */
function prizesOf(payouts, competition) {
  const out = [];
  for (const p of payouts?.prizes ?? []) {
    if (p.source.kind === 'competition-rank' && p.source.competition === competition) out[p.source.rank - 1] = p.amount;
  }
  return out;
}

/**
 * Who is paid what. Prize ties split the money for the places they cover
 * (constitution § Premier/D-League Tiebreakers); points only break a tie for
 * promotion or relegation. A tie on the last paid place pays everyone in it.
 */
export function splitPrizes(ranked, records, prizes) {
  const paid = [];
  for (let i = 0; i < ranked.length && i < prizes.length; ) {
    let end = i + 1;
    while (end < ranked.length && records.get(ranked[end])?.pct === records.get(ranked[i])?.pct) end++;
    const pool = prizes.slice(i, end).reduce((sum, amount) => sum + (amount ?? 0), 0);
    for (const id of ranked.slice(i, end)) {
      paid.push({ franchiseId: id, rank: i + 1, tied: end - i > 1, prize: round2(pool / (end - i)) });
    }
    i = end;
  }
  return paid;
}

/** Each team's weeks: score, place among every score that week, and all-play wins. */
function weeksOf(weeklyResults, throughWeek) {
  const byTeam = new Map();
  for (const w of toArray(weeklyResults?.weeks)) {
    const week = Number(w.week);
    const scores = Object.entries(w.scores ?? {}).map(([id, s]) => [id, Number(s)]).filter(([, s]) => Number.isFinite(s));
    if (!scores.length || week > throughWeek) continue;
    for (const [id, score] of scores) {
      if (!byTeam.has(id)) byTeam.set(id, []);
      byTeam.get(id).push({
        week,
        score,
        rank: 1 + scores.filter(([, s]) => s > score).length,
        of: scores.length,
        wins: scores.filter(([, s]) => s < score).length,
      });
    }
  }
  for (const weeks of byTeam.values()) weeks.sort((a, b) => a.week - b.week);
  return byTeam;
}

/** Place within `ids` after each week, by the cumulative all-play table. */
function placesByWeek(ids, weeklyResults, weekNumbers) {
  const places = new Map(ids.map((id) => [id, []]));
  for (const week of weekNumbers) {
    const table = computeAllPlayThroughCutoff(weeklyResults, week);
    [...ids].sort(byAllPlay(table)).forEach((id, i) => places.get(id).push({ week, place: i + 1 }));
  }
  return places;
}

/** The week a team took `place` for good, or null when it is not there now. */
function sinceWeek(places, place) {
  let since = null;
  for (const p of places) since = p.place === place ? since ?? p.week : null;
  return since;
}

/** Points left on the bench, from MFL's own best-lineup figure. */
function benchOf(rawWeekly, throughWeek) {
  const byTeam = new Map();
  for (const w of toArray(rawWeekly)) {
    const week = Number(w?.weeklyResults?.week);
    if (!(week <= throughWeek)) continue;
    const seen = new Set(); // a doubleheader week lists a team twice, with one score
    for (const f of [...toArray(w.weeklyResults.matchup).flatMap((m) => toArray(m?.franchise)), ...toArray(w.weeklyResults.franchise)]) {
      const left = Number(f?.opt_pts) - Number(f?.score);
      if (!f?.id || seen.has(f.id) || !Number.isFinite(left)) continue;
      seen.add(f.id);
      const row = byTeam.get(f.id) ?? { total: 0, worst: null };
      row.total += left;
      if (!row.worst || left > row.worst.points) row.worst = { week, points: left };
      byTeam.set(f.id, row);
    }
  }
  return byTeam;
}

/** The players who scored the most in this team's lineup. */
function leadersOf(rawWeekly, franchiseId, players, throughWeek) {
  const totals = new Map();
  for (const w of toArray(rawWeekly)) {
    if (!(Number(w?.weeklyResults?.week) <= throughWeek)) continue;
    const row = [...toArray(w.weeklyResults.matchup).flatMap((m) => toArray(m?.franchise)), ...toArray(w.weeklyResults.franchise)]
      .find((f) => f?.id === franchiseId && toArray(f.player).length);
    for (const p of toArray(row?.player)) {
      if (p.status !== 'starter') continue;
      const t = totals.get(p.id) ?? { starts: 0, points: 0 };
      t.starts += 1;
      t.points += Number(p.score) || 0;
      totals.set(p.id, t);
    }
  }
  return [...totals]
    .map(([id, t]) => {
      const p = players.get(id);
      const def = p?.position === 'Def';
      return {
        // `label` is for the writer's facts; the rest feeds the page's PlayerCell.
        label: playerLabel(p),
        id,
        name: String(p?.name ?? '').split(', ').reverse().join(' '),
        position: def ? 'DEF' : p?.position,
        nflTeam: p?.team,
        ...(p?.espn_id ? { espnId: p.espn_id } : {}),
        starts: t.starts,
        points: round2(t.points),
      };
    })
    .filter((p) => p.label)
    .sort((a, b) => b.points - a.points)
    .slice(0, 3);
}

/**
 * Every name a last-place finish has put on a team, with its banner, oldest
 * first, from the team config's rebrand tags.
 * @param {any[]} configTeams
 * @param {number} year
 * @returns {Array<{ name: string, year: number, banner?: string }>}
 */
export function lastPlaceNames(configTeams, year) {
  return configTeams
    .flatMap((t) => [
      ...toArray(t.history).filter((e) => e.rebrand?.reason === 'last-place').map((e) => ({ name: e.name, year: e.yearStart, banner: e.banner })),
      ...(t.currentRebrand?.reason === 'last-place'
        ? [{ name: t.name, year: Math.max(0, ...toArray(t.history).map((e) => e.yearEnd ?? 0)) + 1, banner: t.banner }]
        : []),
    ])
    .filter((e) => e.year <= year)
    .sort((a, b) => a.year - b.year);
}

/**
 * The whole snapshot, or null when the season has no recorded makeup.
 *
 * @param {object} args
 * @param {number} args.year
 * @param {number} args.throughWeek      last week counted
 * @param {any} args.history             competition-history.json
 * @param {any} args.weeklyResults       weekly-results.json
 * @param {any[]} args.rawWeekly         weekly-results-raw.json
 * @param {any[]} args.configTeams       afl.config.json teams
 * @param {any} args.payouts             registry payouts
 * @param {Map<string, any>} args.players MFL players by id
 * @param {(id: string) => ({ wins: number, losses: number, ties: number } | null)} args.headToHead
 */
export function buildCompetitionFinale({ year, throughWeek, history, weeklyResults, rawWeekly, configTeams, payouts, players, headToHead }) {
  const season = history?.seasons?.[String(year)];
  if (!season?.membership) return null;
  const records = computeAllPlayThroughCutoff(weeklyResults, throughWeek);
  const movement = computeCompetitionMovement(season.membership, records, history.movementRules);
  const premier = movement.standings[PREMIER];
  const dleague = movement.standings[DLEAGUE];

  const byTeam = weeksOf(weeklyResults, throughWeek);
  const weekNumbers = [...new Set([...byTeam.values()].flatMap((weeks) => weeks.map((w) => w.week)))].sort((a, b) => a - b);
  const places = new Map([...placesByWeek(premier, weeklyResults, weekNumbers), ...placesByWeek(dleague, weeklyResults, weekNumbers)]);
  const { attributeSeason } = buildAttributor(configTeams);

  const lastSeason = history.seasons[String(year - 1)]?.allPlayStandings ?? {};
  const lastYearOf = (id) => {
    if (attributeSeason(id, year - 1) !== id) return null;
    for (const competition of [PREMIER, DLEAGUE]) {
      const place = toArray(lastSeason[competition]).indexOf(id) + 1;
      if (place) return { competition, place };
    }
    return null;
  };
  /** Earlier titles won by the team's current owner, wherever they played. */
  const titlesOf = (id, key) =>
    Object.entries(history.seasons)
      .filter(([y, s]) => Number(y) < year && s.champions?.[key] && attributeSeason(s.champions[key], Number(y)) === id)
      .map(([y]) => Number(y));

  /** Consecutive seasons in one competition under the current owner, oldest first, this season included. */
  const spellsOf = (id) => {
    const spells = [];
    for (const y of Object.keys(history.seasons).map(Number).filter((n) => n <= year).sort((a, b) => a - b)) {
      const competition = history.seasons[String(y)].membership?.[id];
      if (!competition || attributeSeason(id, y) !== id) continue;
      const open = spells.at(-1);
      if (open?.competition === competition && open.to === y - 1) open.to = y;
      else spells.push({ competition, from: y, to: y });
    }
    return spells;
  };

  const teamRow = (id) => {
    const r = records.get(id);
    const weeks = byTeam.get(id) ?? [];
    const high = [...weeks].sort((a, b) => b.score - a.score)[0];
    return {
      franchiseId: id,
      place: (premier.includes(id) ? premier : dleague).indexOf(id) + 1,
      allPlay: { wins: r.wins, losses: r.losses, ties: r.ties, pct: r.pct },
      points: round2(r.pf),
      best: high ? { week: high.week, score: high.score } : null,
      topWeeks: weeks.filter((w) => w.rank === 1).length,
      lastYear: lastYearOf(id),
      premierTitles: titlesOf(id, 'premier-league'),
      dleagueTitles: titlesOf(id, 'dleague-champion'),
      spells: spellsOf(id),
      since: sinceWeek(places.get(id), (premier.includes(id) ? premier : dleague).indexOf(id) + 1),
    };
  };
  const paidRow = (p) => ({ ...teamRow(p.franchiseId), ...p });

  // The commissioner's corrections (a new owner starts in the D-League) win
  // over the table, exactly as they do in next season's recorded makeup.
  const next = { ...movement.nextMembership, ...(history.seasons[String(year + 1)]?.membershipOverrides ?? {}) };
  const how = (id, automatic) =>
    next[id] !== movement.nextMembership[id] ? 'ruling' : automatic.includes(id) ? 'automatic' : 'playoff';
  const mover = (id, automatic) => ({ ...teamRow(id), how: how(id, automatic) });
  const promoted = dleague.filter((id) => next[id] === PREMIER).map((id) => mover(id, movement.autoPromoted));
  const relegated = premier.filter((id) => next[id] === DLEAGUE).map((id) => mover(id, movement.autoRelegated));
  const swing = movement.swing
    ? [...movement.swing.promoted, ...movement.swing.relegated].map((id) => ({
        franchiseId: id,
        from: season.membership[id],
        place: teamRow(id).place,
        allPlay: teamRow(id).allPlay,
        next: next[id],
      }))
    : null;

  const lastId = dleague.at(-1);
  const escaped = dleague.at(-2);
  const weeks = byTeam.get(lastId) ?? [];
  const byScore = [...weeks].sort((a, b) => b.score - a.score);
  const bench = benchOf(rawWeekly, throughWeek);
  const benchRow = bench.get(lastId);
  const lastPlaces = places.get(lastId);
  const bestPlace = Math.min(...lastPlaces.map((p) => p.place));

  const rename = {
    ...teamRow(lastId),
    weeks,
    high: byScore[0],
    low: byScore.at(-1),
    bottomWeeks: weeks.filter((w) => w.rank === w.of).length,
    topHalfWeeks: weeks.filter((w) => w.rank <= w.of / 2).length,
    bestPlace: { place: bestPlace, week: lastPlaces.filter((p) => p.place === bestPlace).at(-1).week },
    headToHead: headToHead(lastId),
    bench: benchRow
      ? {
          total: round2(benchRow.total),
          rank: 1 + [...bench.values()].filter((b) => b.total > benchRow.total).length,
          of: bench.size,
          worst: { week: benchRow.worst.week, points: round2(benchRow.worst.points) },
        }
      : null,
    leaders: leadersOf(rawWeekly, lastId, players, throughWeek),
    escaped: { franchiseId: escaped, allPlay: teamRow(escaped).allPlay, points: teamRow(escaped).points },
    pastNames: lastPlaceNames(configTeams, year),
  };

  const money = splitPrizes(premier, records, prizesOf(payouts, PREMIER)).map(paidRow);
  const dleagueChampions = splitPrizes(dleague, records, prizesOf(payouts, DLEAGUE)).map(paidRow);
  const involved = new Set([
    ...[...money, ...dleagueChampions, ...promoted, ...relegated, ...(swing ?? [])].map((r) => r.franchiseId),
    lastId,
    escaped,
  ]);
  return {
    kind: 'afl-competition',
    year,
    throughWeek,
    money,
    dleagueChampions,
    promoted,
    relegated,
    swing,
    rename,
    teams: Object.fromEntries(
      configTeams.filter((t) => involved.has(t.franchiseId)).map((t) => [t.franchiseId, { name: t.name, icon: t.icon }]),
    ),
  };
}

// ─── Fact sheet ─────────────────────────────────────────────────────

/** Every number the writer may use. */
export function finaleFacts(finale, leagueName) {
  const nameOf = (id) => finale.teams[id].name;
  const all = (r) => `${recordText(r.allPlay)} all-play, ${f1(r.points)} points`;
  const seasons = (n) => `${n} season${n === 1 ? '' : 's'}`;
  // How long ago and how long in a row are printed, never left to the writer:
  // a 2020 title once ran as "two years later" in a 2026 column.
  const titles = (years) => {
    const runs = [];
    for (const y of years) {
      if (runs.at(-1)?.at(-1) === y - 1) runs.at(-1).push(y);
      else runs.push([y]);
    }
    const inARow = runs.filter((run) => run.length > 1).map((run) => `${seasons(run.length)} in a row from ${run[0]} to ${run.at(-1)}`);
    return `${years.join(', ')} (${[...inARow, `most recent ${seasons(finale.year - years.at(-1))} ago`].join('; ')})`;
  };
  const spell = (s) => `${s.competition} ${s.from === s.to ? s.from : `${s.from} to ${s.to}`} (${seasons(s.to - s.from + 1)})`;
  const past = (r) => [
    r.lastYear ? `last season: ${ordinal(r.lastYear.place)} in the ${r.lastYear.competition}` : null,
    r.premierTitles.length ? `earlier Premier League titles: ${titles(r.premierTitles)}` : null,
    r.dleagueTitles.length ? `earlier D-League titles: ${titles(r.dleagueTitles)}` : null,
    r.spells.length ? `competition by season: ${r.spells.map(spell).join(', then ')}` : null,
    r.best ? `best week ${f2(r.best.score)} in Week ${r.best.week}` : null,
    r.topWeeks ? `top score in the league ${r.topWeeks} time${r.topWeeks === 1 ? '' : 's'}` : null,
    r.since ? `in ${ordinal(r.place)} place for good since Week ${r.since}` : null,
  ].filter(Boolean).join('; ');
  const HOW = {
    automatic: 'automatic',
    playoff: 'decided by the four-team promotion/relegation playoff',
    ruling: 'by the commissioner, a new owner starts in the D-League',
  };
  const lines = [
    `${leagueName} ${finale.year} SEASON FINALE: PREMIER LEAGUE AND D-LEAGUE, final through Week ${finale.throughWeek}`,
    'All-play: every team plays every other team every week. The two competitions run beside the regular standings and are separate from the league championship.',
    '',
    '=== money: PREMIER LEAGUE PRIZE WINNERS ===',
    ...finale.money.map((r) => `${r.tied ? 'tied for ' : ''}${ordinal(r.rank)}: ${nameOf(r.franchiseId)} wins ${dollars(r.prize)}. ${all(r)}. ${past(r)}`),
    '',
    '=== dleague: D-LEAGUE CHAMPION ===',
    ...finale.dleagueChampions.map((r) => `${nameOf(r.franchiseId)}${r.tied ? ' (tied)' : ''} wins ${dollars(r.prize)}. ${all(r)}. ${past(r)}`),
    '',
    `=== up: PROMOTED TO THE ${finale.year + 1} PREMIER LEAGUE ===`,
    ...(finale.promoted.length ? finale.promoted.map((r) => `${nameOf(r.franchiseId)}, ${ordinal(r.place)} in the D-League, ${HOW[r.how]}. ${all(r)}. ${past(r)}`) : ['Nobody.']),
    '',
    `=== down: RELEGATED TO THE ${finale.year + 1} D-LEAGUE ===`,
    ...(finale.relegated.length ? finale.relegated.map((r) => `${nameOf(r.franchiseId)}, ${ordinal(r.place)} in the Premier League, ${HOW[r.how]}. ${all(r)}. ${past(r)}`) : ['Nobody.']),
  ];
  if (finale.swing) {
    lines.push('THE FOUR-TEAM PLAYOFF (the best two all-play records of the four play in the Premier League next season; it is not a game):');
    for (const s of finale.swing) lines.push(`  ${nameOf(s.franchiseId)}, ${ordinal(s.place)} in the ${s.from}, ${recordText(s.allPlay)}: next season in the ${s.next}`);
  }
  const r = finale.rename;
  const name = nameOf(r.franchiseId);
  lines.push(
    '',
    '=== rename: LAST PLACE IN THE D-LEAGUE, THE DEEP DIVE ===',
    `${name} finished last and will have its team name changed. The new name is NOT known. Never guess it, joke one up, or say who picks it.`,
    `${all(r)}. ${past(r)}.`,
    `One place above: ${nameOf(r.escaped.franchiseId)}, ${recordText(r.escaped.allPlay)}, ${f1(r.escaped.points)} points. The gap was ${r.escaped.allPlay.wins - r.allPlay.wins} all-play wins.`,
    `Highest place in the D-League table: ${ordinal(r.bestPlace.place)}, last held after Week ${r.bestPlace.week}.`,
    `Lowest score in the whole league: ${r.bottomWeeks} weeks. Top half of the league's scores: ${r.topHalfWeeks} of ${r.weeks.length} weeks.`,
    `Best week: ${f2(r.high.score)} in Week ${r.high.week}, ${ordinal(r.high.rank)} of ${r.high.of}. Worst week: ${f2(r.low.score)} in Week ${r.low.week}, ${ordinal(r.low.rank)} of ${r.low.of}.`,
    `Week by week (place among all ${r.high.of} scores): ${r.weeks.map((w) => `W${w.week} ${ordinal(w.rank)}`).join(', ')}.`,
  );
  if (r.headToHead) lines.push(`Regular-season head-to-head record: ${recordText(r.headToHead)}.`);
  if (r.bench) lines.push(`Points left on the bench: ${f1(r.bench.total)}, ${ordinal(r.bench.rank)} most of ${r.bench.of} teams. Worst single week: ${f1(r.bench.worst.points)} in Week ${r.bench.worst.week}.`);
  if (r.leaders.length) lines.push(`Top scorers in their lineup: ${r.leaders.map((p) => `${p.label} (${f1(p.points)} points in ${p.starts} starts)`).join('; ')}.`);
  if (r.pastNames.length) lines.push(`Names earlier last-place teams had to wear, by season worn: ${r.pastNames.map((n) => `${n.year} ${n.name}`).join('; ')}.`);
  return lines.join('\n');
}

// ─── Copy ───────────────────────────────────────────────────────────

/** The column in plain words: used when the writer is unavailable, and for any section that fails its check. */
export function plainFinale(finale) {
  const nameOf = (id) => finale.teams[id].name;
  const names = (rows) => list(rows.map((r) => nameOf(r.franchiseId)));
  const champs = finale.money.filter((r) => r.rank === 1);
  const r = finale.rename;
  const name = nameOf(r.franchiseId);
  const gap = r.escaped.allPlay.wins - r.allPlay.wins;
  const rest = finale.money.filter((m) => m.rank > 1);
  return {
    headline: `${names(champs)} ${champs.length > 1 ? 'share' : 'win'} the ${finale.year} Premier League`,
    lede: `The all-play table is final. ${names(finale.promoted)} ${finale.promoted.length === 1 ? 'is' : 'are'} going up, ${names(finale.relegated)} ${finale.relegated.length === 1 ? 'is' : 'are'} going down, and ${name} will need a new name.`,
    stories: {
      money: [
        `${names(champs)} finished ${recordText(champs[0].allPlay)} in all-play and won ${dollars(champs[0].prize)}${champs.length > 1 ? ' each' : ''}.`,
        ...(rest.length ? [`${list(rest.map((m) => `${nameOf(m.franchiseId)} (${dollars(m.prize)})`))} also finished in the money.`] : []),
      ],
      dleague: finale.dleagueChampions.map((d) => `${nameOf(d.franchiseId)} won the D-League at ${recordText(d.allPlay)}, worth ${dollars(d.prize)}.`),
      up: [finale.promoted.length ? `${names(finale.promoted)} will play in the ${finale.year + 1} Premier League.` : 'Nobody moves up this year.'],
      down: [finale.relegated.length ? `${names(finale.relegated)} will start ${finale.year + 1} in the D-League.` : 'Nobody moves down this year.'],
      rename: [
        `${name} finished last in the D-League at ${recordText(r.allPlay)}, and last place costs a team its name.`,
        gap > 0
          ? `${nameOf(r.escaped.franchiseId)} stayed out of it by ${gap} all-play win${gap === 1 ? '' : 's'}.`
          : `${nameOf(r.escaped.franchiseId)} had the same number of all-play wins and stayed out of it.`,
        `The high point was ${f2(r.high.score)} in Week ${r.high.week}. The low point was ${f2(r.low.score)} in Week ${r.low.week}.`,
      ],
    },
  };
}

const numbersIn = (text) => (String(text).replace(/(\d),(\d{3})/g, '$1$2').match(/\d+(?:\.\d+)?/g) ?? []).map(Number);

/** Numbers in `text` that no fact supports; a score may be rounded the way people say it. */
export function unsupportedNumbers(text, factSheet) {
  const facts = new Set(numbersIn(factSheet).flatMap((n) => [n, Math.round(n), Math.floor(n), Number(n.toFixed(1))]));
  return numbersIn(text).filter((n) => !facts.has(n));
}

const COUNT_WORDS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const SPAN = new RegExp(`\\b(\\d{1,2}|${COUNT_WORDS.join('|')})((?:[ -][a-z]+){0,2}?)[ -](?:years|seasons)\\b(?: (ago|later|earlier|after|since|removed|before))?`, 'gi');

/**
 * Stretches of years ("two bad years later", "four seasons running") that the
 * part's own facts do not print. The number check cannot see these: the count
 * is spelled out, and a 2 is always somewhere on the sheet. Plurals only, so
 * "the 2020 season" and "four times this season" are left alone.
 */
export function unsupportedSpans(text, facts) {
  const printed = [...facts.matchAll(/(\d+) seasons?( ago)?/g)];
  const ago = new Set(printed.filter((m) => m[2]).map((m) => Number(m[1])));
  const long = new Set(printed.filter((m) => !m[2]).map((m) => Number(m[1])));
  return [...String(text).matchAll(SPAN)]
    .filter(([, count, , since]) => {
      const n = /^\d/.test(count) ? Number(count) : COUNT_WORDS.indexOf(count.toLowerCase()) + 2;
      return !(since && since.toLowerCase() !== 'before' ? ago : long).has(n);
    })
    .map((m) => m[0]);
}

/** The fact sheet's own block for one section; the whole sheet for the headline and lede. */
const factsFor = (part, factSheet) => factSheet.split(/^=== /m).find((block) => block.startsWith(`${part}:`)) ?? factSheet;

const cleanCopy = (v) => String(v ?? '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

/** Why each part of a draft cannot run: part → reasons. Empty = clean. */
export function finaleProblems(ai, finale, factSheet) {
  const problems = new Map();
  const add = (part, why) => problems.set(part, [...(problems.get(part) ?? []), why]);
  const checkText = (part, text) => {
    if (/[<>]/.test(text)) add(part, 'has HTML in it; every field is plain text');
    const bad = unsupportedNumbers(text, factSheet);
    if (bad.length) add(part, `these numbers are not in the fact sheet: ${bad.join(', ')}`);
    const spans = unsupportedSpans(text, factsFor(part, factSheet));
    if (spans.length) add(part, `these stretches of time are not in the facts: ${spans.join(', ')}`);
  };
  for (const [part, max] of [['headline', HEADLINE_MAX], ['lede', LEDE_MAX]]) {
    const text = cleanCopy(ai?.[part]);
    if (!text) add(part, 'missing');
    else if (text.length > max) add(part, `longer than ${max} characters`);
    checkText(part, text);
  }
  const mustName = {
    money: finale.money.filter((r) => r.rank === 1), // the prompt asks for the champion and one more; the page lists all four
    dleague: finale.dleagueChampions,
    up: finale.promoted,
    down: finale.relegated,
    rename: [finale.rename],
  };
  for (const part of FINALE_SECTIONS) {
    const text = toArray(ai?.stories?.[part]).map(cleanCopy).join(' ').trim();
    if (!text) {
      add(part, 'missing');
      continue;
    }
    const missing = mustName[part].map((r) => finale.teams[r.franchiseId].name).filter((n) => !text.includes(n));
    if (missing.length) add(part, `never names ${missing.join(', ')}`);
    checkText(part, text);
  }
  return problems;
}

/** The writer's draft, with the plain copy standing in for any part that failed. */
export function mergeFinaleCopy(ai, problems, finale) {
  const plain = plainFinale(finale);
  return {
    headline: problems.has('headline') ? plain.headline : cleanCopy(ai.headline),
    lede: problems.has('lede') ? plain.lede : cleanCopy(ai.lede),
    stories: Object.fromEntries(
      FINALE_SECTIONS.map((part) => [
        part,
        problems.has(part) ? plain.stories[part] : toArray(ai.stories[part]).map(cleanCopy).filter(Boolean),
      ]),
    ),
  };
}

/**
 * Write the column. `call(system, user)` is the model; a failed call or a
 * missing private prompt leaves the plain copy, never a blank page. `review`
 * is the fact check every column passes (scripts/article-utils/fact-check.mjs).
 *
 * @returns {Promise<{ headline: string, lede: string, stories: Record<string, string[]>, voiced: boolean }>}
 */
export async function writeFinale({ finale, league, persona, call, review = null }) {
  const plain = { ...plainFinale(finale), voiced: false };
  if (!call) return plain;
  const factSheet = finaleFacts(finale, league.name);
  try {
    const system = buildCachedSystem(articlePrompt('competition-finale', 'system'), { league: league.slug, persona });
    const user = `${articlePrompt('competition-finale', 'user', { FACT_SHEET: factSheet })}\n\nThis page prints plain text, so the house rule about <p> tags does not apply: no tags at all.`;
    let draft = await call(system, user);
    let problems = finaleProblems(draft, finale, factSheet);
    if (problems.size) {
      const notes = [...problems].map(([part, why]) => `- "${part}": ${why.join('; ')}`).join('\n');
      console.log(`  Rewriting the finale once:\n${notes}`);
      const again = await call(system, `${user}\n\nYour last draft had these problems. Fix them and return the whole JSON again:\n${notes}\n\nLAST DRAFT:\n${JSON.stringify(draft)}`).catch(() => null);
      const left = again ? finaleProblems(again, finale, factSheet) : null;
      if (left && left.size <= problems.size) [draft, problems] = [again, left];
    }
    if (review) {
      draft = await review(draft, factSheet, system);
      problems = finaleProblems(draft, finale, factSheet);
    }
    for (const [part, why] of problems) console.warn(`  [warn] finale "${part}" uses the plain copy: ${why.join('; ')}`);
    return { ...mergeFinaleCopy(draft, problems, finale), voiced: problems.size < FINALE_SECTIONS.length + 2 };
  } catch (err) {
    console.warn(`  [warn] The finale's writer did not run (${err.message}). Keeping the plain copy.`);
    return plain;
  }
}
