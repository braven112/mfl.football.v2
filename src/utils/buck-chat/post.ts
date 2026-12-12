/**
 * Send one Buck answer to a league's chat, as Schefter, as a threaded reply to
 * the message that asked.
 *
 * The one door for this lane's posts: Brandon's Approve button on
 * /live/buck-chat calls it today, and the lane itself will once it runs on its
 * own (`buckChat: 'auto'`). Both spend the same budget — MAX_POSTS_PER_DAY per
 * league per Pacific day (Brandon, 2026-12-12: 3) — which is why the kind
 * `buck-answer` sits in OWN_BUDGET_KINDS (scripts/lib/groupme-day-plan.mjs)
 * instead of taking the league's one calendar slot.
 */
import { getLeagueBySlug } from '../../config/leagues';
import { postToGroupMeCapped } from '../../../scripts/lib/groupme-capped.mjs';
import { buildReplyAttachment } from '../../../scripts/lib/groupme.mjs';
import { getRedis } from '../redis-client';
import { outboundAllowed } from '../deploy-environment';
import { MAX_POSTS_PER_DAY, STALE_AFTER_MS } from './detect.mjs';
import { giveBackDaily, postsTodayKey, ptDayKey, takeDaily, type BuckChatRow } from './store';

export type PostOutcome = { posted: true } | { posted: false; reason: string };

/** The Schefter bot that speaks in this league's chat, from the registry's env NAME. */
export function schefterBotIdFor(navSlug: string): string | null {
  const league = getLeagueBySlug(navSlug);
  const envName = league?.schefter?.env?.schefterBot;
  return (envName && process.env[envName]) || null;
}

export async function postBuckAnswer(row: BuckChatRow, { now = Date.now(), force = false } = {}): Promise<PostOutcome> {
  if (!row.post) return { posted: false, reason: 'nothing to post' };
  // Staging and previews hold production's bot ids: an Approve tapped there
  // would land in the real league chat.
  if (!outboundAllowed()) return { posted: false, reason: 'posting is off on staging and preview sites — approve it on mfl.football' };
  const league = getLeagueBySlug(row.league);
  if (!league?.navSlug) return { posted: false, reason: `unknown league ${row.league}` };
  // A human approving can override the staleness check; the lane never does.
  if (!force && now - row.sentAt > STALE_AFTER_MS) return { posted: false, reason: 'the chat has moved on (over 12 hours old)' };
  const botId = schefterBotIdFor(league.navSlug);
  if (!botId) return { posted: false, reason: `no Schefter bot id set for ${league.navSlug}` };

  const redis = await getRedis();
  if (!redis) return { posted: false, reason: 'Redis not available' };
  const budgetKey = postsTodayKey(league.navSlug, ptDayKey(new Date(now)));
  if (!(await takeDaily(redis, budgetKey, MAX_POSTS_PER_DAY))) {
    return { posted: false, reason: `already ${MAX_POSTS_PER_DAY} Buck answers in this chat today` };
  }

  const attachment = buildReplyAttachment(row.messageId);
  const result = await postToGroupMeCapped({
    league,
    kind: 'buck-answer',
    botId,
    text: row.post,
    attachments: attachment ? [attachment] : null,
    checkStatus: true,
  });
  if (!result.posted) {
    await giveBackDaily(redis, budgetKey);
    return { posted: false, reason: result.refused || result.reason || 'GroupMe did not accept the post' };
  }
  return { posted: true };
}
