/**
 * Championship Preview — the deep dive on the two finalists, the Thursday
 * morning of the title game (Brandon, 2026-12-29), for every league whose
 * title is one head-to-head game.
 *
 * Its own article, beside the Saturday Matchup Preview rather than inside it:
 * that one covers the whole week, this one covers two teams' history with
 * each other, the opponents that mattered and each one's year in review.
 *
 * Every number comes from src/utils/championship-preview.mjs; the page draws
 * the same snapshot the fact sheet prints. Self-skips any week that is not
 * the title game, so its slot can fire every Thursday.
 *
 * AI output: { headline, excerpt, content: string[], history, a, b: string[] }
 */
import path from 'node:path';
import { loadTeams, tryLoadJSON, resolveDataDir, resolveMainRepo, flipName, normalizePosition, formatDefName } from '../article-utils/data-loaders.mjs';
import { buildCachedSystem } from '../article-utils/ai-client.mjs';
import { articlePrompt } from '../article-utils/article-prompts.mjs';
import { isRegularSeasonOrPlayoffs } from '../article-utils/season-guards.mjs';
import { primaryLink, articleLink, featureLink, linkList } from '../article-utils/article-links.mjs';
import { unprintedFacts, outOfOrder } from '../article-utils/draft-facts.mjs';
import { LEAGUES, DEFAULT_LEAGUE_SLUG, leagueUrl } from '../../src/config/leagues-data.mjs';
import { recordBook } from '../../src/utils/league-history/records.mjs';
import { buildChampionshipPreview } from '../../src/utils/championship-preview.mjs';
import { ordinal } from '../../src/utils/ordinal.mjs';
import { plainText } from '../../src/utils/article-paragraphs.mjs';

const MAX_PARAGRAPHS = 2;

export const config = {
  id: (year) => `sf_${year}_championship_preview`,
  requiredData: ['weekly-results-raw', 'weekly-results', 'players', 'league'],
  previewsUpcomingWeek: true,
  // Every league, not only those with a playoff edition: the bracket is how
  // the column knows who is in the final.
  playoffBrackets: 'every-league',
  postType: 'article',
  tier: 'standard',
  maxTokens: 10000,
  // Once a year and all about getting two seasons right: the stronger model,
  // and as many rewrites as the fact check needs.
  strong: true,
  maxRewrites: 3,
};

export function guardSeason(_week, _year, _now, { currentWeek } = {}) {
  return isRegularSeasonOrPlayoffs(currentWeek);
}

const rec = (x) => `${x.wins}-${x.losses}${x.ties ? `-${x.ties}` : ''}`;
const f2 = (n) => n.toFixed(2);
const span = (s) => (s.from === s.to ? `both games of Week ${s.from}` : `Weeks ${s.from}-${s.to}`);

/** A past playoff meeting's name. An early round says it was not the title game. */
function meetingRound(m) {
  if (!m.rounds) return m.bracket ?? 'playoffs';
  return m.round < m.rounds ? `${m.bracket} bracket, round ${m.round} of ${m.rounds}, NOT the title game` : `${m.bracket} bracket, last round`;
}

