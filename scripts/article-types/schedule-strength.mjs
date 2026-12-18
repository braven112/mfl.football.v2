/**
 * The Gauntlet — weekly schedule-strength column (Wednesday, both leagues).
 *
 * Unlike the other article types, the numbers are NOT computed here: the
 * Wednesday workflow runs scripts/compute-schedule-strength.mjs first, and
 * this module reads the derived JSON it wrote. Article and dashboard render
 * from the same file, so they can never disagree. The AI only adds voice.
 *
 * Note on weeks: the runner passes `week` = last COMPLETED week. The Gauntlet
 * issue is named for the UPCOMING week (completed + 1), matching the derived
 * file `schedule-strength-<year>-w<completed+1>.json`.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { buildCachedSystem } from '../article-utils/ai-client.mjs';
import { articlePrompt } from '../article-utils/article-prompts.mjs';
import { isRegularSeasonOrPlayoffs } from '../article-utils/season-guards.mjs';
import { resolveMainRepo } from '../article-utils/data-loaders.mjs';
import { LEAGUES, leagueUrl, DEFAULT_LEAGUE_SLUG } from '../../src/config/leagues-data.mjs';
import { primaryLink, featureLink, linkList } from '../article-utils/article-links.mjs';
import { gauntletApplies, lastRegularSeasonWeekOf, MIN_GAUNTLET_WEEKS } from '../../src/utils/gauntlet-window.mjs';

function leagueMeta(league) {
  const reg = LEAGUES[league];
  if (!reg) throw new Error(`Unknown league: ${league}`);
  return {
    dataRoot: reg.dataPath,
    baseUrl: `/${reg.slug}`,
    displayName: reg.name,
    /**
     * Absolute URL for a feed path. leagueUrl pins the canonical (cookie-safe)
     * host AND drops the league prefix the path carries for the shared host —
     * hand-concatenating an origin with `/theleague/news/…` ships
     * `theleague.us/theleague/news/…`, which only resolves via a 301.
     */
    publicUrl: (p) => leagueUrl(reg, p),
  };
}

const gauntletWeek = (week) => week + 1;

/** How many of the hardest schedules the column names. */
const HARDEST_COVERED = 3;
/** Two paragraphs, three at most — and each one short (owner's call, Oct 2026). */
const MAX_PARAGRAPHS = 3;
const MAX_PARAGRAPH_CHARS = 320;

export const config = {
  // League token comes from the registry's navSlug so ids stay unique if a
  // third league ever appears (a hardcoded binary suffix would collide).
  id: (year, week, league = 'theleague') =>
    `sf_${year}_gauntlet_w${String(gauntletWeek(week)).padStart(2, '0')}_${LEAGUES[league]?.navSlug ?? league}`,
  // league.json for lastRegularSeasonWeek (the final-week skip below).
  requiredData: ['league'],
  postType: 'article',
  tier: 'analysis',
  maxTokens: 1200,
};

export function guardSeason(week, year, now, { completedWeek }) {
  return isRegularSeasonOrPlayoffs(completedWeek);
}

