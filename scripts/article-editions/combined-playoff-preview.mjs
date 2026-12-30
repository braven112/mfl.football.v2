/**
 * Saturday preview, combined-playoff edition (Archie's, Brandon 2026-12-18).
 *
 * A league with a combined-score playoff (registry `combinedPlayoff`) plays no
 * real head-to-head games after its qualifying week: MFL's schedule keeps
 * pairing teams, but those games are filler. So for those weeks the Saturday
 * preview is NOT the matchup preview. It is this edition:
 *
 *   - THE RACE: the 30 qualifiers' combined points over the playoff weeks, the
 *     money line (the last paid place), who is projected to finish in the money
 *     and who is chasing. Same math as the Playoff Standings page
 *     (src/utils/combined-playoff-core.mjs), so the article and the page agree.
 *   - SKINS (registry `skins`): this week's bar and pot, the season ledger and
 *     who is on pace to clear the bar. Every team plays Skins, not only the 30.
 *   - The map (the qualifiers' hometowns) and each contender's team card:
 *     logo, name, hometown, division and seed, with the reporter's write-up.
 *
 * After the last playoff week (Week 18 for Archie's) the edition is the Skins
 * finale with the final playoff results.
 *
 * The runner (schefter-weekly-articles.mjs) swaps this module in for
 * `matchup-preview` (`editionModule`): same slot, same article id, same chat
 * promo slot. It exports the same interface the runner reads.
 */

import path from 'node:path';
import { loadJSON, tryLoadJSON, flipName, normalizePosition, formatDefName, resolveDataDir, resolveMainRepo } from '../article-utils/data-loaders.mjs';
import { buildCachedSystem } from '../article-utils/ai-client.mjs';
import { articlePrompt } from '../article-utils/article-prompts.mjs';
import { primaryLink, featureLink, linkList } from '../article-utils/article-links.mjs';
import { loadHometowns } from '../article-utils/hometowns.mjs';
import { LEAGUES, DEFAULT_LEAGUE_SLUG, leagueUrl } from '../../src/config/leagues-data.mjs';
import { buildCombinedPlayoff } from '../../src/utils/combined-playoff-core.mjs';
import { ordinal } from '../../src/utils/ordinal.mjs';
import { skinsLedger, skinsChase } from '../../src/utils/skins.mjs';
import { weekSoFar } from '../../src/utils/matchup-preview-live.mjs';
import { selectWeekMatchups, nflWeekGames } from '../../src/utils/nfl-week-games.mjs';
import { plainText } from '../../src/utils/article-paragraphs.mjs';
import { placeLabel } from '../../src/utils/hometown-geo.mjs';
import { teamHistories, teamHistoryLine } from '../../src/utils/league-history/team-history.mjs';
import { ALIASES as NFL_CODE_ALIASES } from '../lib/nfl-logo-sources.mjs';

