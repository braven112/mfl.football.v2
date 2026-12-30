/**
 * Matchup Preview — Fantasy matchup analysis + NFL broadcast guide.
 * Runs Saturday 9am PT before the weekend games.
 *
 * Fact sheet: Matchup analysis + which NFL games feature rostered players + broadcast channels.
 * AI output: { headline, excerpt, content: string[] }
 */

import { loadTeams, loadJSON, flipName, normalizePosition, formatDefName, resolveMainRepo } from '../article-utils/data-loaders.mjs';
import { buildCachedSystem } from '../article-utils/ai-client.mjs';
import { articlePrompt } from '../article-utils/article-prompts.mjs';
import { isRegularSeasonOrPlayoffs } from '../article-utils/season-guards.mjs';
import { getMatchupPairings } from '../article-utils/week-resolver.mjs';
import path from 'node:path';
import { primaryLink, articleLink, featureLink, linkList } from '../article-utils/article-links.mjs';
import {
  franchiseRecord,
  summarizeWeekFormat,
  doubleheaderBriefing,
} from '../article-utils/franchise-record.mjs';
import { LEAGUES, DEFAULT_LEAGUE_SLUG } from '../../src/config/leagues-data.mjs';
import { buildMatchupVisuals, addPreviewExtras } from '../../src/utils/matchup-preview-visuals.mjs';
import { scenarioStatus, seedLabel, resultText } from '../../src/utils/playoff-scenarios.mjs';
import { tryLoadJSON } from '../article-utils/data-loaders.mjs';
import { leagueUrl } from '../../src/config/leagues-data.mjs';
import { recordBook } from '../../src/utils/league-history/records.mjs';
import { loadHometowns, hometownFact } from '../article-utils/hometowns.mjs';
import { bubbleSeasons, bubbleFacts, currentOwners } from '../../src/utils/league-history/playoff-bubble.mjs';
import { plainText } from '../../src/utils/article-paragraphs.mjs';
import { selectWeekMatchups, nflWeekGames, keyNflGame } from '../../src/utils/nfl-week-games.mjs';
import { parseStartingLineups } from '../lib/lineup-warnings.mjs';
import { ALIASES as NFL_CODE_ALIASES } from '../lib/nfl-logo-sources.mjs';
import { weekSoFar, unplayedGames, liveCardSnapshot } from '../../src/utils/matchup-preview-live.mjs';
import { REGULAR_SEASON_WEEKS } from '../../src/utils/nfl-week-starts.mjs';
import {
  playoffWeekSlate,
  editionLabel,
  bracketStrip,
  playoffResume,
  playoffMeetings,
  buckNote,
  nitDraftNote,
  SECTION,
} from '../../src/utils/playoff-preview.mjs';

/**
 * MFL's NFL team codes (NOS, KCC, GBP…) in the standard form the cards print
 * (NO, KC, GB). The model copies whatever the fact sheet says, so a raw MFL
 * code put "CAR at NOS" in the copy above a card reading "CAR at NO".
 */
const nflCode = (code) => (code ? NFL_CODE_ALIASES[String(code).toUpperCase()] ?? code : code);
import { resolveDataDir } from '../article-utils/data-loaders.mjs';
import { lastRegularSeasonWeekOf } from '../../src/utils/gauntlet-window.mjs';

/**
 * The column is short because the visuals carry the numbers (owner's call,
 * Oct 2026): a Game of the Week rivalry panel leads the article and every
 * matchup gets a tale-of-the-tape card under the copy. Hard cap, applied in
 * buildPost — validate() only rejects too FEW paragraphs.
 */
const MAX_PARAGRAPHS = 3;

export const config = {
  id: (year, week) => `sf_${year}_matchup_preview_w${String(week).padStart(2, '0')}`,
  requiredData: ['weekly-results-raw', 'projectedScores', 'standings', 'players', 'rosters', 'league'],
  // Previews the games still to be played: the runner targets completedWeek + 1.
  previewsUpcomingWeek: true,
  // Read MFL's live scoring at write time: by Saturday the week's Thursday
  // (and some weeks Wednesday, Thanksgiving or Friday) games are already
  // final, and the preview starts from their points (owner's call, Nov 2026).
  liveScoring: true,
  // A league with a playoff edition (registry `playoffPreview`, the AFL) reads
  // MFL's brackets live at write time: the committed copy is whatever the
  // roster sync fetched last, and a round fills in only once the one before
  // it is final.
  playoffBrackets: true,
  postType: 'article',
  // NOT 'breaking'. The homepage's breaking-story hero takes the freshest
  // tier:'breaking' post under 48h old at P0 (src/utils/offseason-hero-data.ts
  // selectBreakingStory → hero-resolver.ts), which is built for a trade or
  // auction bomb. A COLUMN THAT RUNS ON A CRON IS NOT BREAKING NEWS: at
  // 'breaking' the three weekly columns held the homepage ~4 of every 7 days
  // in-season (recap Tue→Thu, preview Fri→Sun, matchup preview Sat→Mon),
  // preempting the regular-season daily rotation that was built for those
  // days. Tier drives the hero claim, the feed card's red treatment and the OG
  // badge — nothing else. Chat and push come from buildGroupMePromo (below),
  // which this column exports since Nov 2026 — not from the tier.
  // Pinned by tests/weekly-column-hero-claim.test.ts.
  tier: 'standard',
  // The playoff edition writes every title game long (four of them in the
  // conference semifinal week) on top of the NIT's quick hitters.
  maxTokens: 7000,
};

export function guardSeason(week, year, now, { currentWeek, league } = {}) {
  if (isRegularSeasonOrPlayoffs(currentWeek)) return true;
  // The AFL's NIT plays its finals in Week 18, after the AFL Championship:
  // a league with a playoff edition previews that week too (Brandon,
  // 2026-12-05). The fact sheet declines if the brackets hold no games then.
  return Boolean(league && LEAGUES[league]?.playoffPreview) && currentWeek <= REGULAR_SEASON_WEEKS;
}

/**
 * This week's playoff slate when the league has a playoff edition and the
 * week is past its regular season; null otherwise (the regular preview).
 * A slate MFL has not finished filling in is null too, with a warning: half
 * a playoff edition is worse than the regular column.
 */
export function playoffSlateFor(data, week, league) {
  const cfg = LEAGUES[league]?.playoffPreview;
  if (!cfg) return null;
  const lastRegular = Number(data.league?.league?.lastRegularSeasonWeek);
  if (!Number.isFinite(lastRegular) || week <= lastRegular) return null;
  const prizes = Object.fromEntries((LEAGUES[league].payouts?.prizes ?? []).map((p) => [p.key, p.amount]));
  const slate = playoffWeekSlate(data.playoffBrackets, week, { prizes });
  if (!slate.complete) {
    console.warn(`  [playoff] Week ${week}'s brackets are not filled in yet (${slate.games.length} games resolved) — writing the regular preview.`);
    return null;
  }
  return { ...slate, cfg, prizes };
}

