#!/usr/bin/env node
/**
 * Post league records the day they fall, to the league's chat and News feed
 * (Brandon, 2026-12-20: Archie's Slack bot). Only leagues whose registry entry
 * asks for it (`historyPosts.records`). What counts as a record is in
 * scripts/lib/league-records.mjs.
 *
 * Runs at the end of the Derived History Chain lane, after the fresh League
 * History dataset is committed, like the career milestones beside it.
 *
 * A week is judged only once it is FINAL: the day after its Monday night game
 * (nflWeekEndIsoDate), and only if the committed weekly results carry it.
 *
 * Dedupe is a Redis SET NX per league + record, claimed before sending and
 * released if the chat send fails. No Redis means no posts (a record that waits
 * a day costs nothing; a double post is the worse failure).
 *
 * Exempt from the one-post-a-day cap: it shares the career milestones' kind.
 *
 * Usage:
 *   node scripts/post-league-records.mjs             # post
 *   node scripts/post-league-records.mjs --dry-run   # print what would post
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_LEAGUES, leagueUrl } from '../src/config/leagues-data.mjs';
import { nflWeekEndIsoDate, ptParts } from '../src/utils/nfl-week-starts.mjs';
import { chatConfigFor, slackSenderFor } from './lib/chat.mjs';
import { postToGroupMeCapped } from './lib/groupme-capped.mjs';
import { loadLeaguePersona } from './lib/persona-store.mjs';
import { getRedisConfig, redisCommand } from './lib/redis.mjs';
import { mergeFeedIntoRedis, readFeedFromRedis } from './lib/schefter-feed-store.mjs';
import { buildRecordPost, newLeagueRecords, recordText } from './lib/league-records.mjs';
import { MILESTONE_KIND } from './post-owner-milestones.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const readJson = (p) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);

/** Leagues that asked for record posts and have a League History dataset. */
export function recordLeagues(leagues = ALL_LEAGUES, exists = fs.existsSync) {
  return leagues.filter(
    (l) =>
      /** @type {any} */ (l).historyPosts?.records === true &&
      exists(path.join(ROOT, l.dataPath, 'derived', 'league-history.json')),
  );
}

export const recordClaimKey = (navSlug, key) => `chat:${navSlug}:record:${key}`;

/**
 * The last week of `year` that is final at `now`: past its Monday night game
 * (Pacific) and present in the weekly results.
 */
export function finalThroughWeek(year, weeklyResults, now = new Date()) {
  const { year: y, month, day } = ptParts(now);
  const today = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  let last = 0;
  for (const w of weeklyResults?.weeks ?? []) {
    const week = Number(w.week);
    const scored = Object.values(w.scores ?? {}).some((p) => Number(p) > 0);
    if (scored && today > nflWeekEndIsoDate(year, week)) last = Math.max(last, week);
  }
  return last;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const redis = getRedisConfig();
  if (!redis && !dryRun) {
    console.warn('[records] No Redis — cannot dedupe, posting nothing this run.');
    return;
  }

  for (const league of recordLeagues()) {
    const tag = `[records:${league.navSlug}]`;
    const ds = readJson(path.join(ROOT, league.dataPath, 'derived', 'league-history.json'));
    const year = ds?.lastSeason;
    if (!year) {
      console.log(`${tag} No seasons in the League History dataset.`);
      continue;
    }
    const weeklyResults = readJson(path.join(ROOT, league.dataPath, 'mfl-feeds', String(year), 'weekly-results.json'));
    const through = finalThroughWeek(year, weeklyResults);
    // This season's names come from the league's own team config (what the
    // commissioner set on Team Branding); older seasons from the dataset.
    const config = league.configPath ? readJson(path.join(ROOT, league.configPath)) : null;
    const current = new Map((config?.teams ?? []).map((t) => [t.franchiseId, t.name]));
    const seasonName = (fid, y) => ds.seasons.find((s) => s.y === y)?.teams?.[fid]?.n;
    const nameOf = (fid, y) => (y === year ? current.get(fid) : null) ?? seasonName(fid, y) ?? fid;

    const records = newLeagueRecords({ ds, year, weeklyResults, finalThroughWeek: through, skinsRules: league.skins ?? null, nameOf, realThroughWeek: league.realGamesThroughWeek ?? null });
    if (!records.length) {
      console.log(`${tag} Nothing new (final through Week ${through}).`);
      continue;
    }

    const chat = chatConfigFor(league);
    const botEnv = chat?.provider === 'groupme' ? chat.botEnv : chat?.provider === 'slack' ? chat.tokenEnv : '';
    const slackSend = chat?.provider === 'slack'
      ? slackSenderFor(league, { persona: await loadLeaguePersona(league.slug, { log: console }) })
      : null;

    for (const record of records) {
      const sitePath = record.kind === 'high-week' ? '/history/record-book' : '/news';
      const url = leagueUrl(league, sitePath);
      const text = recordText(record, url);
      const post = buildRecordPost({ league, record, now: new Date(), link: `/${league.slug}${sitePath}` });
      if (dryRun) {
        console.log(`${tag} [dry-run] ${record.key}\n--- chat ---\n${text}\n--- feed ---\n${post.headline}\n${post.body}\n`);
        continue;
      }
      const ck = recordClaimKey(league.navSlug, record.key);
      const claimed = await redisCommand(redis, ['SET', ck, new Date().toISOString(), 'NX']).catch(() => null);
      if (claimed !== 'OK' && claimed !== true) {
        console.log(`${tag} ${record.key} already announced.`);
        continue;
      }
      // Feed first: idempotent by id, so a chat failure that releases the
      // claim re-runs it harmlessly tomorrow.
      try {
        const feed = await readFeedFromRedis(redis, league.slug);
        if (!(feed?.posts ?? []).some((p) => p?.id === post.id)) {
          const { written } = await mergeFeedIntoRedis(redis, league.slug, { posts: [post] });
          console.log(`${tag} ${written ? 'Added' : 'Did not add'} feed post ${post.id}.`);
        }
      } catch (err) {
        console.warn(`${tag} Feed write failed for ${record.key}: ${/** @type {Error} */ (err)?.message ?? err}`);
      }
      const result = await postToGroupMeCapped(/** @type {any} */ ({
        kind: MILESTONE_KIND,
        league: { navSlug: league.navSlug },
        botId: process.env[botEnv],
        text,
        checkStatus: true,
        ...(slackSend ? { send: slackSend } : {}),
        onMissingBotId: () => console.warn(`${tag} ${botEnv || 'chat'} not set.`),
        onPosted: () => console.log(`${tag} Posted ${record.key}.`),
        onHttpError: (status) => console.warn(`${tag} Chat error ${status} for ${record.key}.`),
        onFetchError: (err) => console.warn(`${tag} Chat error for ${record.key}: ${err?.message ?? err}`),
      }));
      if (!result.posted) await redisCommand(redis, ['DEL', ck]).catch(() => null);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error('[records] failed:', err);
    process.exit(1);
  });
}