const nflCode = (code) => (code ? NFL_CODE_ALIASES[String(code).toUpperCase()] ?? code : code);
const money = (n) => `$${Math.round(n).toLocaleString('en-US')}`;
const pts = (n) => Number(n).toFixed(2);
/** A Skins split is paid to the cent ($2,000 / 21 = $95.24), so never round it to dollars. */
const cents = (n) => (Number.isInteger(Number(n)) ? money(n) : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/** Opening paragraphs kept on the post: the cards and the board carry the rest. */
const MAX_PARAGRAPHS = 3;
/** Contender cards written up: the projected money places plus the closest chasers. */
const CONTENDER_CARDS = 6;

export const config = {
  // The matchup preview's id: one Saturday column per week, whichever edition.
  id: (year, week) => `sf_${year}_matchup_preview_w${String(week).padStart(2, '0')}`,
  requiredData: ['weekly-results', 'projectedScores', 'players', 'league'],
  previewsUpcomingWeek: true,
  liveScoring: true,
  postType: 'article',
  // A cron column is never 'breaking' (see matchup-preview.mjs config.tier).
  tier: 'standard',
  maxTokens: 5000,
};

/**
 * Does the combined-playoff edition own this league's Saturday preview for
 * `week`? Only past the qualifying week, and only while the playoffs or the
 * Skins game are still being played.
 */
export function editionApplies(league, week) {
  const reg = LEAGUES[league];
  const playoff = reg?.combinedPlayoff;
  if (!playoff || !Number.isFinite(week)) return false;
  return week > playoff.qualifiersAfterWeek && week <= lastEditionWeek(reg);
}

/** The last week this edition runs: the playoffs' last week, or the Skins game's if later. */
function lastEditionWeek(reg) {
  return Math.max(...reg.combinedPlayoff.weeks, reg.skins?.lastWeek ?? 0);
}

export function guardSeason(week, _year, _now, { league } = {}) {
  return editionApplies(league, week);
}

// ── Scores ──────────────────────────────────────────────────────────────

/** Every finished week's points per franchise, from the committed weekly results. */
function finishedWeeks(weeklyResults) {
  return (weeklyResults?.weeks ?? [])
    .filter((w) => Object.values(w.scores ?? {}).some((p) => Number(p) > 0))
    .map((w) => ({ week: Number(w.week), scores: Object.fromEntries(Object.entries(w.scores).map(([id, p]) => [id, Number(p) || 0])) }));
}

/** Each team's average over the qualifying weeks (the page projects unplayed weeks this way). */
function seasonAverages(weeks, lastQualifyingWeek) {
  const sums = new Map();
  for (const wk of weeks) {
    if (wk.week > lastQualifyingWeek) continue;
    for (const [id, p] of Object.entries(wk.scores)) {
      if (!p) continue;
      const s = sums.get(id) ?? { total: 0, n: 0 };
      s.total += p;
      s.n += 1;
      sums.set(id, s);
    }
  }
  return Object.fromEntries([...sums].map(([id, s]) => [id, s.n ? s.total / s.n : 0]));
}

/** This week's NFL games (the same feed the matchup preview reads). */
async function loadNflWeekGames(projectRoot, year, league, week) {
  const dir = resolveDataDir(projectRoot, year, league);
  for (const file of ['nflSchedule.json', 'nflSchedule-full.json']) {
    const games = nflWeekGames(selectWeekMatchups(await tryLoadJSON(path.join(dir, file)), week));
    if (games.length) return games;
  }
  return [];
}

/**
 * The League History dataset's facts for this season's teams, or null when
 * the league has none (a column without history still runs).
 */
async function loadTeamHistory(projectRoot, league, lastWeek) {
  const file = path.join(resolveMainRepo(projectRoot), LEAGUES[league].dataPath, 'derived', 'league-history.json');
  const ds = await tryLoadJSON(file);
  return ds?.seasons?.length ? teamHistories(ds, { lastWeek }) : null;
}

// ── The fact sheet ──────────────────────────────────────────────────────

export async function buildFactSheet(data, week, year, projectRoot, opts = {}) {
  return buildRaceFactSheet(data, week, year, projectRoot, { ...opts, mode: 'preview' });
}

/**
 * The fact sheet both editions share. `mode`:
 *   - 'preview' (Saturday): `week` is the week about to finish; its early
 *     games are read live and the rest is projected.
 *   - 'wrap' (Wednesday, combined-playoff-wrap.mjs): `week` is the week just
 *     finished; every playoff week up to it is final and nothing is live.
 */
export async function buildRaceFactSheet(data, week, year, projectRoot, { league = DEFAULT_LEAGUE_SLUG, mode = 'preview' } = {}) {
  const wrap = mode === 'wrap';
  const reg = LEAGUES[league];
  const rules = reg.combinedPlayoff;
  const skinsRules = reg.skins ?? null;
  const field = await tryLoadJSON(path.join(projectRoot, 'src', 'data', 'playoff-fields', `${league}-${year}.json`));
  if (!field?.rows?.length) {
    console.log(`  [skip] No frozen playoff field for ${league} ${year} (scripts/freeze-playoff-field.mjs) — nothing to preview.`);
    return null;
  }

  // Names, logos and divisions come from the league's own team config, so a
  // name the commissioner changes in Team Branding is the name printed.
  const config = await loadJSON(path.join(projectRoot, ...reg.configPath.split('/')));
  const team = new Map((config.teams ?? []).map((t) => [t.franchiseId, t]));
  const nameOf = (id) => team.get(id)?.name ?? id;
  const divisionName = (id) => String(team.get(id)?.division ?? '').trim();

  const players = new Map();
  for (const p of [data.players?.players?.player ?? []].flat()) {
    if (!p?.id) continue;
    const pos = normalizePosition(p.position);
    players.set(p.id, { name: pos === 'Def' ? formatDefName(p.name) : flipName(p.name), position: pos, team: p.team });
  }
  const projections = new Map();
  for (const ps of [data.projectedScores?.projectedScores?.playerScore ?? []].flat()) {
    projections.set(ps.id, parseFloat(ps.score || 0));
  }

  const weeks = finishedWeeks(data['weekly-results']);
  const done = new Set(weeks.map((w) => w.week));
  const scoreIn = new Map(weeks.map((w) => [w.week, w.scores]));

  // The week being written: MFL live scoring at write time (Thursday and
  // other early games are already final by Saturday).
  const nflGames = wrap ? [] : await loadNflWeekGames(projectRoot, year, league, week);
  const now = data.now ?? Date.now();
  const soFar = !wrap && data.liveScoring ? weekSoFar(data.liveScoring, { nflGames, players, projections, now, zone: reg.officialClock?.zone }) : null;
  /** @type {Record<string, { score: number, projFinal: number | null }>} */
  const live = {};
  for (const [id, t] of soFar?.teams ?? []) live[id] = { score: t.score, projFinal: t.projFinal };

  // ── The race ──
  const playoffWeeks = rules.weeks;
  const lastPlayoffWeek = Math.max(...playoffWeeks);
  // Is the race still on after what this column covers? A wrap of the last
  // playoff week reports final results.
  const inPlayoffs = wrap ? week < lastPlayoffWeek : week <= lastPlayoffWeek;
  // Before the week's first kickoff there is nothing live to read, so the
  // week projects from the season averages like any week still to come.
  const weekState = Object.fromEntries(playoffWeeks.map((w) => [w, w < week || (wrap && w === week) ? 'final' : w === week && soFar ? 'live' : 'upcoming']));
  const scores = {};
  for (const w of playoffWeeks) {
    if (weekState[w] === 'final') {
      scores[w] = Object.fromEntries(Object.entries(scoreIn.get(w) ?? {}).map(([id, p]) => [id, { points: p }]));
    } else if (weekState[w] === 'live') {
      scores[w] = Object.fromEntries(Object.entries(live).map(([id, t]) => [id, { points: t.score, projected: t.projFinal ?? undefined }]));
    }
  }
  // A finished playoff week the committed results do not have yet would
  // silently count as zero: refuse rather than publish a wrong race.
  const missingFinal = playoffWeeks.filter((w) => (wrap ? w <= week : w < week) && !done.has(w));
  if (missingFinal.length) {
    console.log(`  [skip] Week ${missingFinal.join(', ')} final scores are not in weekly-results.json yet — the race would be wrong.`);
    return null;
  }
  const seasonAverage = seasonAverages(weeks, rules.qualifiersAfterWeek);
  const view = buildCombinedPlayoff({ field, seeding: reg.standingsSeeding, weeks: playoffWeeks, weekState, scores, seasonAverage, prizes: rules.prizes });

  // ── Skins ──
  if (wrap && skinsRules && week <= skinsRules.lastWeek && !done.has(week)) {
    console.log(`  [skip] Week ${week} final scores are not in weekly-results.json yet — the Skins result would be wrong.`);
    return null;
  }
  const ledger = skinsRules ? skinsLedger(skinsRules, weeks.filter((w) => (wrap ? w.week <= week : w.week < week))) : null;
  const chase = !wrap && ledger?.next && ledger.next.week === week ? skinsChase(ledger.next, live) : null;
  const skinsResult = wrap ? ledger?.weeks.find((w) => w.week === week) ?? null : null;

  const hometowns = await loadHometowns(league);
  const homeText = (id) => (hometowns[id] ? placeLabel(hometowns[id]) : null);

  // Each contender's own past (Brandon, 2026-12-20): with no head-to-head
  // games there is no series record to quote, so the history is the team's.
  // Records stop at the league's last real week (registry
  // `realGamesThroughWeek`): the pairings after it are filler.
  const realThrough = reg.realGamesThroughWeek ?? null;
  const history = await loadTeamHistory(projectRoot, league, realThrough);

  const playoffWeekNo = playoffWeeks.indexOf(week) + 1;
  const lines = [];
  const header = wrap
    ? inPlayoffs
      ? `WEEK ${week} PLAYOFF WRAP — ${reg.name} (${year}): week ${playoffWeekNo} of ${playoffWeeks.length} of the playoffs is final; ${lastPlayoffWeek - week} week${lastPlayoffWeek - week === 1 ? '' : 's'} left`
      : week === lastPlayoffWeek
        ? `WEEK ${week} PLAYOFFS FINAL — ${reg.name} (${year}): the playoffs are over and the prize money is decided${skinsRules && week < skinsRules.lastWeek ? `; the Skins game still has Week ${skinsRules.lastWeek} to play` : ''}`
        : `WEEK ${week} SEASON WRAP — ${reg.name} (${year}): the last week of the Skins game is final; the playoffs ended in Week ${lastPlayoffWeek}`
    : inPlayoffs
      ? `WEEK ${week} PLAYOFF PREVIEW — ${reg.name} (${year}): week ${playoffWeekNo} of ${playoffWeeks.length} of the playoffs`
      : `WEEK ${week} SEASON FINALE — ${reg.name} (${year}): the playoffs are over; this is the last week of the Skins game`;
  lines.push(header);
  lines.push('');
  lines.push('THE FORMAT (state it right, never contradict it):');
  lines.push(`  - The playoffs are NFL Weeks ${playoffWeeks[0]}-${playoffWeeks[playoffWeeks.length - 1]}. ${view.rows.length} teams qualified. There are NO head-to-head games: each team adds up its points over all ${playoffWeeks.length} weeks and the highest combined total wins. Nobody is eliminated; all ${view.rows.length} play every week.`);
  lines.push('  - MFL still lists weekly matchups, but they are filler and mean nothing. Never write that a team "plays", "faces", "beats" or "is matched up with" another team.');
  lines.push(`  - Prize money: ${rules.prizes.map((p, i) => `${ordinal(i + 1)} ${money(p)}`).join(', ')}. ${ordinal(rules.prizes.length)} place is the money line.`);
  if (skinsRules) {
    lines.push(`  - Skins is separate and every one of the league's teams plays it, playoff team or not. Each week, every team scoring OVER the bar splits the pot. Nobody over the bar: the pot carries over to next week and the bar drops back to ${skinsRules.startBar}. After a paid week, the bar becomes that week's high score. Any money still carried after Week ${skinsRules.lastWeek} goes to the Boss Bowl.`);
  }
  lines.push('');

  if (soFar) {
    if (soFar.finals.length) {
      lines.push(`THE WEEK SO FAR: written after ${soFar.finals.length} NFL game${soFar.finals.length === 1 ? '' : 's'} of Week ${week} (through ${soFar.through}): ${soFar.finals.map((g) => `${nflCode(g.away)} at ${nflCode(g.home)}`).join(', ')}. Those points are already counted below. Never preview those games.`);
    } else {
      lines.push('THE WEEK SO FAR: a game is in progress; this week\'s points below are live.');
    }
    lines.push('');
  }

  if (inPlayoffs) {
    const paid = rules.prizes.length;
    lines.push(wrap
      ? `THE RACE after Week ${week} (combined points, every week shown is FINAL; "projected" adds each team's regular-season average for the ${lastPlayoffWeek - week} week${lastPlayoffWeek - week === 1 ? '' : 's'} left):`
      : `THE RACE (combined points; "this week" is Week ${week} so far; "projected" = points so far plus the projections of starters still to play${playoffWeekNo < playoffWeeks.length ? ', plus each team\'s regular-season average for the weeks not played yet' : ''}):`);
    for (const r of view.rows) {
      const wk = r.weekPoints.map((p, i) => (p === null ? null : `Wk ${playoffWeeks[i]} ${pts(p)}`)).filter(Boolean).join(', ');
      const move = r.move ? `, ${r.move > 0 ? 'up' : 'down'} ${Math.abs(r.move)} since last week` : '';
      const prize = r.rank <= paid ? `, ${money(rules.prizes[r.rank - 1])} if it ended now` : '';
      lines.push(`  ${ordinal(r.rank)}. ${nameOf(r.id)} — ${pts(r.total)} total (${wk || 'no points yet'}); projected total ${pts(r.projectedTotal)} (projected ${ordinal(r.projectedRank)}); seed ${r.seed}${move}${prize}`);
    }
    const gap = (r) => Math.max(0, view.moneyLine - r.total);
    lines.push(`  THE MONEY LINE (${ordinal(paid)} place) is ${pts(view.moneyLine)} now and projects to ${pts(view.moneyLineProjected)}.`);
    const closest = view.rows.filter((r) => r.rank > paid).slice(0, 4);
    if (closest.length) lines.push(`  Closest outside the money: ${closest.map((r) => `${nameOf(r.id)} (${pts(gap(r))} back)`).join(', ')}.`);
    lines.push('');
  } else {
    lines.push('FINAL PLAYOFF RESULTS (the playoffs are over; report them as final):');
    for (const r of view.rows.slice(0, 8)) {
      lines.push(`  ${ordinal(r.rank)}. ${nameOf(r.id)} — ${pts(r.total)}${r.prize ? `, wins ${money(r.prize)}` : ''}`);
    }
    lines.push('');
  }

  // The week just finished, ranked among the qualifiers (wrap only).
  const weekIdx = playoffWeeks.indexOf(week);
  const weekRank = new Map();
  if (wrap && weekIdx >= 0) {
    const byWeek = view.rows.filter((r) => r.weekPoints[weekIdx] != null).sort((a, b) => b.weekPoints[weekIdx] - a.weekPoints[weekIdx]);
    byWeek.forEach((r, i) => weekRank.set(r.id, i + 1));
    lines.push(`WEEK ${week}'S BEST among the ${view.rows.length} playoff teams: ${byWeek.slice(0, 3).map((r) => `${nameOf(r.id)} ${pts(r.weekPoints[weekIdx])}`).join(', ')}.`);
    const climbers = view.rows.filter((r) => (r.move ?? 0) > 0).sort((a, b) => b.move - a.move).slice(0, 3);
    if (climbers.length) lines.push(`  Biggest climbs this week: ${climbers.map((r) => `${nameOf(r.id)} up ${r.move} to ${ordinal(r.rank)}`).join(', ')}.`);
    lines.push('');
  }

  // ── Contender cards ──
  const contenders = !inPlayoffs
    ? view.rows.slice(0, rules.prizes.length).map((r) => r.id)
    : wrap
      ? view.rows.slice(0, CONTENDER_CARDS).map((r) => r.id)
      : pickContenders(view, CONTENDER_CARDS);
  lines.push(`TEAM CARDS — write one entry per TEAM number below${inPlayoffs ? '' : ' (the prize winners)'}:`);
  contenders.forEach((id, i) => {
    const r = view.rows.find((x) => x.id === id);
    const t = soFar?.teams.get(id);
    lines.push(`TEAM ${i + 1}: ${nameOf(id)}`);
    lines.push(`  ${ordinal(r.rank)} now with ${pts(r.total)}${inPlayoffs ? `, projected ${ordinal(r.projectedRank)} at ${pts(r.projectedTotal)}` : ''}. Seed ${r.seed} (${r.tier === 'leader' ? 'division champion' : r.tier === 'runnerUp' ? 'division runner-up' : 'wild card'}${r.record ? `, ${r.record} in the regular season` : ''}). ${divisionName(id)}.`);
    if (wrap && weekIdx >= 0 && r.weekPoints[weekIdx] != null) lines.push(`  Week ${week}: ${pts(r.weekPoints[weekIdx])} points, ${ordinal(weekRank.get(id))} of the ${view.rows.length} playoff teams that week.`);
    const past = teamHistoryLine(history?.teams.get(id), { currentYear: year, realThroughWeek: realThrough });
    if (past) lines.push(`  History: ${past}`);
    const home = homeText(id);
    if (home) lines.push(`  Hometown: ${home} (the city the team represents, chosen by its owner; never "based in" or where the owner lives).`);
    if (inPlayoffs && t) {
      const left = t.left.length + t.live.length;
      lines.push(`  This week so far: ${pts(t.score)} with ${left} starter${left === 1 ? '' : 's'} still to play.`);
      if (t.done.length) lines.push(`  Already played (final, do not preview): ${t.done.slice(0, 3).map((p) => `${p.position === 'Def' ? '' : `${p.position} `}${p.name} ${p.score.toFixed(1)}`).join('; ')}.`);
      if (t.left.length) lines.push(`  Still to play: ${t.left.slice(0, 4).map((p) => `${p.position === 'Def' ? '' : `${p.position} `}${p.name} (${nflCode(p.nflTeam)}, proj ${p.proj.toFixed(1)})`).join('; ')}.`);
    }
  });
  lines.push('');

  if (history?.leagueRecordWeek) {
    const rw = history.leagueRecordWeek;
    lines.push(`LEAGUE HISTORY: records go back to ${history.firstSeason}${realThrough ? ` and count regular-season Weeks 1-${realThrough} only` : ''}. The highest ${realThrough ? 'regular-season week' : 'single-week score'} in league history is ${pts(rw.points)} by ${rw.name} (Week ${rw.week}, ${rw.year}).${realThrough ? ' A playoff-week score does not count toward it, but one that tops it is worth a line.' : ' A score that beats it is a new league record; one that comes close is worth a line.'}${history.titlesOnRecord ? '' : ' Past champions are not on record yet: say nothing about titles, won or unwon.'}`);
    lines.push('');
  }

  // ── Skins ──
  if (ledger) {
    lines.push('=== SKINS ===');
    // The wrap states this week's result on its own below.
    const recent = ledger.weeks.filter((w) => !skinsResult || w.week !== week).slice(-3);
    for (const w of recent) {
      const result = w.winners.length
        ? `${w.winners.length === 1 ? `${nameOf(w.winners[0].franchiseId)} (${pts(w.winners[0].points)}) won it alone` : `${w.winners.length} teams cleared it and split it, ${cents(w.payoutEach)} each`}; high score ${nameOf(w.high.franchiseId)} ${pts(w.high.points)}`
        : `nobody cleared it (high score ${nameOf(w.high.franchiseId)} ${pts(w.high.points)}), so ${money(w.carriedOut)} carried over`;
      lines.push(`  Week ${w.week}: bar ${pts(w.bar)}, pot ${money(w.pot)} — ${result}.`);
    }
    if (skinsResult) {
      const w = skinsResult;
      lines.push(`  WEEK ${week} RESULT (final): the bar was ${pts(w.bar)} and the pot ${money(w.pot)}${w.carriedIn ? ` (${money(w.carriedIn)} of it carried over)` : ''}.`);
      if (w.winners.length) {
        const named = w.winners.slice(0, 12).map((x) => `${nameOf(x.franchiseId)} ${pts(x.points)}`).join(', ');
        lines.push(`  ${w.winners.length === 1 ? 'One team cleared it and takes the whole pot' : `${w.winners.length} teams cleared it and split the pot, ${cents(w.payoutEach)} each`}: ${named}${w.winners.length > 12 ? `, and ${w.winners.length - 12} more` : ''}.`);
      } else {
        lines.push(`  Nobody cleared it (high score ${nameOf(w.high.franchiseId)} ${pts(w.high.points)}), so ${money(w.carriedOut)} carries over.`);
      }
      if (ledger.next) lines.push(`  NEXT WEEK (Week ${ledger.next.week}): the bar is ${pts(ledger.next.bar)} and the pot is ${money(ledger.next.pot)}${ledger.next.carriedIn ? ` (${money(ledger.next.carriedIn)} carried over)` : ''}.`);
      else if (ledger.leftover) lines.push(`  The Skins game is over: the ${money(ledger.leftover)} nobody won goes to the Boss Bowl.`);
      else lines.push('  The Skins game is over.');
    } else if (chase) {
      lines.push(`  THIS WEEK (Week ${week}): the bar is ${pts(chase.bar)} and the pot is ${money(chase.pot)}${ledger.next.carriedIn ? ` (${money(ledger.next.carriedIn)} of it carried over)` : ''}.`);
      if (chase.overNow.length) lines.push(`  Already over the bar: ${chase.overNow.map((r) => `${nameOf(r.franchiseId)} ${pts(r.score)}`).join(', ')}.`);
      lines.push(`  Projected to clear it: ${chase.projectedOverCount} team${chase.projectedOverCount === 1 ? '' : 's'}. Best projections: ${chase.contenders.slice(0, 5).map((r) => `${nameOf(r.franchiseId)} ${pts(r.score)} so far, projected ${pts(r.projected)}`).join('; ')}.`);
      if (skinsRules && week === skinsRules.lastWeek) lines.push(`  This is the LAST Skins week: if nobody clears the bar, the ${money(chase.pot)} goes to the Boss Bowl.`);
    } else if (ledger.next) {
      lines.push(`  THIS WEEK (Week ${ledger.next.week}): bar ${pts(ledger.next.bar)}, pot ${money(ledger.next.pot)}.`);
    }
    lines.push('');
  }

  // ── The map ──
  const placed = view.rows.filter((r) => hometowns[r.id]);
  if (placed.length >= 2) {
    const byRegion = new Map();
    for (const r of placed) {
      const key = hometowns[r.id].region || hometowns[r.id].name;
      byRegion.set(key, (byRegion.get(key) ?? 0) + 1);
    }
    const top = [...byRegion].sort((a, b) => b[1] - a[1]).slice(0, 3).filter(([, n]) => n > 1);
    lines.push(`THE MAP: the article shows the ${placed.length} placed playoff teams on a map by hometown.${top.length ? ` Most playoff teams: ${top.map(([k, n]) => `${k} (${n})`).join(', ')}.` : ''} Hometown references are optional flavor, at most twice.`);
    lines.push('');
  }

  const visuals = {
    edition: !inPlayoffs ? 'final' : wrap ? 'wrap' : 'playoffs',
    week,
    weeks: playoffWeeks,
    prizes: rules.prizes,
    moneyLine: view.moneyLine,
    moneyLineProjected: view.moneyLineProjected,
    rows: view.rows.map((r) => ({
      id: r.id,
      seed: r.seed,
      tier: r.tier,
      rank: r.rank,
      move: r.move,
      total: r.total,
      weekPoints: r.weekPoints,
      projectedTotal: r.projectedTotal,
      projectedRank: r.projectedRank,
      prize: r.prize,
      left: inPlayoffs && soFar?.teams.get(r.id) ? soFar.teams.get(r.id).left.length + soFar.teams.get(r.id).live.length : null,
    })),
    contenders: contenders.map((id) => ({ franchiseId: id })),
    skins: ledger
      ? {
          week,
          bar: skinsResult?.bar ?? chase?.bar ?? ledger.next?.bar ?? null,
          pot: skinsResult?.pot ?? chase?.pot ?? ledger.next?.pot ?? null,
          carriedIn: skinsResult ? skinsResult.carriedIn : ledger.next?.carriedIn ?? 0,
          lastWeek: skinsRules.lastWeek,
          ...(wrap ? { result: true, next: ledger.next ? { week: ledger.next.week, bar: ledger.next.bar, pot: ledger.next.pot } : null } : {}),
          overNow: skinsResult
            ? skinsResult.winners.map((x) => ({ franchiseId: x.franchiseId, score: x.points, projected: x.points }))
            : chase?.overNow ?? [],
          contenders: chase?.contenders ?? [],
          recent: ledger.weeks.slice(-4).map((w) => ({
            week: w.week,
            bar: w.bar,
            pot: w.pot,
            winners: w.winners.length,
            winnerId: w.winners.length === 1 ? w.winners[0].franchiseId : null,
            payoutEach: w.payoutEach,
            carriedOut: w.carriedOut,
            high: w.high,
          })),
        }
      : null,
  };
  return { factSheet: lines.join('\n'), enrichment: { visuals, names: Object.fromEntries([...team].map(([id, t]) => [id, t.nameMedium ?? t.name ?? id])) } };
}

/**
 * The teams the column writes up: the projected money places, then the
 * closest chasers by projection, never more than `n`.
 */
export function pickContenders(view, n) {
  return [...view.rows]
    .sort((a, b) => a.projectedRank - b.projectedRank)
    .slice(0, n)
    .map((r) => r.id);
}

// ── Prompts and output ──────────────────────────────────────────────────

// The column's own text lives in the private pack (article-prompts.mjs).
export function getSystemPrompt({ league = DEFAULT_LEAGUE_SLUG, persona } = {}) {
  return buildCachedSystem(articlePrompt('combined-playoff-preview', 'system'), { league, persona });
}

export function getUserPrompt(factSheet) {
  return articlePrompt('combined-playoff-preview', 'user', { FACT_SHEET: factSheet });
}

/** Head-to-head phrasing the format forbids (one team "takes on" another). Kept narrow: it triggers a rewrite, and "beat the bar" is fine. */
const HEAD_TO_HEAD = /\b(?:matched up (?:with|against)|takes on|squares off (?:with|against)|head-to-head (?:with|against))\b/i;

export function validate(aiOutput) {
  const errors = [];
  if (!aiOutput.headline || aiOutput.headline.length > 100) errors.push('Headline missing or too long');
  if (!aiOutput.excerpt || aiOutput.excerpt.length > 500) errors.push('Excerpt missing or too long');
  if (!Array.isArray(aiOutput.content) || aiOutput.content.length === 0) errors.push('Missing opening paragraph');
  if (!Array.isArray(aiOutput.teams) || aiOutput.teams.length === 0) errors.push('Missing team write-ups');
  return errors;
}

/** The runner's one rewrite: copy that reads the playoffs as head-to-head games. */
export function correctionFor(aiOutput) {
  const all = [
    aiOutput?.headline, aiOutput?.excerpt,
    ...(aiOutput?.content ?? []),
    ...(aiOutput?.teams ?? []).flatMap((t) => t?.paragraphs ?? []),
  ].map(String);
  const hit = all.find((t) => HEAD_TO_HEAD.test(plainText(t)));
  return hit
    ? `there are no head-to-head games in these playoffs, but the copy reads like one ("${plainText(hit).slice(0, 80)}"). Every team is racing the whole field on combined points: rewrite it without any team facing, beating or playing another.`
    : null;
}

export function relatedLinks(_enrichment, { league = DEFAULT_LEAGUE_SLUG } = {}) {
  return linkList(
    primaryLink(league, 'playoff-standings', { cta: 'Follow the race live on the Playoff Standings.' }),
    featureLink(league, 'live-scoring', { label: 'the live scoreboard' }),
  );
}

/** One team's write-up, matched to its card by TEAM number; plain text only. */
export function attachTeamStories(visuals, teams) {
  if (!visuals?.contenders?.length) return visuals;
  const contenders = visuals.contenders.map((c) => ({ ...c }));
  for (const t of Array.isArray(teams) ? teams : []) {
    const card = contenders[Number(t?.team) - 1];
    const paragraphs = (Array.isArray(t?.paragraphs) ? t.paragraphs : []).map(plainText).filter(Boolean);
    if (card && paragraphs.length) card.story = paragraphs;
  }
  return { ...visuals, contenders };
}

export function buildPost(aiOutput, enrichment, articleId, { league = DEFAULT_LEAGUE_SLUG } = {}) {
  const slug = LEAGUES[league].slug;
  const visuals = attachTeamStories(enrichment?.visuals, aiOutput.teams);
  const skinsStory = (Array.isArray(aiOutput.skins) ? aiOutput.skins : []).map(plainText).filter(Boolean);
  return {
    id: articleId,
    timestamp: new Date().toISOString(),
    type: 'article',
    category: 'articles',
    tier: config.tier,
    headline: aiOutput.headline,
    body: aiOutput.excerpt,
    franchiseIds: [],
    link: `/${slug}/news/${articleId}`,
    linkLabel: visuals?.edition === 'final' ? 'Read the Skins finale' : 'Read the playoff preview',
    league: slug,
    authorId: 'claude',
    content: (aiOutput.content ?? []).slice(0, MAX_PARAGRAPHS),
    // The race board, the map, the team cards and the Skins box render from
    // this snapshot (src/components/shared/combined-playoff/), taken when the
    // column was written so an old preview keeps that week's numbers.
    playoffRace: visuals ? { ...visuals, ...(visuals.skins && skinsStory.length ? { skins: { ...visuals.skins, story: skinsStory } } : {}) } : undefined,
  };
}

/** The chat line (Slack/GroupMe, where the league has one): the leader and the link. */
export function buildGroupMePromo(post, enrichment, { league = DEFAULT_LEAGUE_SLUG, teamNames } = {}) {
  const v = enrichment?.visuals;
  if (!v?.rows?.length) return null;
  const url = leagueUrl(LEAGUES[league], post.link);
  const nameOf = (id) => teamNames?.get?.(id) ?? enrichment?.names?.[id] ?? id;
  const lead = v.rows[0];
  if (v.edition === 'final') return `🏆 Week ${v.week}: the Skins finale and the final playoff payouts ▸ ${url}`;
  const skins = v.skins?.pot ? `, plus a ${money(v.skins.pot)} Skins pot` : '';
  return `🏆 Week ${v.week} Playoff Preview: ${nameOf(lead.id)} lead the race at ${pts(lead.total)}${skins} ▸ ${url}`;
}