function teamFacts(t, name, nameOf, label) {
  const r = t.review;
  const game = (g) => `${f2(g.score)}-${f2(g.opp)} against ${nameOf(g.franchiseId)} in Week ${g.week}`;
  const lines = [`=== TEAM ${label}: ${name} ===`];
  lines.push(`${t.seed != null ? `No. ${t.seed} seed, ` : ''}${rec(t)} this season including playoffs, ${rec(t.vsPlayoffTeams)} against teams that made the playoffs.`);
  lines.push('ROAD TO THE FINAL:');
  for (const s of t.road) lines.push(`  Week ${s.week}, ${s.bracket} bracket${s.stage ? `, ${s.stage}` : ''}: beat ${nameOf(s.franchiseId)} ${f2(s.score)}-${f2(s.opp)}`);
  lines.push('PLAYOFF HISTORY (before this season, under the team\'s current ownership; do not mention ownership):');
  if (t.resume) lines.push(`  ${t.resume.seasons} seasons since ${t.resume.since}, ${t.resume.trips} playoff trips, ${t.resume.wins}-${t.resume.losses} in playoff games.`);
  if (!t.titleGames.length) lines.push('  This is their first title game.');
  for (const g of t.titleGames) lines.push(`  ${g.year} title game: ${g.won ? 'WON the title over' : 'lost to'} ${g.opponent} ${f2(g.score)}-${f2(g.opp)}`);
  if (!t.titleGames.some((g) => g.won)) lines.push('  Has never won the title.');
  if (r) {
    lines.push('YEAR IN REVIEW (the page charts every week and lists these; tell the story, do not recite the list):');
    lines.push(`  Averaged ${r.average.toFixed(1)} points. Top score in the league ${r.topWeeks} time${r.topWeeks === 1 ? '' : 's'}.`);
    const told = [
      [r.high.week, `SEASON HIGH: ${f2(r.high.score)} in Week ${r.high.week}, ${r.high.seasonRank === 1 ? 'the best' : `the ${ordinal(r.high.seasonRank)} best`} score by any team this season.`],
      [r.low.week, `SEASON LOW: ${f2(r.low.score)} in Week ${r.low.week}, ${ordinal(r.low.rank)} of ${r.low.of} teams that week (${r.low.results.map((x) => (x === 'W' ? 'won' : 'lost')).join(' and ')}).`],
      r.biggestWin && [r.biggestWin.week, `Biggest win: ${game(r.biggestWin)}.`],
      r.closestWin && [r.closestWin.week, `Closest win: ${game(r.closestWin)}.`],
      r.worstLoss && [r.worstLoss.week, `Worst loss: ${game(r.worstLoss)}.`],
      r.winStreak && [r.winStreak.from, `Longest win streak: ${r.winStreak.count} games, ${span(r.winStreak)}.`],
      r.losingStreak?.count > 1 && [r.losingStreak.from, `Longest losing streak: ${r.losingStreak.count} games, ${span(r.losingStreak)}.`],
      r.bestGame && [r.bestGame.week, `Best single game: ${r.bestGame.name}, ${r.bestGame.score.toFixed(1)} in Week ${r.bestGame.week}.`],
    ].filter(Boolean).sort((x, y) => x[0] - y[0]);
    lines.push('  IN THE ORDER IT HAPPENED:');
    for (const [, line] of told) lines.push(`    ${line}`);
    if (r.losingStreak?.count === 1) lines.push('  Never lost two in a row.');
    lines.push(`  Top starters by points in this lineup: ${r.leaders.map((p) => `${p.position} ${p.name} (${p.points.toFixed(1)} in ${p.starts} starts)`).join(', ')}.`);
  }
  lines.push('');
  return lines;
}

/** The whole sheet, from the snapshot the page draws. */
export function championshipFacts(p, nameOf, leagueName) {
  const [A, B] = [nameOf(p.a.franchiseId), nameOf(p.b.franchiseId)];
  const lines = [`${p.year} ${leagueName} CHAMPIONSHIP PREVIEW: ${A} vs ${B}, Week ${p.week}`, ''];
  lines.push('=== HISTORY BETWEEN THEM ===');
  const s = p.series;
  if (s && !s.disputed) {
    lines.push(`All-time series since ${s.since}: ${A} ${s.aWins} wins, ${B} ${s.bWins} wins${s.ties ? `, ${s.ties} ties` : ''}.`);
    if (s.streak) lines.push(`${nameOf(s.streak.franchiseId)} won the last ${s.streak.count}.`);
    const named = s.meetings.filter((m) => m.playoff || m.year === p.year || s.meetings.length <= 3);
    for (const m of named) {
      const [w, l] = m.score >= m.opp ? [A, B] : [B, A];
      lines.push(`  ${m.year} Week ${m.week}${m.playoff ? ` (${meetingRound(m)})` : ''}: ${w} beat ${l} ${f2(Math.max(m.score, m.opp))}-${f2(Math.min(m.score, m.opp))}`);
    }
    if (!s.meetings.some((m) => m.year === p.year)) lines.push('They have NOT met this season.');
  } else {
    lines.push('They have never met.');
  }
  lines.push('');
  lines.push('=== OPPONENTS THAT MATTERED (the page shows these games) ===');
  for (const [name, h] of [[A, p.opponents.a], [B, p.opponents.b]]) {
    if (!h) continue;
    const opp = nameOf(h.franchiseId);
    lines.push(h.kind === 'avenged' ? `${opp} beat ${name} earlier this season, and ${name} then knocked them out of the playoffs:` : `The closest playoff win for ${name} came against ${opp}:`);
    for (const g of h.games) lines.push(`  Week ${g.week}${g.round ? ` (${g.round})` : ''}: ${name} ${g.result === 'W' ? 'won' : g.result === 'L' ? 'lost' : 'tied'} ${f2(g.score)}-${f2(g.opp)}`);
  }
  const [ha, hb] = [p.opponents.a, p.opponents.b];
  if (ha && hb && ha.franchiseId !== hb.franchiseId) lines.push(`${nameOf(ha.franchiseId)} and ${nameOf(hb.franchiseId)} are two different teams, one for each finalist.`);
  if (p.opponents.split) {
    const { franchiseId, a, b } = p.opponents.split;
    const did = (name, x) => `${name} ${x.result === 'W' ? 'beat them' : 'lost to them'} by ${Math.abs(x.margin).toFixed(1)}${x.games > 1 ? ' a game' : ''}`;
    lines.push(`The team that split them, ${nameOf(franchiseId)}: ${did(A, a)}, ${did(B, b)}.`);
  }
  lines.push('');
  // The defending champion's angle, only when one is playing.
  const defending = [p.a, p.b].find((t) => t.titleGames.some((g) => g.won && g.year === p.year - 1));
  if (defending) {
    lines.push(`DEFENDING CHAMPION: ${nameOf(defending.franchiseId)} won last year. ${p.lastRepeat ? `The last team to win back-to-back titles: ${p.lastRepeat.name}, ${p.lastRepeat.years.join(' and ')} (the most recent, not necessarily the only one).` : 'No team has ever won back-to-back titles.'}`);
    lines.push('');
  }
  return [...lines, ...teamFacts(p.a, A, nameOf, 'A'), ...teamFacts(p.b, B, nameOf, 'B')].join('\n');
}