export async function buildFactSheet(data, week, year, projectRoot, { league = DEFAULT_LEAGUE_SLUG } = {}) {
  const players = new Map();
  for (const p of data.players.players.player) {
    if (p.id) {
      const pos = normalizePosition(p.position);
      const isDef = pos === 'Def';
      players.set(p.id, {
        name: isDef ? formatDefName(p.name) : flipName(p.name),
        position: pos,
        team: p.team,
      });
    }
  }

  // Franchise names must come from the league being written. Defaulting
  // this to TheLeague built AFL prose from TheLeague's team names —
  // invisible, because both leagues have a franchise 0001 (#1086 F4).
  const teams = await loadTeams(projectRoot, league);

  // Projections
  const projections = new Map();
  for (const ps of data.projectedScores.projectedScores?.playerScore || []) {
    projections.set(ps.id, parseFloat(ps.score || 0));
  }

  // Rosters
  const rosterMap = {};
  for (const f of data.rosters.rosters?.franchise || []) {
    const playerList = Array.isArray(f.player) ? f.player : (f.player ? [f.player] : []);
    rosterMap[f.id] = playerList.filter(p => p.status === 'ROSTER').map(p => p.id);
  }

  // Standings
  const standingsMap = {};
  for (const f of data.standings.leagueStandings?.franchise || []) {
    const { wins, losses, ties } = franchiseRecord(f);
    standingsMap[f.id] = { wins, losses, ties };
  }

  // The playoff edition (AFL): the week's games come from the brackets, each
  // with its round, seeds and stakes line.
  const slate = playoffSlateFor(data, week, league);
  const pairings = slate
    ? slate.games.map((g) => ({ franchise1Id: g.a.franchiseId, franchise2Id: g.b.franchiseId }))
    : getMatchupPairings(data['weekly-results-raw'], week);
  // A preview of a week with no matchups is not an article — it is the "Week 0:
  // TheLeague Waits for Kickoff" post, whose whole body was "there are no
  // matchups scheduled". That happens because the runner targets completedWeek
  // (schefter-weekly-articles.mjs) while this forward-looking column guards on
  // currentWeek, so before the season's first week completes the target is 0.
  // Declining here is the pipeline's documented clean skip (step 7: a null
  // fact sheet exits 0 without spending an Anthropic call), and it is what
  // keeps an empty preview out of the feed and out of ArticleHero's Friday
  // slot, which matches on a headline regex and would front it.
  if (pairings.length === 0) {
    console.log(`  [skip] No matchups scheduled for week ${week} — nothing to preview.`);
    return null;
  }
  // Weeks 1, 2, 3 and 12 are doubleheaders — every franchise appears in the
  // pairings TWICE. Unlabelled, that reads as a duplicate rather than the format.
  const weekFormat = summarizeWeekFormat(pairings);

  // The visuals snapshot (Game of the Week panel + one card per matchup) rides
  // on the post; the fact sheet reads the SAME snapshot so the copy can never
  // state a series record or streak the cards beside it contradict.
  // The series is the League History dataset's head-to-head, the record each
  // rivalry page shows (league-history/rivalry.mjs).
  let history;
  let historyDataset = null;
  try {
    const historyFile = path.join(resolveMainRepo(projectRoot), LEAGUES[league].dataPath, 'derived', 'league-history.json');
    historyDataset = await loadJSON(historyFile);
    history = recordBook(historyDataset).ix;
  } catch {
    // No League History dataset: the cards still show this season's form.
    history = undefined;
  }
  // Playoff-bubble storylines (commissioner, Nov 2026): who missed the
  // playoffs by one spot, and who took it. Seeded per conference where the
  // league has them, from this season's own league feed.
  const conferenceName = {};
  for (const c of [data.league?.league?.conferences?.conference ?? []].flat()) conferenceName[c.id] = c.name;
  const conferenceOfDivision = {};
  for (const d of [data.league?.league?.divisions?.division ?? []].flat()) {
    if (d?.conference != null) conferenceOfDivision[d.name] = conferenceName[d.conference] ?? d.conference;
  }
  const bubble = historyDataset && !slate
    ? { seasons: bubbleSeasons(historyDataset, conferenceOfDivision), owners: currentOwners(historyDataset) }
    : null;
  const visuals = buildMatchupVisuals({
    pairings,
    weeklyResultsRaw: data['weekly-results-raw'],
    history,
    year,
    week,
  });
  const nameOf = (id) => teams.get(id)?.name ?? id;

  // The chart-led half (Nov 2026): playoff odds and The Gauntlet, both from
  // their weekly derived files for THIS week (compute-playoff-odds.mjs runs in
  // the same job just before this). Either missing just drops its charts.
  const derived = (name) => tryLoadJSON(path.join(
    resolveMainRepo(projectRoot), LEAGUES[league].dataPath, 'derived',
    `${name}-${year}-w${String(week).padStart(2, '0')}.json`,
  ));
  // The postseason has no race and no schedule left to grade.
  const [rawOdds, gauntlet] = slate ? [null, null] : await Promise.all([derived('playoff-odds'), derived('schedule-strength')]);
  // A `final` file (the week after the regular season) is settled results,
  // not a race: a postseason preview without a bracket slate has none to chart.
  const odds = rawOdds?.final ? null : rawOdds;
  // The snapshot the page renders: race board, cards in stakes order. The fact
  // sheet below keeps reading `visuals` (pairing order) so its MATCHUP numbers
  // line up with `pairings`.
  const extras = addPreviewExtras(slate ? { ...visuals, gameOfWeek: null } : visuals, { weeklyResultsRaw: data['weekly-results-raw'], history, odds, gauntlet, lastRegularWeek: lastRegularSeasonWeekOf(data.league) });
  const rendered = slate ? playoffEdition(extras, slate, { history, year, week, feed: data.playoffBrackets, nameOf, records: standingsMap }) : extras;
  const stakesByPair = new Map(rendered.matchups.map((m) => [[m.a.franchiseId, m.b.franchiseId].sort().join('-'), m.stakes]));
  // Owner Map hometowns (Redis): the same cities and miles the cards' mini
  // maps print, so the copy and the map beside it agree.
  const hometowns = await loadHometowns(league);

  // Each game's key NFL game (owner's call, Nov 2026): the NFL game carrying
  // the most projected points across both teams' starters. Same schedule feed
  // and the same projected-points question the Sunday Ticket board asks.
  const nflGames = await loadNflWeekGames(projectRoot, year, league, week);
  const now = data.now ?? Date.now();
  // The games already played this week (null before the first kickoff).
  const soFar = weekSoFar(data.liveScoring, {
    nflGames, players, projections, now, zone: LEAGUES[league].officialClock?.zone,
  });
  for (const m of rendered.matchups) {
    const live = liveCardSnapshot(soFar, m.a.franchiseId, m.b.franchiseId);
    if (live) m.live = live;
  }
  // A game that has kicked off cannot be the one to watch: the key NFL game
  // is chosen from the games still to come.
  const gamesAhead = unplayedGames(nflGames, now);
  const teamsAhead = new Set(gamesAhead.flatMap((g) => [g.away, g.home]));
  const teamsPlayed = new Set(nflGames.flatMap((g) => [g.away, g.home]).filter((t) => !teamsAhead.has(t)));
  const isPlayed = (team) => teamsPlayed.has(String(team ?? '').toUpperCase());
  const startersOf = startersResolver(data['weekly-results-raw'], week, rosterMap, projections, players);
  const keyGameByPair = new Map();
  if (gamesAhead.length) {
    for (const { franchise1Id, franchise2Id } of pairings) {
      const k = pairKey(franchise1Id, franchise2Id);
      if (keyGameByPair.has(k)) continue;
      const game = keyNflGame(gamesAhead, [
        { franchiseId: franchise1Id, players: startersOf(franchise1Id) },
        { franchiseId: franchise2Id, players: startersOf(franchise2Id) },
      ]);
      if (game) keyGameByPair.set(k, game);
    }
    for (const m of rendered.matchups) {
      const game = keyGameByPair.get(pairKey(m.a.franchiseId, m.b.franchiseId));
      if (game) m.keyGame = { ...game, players: game.players.slice(0, 4) };
    }
  }

  const lines = [];
  lines.push(`WEEK ${week} MATCHUP PREVIEW + BROADCAST GUIDE — ${LEAGUES[league].name} (${year} Season)`);
  lines.push(`FORMAT: ${weekFormat.label}`);
  lines.push('');
  const dhBriefing = doubleheaderBriefing(weekFormat);
  if (dhBriefing) { lines.push(dhBriefing); lines.push(''); }
  for (const line of weekSoFarFacts(soFar)) lines.push(line);
  if (slate) for (const line of playoffEditionFacts(rendered, slate, nameOf)) lines.push(line);

  if (rendered.race) {
    const r = rendered.race;
    lines.push(`PLAYOFF RACE (simulated odds, ${r.spots} playoff spots, regular season ends week ${r.lastWeek}):`);
    for (const t of r.teams.slice(0, 20)) {
      lines.push(`  ${nameOf(t.franchiseId)} (${t.wins}-${t.losses}${t.ties ? `-${t.ties}` : ''}): ${pct(t.playoff)} chance to make the playoffs${r.hasByes ? `, ${pct(t.bye)} chance at a first-round bye` : ''}`);
    }
    if (r.lockedIds.length) lines.push(`  ${r.lockedIds.length} teams are already all but in.`);
    lines.push('');
  }
  if (rendered.scenarios) for (const line of scenarioFacts(rendered.scenarios, nameOf)) lines.push(line);

  // The featured game is the first card on the page: the Game of the Week
  // when there is one, else the game with the most on the line.
  const pairKeys = pairings.map(({ franchise1Id, franchise2Id }) => pairKey(franchise1Id, franchise2Id));
  const first = rendered.matchups[0];
  const featuredNumber = first ? pairKeys.indexOf(pairKey(first.a.franchiseId, first.b.franchiseId)) + 1 : 0;
  if (slate) {
    // Every game on the road to the title gets the long write-up; a week
    // with none (the NIT finals) features the NIT Championship.
    const featured = rendered.matchups
      .filter((m) => m.playoff?.section === SECTION.title || (!rendered.matchups.some((x) => x.playoff?.section === SECTION.title) && m.playoff?.round === 'NIT Championship'))
      .map((m) => pairKeys.indexOf(pairKey(m.a.franchiseId, m.b.franchiseId)) + 1)
      .filter((n) => n > 0);
    if (featured.length) {
      lines.push(`FEATURED GAMES: MATCHUP ${featured.join(', ')} — ${featured.length === 1 ? 'it gets' : 'each gets'} the long write-up.`);
      lines.push('');
    }
  } else if (featuredNumber > 0) {
    lines.push(`FEATURED GAME: MATCHUP ${featuredNumber} — the first card on the page. It gets the long write-up.`);
    lines.push('');
  }

  if (visuals.gameOfWeek != null && !slate) {
    const g = visuals.matchups[visuals.gameOfWeek];
    lines.push(`GAME OF THE WEEK: ${nameOf(g.a.franchiseId)} vs ${nameOf(g.b.franchiseId)} (MATCHUP ${visuals.gameOfWeek + 1}) — the rivalry panel at the top of the article features it.`);
    for (const fact of seriesFacts(g, nameOf, { full: true })) lines.push(`  ${fact}`);
    lines.push('');
  }

  // Track NFL teams with rostered players for broadcast guide
  const nflTeamPlayers = {}; // nflTeam → [{player, position, franchiseName}]

  // Matchup analysis
  // A large league's sheet covers only the games its cards show.
  const carded = new Set(rendered.matchups.map((m) => [m.a.franchiseId, m.b.franchiseId].sort().join('-')));
  for (const [idx, { franchise1Id, franchise2Id }] of pairings.entries()) {
    if (rendered.moreGames > 0 && !carded.has([franchise1Id, franchise2Id].sort().join('-'))) continue;
    const t1 = teams.get(franchise1Id);
    const t2 = teams.get(franchise2Id);
    const s1 = standingsMap[franchise1Id] || { wins: 0, losses: 0 };
    const s2 = standingsMap[franchise2Id] || { wins: 0, losses: 0 };

    lines.push(`=== MATCHUP ${idx + 1}: ${t1?.name ?? franchise1Id} (${s1.wins}-${s1.losses}) vs ${t2?.name ?? franchise2Id} (${s2.wins}-${s2.losses}) ===`);
    const poCard = slate ? rendered.matchups.find((m) => pairKey(m.a.franchiseId, m.b.franchiseId) === pairKey(franchise1Id, franchise2Id)) : null;
    const po = poCard?.playoff ?? null;
    if (po) for (const fact of playoffMatchupFacts(poCard, nameOf)) lines.push(`  ${fact}`);
    for (const fact of [...formFacts(visuals.matchups[idx], nameOf), ...(po?.section === SECTION.title || po?.section === SECTION.pride ? [] : seriesFacts(visuals.matchups[idx], nameOf))]) {
      lines.push(`  ${fact}`);
    }
    const stakes = stakesByPair.get([franchise1Id, franchise2Id].sort().join('-'));
    for (const fact of stakesFacts(stakes, nameOf)) lines.push(`  ${fact}`);
    for (const fact of gameScenarioFacts(rendered.scenarios, franchise1Id, franchise2Id, nameOf)) lines.push(`  ${fact}`);
    const keyGame = keyGameByPair.get(pairKey(franchise1Id, franchise2Id));
    for (const fact of matchupSoFarFacts(soFar, franchise1Id, franchise2Id, nameOf)) lines.push(`  ${fact}`);
    if (keyGame) lines.push(`  ${keyGameFact(keyGame, nameOf)}`);
    const hometown = hometownFact(franchise1Id, franchise2Id, hometowns, nameOf);
    if (hometown) lines.push(`  ${hometown}`);
    if (bubble) {
      for (const fact of bubbleFacts(bubble.seasons, bubble.owners, franchise1Id, franchise2Id, nameOf)) {
        lines.push(`  ${fact}`);
      }
    }

    for (const [fid, teamInfo] of [[franchise1Id, t1], [franchise2Id, t2]]) {
      // Once games have been played, the team's line is its projected FINAL:
      // points already banked plus the starters still to play.
      const live = soFar?.teams.get(fid);
      if (live?.projFinal != null) {
        lines.push(`  ${teamInfo?.name ?? fid} (projected final ${live.projFinal.toFixed(1)} = ${live.score.toFixed(1)} already scored + starters still to play):`);
        for (const s of live.left.slice(0, 5)) {
          const team = nflCode(s.nflTeam);
          lines.push(`    ${s.position} ${s.name} (${team}) — still to play, proj ${s.proj.toFixed(1)}`);
          if (team && team !== '??') {
            if (!nflTeamPlayers[team]) nflTeamPlayers[team] = [];
            nflTeamPlayers[team].push({ player: s.name, position: s.position, franchise: teamInfo?.name ?? fid });
          }
        }
        if (!live.left.length && !live.live.length) lines.push('    Every starter has already played.');
        continue;
      }
      const roster = rosterMap[fid] || [];
      const projected = roster
        // A player whose game is already over is not "projected" any more.
        .filter((pid) => !soFar || !isPlayed(players.get(pid)?.team))
        .map(pid => {
          const info = players.get(pid);
          const proj = projections.get(pid) || 0;
          return info ? { id: pid, espnId: info.espnId ?? null, name: info.name, position: info.position, proj, nflTeam: info.team } : null;
        })
        .filter(Boolean)
        .sort((a, b) => b.proj - a.proj);

      const starters = projected.slice(0, 9);
      const totalProj = starters.reduce((s, p) => s + p.proj, 0);

      lines.push(`  ${teamInfo?.name ?? fid} (projected ${totalProj.toFixed(1)}):`);
      for (const s of starters.slice(0, 5)) {
        const team = nflCode(s.nflTeam);
        lines.push(`    ${s.position} ${s.name} (${team}) — proj ${s.proj.toFixed(1)}`);

        // Track for broadcast guide
        if (team && team !== '??') {
          if (!nflTeamPlayers[team]) nflTeamPlayers[team] = [];
          nflTeamPlayers[team].push({
            player: s.name,
            position: s.position,
            franchise: teamInfo?.name ?? fid,
          });
        }
      }
    }
    lines.push('');
  }

  // NFL Broadcast Guide
  lines.push('=== NFL BROADCAST GUIDE ===');
  lines.push(`NFL games STILL TO BE PLAYED featuring ${LEAGUES[league].name} rostered starters${soFar ? ' (games already played are left out)' : ''}:`);

  // Load broadcast mappings
  const mainRepo = projectRoot.includes('.claude/worktrees/')
    ? projectRoot.replace(/\.claude\/worktrees\/[^/]+$/, '')
    : projectRoot;
  let broadcastData;
  try {
    broadcastData = await loadJSON(path.join(mainRepo, 'data', 'theleague', 'broadcast-mappings.json'));
  } catch {
    broadcastData = null;
  }

  const nflTeams = Object.keys(nflTeamPlayers).sort();
  for (const nflTeam of nflTeams) {
    const rostered = nflTeamPlayers[nflTeam];
    const playerList = rostered.map(r => `${r.position} ${r.player} (${r.franchise})`).join(', ');
    lines.push(`  ${nflTeam}: ${playerList}`);
  }

  if (broadcastData?.countries?.US?.channels) {
    lines.push('');
    lines.push('US Broadcast channels: ' + Object.keys(broadcastData.countries.US.channels).join(', '));
  }

  // Team names ride along for the chat promo (never on the post: the page
  // reads names from the league config, so a renamed team stays current).
  const names = Object.fromEntries([...teams.entries()].map(([id, t]) => [id, t.nameMedium ?? t.name ?? id]));
  return { factSheet: lines.join('\n'), enrichment: { visuals: rendered, names, pairKeys } };
}

