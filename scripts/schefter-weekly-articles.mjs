#!/usr/bin/env node
/**
 * Schefter Weekly Articles — Central Entry Point
 *
 * Generates automated Schefter articles by type. Each article type follows
 * the same pipeline: load data → build fact sheet → AI voice → validate → feed append.
 *
 * ALL data is pre-resolved by deterministic fact sheet builders.
 * The AI only adds voice/commentary — it never interprets raw data.
 *
 * Usage:
 *   node scripts/schefter-weekly-articles.mjs --type waiver-pickups [--week 3] [--year 2026] [--dry-run | --draft]
 *
 * Article types:
 *   waiver-pickups      waiver run + FCFS pickups around it (Thursday morning)
 *   weekend-preview     Upcoming NFL weekend (Friday)
 *   matchup-preview     Fantasy matchups + broadcast guide (Saturday)
 *   cut-watch           Teams over roster limit (Sundays, Jul 15–Aug 16)
 *   championship-preview The two finalists, in depth (title-game Thursday)
 *   championship-recap  Season champion (manual)
 *   playoff-wrap        Combined-playoff weekly wrap (Archie's, its own schedule)
 *   draft-grades        Rookie draft grade cards (manual)
 *   team-grades         Pre-season roster grades (manual)
 *
 * Environment:
 *   ANTHROPIC_API_KEY — Required for Schefter voice generation
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadJSON, tryLoadJSON, resolveDataDir, getFeedPath, loadTeams, fetchLiveTransactions, fetchLiveScoring, fetchLiveProjections, fetchLivePlayoffBrackets } from './article-utils/data-loaders.mjs';
import { getSeasonYear, getCurrentNFLWeek, getCompletedWeek } from './article-utils/week-resolver.mjs';
import { callAnthropic } from './article-utils/ai-client.mjs';
import { isDuplicate, appendToFeed, replaceInFeed } from './article-utils/feed-writer.mjs';
import {
  findForeignLeagueNamesInPost,
  scrubPostLeagueNames,
  ownLeagueLabel,
} from '../src/utils/league-name-guard.mjs';
import { enqueueAnnounce } from './lib/announce-queue.mjs';
import { loadLeaguePersona } from './lib/persona-store.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';
import { isDefaultPersona } from '../src/utils/persona.mjs';
import { callbackLinks, lanesForNews, pickBeatExamples, recentPersonaOpeners } from './lib/beat-reporter-examples.mjs';
import { VALID_LEAGUES, leagueWritesType } from './lib/article-leagues.mjs';
import { withLinkDirective, applyArticleLinks } from './article-utils/article-links.mjs';
import { MissingPromptError } from './article-utils/article-prompts.mjs';
import { reviewDraft } from './article-utils/fact-check.mjs';
import { loadArticleRules, publishedSentences, recordReview, writerNotes } from './article-utils/article-rules.mjs';
import { playerPositions } from './article-utils/draft-facts.mjs';
import { plain } from './article-utils/draft-sentences.mjs';

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));


/** The league feed's posts, or none (a missing or unreadable feed). */
async function readFeedPosts(feedPath) {
  try {
    const feed = JSON.parse(await fs.readFile(feedPath, 'utf8'));
    return Array.isArray(feed?.posts) ? feed.posts : [];
  } catch {
    return [];
  }
}

/** Every name each team in the league's config goes by. */
async function leagueTeams(league) {
  try {
    const raw = JSON.parse(await fs.readFile(path.join(projectRoot, LEAGUES[league].configPath), 'utf8'));
    return (raw.teams ?? []).map((t) => [t.name, t.nameMedium].filter(Boolean)).filter((n) => n.length);
  } catch {
    return [];
  }
}

/** This column's previous edition: the newest other post whose id differs only in its numbers. */
function previousEdition(posts, articleId) {
  const shape = (id) => String(id).replace(/\d+/g, '#');
  return posts
    .filter((p) => p.id !== articleId && shape(p.id) === shape(articleId))
    .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)))[0] ?? null;
}

const VALID_TYPES = [
  'waiver-pickups',
  'weekend-preview',
  'matchup-preview',
  'cut-watch',
  'championship-preview',
  'championship-recap',
  'draft-grades',
  'team-grades',
  'schedule-strength',
  // Offseason, once per league per season. Self-guards on the locked reveal
  // AND on the commissioner's paste having landed in MFL, so it can be run
  // daily and stays a no-op until both are true.
  'schedule-release',
  // Combined-playoff weekly wrap (Archie's), on that league's own schedule.
  'playoff-wrap',
];