export async function buildFactSheet(data, week, year, projectRoot, { league = DEFAULT_LEAGUE_SLUG } = {}) {
  const dataPath = path.join(resolveMainRepo(projectRoot), LEAGUES[league].dataPath);
  const dataset = await tryLoadJSON(path.join(dataPath, 'derived', 'league-history.json'));
  if (!dataset || !data.playoffBrackets) {
    console.warn(`  [skip] No ${dataset ? 'playoff brackets' : 'League History dataset'} for ${league}.`);
    return null;
  }
  const players = new Map();
  for (const p of data.players.players.player) {
    if (!p.id) continue;
    const position = normalizePosition(p.position);
    players.set(String(p.id), { name: position === 'Def' ? formatDefName(p.name) : flipName(p.name), position, nflTeam: p.team ?? '', espnId: p.espn_id || null });
  }
  // A past playoff meeting is named from that season's own brackets.
  const feeds = new Map();
  for (const { y } of dataset.seasons) {
    if (y !== year) feeds.set(y, await tryLoadJSON(path.join(resolveDataDir(projectRoot, y, league), 'playoff-brackets.json')));
  }
  const preview = buildChampionshipPreview({
    leagueSlug: league,
    feed: data.playoffBrackets,
    weeklyResults: data['weekly-results'],
    weeklyResultsRaw: data['weekly-results-raw'],
    ix: recordBook(dataset).ix,
    players,
    year,
    week,
    feedOf: (y) => feeds.get(y) ?? null,
  });
  if (!preview) {
    console.log(`  [skip] Week ${week} is not ${league}'s title game.`);
    return null;
  }
  const teams = await loadTeams(projectRoot, league);
  const names = Object.fromEntries([...teams.entries()].map(([id, t]) => [id, t.name ?? id]));
  const { road: _a, ...a } = preview.a;
  const { road: _b, ...b } = preview.b;
  return {
    factSheet: championshipFacts(preview, (id) => names[id] ?? id, LEAGUES[league].name),
    enrichment: { preview: { ...preview, a, b }, names },
  };
}

export function getSystemPrompt({ league = DEFAULT_LEAGUE_SLUG, persona } = {}) {
  return buildCachedSystem(articlePrompt('championship-preview', 'system'), { league, persona });
}

export function getUserPrompt(factSheet) {
  return articlePrompt('championship-preview', 'user', { FACT_SHEET: factSheet });
}

const SECTIONS = ['history', 'a', 'b'];
const missingSections = (ai) => SECTIONS.filter((k) => !Array.isArray(ai?.[k]) || !ai[k].length);