/**
 * Odds as a percentage. Never rounds to a flat 100% or 0%: 99.6% printed as
 * "100%" read as a clinched spot, and the copy then said "at 100%".
 */
export const pct = (x) => (x >= 0.995 && x < 1 ? 'over 99%' : x > 0 && x < 0.005 ? 'under 1%' : `${Math.round(x * 100)}%`);

/** The week-so-far header: which games are already in the books. */
export function weekSoFarFacts(soFar) {
  if (!soFar) return [];
  const out = [];
  if (soFar.finals.length) {
    const list = soFar.finals.map((g) => `${nflCode(g.away)} at ${nflCode(g.home)}`).join(', ');
    out.push(`THE WEEK SO FAR: this preview is written AFTER ${soFar.finals.length} NFL game${soFar.finals.length === 1 ? '' : 's'} of the week ${soFar.finals.length === 1 ? 'was' : 'were'} already played (through ${soFar.through}): ${list}. Those points are already on the board in every matchup below. Never preview those games; treat them as done.`);
  } else {
    out.push('THE WEEK SO FAR: the week has kicked off and a game is in progress; scores below are live.');
  }
  const inProgress = soFar.started.filter((g) => !soFar.finals.includes(g));
  if (inProgress.length) {
    out.push(`IN PROGRESS as this is written: ${inProgress.map((g) => `${nflCode(g.away)} at ${nflCode(g.home)}`).join(', ')}. Its points so far are in the scores below; it is not over, so do not treat it as done or preview it as if it has not started.`);
  }
  out.push('');
  return out;
}