// Which leagues, and which types per league: scripts/lib/article-leagues.mjs.
// archies (a package league) is The Gauntlet only, and its chat is Slack, so
// it has no GroupMe bot below.

// Per-league Schefter GroupMe bot env vars. Roger's bots are never a
// fallback — if the Schefter bot id is unset, the promo is skipped.
const GROUPME_BOT_ENV = {
  theleague: 'GROUPME_SCHEFTER_BOT_ID',
  'afl-fantasy': 'GROUPME_AFL_SCHEFTER_BOT_ID',
};

// ── CLI Parsing ──

function parseArgs() {
  const args = process.argv.slice(2);
  const opts = { type: null, week: null, year: null, dryRun: false, draft: false, replace: false, league: 'theleague' };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--type': opts.type = args[++i]; break;
      case '--week': opts.week = parseInt(args[++i], 10); break;
      case '--year': opts.year = parseInt(args[++i], 10); break;
      case '--league': opts.league = args[++i]; break;
      case '--dry-run': opts.dryRun = true; break;
      // Write the column for real, print it, publish nothing.
      case '--draft': opts.draft = true; break;
      // Re-write a column that already published WRONG, same id, in place.
      // Only with an explicit --week: a re-run is a deliberate act on one
      // named week, never something a scheduled tick can do.
      case '--replace': opts.replace = true; break;
    }
  }

  if (!opts.type || !VALID_TYPES.includes(opts.type)) {
    console.error(`Usage: node scripts/schefter-weekly-articles.mjs --type <type> [--league <league>] [--week N] [--year N] [--dry-run | --draft]`);
    console.error(`Valid types: ${VALID_TYPES.join(', ')}`);
    process.exit(1);
  }

  if (!VALID_LEAGUES.includes(opts.league)) {
    console.error(`Unknown --league ${opts.league}. Valid leagues: ${VALID_LEAGUES.join(', ')}`);
    process.exit(1);
  }

  if (!leagueWritesType(opts.league, opts.type)) {
    console.error(`${opts.league} does not get "${opts.type}" articles (scripts/lib/article-leagues.mjs).`);
    process.exit(1);
  }

  return opts;
}

// ── Data File Loader ──

const DATA_FILE_MAP = {
  'weekly-results-raw': 'weekly-results-raw.json',
  'weekly-results': 'weekly-results.json',
  'standings': 'standings.json',
  'transactions': 'transactions.json',
  'rosters': 'rosters.json',
  'projectedScores': 'projectedScores.json',
  'players': 'players.json',
  'league': 'league.json',
  'draftResults': 'draftResults.json',
  // schedule-release compares the LIVE schedule against the locked reveal to
  // decide whether the commissioner's paste has landed yet.
  'schedule': 'schedule.json',
};

async function loadDataFiles(dataDir, keys) {
  const data = {};
  await Promise.all(keys.map(async key => {
    const fileName = DATA_FILE_MAP[key];
    if (!fileName) throw new Error(`Unknown data key: ${key}`);
    data[key] = await loadJSON(path.join(dataDir, fileName));
  }));
  return data;
}

/**
 * The module that writes `type` for this league and week, when it is not the
 * type's own: the combined-playoff edition takes a combined-playoff league's
 * Saturday preview past its qualifying week. Null = the type's own module.
 */
// The Saturday preview becomes the combined-playoff preview for a league
// whose playoffs are combined points (no head-to-head games).
async function editionModule(type, league, week) {
  if (type !== 'matchup-preview') return null;
  const edition = await import('./article-editions/combined-playoff-preview.mjs');
  return edition.editionApplies(league, week) ? edition : null;
}

// Types whose module lives outside article-types/ (a league-specific column).
const TYPE_MODULES = {
  'playoff-wrap': './article-editions/combined-playoff-wrap.mjs',
};

/** A headline, teaser or opener the fact check cut gets plain words, never a blank. */
function fillCut(ai, title) {
  if (!plain(ai.headline)) ai.headline = title;
  const body = [ai.content, ai.intro].find((v) => Array.isArray(v) && v.length);
  if (!plain(ai.excerpt)) ai.excerpt = body ? plain(body[0]) : `${title}.`;
  if (Array.isArray(ai.content) && !ai.content.length) ai.content = [`<p>${plain(ai.excerpt)}</p>`];
}