/** Every paragraph that says something the sheet does not, or tells a season out of order. */
function factProblems(ai, sheet) {
  const out = [];
  for (const key of ['headline', 'excerpt']) {
    const bad = unprintedFacts(ai?.[key], sheet);
    if (bad.length) out.push({ key, why: `${key} says ${bad.join(', ')}, which the fact sheet does not` });
  }
  for (const key of ['content', ...SECTIONS]) {
    const list = Array.isArray(ai?.[key]) ? ai[key] : [];
    list.forEach((p, index) => {
      const bad = unprintedFacts(p, sheet);
      if (bad.length) out.push({ key, index, why: `"${key}" paragraph ${index + 1} says ${bad.join(', ')}, which the fact sheet does not` });
    });
    if (key !== 'a' && key !== 'b') continue;
    for (const o of outOfOrder(list)) out.push({ key, index: o.index, why: `"${key}" paragraph ${o.index + 1} goes back to ${o.said} after Week ${o.after}: tell that season in week order` });
  }
  return out;
}

/** What the runner sends back for a rewrite: a missing section, or a wrong fact. */
export function correctionFor(aiOutput, { factSheet } = {}) {
  const missing = missingSections(aiOutput);
  if (missing.length) return `the draft has no ${missing.map((k) => `"${k}"`).join(' or ')} paragraphs. Every one of "history", "a" and "b" is required.`;
  const problems = factSheet ? factProblems(aiOutput, factSheet) : [];
  return problems.length ? `${problems.map((p) => p.why).join('. ')}. Fix only that and keep the rest.` : null;
}

/** Out of rewrites: a paragraph still wrong is cut (the page's charts carry its section), a wrong headline or teaser is replaced. */
export function dropWrong(aiOutput, { factSheet, enrichment }) {
  const problems = factProblems(aiOutput, factSheet);
  const { preview, names } = enrichment;
  const plain = `${names[preview.a.franchiseId]} vs ${names[preview.b.franchiseId]} for the title`;
  for (const key of new Set(problems.map((p) => p.key))) {
    const bad = new Set(problems.filter((p) => p.key === key).map((p) => p.index));
    aiOutput[key] = Array.isArray(aiOutput[key]) ? aiOutput[key].filter((_, i) => !bad.has(i)) : plain;
  }
  if (!aiOutput.content?.length) aiOutput.content = [`<p>${plain}.</p>`];
  return problems.map((p) => p.why);
}

export function validate(aiOutput) {
  const errors = [];
  if (!aiOutput.headline || aiOutput.headline.length > 100) errors.push('Headline missing or too long');
  if (!aiOutput.excerpt || aiOutput.excerpt.length > 500) errors.push('Excerpt missing or too long');
  if (!aiOutput.content || aiOutput.content.length < 1) errors.push('Missing opening paragraph');
  if (missingSections(aiOutput).length) errors.push(`Missing sections: ${missingSections(aiOutput).join(', ')}`);
  return errors;
}

/** The bracket first; then the pages this column's history comes from. */
export function relatedLinks(_enrichment, { league = DEFAULT_LEAGUE_SLUG } = {}) {
  return linkList(
    primaryLink(league, 'playoffs', { label: 'the playoff bracket', cta: 'See the road both teams took on the playoff bracket.' }),
    articleLink(league, 'live-scoring', { label: 'the live scoreboard' }),
    featureLink(league, 'rivalries'),
    featureLink(league, 'franchises'),
    featureLink(league, 'records'),
  );
}

export function buildPost(aiOutput, enrichment, articleId, { league = DEFAULT_LEAGUE_SLUG } = {}) {
  const { slug } = LEAGUES[league];
  const preview = enrichment?.preview;
  const plain = (list) => (list ?? []).map((p) => plainText(p)).filter(Boolean);
  return {
    id: articleId,
    timestamp: new Date().toISOString(),
    type: 'article',
    category: 'articles',
    tier: config.tier,
    headline: aiOutput.headline,
    body: aiOutput.excerpt,
    franchiseIds: preview ? [preview.a.franchiseId, preview.b.franchiseId] : [],
    link: `/${slug}/news/${articleId}`,
    linkLabel: 'Read championship preview',
    league: slug,
    authorId: 'claude',
    content: (aiOutput.content ?? []).slice(0, MAX_PARAGRAPHS),
    championship: preview ? { ...preview, stories: Object.fromEntries(SECTIONS.map((k) => [k, plain(aiOutput[k])])) } : undefined,
  };
}

/** Thursday's chat post: the matchup and the link, URL last (GroupMe autolinks what follows it). */
export function buildGroupMePromo(post, enrichment, { league = DEFAULT_LEAGUE_SLUG } = {}) {
  const { preview, names } = enrichment;
  return `🏆 ${LEAGUES[league].name} Championship: ${names[preview.a.franchiseId]} vs ${names[preview.b.franchiseId]}. Their history, the teams they had to get past and both seasons in review ▸ ${leagueUrl(LEAGUES[league], post.link)}`;
}