/** One matchup's start: the score so far, who is done, how many are left. */
export function matchupSoFarFacts(soFar, aId, bId, nameOf) {
  const a = soFar?.teams.get(aId);
  const b = soFar?.teams.get(bId);
  if (!a || !b) return [];
  const left = (t) => t.left.length + t.live.length;
  const side = (id, t) => `${nameOf(id)} ${t.score.toFixed(1)} (${left(t)} starter${left(t) === 1 ? '' : 's'} still to play${t.projFinal != null ? `, projected final ${t.projFinal.toFixed(1)}` : ''})`;
  const out = [`SCORE SO FAR: ${side(aId, a)} vs ${side(bId, b)}.`];
  const done = [
    ...a.done.map((p) => ({ ...p, fid: aId })),
    ...b.done.map((p) => ({ ...p, fid: bId })),
  ].sort((x, y) => y.score - x.score).slice(0, 4);
  // A Saturday game (a few late-season weeks) can be under way when the
  // column is written at 11 AM PT: its players are mid-game, not done.
  const playing = [
    ...a.live.map((p) => ({ ...p, fid: aId })),
    ...b.live.map((p) => ({ ...p, fid: bId })),
  ].sort((x, y) => y.score - x.score).slice(0, 4);
  if (playing.length) {
    out.push(`PLAYING RIGHT NOW (game in progress as this is written, points so far): ${playing.map((p) => `${p.position === 'Def' ? '' : `${p.position} `}${p.name} (${nameOf(p.fid)}, ${nflCode(p.nflTeam)}) ${p.score.toFixed(1)}`).join('; ')}.`);
  }
  if (done.length) {
    out.push(`ALREADY PLAYED (final, do not preview): ${done.map((p) => `${p.position === 'Def' ? '' : `${p.position} `}${p.name} (${nameOf(p.fid)}) scored ${p.score.toFixed(1)}`).join('; ')}.`);
  } else {
    out.push('Neither team had a starter in the games already played: this one starts at 0-0.');
  }
  return out;
}