// ── Main Pipeline ──

async function main() {
  const opts = parseArgs();
  const { type, dryRun, league } = opts;

  console.log(`\n🎙️ Schefter Article Generator — ${type} (${league})\n`);

  // Step 1: Resolve year + week
  const year = opts.year ?? getSeasonYear();
  const dataDir = resolveDataDir(projectRoot, year, league);

  // Load weekly results for completed week detection
  let weeklyResults;
  try {
    weeklyResults = await loadJSON(path.join(dataDir, 'weekly-results.json'));
  } catch {
    weeklyResults = { weeks: [] };
  }

  // League-aware completeness threshold: a week only counts as complete once
  // every franchise has a score (16 for TheLeague, 24 for AFL). Use the
  // league config's team count — the SAME source compute-schedule-strength
  // uses — so both scripts always resolve the same week (a mismatch makes
  // the article look for a derived file compute never wrote).
  let franchiseCount = 16;
  try {
    franchiseCount = (await loadTeams(projectRoot, league)).size || 16;
  } catch { /* keep default */ }

  const completedWeek = getCompletedWeek(weeklyResults, franchiseCount);
  const currentWeek = getCurrentNFLWeek(year);
  // Step 2: Dynamic import of article type module
  let mod = await import(TYPE_MODULES[type] ?? `./article-types/${type}.mjs`);

  // A column that previews the coming games targets the week AFTER the last
  // completed one. Targeting completedWeek itself had the Friday and Saturday
  // previews write up a week whose games were already final (the Oct 24
  // "Week 6 Preview" quoted records that included Week 6).
  const week = opts.week ?? (mod.config.previewsUpcomingWeek ? completedWeek + 1 : completedWeek);

  // A combined-score playoff league (registry `combinedPlayoff`, Archie's) has
  // no real head-to-head games after its qualifying week, so its Saturday
  // preview for those weeks is the combined-playoff edition: the race, the
  // Skins game, the map and the contenders (Brandon, 2026-12-18). Same slot,
  // same article id; only the column changes.
  const edition = await editionModule(type, league, week);
  if (edition) {
    console.log(`  [edition] ${league} Week ${week}: the combined-playoff preview replaces the matchup preview.`);
    mod = edition;
  }

  console.log(`  Season: ${year} | Current NFL week: ${currentWeek} | Last completed: ${completedWeek} | Target week: ${week}`);

  // Step 3: Season guard.
  //
  // `--week` waives it — a manual "generate week 5's recap now" is deliberate,
  // and the guard would refuse because we are past week 5. But that waiver is
  // only meaningful for a type whose id actually VARIES by week. For a
  // once-per-season column (schedule-release, draft-grades, team-grades,
  // championship-recap) or a date-scoped one (cut-watch), `--week` changes
  // nothing about the article it would write, so letting it buy a guard
  // bypass hands an operator a silent way to publish the preseason schedule
  // column in December. Derived rather than declared: a flag on each type is
  // one more thing to forget, and the id function already knows the answer.
  // tests/schefter-once-per-season-dedupe.test.ts pins the classification for
  // every type, so an id change that flips one is a test failure, not a
  // behaviour change nobody noticed.
  //
  // Probed THREE times, not two: cut-watch builds its id from `new Date()`, so
  // a run that crosses midnight between two calls would see two different ids
  // and read a date-scoped type as week-scoped. Re-probing week 1 catches that
  // drift and falls back to "does not vary", which runs the guard — the safe
  // direction.
  const idAtWeek1 = mod.config.id(year, 1, league);
  const idAtWeek2 = mod.config.id(year, 2, league);
  const idVariesByWeek = idAtWeek1 !== idAtWeek2 && idAtWeek1 === mod.config.id(year, 1, league);
  if (opts.week != null && !idVariesByWeek) {
    console.log(`  [note] --week does not apply to "${type}" (its id ignores the week) — running the season guard anyway.`);
  }
  const guardResult = opts.week != null && idVariesByWeek
    ? true
    : mod.guardSeason(week, year, new Date(), { completedWeek, currentWeek, league });
  if (guardResult === false) {
    console.log('  [skip] Outside valid window for this article type. Exiting cleanly.');
    return;
  }

  // Step 4: Generate deterministic article ID
  const articleId = mod.config.id(year, week, league);
  console.log(`  Article ID: ${articleId}`);

  // Step 5: Dedup check
  const feedPath = getFeedPath(projectRoot, league);
  if (opts.replace && opts.week == null) {
    console.error('--replace needs an explicit --week.');
    process.exit(1);
  }
  if (opts.replace) {
    console.log(`  [replace] Re-writing ${articleId} in place.`);
  } else if (!opts.draft && await isDuplicate(feedPath, articleId)) {
    console.log(`  [skip] Article ${articleId} already exists in feed. Exiting.`);
    return;
  }

  // Step 6: Load required data files
  console.log(`  Loading data: ${mod.config.requiredData.join(', ')}`);
  const data = await loadDataFiles(dataDir, mod.config.requiredData);

  // Transactions come from MFL LIVE: the committed copy is held back by the
  // roster sync and can be days old (see fetchLiveTransactions). The disk
  // copy is only a fallback, and a type can tell which one it got from
  // `data.transactionsSource` — the waiver column refuses to call a week
  // empty off a stale copy.
  if (mod.config.requiredData.includes('transactions')) {
    try {
      data.transactions = await fetchLiveTransactions(league, year);
      data.transactionsSource = 'live';
    } catch (err) {
      console.warn(`  [warn] live MFL transactions unavailable (${err.message}); using the committed copy, which may be stale.`);
      data.transactionsSource = 'disk';
    }
    const rows = data.transactions?.transactions?.transaction ?? [];
    const newest = rows.reduce((m, t) => Math.max(m, parseInt(t.timestamp, 10) || 0), 0);
    console.log(`  Transactions: ${rows.length} rows (${data.transactionsSource}), newest ${newest ? new Date(newest * 1000).toISOString() : 'none'}`);
  }

  // The week so far, from MFL LIVE (Nov 2026): a column that runs after the
  // week's first NFL games (the Saturday preview) starts from their points.
  // Unavailable is not fatal — the column is then the plain pre-week preview.
  if (mod.config.liveScoring) {
    try {
      data.liveScoring = await fetchLiveScoring(league, year, week);
    } catch (err) {
      console.warn(`  [warn] live MFL scoring unavailable (${err.message}); writing without the games already played.`);
      data.liveScoring = null;
    }
    // The projections must be THIS week's: the committed copy is whichever
    // week the roster sync fetched last (it held Week 13 on Week 12's Saturday).
    if (data.projectedScores && String(data.projectedScores.projectedScores?.week) !== String(week)) {
      try {
        data.projectedScores = await fetchLiveProjections(league, year, week);
      } catch (err) {
        console.warn(`  [warn] week ${week} projections unavailable (${err.message}); the committed copy is week ${data.projectedScores.projectedScores?.week}.`);
      }
    }
  }

  // The playoff brackets, from MFL LIVE (Dec 2026): a playoff round fills in
  // only once the one before it is final, after the roster sync may have run.
  // Only a league with a playoff edition asks, unless the column needs the
  // bracket in every league; the committed copy is the fallback.
  if (mod.config.playoffBrackets === 'every-league' || (mod.config.playoffBrackets && LEAGUES[league]?.playoffPreview)) {
    try {
      data.playoffBrackets = await fetchLivePlayoffBrackets(league, year);
    } catch (err) {
      console.warn(`  [warn] live MFL playoff brackets unavailable (${err.message}); using the committed copy.`);
      data.playoffBrackets = await tryLoadJSON(path.join(dataDir, 'playoff-brackets.json'));
    }
  }

  // Also load broadcast mappings if needed
  if (mod.config.requiredData.includes('broadcast-mappings')) {
    const mainRepo = projectRoot.includes('.claude/worktrees/')
      ? projectRoot.replace(/\.claude\/worktrees\/[^/]+$/, '')
      : projectRoot;
    data['broadcast-mappings'] = await loadJSON(
      path.join(mainRepo, 'data', 'theleague', 'broadcast-mappings.json')
    );
  }

  // Step 7: Build fact sheet (deterministic — no AI). A null return is a
  // clean skip (e.g. schedule-strength at season end).
  console.log('  Building fact sheet...');
  const factSheetResult = await mod.buildFactSheet(data, week, year, projectRoot, { league });
  if (!factSheetResult) {
    console.log('  [skip] Fact sheet builder declined to run. Exiting cleanly.');
    return;
  }
  const { factSheet, enrichment } = factSheetResult;

  if (dryRun) {
    // Print the sheet the model would actually see, link directive included —
    // a dry run that hides the directive can't catch a bad link.
    console.log('\n--- FACT SHEET (dry run) ---\n');
    console.log(withLinkDirective(factSheet, mod.relatedLinks(enrichment, { league }) ?? []));
    console.log('\n--- END FACT SHEET ---');
    return;
  }

  // Step 8: Resolve where this article points, then call Anthropic.
  //
  // `mod.relatedLinks` is called UNCONDITIONALLY and on purpose: the interface
  // test derives its required-export list by reading this file, so an article
  // type that does not declare its links fails the suite rather than
  // publishing prose the reader can't act on (article-utils/article-links.mjs).
  const links = mod.relatedLinks(enrichment, { league }) ?? [];
  console.log(`  Links: ${links.map((l) => l.href).join(', ') || 'none'}`);

  // The commissioner may have renamed the writer (src/utils/persona.mjs).
  // An unset or unreadable setting resolves to Schefter, byte-for-byte.
  const persona = await loadLeaguePersona(league);
  console.log(`  Generating article as ${persona.name} (${persona.source})...`);
  // A writer with its own voice (not Schefter, whose prompt stays
  // byte-for-byte) also gets delivery examples picked by the article type,
  // the openers of its last posts, and its own recent columns to call back to.
  const ownVoice = !isDefaultPersona(persona);
  const feedPosts = await readFeedPosts(feedPath);
  const teamNames = await leagueTeams(league);
  const promptPersona = ownVoice
    ? {
      ...persona,
      examples: pickBeatExamples({ lanes: lanesForNews(type), count: 3 }),
      recentOpeners: recentPersonaOpeners(feedPosts, teamNames.map(([name]) => name)),
    }
    : persona;
  if (ownVoice) links.push(...callbackLinks(feedPosts, { excludeId: articleId }));
  // The column's text lives in the private beat-reporter pack; without it the
  // column is skipped rather than written without its rules (article-prompts.mjs).
  // What earlier columns got wrong, for the writer and for the fact check.
  const learned = await loadArticleRules(projectRoot);
  const known = {
    players: playerPositions(data.players ?? await tryLoadJSON(path.join(dataDir, 'players.json'))),
    teams: teamNames,
  };
  const previous = previousEdition(feedPosts, articleId);
  let review = null;
  let systemPrompt;
  let userPrompt;
  try {
    systemPrompt = mod.getSystemPrompt({ league, persona: promptPersona });
    userPrompt = mod.getUserPrompt(withLinkDirective(factSheet, links))
      + writerNotes(learned, { league, type, id: articleId });
  } catch (err) {
    if (!(err instanceof MissingPromptError)) throw err;
    console.warn(`  [skip] ${err.message} — not writing ${type} without it. Exiting cleanly.`);
    return;
  }
  // Generate → validate → build → link. Wrapped so the league-name check below
  // can run it a second time with a correction note.
  const generate = async (prompt, { rewrites = mod.config.maxRewrites ?? 1 } = {}) => {
    const aiOutput = await callAnthropic(systemPrompt, prompt, mod.config.maxTokens, { strong: mod.config.strong });
    console.log(`  Headline: ${aiOutput.headline}`);

    // A type may name a must-have the draft left out (the Matchup Preview's
    // score in every pick, owner's call Nov 2026) or a fact it got wrong; the
    // draft is rewritten with that named, ONCE unless the type asks for more.
    const correction = rewrites > 0 && typeof mod.correctionFor === 'function' ? mod.correctionFor(aiOutput, { factSheet }) : null;
    if (correction) {
      console.warn(`  [correction] ${correction} — rewriting.`);
      return generate(
        `${prompt}${mod.config.maxRewrites ? `\n\nYOUR LAST DRAFT:\n${JSON.stringify(aiOutput)}` : ''}\n\nCORRECTION: ${correction}`,
        { rewrites: rewrites - 1 },
      );
    }
    if (typeof mod.dropWrong === 'function') {
      for (const cut of mod.dropWrong(aiOutput, { factSheet, enrichment })) console.warn(`  [cut] ${cut}`);
    }

    // Step 9: check every sentence against the fact sheet. A wrong one is
    // rewritten or cut. A check that breaks falls back on its code checks
    // and never stops the column (article-utils/fact-check.mjs).
    review = await reviewDraft({
      draft: aiOutput,
      factSheet: withLinkDirective(factSheet, links),
      system: systemPrompt,
      strong: mod.config.strong,
      rules: learned.rules,
      known,
      previous: previous ? publishedSentences({ posts: [previous] }).join(' ') : '',
    });
    fillCut(aiOutput, `Week ${week} ${type.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')}`);

    const errors = mod.validate(aiOutput);
    if (errors.length > 0) {
      console.warn('  Validation warnings:', errors);
    } else {
      console.log('  Validation passed');
    }

    // Step 10: Build post
    const post = mod.buildPost(aiOutput, enrichment, articleId, { league });

    // The model was asked for links in step 8; this is what makes them true.
    // Invented hrefs are unwrapped and a dropped primary link is injected, so a
    // linkless (or 404-carrying) article cannot reach the feed. Notices are
    // logged rather than swallowed — a run that keeps injecting means the
    // prompt is losing to the model and the directive needs rewording.
    const { notices } = applyArticleLinks(post, links, { league });
    for (const notice of notices) console.warn(`  [links] ${notice}`);
    return post;
  };

  let post = await generate(userPrompt);

  // Another league's name never publishes (src/utils/league-name-guard.mjs).
  // The owner's rule: regenerate ONCE with the slip named, then — if the
  // model does it again — rewrite the name to this league's own. Either way
  // the post that reaches the feed is clean.
  const foreign = findForeignLeagueNamesInPost(post, league);
  if (foreign.length) {
    console.warn(`  [league-name] Draft named another league (${foreign.join(', ')}) — regenerating once.`);
    post = await generate(
      `${userPrompt}\n\nCORRECTION: your previous draft named a different league (${foreign.map((n) => `"${n}"`).join(', ')}). ` +
        `Rewrite it without that name, and call this league ${ownLeagueLabel(league)}.`,
    );
  }
  const scrubbed = scrubPostLeagueNames(post, league);
  if (scrubbed.length) console.warn(`  [league-name] Rewrote another league's name in: ${scrubbed.join(', ')}`);

  const learn = (dryRun) => recordReview(projectRoot, {
    id: articleId,
    league,
    type,
    review,
    published: publishedSentences({ posts: feedPosts }),
    names: teamNames.flat(),
    dryRun,
  });

  if (opts.draft) {
    await learn(true);
    console.log('\n--- DRAFT (nothing published) ---\n');
    console.log(JSON.stringify(post, null, 2));
    console.log('\n--- END DRAFT ---');
    return;
  }

  const written = opts.replace ? await replaceInFeed(feedPath, post) : await appendToFeed(feedPath, post);
  if (written) {
    console.log(`\n✅ Article "${post.headline}" appended to feed.`);
    await learn(false);
  }

  // Step 11: ENQUEUE the announcement — do not send it here.
  //
  // This step used to post the GroupMe promo and the push the moment
  // `appendToFeed` resolved. But that write is a file in the Actions runner:
  // the commit lands in a later workflow step and Vercel then has to build, so
  // for the next few minutes the permalink we were advertising did not exist
  // and `news/[id].astro` redirected every owner who tapped it to the Schefter
  // index. `schefter-announce-pending.mjs` runs after the push, waits for the
  // page to answer 200, and sends then. See scripts/lib/await-published.mjs.
  //
  // Still gated on `written`: a re-run must never re-buzz the chat (same
  // no-double-ping rule as schefter-announce.mjs).
  // A --replace re-writes a column owners were already told about: it never
  // re-announces it (no second chat post, no second push).
  if (written && !opts.replace && typeof mod.buildGroupMePromo === 'function') {
    const text = mod.buildGroupMePromo(post, enrichment, { league });
    if (text) {
      const { file, size } = await enqueueAnnounce(projectRoot, {
        league,
        // The article TYPE is the day-cap kind; the weekday calendar decides
        // whether it is today's one chat post. A held promo is not a failure —
        // the article is still written and still on the site.
        kind: opts.type,
        postId: post.id,
        // The PERMALINK, which is what a pending deploy answers with a
        // redirect — not `post.link`, which a type may point elsewhere.
        verifyPath: `/${league}/news/${post.id}`,
        groupMeText: text,
        botEnv: GROUPME_BOT_ENV[league],
        push: {
          franchiseIds: [...(await loadTeams(projectRoot, league)).keys()],
          title: post.headline,
          body: post.body?.slice(0, 160) ?? '',
          url: post.link ?? '/news',
          tag: post.id,
        },
        dryRun,
      });
      console.log(`  [announce] Queued for after the deploy (${size} pending → ${file}).`);
    }
  }
}

main().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