async function loadDerived(projectRoot, league, year, week) {
  const meta = leagueMeta(league);
  const mainRepo = resolveMainRepo(projectRoot);
  const file = path.join(
    mainRepo, meta.dataRoot, 'derived',
    `schedule-strength-${year}-w${String(gauntletWeek(week)).padStart(2, '0')}.json`
  );
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

export async function buildFactSheet(data, week, year, projectRoot, { league = 'theleague' } = {}) {
  const meta = leagueMeta(league);

  // A missing derived file or an empty run-in (season over, no remaining
  // weeks) is a clean skip, not an error — returning null tells the runner
  // to exit quietly instead of failing the workflow at season end.
  let derived;
  try {
    derived = await loadDerived(projectRoot, league, year, week);
  } catch {
    console.log(`  [skip] No derived schedule-strength file for ${league} ${year} w${gauntletWeek(week)}.`);
    return null;
  }
  if (!derived.runIn?.length) {
    console.log(`  [skip] ${league} ${year} w${gauntletWeek(week)} has no remaining schedule (season complete).`);
    return null;
  }
  // One regular-season week left (or the postseason): a schedule-strength
  // column would only spotlight each team's single remaining game, so it is
  // skipped in every league (Brandon, 2026-12-11; gauntlet-window.mjs).
  // A combined-score playoff league's MFL schedule runs past its real regular
  // season with filler games (Archie's: MFL says 18, the season ends after 14),
  // so its qualifying week is the end, not MFL's (Brandon, 2026-12-17).
  const lastRegular = LEAGUES[league]?.combinedPlayoff?.qualifiersAfterWeek ?? lastRegularSeasonWeekOf(data?.league);
  if (!gauntletApplies(gauntletWeek(week), lastRegular)) {
    console.log(`  [skip] ${league} ${year} w${gauntletWeek(week)}: fewer than ${MIN_GAUNTLET_WEEKS} regular-season weeks left (regular season ends week ${lastRegular}).`);
    return null;
  }

  // The column is two short paragraphs about the top of the table and its
  // bottom, sitting under the rankings chart (owner's call, Oct 2026: the old
  // five-paragraph rundown of luck, trap weeks and movers went unread). So the
  // fact sheet carries ONLY what the copy may cover — handing the model the
  // full table is how every team ended up named. The chart shows the rest.
  const hardest = derived.runIn[0];
  const easiest = derived.runIn[derived.runIn.length - 1];
  const top = derived.runIn.slice(0, HARDEST_COVERED);
  const trendNote = (r) => r.trendDeltaRanks == null || r.trendDeltaRanks === 0
    ? ''
    : r.trendDeltaRanks > 0
      ? ` (up ${r.trendDeltaRanks} — got harder)`
      : ` (down ${Math.abs(r.trendDeltaRanks)} — got easier)`;
  const row = (r) => `  ${r.rank}. ${r.name} — difficulty ${r.difficulty}, remaining opp PPG ${r.remainingOppPpg ?? 'n/a'}${trendNote(r)}`;

  const lines = [];
  lines.push(`THE GAUNTLET — Week ${derived.week} Schedule Strength — ${meta.displayName} (${year} Season)`);
  lines.push('');
  lines.push('Difficulty is 0-100: how strong a team\'s remaining opponents are. Higher = harder road ahead.');
  lines.push(`${derived.runIn.length} teams ranked; the full table is shown above the column.`);
  lines.push('');
  lines.push('=== HARDEST REMAINING SCHEDULES ===');
  for (const r of top) lines.push(row(r));
  lines.push('');
  if (!top.includes(easiest)) {
    lines.push('=== EASIEST REMAINING SCHEDULE ===');
    lines.push(row(easiest));
    lines.push('');
  }

  const luckiest = derived.scheduleLuck.find(l => l.direction === 'lucky') ?? null;

  return {
    factSheet: lines.join('\n'),
    enrichment: {
      league,
      year: derived.year,
      week: derived.week,
      hardest: { name: hardest.name, difficulty: hardest.difficulty },
      easiest: { name: easiest.name, difficulty: easiest.difficulty },
      luckiest: luckiest ? { name: luckiest.name, record: luckiest.record } : null,
      dashboardPath: `${meta.baseUrl}/schedule-strength`,
    },
  };
}

// The column's own text lives in the private pack (article-prompts.mjs).
export function getSystemPrompt({ league = DEFAULT_LEAGUE_SLUG, persona } = {}) {
  return buildCachedSystem(articlePrompt('schedule-strength', 'system'), { league, persona });
}

export function getUserPrompt(factSheet) {
  return articlePrompt('schedule-strength', 'user', { FACT_SHEET: factSheet });
}

/**
 * Characters a reader sees: everything outside `<…>` tags. A length count only
 * — the result is never rendered, so this is deliberately not a sanitizer (a
 * regex tag-strip here is what CodeQL reads as one).
 */
function visibleLength(html) {
  let n = 0;
  let inTag = false;
  for (const ch of html) {
    if (ch === '<') inTag = true;
    else if (ch === '>') inTag = false;
    else if (!inTag) n++;
  }
  return n;
}

export function validate(aiOutput) {
  const errors = [];
  if (!aiOutput.headline || aiOutput.headline.length > 100) errors.push('Headline missing or too long');
  if (!aiOutput.excerpt || aiOutput.excerpt.length > 500) errors.push('Excerpt missing or too long');
  if (!aiOutput.content || aiOutput.content.length < 2) errors.push('Too few content paragraphs');
  if (aiOutput.content?.length > MAX_PARAGRAPHS) errors.push(`More than ${MAX_PARAGRAPHS} paragraphs (extras are dropped)`);
  for (const [i, p] of (aiOutput.content ?? []).entries()) {
    const chars = visibleLength(String(p));
    if (chars > MAX_PARAGRAPH_CHARS) errors.push(`Paragraph ${i + 1} is ${chars} chars (max ${MAX_PARAGRAPH_CHARS})`);
  }
  return errors;
}

/**
 * Where this article points, and which parts of the site it plugs.
 *
 * The column is the prose half of a rankings table that lives on its own page
 * (and is embedded above and below the copy by GauntletArticleSection). It
 * offers exactly ONE feature plug: in a two-paragraph column every plug costs
 * a sentence, and the old five-paragraph edition spent one on each of trade
 * builder, free agents, playoffs and transactions. The trade builder is the one
 * kept — it answers "my road is brutal" and resolves in every league.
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
    primaryLink(league, 'schedule-strength', {
      label: 'the Gauntlet rankings',
      cta: 'The full remaining-schedule rankings are on the Gauntlet page.',
    }),
    featureLink(league, 'trade-builder'),
  );
}

export function buildPost(aiOutput, enrichment, articleId, { league = 'theleague' } = {}) {
  const meta = leagueMeta(league);
  return {
    id: articleId,
    timestamp: new Date().toISOString(),
    type: 'article',
    category: 'articles',
    tier: config.tier,
    headline: aiOutput.headline,
    body: aiOutput.excerpt,
    franchiseIds: [],
    link: `${meta.baseUrl}/news/${articleId}`,
    linkLabel: 'Read The Gauntlet',
    league,
    authorId: 'claude',
    // Hard cap: validate() only warns, and a sixth paragraph is exactly the
    // column the owner asked to stop publishing.
    content: (aiOutput.content ?? []).slice(0, MAX_PARAGRAPHS),
    // Pointer the article page uses to render the rankings table, luck
    // callout, and trap-weeks strip from the same derived JSON.
    scheduleStrength: { year: enrichment.year, week: enrichment.week },
  };
}

/**
 * One teaser stat + the article link — never a summary. Returning a falsy
 * value skips the promo. The runner only calls this when the feed write
 * actually happened this run.
 */
export function buildGroupMePromo(post, enrichment, { league = 'theleague' } = {}) {
  const meta = leagueMeta(league);
  const { hardest, easiest, week } = enrichment;
  if (!hardest || !easiest) return null;
  // One sentence and a link — the column does the talking (owner's call,
  // Oct 2026). `easiest` stays a precondition: an edition without both ends
  // of the table is not a finished column.
  return (
    `🚨 The Gauntlet, Week ${week}: nobody has a rougher road ahead than ` +
    `${hardest.name} (${hardest.difficulty}/100) ▸ ${meta.publicUrl(post.link)}`
  );
}