/** This week's NFL games, from the same `nflSchedule.json` the Sunday Ticket board reads (the full archive as a fallback). */
async function loadNflWeekGames(projectRoot, year, league, week) {
  const dir = resolveDataDir(projectRoot, year, league);
  for (const file of ['nflSchedule.json', 'nflSchedule-full.json']) {
    const games = nflWeekGames(selectWeekMatchups(await tryLoadJSON(path.join(dir, file)), week));
    if (games.length) return games;
  }
  return [];
}

/**
 * A franchise's starters for the week: the lineup it has submitted when MFL
 * has one, else its nine best projected players (what the sheet has always
 * listed).
 */
export function startersResolver(weeklyResultsRaw, week, rosterMap, projections, players) {
  const entry = (Array.isArray(weeklyResultsRaw) ? weeklyResultsRaw : [])
    .find((w) => String(w?.weeklyResults?.week) === String(week));
  const submitted = new Map(parseStartingLineups(entry).map((l) => [l.franchiseId, l.starters]));
  const toPlayer = (pid) => {
    const info = players.get(pid);
    return info ? { id: pid, espnId: info.espnId ?? null, name: info.name, position: info.position, nflTeam: info.team, proj: projections.get(pid) || 0 } : null;
  };
  return (fid) => {
    const lineup = submitted.get(fid);
    if (lineup?.length) return lineup.map(toPlayer).filter(Boolean);
    return (rosterMap[fid] || []).map(toPlayer).filter(Boolean).sort((a, b) => b.proj - a.proj).slice(0, 9);
  };
}

/** The key NFL game as one fact-sheet line. */
export function keyGameFact(game, nameOf) {
  const who = game.players.slice(0, 4)
    .map((p) => `${p.position === 'Def' ? '' : `${p.position} `}${p.name} (${nameOf(p.franchiseId)}, ${p.proj.toFixed(1)})`)
    .join(', ');
  return `KEY NFL GAME: ${nflCode(game.away)} at ${nflCode(game.home)}, ${game.projTotal.toFixed(1)} projected points from these two teams' starters — ${who}.`;
}

/** One key per pairing, order-free, so a fact-sheet MATCHUP number finds its card. */
const pairKey = (a, b) => [a, b].sort().join('-');

/**
 * Attach the model's per-game write-ups to the cards they describe (owner's
 * call, Nov 2026: the copy lives on each game's card, not in a block above
 * them). `games` is keyed by fact-sheet MATCHUP number; the cards are in
 * stakes order, so the number goes through the pairing's key. The text is
 * plain: the card renders it escaped, so a write-up can never carry markup.
 * A number with no card is dropped; a doubleheader's repeat pairing fills the
 * first card still without a story.
 */
export function attachGameStories(visuals, games, pairKeys, { closing } = {}) {
  if (!visuals?.matchups?.length) return visuals;
  const matchups = visuals.matchups.map((m) => ({ ...m }));
  for (const g of Array.isArray(games) ? games : []) {
    const key = pairKeys?.[Number(g?.matchup) - 1];
    const paragraphs = (Array.isArray(g?.paragraphs) ? g.paragraphs : [])
      .map(plainText)
      .filter(Boolean);
    if (!key || !paragraphs.length) continue;
    const card = matchups.find((m) => !m.story && pairKey(m.a.franchiseId, m.b.franchiseId) === key);
    if (card) card.story = paragraphs;
  }
  const closingText = (Array.isArray(closing) ? closing : []).map(plainText).filter(Boolean);
  return { ...visuals, matchups, ...(closingText.length ? { closing: closingText } : {}) };
}

/**
 * The playoff edition's snapshot (Brandon, 2026-12-05): the cards in the
 * slate's order (title games, then the AFL placement games, then every NIT
 * game), each carrying its round, seeds and stakes line; the title-path cards
 * also carry both teams' playoff history and Buck's note. The masthead's
 * bracket and the NIT's rules ride on `playoffEdition`.
 */
export function playoffEdition(extras, slate, { history, year, week, feed, nameOf, records = {} }) {
  // The record by a team's name is its REGULAR-SEASON record, the one it was
  // seeded on; the season-games tally would fold the playoff games in.
  const regular = (side) => (records[side.franchiseId] ? { ...side, ...records[side.franchiseId], ties: records[side.franchiseId].ties ?? 0 } : side);
  const byPair = new Map(extras.matchups.map((m) => [pairKey(m.a.franchiseId, m.b.franchiseId), m]));
  const matchups = [];
  for (const g of slate.games) {
    const m = byPair.get(pairKey(g.a.franchiseId, g.b.franchiseId));
    if (!m) continue;
    // The card's A side is the slate's A side (the better seed).
    const card = m.a.franchiseId === g.a.franchiseId ? { ...m } : flipCard(m);
    card.a = regular(card.a);
    card.b = regular(card.b);
    const withHistory = g.section !== SECTION.nit;
    const meetings = withHistory ? playoffMeetings(history, g.a.franchiseId, g.b.franchiseId) : [];
    const resumeA = withHistory ? playoffResume(history, g.a.franchiseId) : null;
    const resumeB = withHistory ? playoffResume(history, g.b.franchiseId) : null;
    card.stakes = null;
    card.gauntlet = { a: null, b: null };
    card.playoff = {
      section: g.section,
      round: g.round,
      stakes: g.stakes,
      seedA: g.a.seed,
      seedB: g.b.seed,
      poolA: g.a.pool,
      poolB: g.b.pool,
      ...(withHistory
        ? {
          meetings,
          resumeA,
          resumeB,
          buck: buckNote({ a: g.a.franchiseId, b: g.b.franchiseId, meetings, resumeA, resumeB, year }, nameOf),
        }
        : {}),
    };
    matchups.push(card);
  }
  const nit = slate.cfg?.nit;
  return {
    ...extras,
    gameOfWeek: null,
    matchups,
    moreGames: 0,
    race: null,
    raceGroups: undefined,
    playoffEdition: {
      label: editionLabel(slate),
      week,
      year,
      bracket: bracketStrip(feed, week),
      nitNote: nit ? nitDraftNote({ ...nit, prize: slate.prizes?.nit }) : null,
    },
  };
}

/** A card seen from the other side: every A/B field swapped. */
function flipCard(m) {
  const swapSeries = (s) => {
    if (!s || s.disputed) return s;
    return {
      ...s,
      aWins: s.bWins,
      bWins: s.aWins,
      playoffWins: s.playoffLosses,
      playoffLosses: s.playoffWins,
      meetings: s.meetings?.map((x) => ({ ...x, score: x.opp, opp: x.score })),
    };
  };
  return {
    ...m,
    a: m.b,
    b: m.a,
    series: swapSeries(m.series),
    recent: m.recent?.map((x) => ({ ...x, score: x.opp, opp: x.score })),
    lastFive: m.lastFive ? { a: m.lastFive.b, b: m.lastFive.a } : m.lastFive,
    gauntlet: m.gauntlet ? { a: m.gauntlet.b, b: m.gauntlet.a } : m.gauntlet,
    live: m.live ? { ...m.live, a: m.live.b, b: m.live.a } : m.live,
  };
}

/** The playoff edition's header block: what week this is and the NIT's exact stakes. */
export function playoffEditionFacts(rendered, slate, nameOf) {
  const ed = rendered.playoffEdition;
  const out = [];
  out.push(`PLAYOFF EDITION — ${ed.label} (Week ${ed.week}). This is the postseason: there is no playoff race and there are no playoff odds this week. The page opens with a playoff masthead and the bracket.`);
  const sections = [
    [SECTION.title, 'SECTION 1, THE ROAD TO THE TITLE (the AL and NL brackets and the AFL Championship)'],
    [SECTION.pride, 'SECTION 2, PLAYING FOR PRIDE (AFL placement games between playoff teams)'],
    [SECTION.nit, 'SECTION 3, THE NIT (every non-playoff team, every game)'],
  ];
  for (const [key, label] of sections) {
    const n = rendered.matchups.filter((m) => m.playoff?.section === key).length;
    if (n) out.push(`${label}: ${n} game${n === 1 ? '' : 's'}.`);
  }
  out.push('PLAYOFF GAMES AND THE DRAFT: winning or losing an AFL playoff game does nothing to a team\'s draft pick. Never connect a playoff, title or placement game to the draft.');
  if (ed.nitNote) {
    out.push(`THE NIT'S STAKES, EXACTLY (from the Constitution; never overstate them): ${ed.nitNote} The NIT is not a battle for draft picks: never say a team is playing for a pick, a higher pick, a top pick or "better draft position". At most a top-5 NIT finish MIGHT move a team up one spot in round 1.`);
  }
  out.push('');
  return out;
}

/** One playoff game's round, seeds, stakes and playoff history, as fact-sheet lines. */
export function playoffMatchupFacts(card, nameOf) {
  const po = card.playoff;
  const out = [];
  const seed = (n, pool) => (n == null ? '' : `${pool && pool !== 'NIT' ? `${pool} ` : ''}${pool === 'NIT' ? 'NIT ' : ''}seed ${n}`);
  out.push(`ROUND: ${po.round}${po.seedA != null && po.seedB != null ? ` (${seed(po.seedA, po.poolA)} vs ${seed(po.seedB, po.poolB)})` : ''}.`);
  if (po.stakes) out.push(`STAKES: ${po.stakes}`);
  if (po.resumeA || po.resumeB) {
    for (const r of [po.resumeA, po.resumeB]) {
      if (!r) continue;
      const titles = r.titles.length ? `AFL titles ${r.titles.join(', ')}` : 'no AFL titles';
      out.push(`PLAYOFF HISTORY, ${nameOf(r.franchiseId)} (current owner, since ${r.since}): ${r.trips} playoff trip${r.trips === 1 ? '' : 's'} in ${r.seasons} finished season${r.seasons === 1 ? '' : 's'}${r.lastTrip ? `, most recent ${r.lastTrip}` : ''}; ${r.wins}-${r.losses} in playoff games; ${r.finals} AFL title game${r.finals === 1 ? '' : 's'}; ${titles}.`);
    }
    if (po.meetings?.length) {
      const list = po.meetings
        .map((m) => `${m.year}, ${nameOf(m.score > m.opp ? card.a.franchiseId : card.b.franchiseId)} won ${Math.max(m.score, m.opp)}-${Math.min(m.score, m.opp)}`)
        .join('; ');
      out.push(`PLAYOFF MEETINGS: ${po.meetings.length} — ${list}.`);
    } else {
      out.push('PLAYOFF MEETINGS: none. This is their first playoff meeting under the current owners.');
    }
    if (po.buck) out.push(`BUCK'S NOTE (printed on the card from Buck Archives, the league historian; do not repeat it word for word): ${po.buck}`);
  }
  return out;
}

/**
 * The final week's exact scenarios, as fact-sheet lines (Brandon, 2026-12-09:
 * the preview lists every real scenario for the playoffs and the seeds, not
 * the NIT). The page prints the full list under the race board; the copy may
 * quote these and must not invent any other.
 */
export function scenarioFacts(sc, nameOf) {
  const lines = [
    `PLAYOFF SCENARIOS (EXACT — all ${2 ** sc.games.length} outcomes of week ${sc.week}, the last regular-season week, were checked;`,
    '  the article prints this full list under the race board. Quote these exactly; NEVER invent another scenario,',
    '  and never describe NIT or Toilet Bowl stakes as playoff stakes. "points decide" = tied on record, settled by this week\'s scores):',
  ];
  for (const [g, meta] of Object.entries(sc.groups)) {
    if (sc.groupNames?.[g]) lines.push(`  ${sc.groupNames[g]}:`);
    for (const t of sc.teams.filter((x) => x.group === g)) {
      const status = scenarioStatus(t, meta);
      if (status === 'eliminated') continue;
      const rec = sc.records?.[t.franchiseId] ? ` (${sc.records[t.franchiseId]})` : '';
      if (status === 'locked') {
        lines.push(`    ${nameOf(t.franchiseId)}${rec}: locked into the ${seedLabel(t.results[0].seeds, meta)} no matter what`);
        continue;
      }
      lines.push(`    ${nameOf(t.franchiseId)}${rec}${status === 'clinched' ? ' — has clinched a playoff spot' : ''}:`);
      for (const r of t.results) lines.push(`      ${seedLabel(r.seeds, meta)}: ${resultText(r, t.franchiseId, sc.games, nameOf)}`);
    }
    const out = sc.teams.filter((x) => x.group === g && scenarioStatus(x, meta) === 'eliminated');
    if (out.length) lines.push(`    Out of the race: ${out.map((x) => nameOf(x.franchiseId)).join(', ')}`);
  }
  const quiet = sc.games.filter((g) => !g.affects.length).length;
  if (quiet) lines.push(`  ${quiet} game${quiet === 1 ? '' : 's'} this week cannot change the playoff field or seeds.`);
  lines.push('');
  return lines;
}

/** One game's line from the exact scenarios: whose fate it moves, or that it moves nobody's. */
export function gameScenarioFacts(sc, a, b, nameOf) {
  if (!sc) return [];
  const g = sc.games.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
  if (!g) return [];
  if (!g.affects.length) return ['PLAYOFF IMPACT (exact): none — this game cannot change the playoff field or seeds.'];
  return [`PLAYOFF IMPACT (exact): this result changes the playoff fate or seed of ${g.affects.map(nameOf).join(', ')} (see PLAYOFF SCENARIOS).`];
}

/** What a game is worth, as fact-sheet lines: each side's odds now, with a win, with a loss. */
function stakesFacts(stakes, nameOf) {
  if (!stakes || stakes.swing < 0.02) return [];
  const key = stakes.kind === 'bye' ? 'bye' : 'playoff';
  // Every number is named for what it is: "at 16%" with no noun is how the
  // copy left readers guessing (owner's note, 2026-11-28).
  const what = key === 'bye' ? 'chance at a first-round bye' : 'chance to make the playoffs';
  const out = [`STAKES (simulated ${what}; this game swings it by up to ${pct(stakes.swing)}):`];
  for (const s of [stakes.a, stakes.b]) {
    if (!s) continue;
    out.push(`  ${nameOf(s.franchiseId)}: ${pct(s.now[key])} ${what} now, ${pct(s.win[key])} with a win, ${pct(s.loss[key])} with a loss`);
  }
  return out;
}

/** This season's streak and luck for both sides, as fact-sheet lines. */
function formFacts(m, nameOf) {
  const out = [];
  for (const side of [m.a, m.b]) {
    const bits = [];
    if (side.streak) bits.push(`current streak ${side.streak}`);
    if (side.luck != null && Math.abs(side.luck) >= 1.5) {
      bits.push(`${Math.abs(side.luck)} wins ${side.luck > 0 ? 'MORE' : 'FEWER'} than their weekly scores would earn against an average schedule`);
    }
    if (bits.length) out.push(`${nameOf(side.franchiseId)}: ${bits.join('; ')}`);
  }
  return out;
}

/**
 * The all-time series as fact-sheet lines, always naming the side that leads
 * (a bare "12-4" with no owner is how a record gets printed backwards).
 * A disputed series states nothing — see matchup-preview-visuals.mjs.
 */
function seriesFacts(m, nameOf, { full = false } = {}) {
  const s = m.series;
  if (!s) return ['All-time series: first meeting under the current owners'];
  if (s.disputed) return [];
  const a = nameOf(m.a.franchiseId);
  const b = nameOf(m.b.franchiseId);
  const tie = s.ties ? `-${s.ties}` : '';
  const record = s.aWins === s.bWins
    ? `dead even at ${s.aWins}-${s.bWins}${tie}`
    : s.aWins > s.bWins ? `${a} lead ${s.aWins}-${s.bWins}${tie}` : `${b} lead ${s.bWins}-${s.aWins}${tie}`;
  const out = [`All-time series (${s.games} meetings since ${s.since}): ${record}`];
  if (s.streak && s.streak.count >= 2) out.push(`Series streak: ${nameOf(s.streak.franchiseId)} have won the last ${s.streak.count} meetings`);
  if (full) {
    if (s.playoffGames) out.push(`Playoff meetings: ${s.playoffGames} (${a} ${s.playoffWins}-${s.playoffLosses})`);
    if (s.biggest) out.push(`Biggest blowout: ${nameOf(s.biggest.winnerId)} ${s.biggest.score}-${s.biggest.opp} (${s.biggest.year})`);
    if (s.closest) out.push(`Closest game: ${nameOf(s.closest.winnerId)} ${s.closest.score}-${s.closest.opp} (${s.closest.year})`);
  }
  return out;
}

// The column's own text lives in the private pack (article-prompts.mjs).
export function getSystemPrompt({ league = DEFAULT_LEAGUE_SLUG, persona } = {}) {
  return buildCachedSystem(articlePrompt('matchup-preview', 'system'), { league, persona });
}

export function getUserPrompt(factSheet) {
  return articlePrompt('matchup-preview', 'user', { FACT_SHEET: factSheet });
}

/**
 * A pick that carries a predicted final score, "My pick: X, 124-117" (whole or
 * decimal points, any dash). The score must FOLLOW the word "pick": a write-up
 * also quotes series records ("leads the series 21-16"), which are not a score.
 */
const PICK_WITH_SCORE = /\bpick\b[^]*?\b\d{2,3}(?:\.\d+)?\s*[-–—]\s*\d{2,3}(?:\.\d+)?\b/i;

/**
 * The MATCHUP numbers whose write-up names no predicted score. Owner's call
 * (Nov 2026): every game in every league gets a score with its pick — the
 * Week 10 AFL preview picked twelve winners and scored none of them.
 */
export function gamesMissingScore(aiOutput) {
  return (Array.isArray(aiOutput?.games) ? aiOutput.games : [])
    .filter((g) => !(g?.paragraphs ?? []).some((p) => PICK_WITH_SCORE.test(String(p))))
    .map((g) => g?.matchup);
}

/** The runner's one rewrite (schefter-weekly-articles.mjs): a pick without a score. */
export function correctionFor(aiOutput) {
  const missing = gamesMissingScore(aiOutput);
  if (!missing.length) return null;
  return `the pick for MATCHUP ${missing.join(', ')} has no predicted score. Every game's pick must end with a final score, winner's first, like "My pick: Team Name, 124-117."`;
}

export function validate(aiOutput) {
  const errors = [];
  if (!aiOutput.headline || aiOutput.headline.length > 100) errors.push('Headline missing or too long');
  if (!aiOutput.excerpt || aiOutput.excerpt.length > 500) errors.push('Excerpt missing or too long');
  if (!aiOutput.content || aiOutput.content.length < 1) errors.push('Missing opening paragraph');
  if (!Array.isArray(aiOutput.games) || aiOutput.games.length === 0) errors.push('Missing per-game write-ups');
  else if (gamesMissingScore(aiOutput).length) errors.push(`No predicted score for matchup ${gamesMissingScore(aiOutput).join(', ')}`);
  return errors;
}

/**
 * Where this article points, and which parts of the site it plugs.
 *
 * The broadcast guide is a plan for Sunday; the scoreboard is where Sunday
 * actually happens. The plugs are the pages that settle the arguments a
 * matchup preview starts.
 *
 * The pipeline calls this on every run. `applyArticleLinks` injects the
 * PRIMARY link if the model drops it and strips any href the model invented;
 * the `featureLink` plugs are never injected, only offered — see
 * article-links.mjs for why a forced plug is worse than no plug. Plugs for
 * pages a league does not have resolve to null and `linkList` drops them, so
 * this one list serves every league.
 */
export function relatedLinks(_enrichment, { league = 'theleague' } = {}) {
  return linkList(
    primaryLink(league, 'live-scoring', {
      label: 'the live scoreboard',
      cta: 'Follow every matchup live on the scoreboard.',
    }),
    articleLink(league, 'lineup', { label: 'your lineup' }),
    // The broadcast guide's natural landing: the four games to put on the
    // multiview each window, built from the reader's own rosters.
    featureLink(league, 'sunday-ticket', { label: 'the Sunday Ticket board' }),
    featureLink(league, 'rivalries'),
    featureLink(league, 'standings'),
    // The playoff edition's bracket lives on the Playoffs page; offered every
    // week, it is a plug the model uses only when the copy is about brackets.
    ...(LEAGUES[league]?.playoffPreview ? [featureLink(league, 'playoffs', { label: 'the playoff bracket' })] : []),
    featureLink(league, 'notifications'),
  );
}

export function buildPost(aiOutput, enrichment, articleId, { league = DEFAULT_LEAGUE_SLUG } = {}) {
  // The runner invokes this type for --league afl-fantasy too, so the
  // permalink and the feed tag must both come from the league actually
  // being written. Hardcoding them landed AFL posts in the AFL feed
  // carrying a TheLeague link and a theleague tag (issue #1086 F4).
  const slug = LEAGUES[league].slug;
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
    linkLabel: 'Read matchup preview',
    league: slug,
    authorId: 'claude',
    content: (aiOutput.content ?? []).slice(0, MAX_PARAGRAPHS),
    // The Game of the Week panel and the tale-of-the-tape cards render from
    // this snapshot (src/components/shared/matchup-preview/), taken when the
    // column was written so an old preview keeps that week's numbers.
    // Each card's write-up and the closing broadcast guide ride on the same
    // snapshot, so they render with the cards (MatchupPreviewSection).
    matchupVisuals: enrichment?.visuals
      ? attachGameStories(enrichment.visuals, aiOutput.games, enrichment.pairKeys, { closing: aiOutput.closing })
      : undefined,
  };
}

/**
 * The Saturday chat post (owner's call, Nov 2026): one line and the link,
 * after the lineup roll call (scripts/lib/lineup-broadcast.mjs) has gone out.
 * Queued by the runner and sent only once the permalink answers on the live
 * site; Saturday's one chat slot is this column's (groupme-day-plan.mjs).
 *
 * Leads with the game that has the most on the line; falls back to the Game of
 * the Week, then to a plain line. The URL goes last with nothing glued to it
 * (GroupMe autolinks trailing punctuation into a 404).
 */
export function buildGroupMePromo(post, enrichment, { league = DEFAULT_LEAGUE_SLUG, teamNames } = {}) {
  const visuals = enrichment?.visuals;
  if (!visuals?.matchups?.length) return null;
  const url = leagueUrl(LEAGUES[league], post.link);
  const nameOf = (id) => teamNames?.get?.(id) ?? enrichment?.names?.[id] ?? id;
  if (visuals.playoffEdition) return playoffPromo(visuals, nameOf, url);
  const top = [...visuals.matchups].filter((m) => m.stakes).sort((x, y) => y.stakes.swing - x.stakes.swing)[0];
  if (top && top.stakes.swing >= 0.05) {
    const key = top.stakes.kind === 'bye' ? 'bye' : 'playoff';
    const gap = (s) => (s ? Math.abs(s.win[key] - s.loss[key]) : -1);
    // Name the team whose odds this game moves most, and who stands in the way.
    const [mover, other] = gap(top.stakes.a) >= gap(top.stakes.b) ? [top.a, top.b] : [top.b, top.a];
    // No possessive: "Gridiron Geeks's" is how a team name breaks one.
    const what = key === 'bye' ? 'A first-round bye' : 'A playoff spot';
    return `🔭 Week ${visuals.week} Matchup Preview: ${what} is on the line for ${nameOf(mover.franchiseId)} against ${nameOf(other.franchiseId)}. Odds, rivalries and every game ▸ ${url}`;
  }
  const gotw = visuals.gameOfWeek != null ? visuals.matchups[visuals.gameOfWeek] : null;
  if (gotw) {
    return `🔭 Week ${visuals.week} Matchup Preview: ${nameOf(gotw.a.franchiseId)} vs ${nameOf(gotw.b.franchiseId)} headlines the slate. Odds, rivalries and every game ▸ ${url}`;
  }
  return `🔭 Week ${visuals.week} Matchup Preview: playoff odds, rivalries and every game ▸ ${url}`;
}

/**
 * The playoff edition's chat line: the edition's round, the title games by
 * name when there are two or fewer, and the NIT. Same shape as the regular
 * promo: one line, the URL last with nothing glued to it.
 */
export function playoffPromo(visuals, nameOf, url) {
  const ed = visuals.playoffEdition;
  const title = visuals.matchups.filter((m) => m.playoff?.section === SECTION.title);
  const nit = visuals.matchups.filter((m) => m.playoff?.section === SECTION.nit);
  const vs = (m) => `${nameOf(m.a.franchiseId)} vs ${nameOf(m.b.franchiseId)}`;
  let lead;
  if (title.length === 1) lead = `${vs(title[0])} for the AFL title`;
  else if (title.length === 2) lead = title.map((m) => `${vs(m)} for the ${m.playoff.round.replace(/ Championship$/, '')} title`).join(', ');
  else if (title.length) lead = `${title.length} games with a shot at the AL and NL titles on the line`;
  else {
    const final = nit.find((m) => m.playoff.round === 'NIT Championship');
    lead = final ? `${vs(final)} for the NIT title` : 'every NIT game';
  }
  const tail = title.length && nit.length ? ', plus every NIT game' : '';
  return `🏆 Week ${visuals.week} Playoff Edition, ${ed.label}: ${lead}${tail} ▸ ${url}`;
}
