#!/usr/bin/env node
/**
 * Schefter Transaction Scanner
 *
 * Scans MFL for new transactions and generates Schefter feed posts.
 * Runs hourly via GitHub Actions or manually: node scripts/schefter-scan.mjs
 *
 * For breaking-tier posts (trades, high-value auctions), calls the Anthropic API
 * to generate Schefter-voiced commentary. Standard/minor posts use templates.
 *
 * Environment variables:
 *   ANTHROPIC_API_KEY — Required for breaking-tier AI commentary
 *   MFL_HOST — MFL API host (default: api.myfantasyleague.com)
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mflFetch } from './lib/mfl-api.mjs';
import {
  loadLore,
  loadPostHistory,
  buildRecentPostsPromptBlock,
  appendPostHistory,
  buildHistoryEntry,
} from './lib/schefter-lore.mjs';
import { shouldFireReminder } from './lib/roger-reminder-window.mjs';
import {
  buildThrowbackReminder,
  isThrowbackEventId,
  throwbackWeekFromEventId,
  scopedThrowbackKeyForNavSlug,
} from './lib/throwback-reminder.mjs';
import { detectTradeBaitChanges } from './lib/trade-bait-detector.mjs';
import { checkGroupMeQuality } from './lib/schefter-quality-gate.mjs';
import { parseRosterMove, rosterMoveString } from './lib/roster-move-parse.mjs';
import { adpRankLookup, foldDailyNotebook } from './lib/beat-notebook.mjs';
import {
  IR_SUBTYPE,
  WIRE_FORMAT_VERSION,
  foldRosterLists,
  irPost,
  irSides,
  placedOnIrEarlier,
  leagueDay,
  oneLiner,
  rosterList,
  rosterListId,
  shouldUseOneLiner,
} from './lib/schefter-wire-formats.mjs';
import { writeJsonIfChanged } from './lib/canonical-json.mjs';
import { formatPlayerName } from './lib/lineup-warnings.mjs';
import { stripTakeLabel } from './lib/schefter-take-label.mjs';
import {
  evaluatePingWindow,
  consumeDailyPost,
  isQuietHours,
} from './lib/schefter-groupme-budget.mjs';
import { schefterKey } from './lib/schefter-keys.mjs';
import { SCHEFTER_LEAGUES, getSchefterLeague } from './lib/schefter-leagues.mjs';
import { loadLeaguePersona } from './lib/persona-store.mjs';
import { isDefaultPersona } from '../src/utils/persona.mjs';
import { lanesForNews, pickBeatExamples, recentPersonaOpeners } from './lib/beat-reporter-examples.mjs';
import { LEAGUES as REGISTRY_LEAGUES } from '../src/config/leagues-data.mjs';
import { buildDropAdjustmentMap, resolveDropSalary } from './lib/drop-salary.mjs';
import {
  MOVE_STORY_SUBTYPES,
  applyMoveStory,
  factsFromRawMove,
  formatSalary,
  writeMoveStory,
} from './lib/schefter-move-story.mjs';

import { getRedisConfig, redisCommand } from './lib/redis.mjs';
import {
  leagueMoves,
  normalizeState as normalizeContractMoveState,
  buildAppliedPosts,
  trackPendingTags,
  nextTagPost,
  tagCandidates,
  watchList,
  buildWatchPost,
  buildRumorPost,
  settleState as settleContractMoveState,
  tagWindowGate,
} from './lib/schefter-contract-moves.mjs';
import { createUpstashClient } from './lib/redis-client.mjs';
import { getNonEmpty } from './lib/env.mjs';
import { leagueYearFor } from './lib/schefter-league-year.mjs';
import { getCurrentYears } from './lib/league-years.mjs';
import { isApprovalQueueRow, isLockoutImpersonationError } from './lib/pending-trade-rows.mjs';
import { postToGroupMe as sharedPostToGroupMe } from './lib/groupme.mjs';
import { postToGroupMeCapped } from './lib/groupme-capped.mjs';
import { resolveFranchiseMentions } from './lib/groupme-mentions.mjs';
import { buildCta, buildFallbackPost } from './lib/reminder-fallback.mjs';
import { buildReminderDigest } from './lib/reminder-digest.mjs';
import { isSeasonWindowOpen } from '../src/utils/pecking-order-season-window.mjs';
import { sendPushFanout, broadcast } from './lib/push-fanout.mjs';
import { scanRogerReplies } from './roger-groupme-reply.mjs';
import { parsePickToken, formatPickLabel } from '../src/utils/mfl-pick-tokens.mjs';
import { nflWeekFor } from '../src/utils/nfl-week-starts.mjs';
import { lateSeasonDropIds } from '../src/utils/late-season-drop.mjs';
import {
  gameStatesByTeam,
  hasKickedOff,
  INJURY_TEMPLATES_LOCKED_BREAKING,
  INJURY_TEMPLATES_LOCKED_STANDARD,
} from './lib/injury-game-state.mjs';
import { ESPN_INJURIES_URL, mflPlayersByEspnId, parseEspnInjuries } from './lib/espn-injuries.mjs';
import { HAIKU_MODEL, HAIKU_THINKING, responseText } from '../src/utils/claude-models.mjs';

const projectRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const MFL_HOST = process.env.MFL_HOST || 'api.myfantasyleague.com';

// Dry-run flag: when set, scripts assemble prompts and log what WOULD happen
// but do NOT call the LLM, do NOT write to feed files, do NOT post to GroupMe,
// and do NOT append to post-history.json.
const DRY_RUN = process.argv.includes('--dry-run');

// ── League configs ──
//
// Extracted to scripts/lib/schefter-leagues.mjs so the rumor-mill scanner
// shares the same league table. Feature toggles and per-league bot ids live
// there; rumorMill derives from the registry's features.schefterTips flag.
const LEAGUES = SCHEFTER_LEAGUES;

// ── Constants ──

// IR moves post since Nov 2026 (scripts/lib/schefter-wire-formats.mjs); TAXI
// promotions/demotions are still noise.
const SKIP_TYPES = new Set(['AUCTION_BID', 'AUCTION_INIT', 'TAXI']);
const BREAKING_AUCTION = 3_000_000;
const STANDARD_AUCTION = 1_000_000;

// A dropped player whose contract salary exceeds this gets a GroupMe ping
// (and consumes a daily post slot). Cheaper drops are feed-only.
const BIG_DROP_THRESHOLD = 1_000_000;
// Held big-drop pings older than this (e.g. backed up behind spacing for days)
// are discarded rather than pinged stale.
const BIG_DROP_MAX_AGE_MS = 48 * 60 * 60 * 1000;
// Redis list of big-drop GroupMe pings waiting on the quiet-hours/spacing gate.
const BIG_DROP_PENDING_KEY = schefterKey('theleague', 'bigdrop:pending_groupme');

// ── Helpers ──

// formatSalary lives in ./lib/schefter-move-story.mjs so the move-story
// writer prints a price exactly the way the templates do.

function generatePostId(timestamp) {
  const hash = Math.random().toString(36).slice(2, 6);
  return `sf_${timestamp}_${hash}`;
}

/**
 * Describe a traded draft pick.
 *
 * Delegates to the shared token parser so this script and the Transactions
 * page cannot disagree about what an asset token means. That sharing FIXED a
 * bug: the previous implementation matched only `FP_`, so every `DP_` token —
 * the current-draft notation, and the MORE common of the two at 683 archive
 * tokens against 543 — fell through to the player branch below and published
 * as "Player DP_0_11". `FP_` wording is unchanged, so existing posts and new
 * ones still read "Rebels' 2026 3rd".
 */
function parseDraftPick(pickId, teams) {
  const pick = parsePickToken(pickId);
  if (!pick) return null;
  return { display: formatPickLabel(pick, (id) => teams.get(id)?.name) };
}

/**
 * Format a defense name from MFL "Team, City" format.
 * "Bills, Buffalo" → "the Buffalo Bills defense"
 */
function formatDefenseName(name) {
  if (!name) return 'a team defense';
  const parts = name.split(', ');
  if (parts.length === 2) return `the ${parts[1]} ${parts[0]} defense`;
  return `the ${name} defense`;
}

/**
 * Format a player for display — DEF-aware. MFL stores names "Last, First";
 * post copy reads "WR, Deebo Samuel". Left as "WR Samuel, Deebo", a trade
 * headline read like two players, and the AI rewrite then split it into
 * "WR Samuel and WR Deebo" (TheLeague homepage hero, 2026-11-14).
 */
function formatPlayerDisplay(player) {
  if (!player) return 'Unknown Player';
  if (player.position === 'Def' || player.position === 'DEF') {
    return formatDefenseName(player.name);
  }
  // House style: "WR, Deebo Samuel" (Brandon, 2026-11-14).
  const name = formatPlayerName(player.name);
  return player.position ? `${player.position}, ${name}` : name;
}

function parseTradeAssets(str, players, teams) {
  if (!str) return { playerNames: [], pickNames: [] };
  const parts = str.split(',').map(s => s.trim()).filter(Boolean);
  const playerNames = [];
  const pickNames = [];
  for (const part of parts) {
    // Ask the parser, don't prefix-match: `DP_` is a pick too.
    const pick = parseDraftPick(part, teams);
    if (pick) {
      pickNames.push(pick.display);
    } else {
      const p = players.get(part);
      playerNames.push(p ? formatPlayerDisplay(p) : `Player ${part}`);
    }
  }
  return { playerNames, pickNames };
}

/**
 * Build a stable signature for a trade so a completed TRADE transaction can
 * supersede any prior trade-pending rumor post about the same deal.
 * Uses sorted franchise pair + sorted asset IDs (player IDs + raw FP_ pick IDs)
 * so pending and completed sides hash identically regardless of who's "side 1".
 */
function buildTradeSignature(franchise1, franchise2, gaveStr1, gaveStr2) {
  const f1 = String(franchise1 || '');
  const f2 = String(franchise2 || '');
  if (!f1 || !f2) return null;
  const franchisePair = [f1, f2].sort().join(':');

  const assets = [];
  for (const str of [gaveStr1, gaveStr2]) {
    if (!str) continue;
    for (const part of str.split(',').map(s => s.trim()).filter(Boolean)) {
      assets.push(part);
    }
  }
  if (assets.length === 0) return null;
  assets.sort();
  return `${franchisePair}|${assets.join(',')}`;
}

function parseAuctionTransaction(txnStr, players) {
  const clean = txnStr.replace(/^\|/, '').replace(/\|$/, '');
  const parts = clean.split('|').filter(Boolean);
  const playerId = parts[0]?.replace(/,$/, '');
  const salary = parts[1] ? parseInt(parts[1]) : undefined;
  const player = players.get(playerId);
  const isDef = player?.position === 'Def' || player?.position === 'DEF';
  return {
    playerId,
    playerName: player ? formatPlayerDisplay(player) : `Player ${playerId}`,
    isDef,
    salary: Number.isFinite(salary) && salary > 100_000 ? salary : undefined,
  };
}

// ── Tier Classification ──

function classifyTier(raw, salary) {
  if (raw.type === 'TRADE') return 'breaking';
  if (raw.type === 'AUCTION_WON') {
    if ((salary ?? 0) >= BREAKING_AUCTION) return 'breaking';
    if ((salary ?? 0) >= STANDARD_AUCTION) return 'standard';
    return 'minor';
  }
  if (raw.by_commish === '1') return 'minor';
  if (raw.type === 'BBID_WAIVER') return 'standard';
  return 'minor';
}

// ── Post Generation ──

/** Extract player IDs (non-pick assets) from a raw MFL asset string. */
function extractTradePlayerIds(str) {
  if (!str) return [];
  return str
    .split(',')
    .map((s) => s.trim())
    .filter((part) => part && !part.startsWith('FP_'));
}

function generateTradePost(raw, players, teams, leagueSlug) {
  const team1 = teams.get(raw.franchise)?.name ?? `Team ${raw.franchise}`;
  const team2 = teams.get(raw.franchise2)?.name ?? `Team ${raw.franchise2}`;
  const gave1 = parseTradeAssets(raw.franchise1_gave_up, players, teams);
  const gave2 = parseTradeAssets(raw.franchise2_gave_up, players, teams);

  // Ordered so playerIds[0] is the headline player (team1's first acquisition
  // = first asset of franchise2_gave_up) — the feed card features playerIds[0]
  // in the hero composite.
  const playerIds = [
    ...extractTradePlayerIds(raw.franchise2_gave_up),
    ...extractTradePlayerIds(raw.franchise1_gave_up),
  ];

  const team1Gets = [...gave2.playerNames, ...gave2.pickNames];
  const team2Gets = [...gave1.playerNames, ...gave1.pickNames];
  const totalAssets = team1Gets.length + team2Gets.length;

  const headline = totalAssets <= 3
    ? `${team1} trade with ${team2} for ${team1Gets[0] ?? 'assets'}`
    : `${team1} and ${team2} complete ${totalAssets}-asset trade`;

  // Semicolons between assets: a player already reads "WR, Deebo Samuel", so a
  // comma-joined list ("WR, Deebo Samuel, Da Dangsters' 2027 1st") is
  // ambiguous, and the AI rewrite has sent the assets the wrong way when it
  // could not tell where one ended (TheLeague, 2026-11-10 and 2026-11-13).
  const body = `League sources tell me ${team1} and ${team2} have agreed to a deal. ` +
    `${team1} receive ${team1Gets.join('; ') || 'assets'}. ` +
    `${team2} receive ${team2Gets.join('; ') || 'assets'}.`;

  const franchiseIds = [raw.franchise];
  if (raw.franchise2) franchiseIds.push(raw.franchise2);

  return {
    id: generatePostId(raw.timestamp),
    timestamp: new Date(parseInt(raw.timestamp) * 1000).toISOString(),
    type: 'transaction',
    transactionSubType: 'TRADE',
    tier: 'breaking',
    headline,
    body,
    franchiseIds,
    ...(playerIds.length > 0 ? { playerIds } : {}),
    sourceTimestamp: raw.timestamp,
    tradeSignature: buildTradeSignature(raw.franchise, raw.franchise2, raw.franchise1_gave_up, raw.franchise2_gave_up),
    league: leagueSlug,
  };
}

// Template pools for varied Schefter voice — 30+ options per tier
const BREAKING_AUCTION_TEMPLATES = [
  (tm, p, s) => ({ headline: `${tm} land ${p} at ${s}`, body: `I'm told ${tm} went all-in for ${p} at ${s}. A statement move.` }),
  (tm, p, s) => ({ headline: `${tm} win auction for ${p} at ${s}`, body: `League sources tell me ${tm} outbid the field to land ${p} at ${s}. Bold investment.` }),
  (tm, p, s) => ({ headline: `Boom! ${tm} grab ${p} for ${s}`, body: `Boom! ${tm} drop ${s} on ${p}. The auction room went quiet when this one hit.` }),
  (tm, p, s) => ({ headline: `${tm} secure ${p} at ${s}`, body: `${tm} win the bidding war for ${p} at ${s}. That roster just got significantly better.` }),
  (tm, p, s) => ({ headline: `${tm} go big for ${p} at ${s}`, body: `I'm told ${tm} had ${p} circled from the start. They paid ${s} and didn't flinch.` }),
  (tm, p, s) => ({ headline: `${tm} make splash for ${p}`, body: `League sources tell me ${tm} are paying ${s} for ${p}. That's a franchise-altering acquisition.` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} in heated auction`, body: `The bidding for ${p} got intense. When the dust settled, ${tm} walked away with the prize at ${s}.` }),
  (tm, p, s) => ({ headline: `Wow. ${tm} land ${p} at ${s}`, body: `I'm told multiple teams pushed hard for ${p}. ${tm} won the war at ${s}. Money well spent.` }),
  (tm, p, s) => ({ headline: `${tm} pounce on ${p} for ${s}`, body: `${tm} weren't messing around. ${s} for ${p} is aggressive, but this is a team making a statement.` }),
  (tm, p, s) => ({ headline: `Breaking: ${tm} add ${p} at ${s}`, body: `League sources tell me ${tm} are the winners of the ${p} sweepstakes at ${s}. Major roster upgrade.` }),
  (tm, p, s) => ({ headline: `${tm} open the vault for ${p}`, body: `${s} for ${p}. That's what ${tm} decided this player was worth, and I'm told they'd do it again.` }),
  (tm, p, s) => ({ headline: `Bang! ${tm} land ${p} at ${s}`, body: `I'm told ${tm} walked into the auction room with one target: ${p}. They paid ${s} and got their guy.` }),
  (tm, p, s) => ({ headline: `${tm} swing big for ${p}`, body: `${tm} drop ${s} on ${p}. You don't spend that kind of money unless you're building something. This team is building something.` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} at ${s}`, body: `I'm told the final bid for ${p} came from ${tm} at ${s}. The rest of the room tapped out.` }),
  (tm, p, s) => ({ headline: `${tm} lock up ${p} for ${s}`, body: `League sources confirm ${tm} have secured ${p} at ${s}. This one changes the math for the whole conference.` }),
];
const STANDARD_AUCTION_TEMPLATES = [
  (tm, p, s) => ({ headline: `${tm} win ${p} at ${s}`, body: `${tm} pick up ${p} at ${s}. Solid depth move.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} (${s})`, body: `${tm} win the auction for ${p} at ${s}. Smart roster construction.` }),
  (tm, p, s) => ({ headline: `${tm} land ${p} for ${s}`, body: `I'm told ${tm} quietly secured ${p} for ${s}.` }),
  (tm, p, s) => ({ headline: `${tm} secure ${p} at ${s}`, body: `${tm} slot ${p} onto the roster at ${s}. Nice pickup.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} (${s})`, body: `${tm} add ${p} to the roster at ${s}. That's a useful piece.` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} for ${s}`, body: `${tm} bring in ${p} at ${s}. Value play that could pay off down the road.` }),
  (tm, p, s) => ({ headline: `${tm} claim ${p} at ${s}`, body: `${p} heads to ${tm} at ${s}. Good price for what this player can do.` }),
  (tm, p, s) => ({ headline: `${tm} pick up ${p} (${s})`, body: `${tm} didn't overpay for ${p} at ${s}. Exactly the kind of move playoff teams make.` }),
  (tm, p, s) => ({ headline: `${tm} grab ${p} at ${s}`, body: `${tm} take ${p} off the board at ${s}. Fills a need without breaking the bank.` }),
  (tm, p, s) => ({ headline: `${tm} win bid for ${p}`, body: `${p} to ${tm} at ${s}. Roster gets a little deeper.` }),
  (tm, p, s) => ({ headline: `${tm} bring in ${p} (${s})`, body: `${tm} add ${p} for ${s}. Not flashy, but this team knows what it needs.` }),
  (tm, p, s) => ({ headline: `${tm} land ${p} at ${s}`, body: `I'm told ${tm} had been eyeing ${p} for a while. They got their price at ${s}.` }),
  (tm, p, s) => ({ headline: `${tm} secure ${p} (${s})`, body: `${tm} win the rights to ${p} at ${s}. Quietly building a contender.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} at ${s}`, body: `${p} lands with ${tm} for ${s}. A fair price for a useful player.` }),
  (tm, p, s) => ({ headline: `${tm} pick up ${p} at ${s}`, body: `${tm} snag ${p} for ${s}. This one flew under the radar but it shouldn't have.` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} (${s})`, body: `Another add for ${tm}: ${p} at ${s}. This front office stays busy.` }),
  (tm, p, s) => ({ headline: `${tm} claim ${p} (${s})`, body: `${tm} take a shot on ${p} at ${s}. Low risk, decent upside.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} for ${s}`, body: `${tm} round out their roster with ${p} at ${s}. Methodical addition.` }),
  (tm, p, s) => ({ headline: `${tm} nab ${p} at ${s}`, body: `${p} goes to ${tm} at ${s}. Solid floor player at a manageable number.` }),
  (tm, p, s) => ({ headline: `${tm} win auction for ${p}`, body: `${tm} invest ${s} in ${p}. That salary won't look bad if the production is there.` }),
];
const MINOR_AUCTION_TEMPLATES = [
  (tm, p, s) => ({ headline: `${tm} claim ${p} (${s})`, body: `${tm} claims ${p} (${s})` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} (${s})`, body: `${tm} add ${p} at ${s}` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} (${s})`, body: `${tm} pick up ${p} (${s})` }),
  (tm, p, s) => ({ headline: `${tm} grab ${p} (${s})`, body: `${p} heads to ${tm} at ${s}. Depth move.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} (${s})`, body: `${tm} snag ${p} for ${s}. Lottery ticket.` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} (${s})`, body: `${tm} take a flier on ${p} (${s}). Low-cost roster fill.` }),
  (tm, p, s) => ({ headline: `${tm} claim ${p} (${s})`, body: `${p} to ${tm} at ${s}. Camp body with upside.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} at ${s}`, body: `${tm} quietly add ${p} at ${s}.` }),
  (tm, p, s) => ({ headline: `${tm} pick up ${p} (${s})`, body: `${tm} roster ${p} at ${s}. Keeping options open.` }),
  (tm, p, s) => ({ headline: `${tm} grab ${p} at ${s}`, body: `${p} joins ${tm} at ${s}. End-of-bench stash.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} (${s})`, body: `${tm} bring in ${p} at minimum. Worth a look.` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} (${s})`, body: `${tm} add ${p} (${s}). Taxi squad candidate.` }),
  (tm, p, s) => ({ headline: `${tm} claim ${p} at ${s}`, body: `${tm} take a swing on ${p} for ${s}.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} (${s})`, body: `${p} goes to ${tm} at the minimum. Cheap upside play.` }),
  (tm, p, s) => ({ headline: `${tm} roster ${p} (${s})`, body: `${tm} stash ${p} at ${s}. Speculative add.` }),
];

// DEF-specific body templates — reference the unit, not a singular player
const BREAKING_AUCTION_DEF_TEMPLATES = [
  (tm, p, s) => ({ headline: `${tm} land ${p} at ${s}`, body: `I'm told ${tm} went all-in for ${p} at ${s}. Adding a premier defensive unit to this roster.` }),
  (tm, p, s) => ({ headline: `Boom! ${tm} grab ${p} for ${s}`, body: `Boom! ${tm} drop ${s} on ${p}. The points this unit put up last season made them a must-have.` }),
  (tm, p, s) => ({ headline: `${tm} secure ${p} at ${s}`, body: `League sources tell me ${tm} outbid the field for ${p} at ${s}. That special teams and defensive scoring could be the difference in a tight playoff race.` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} in heated auction`, body: `${tm} pay ${s} for ${p}. Smart organizations know D/ST scoring wins weeks you have no business winning.` }),
  (tm, p, s) => ({ headline: `${tm} lock up ${p} for ${s}`, body: `I'm told ${tm} had ${p} circled from the start. That defensive front and special teams unit are worth every cent of ${s}.` }),
];
const STANDARD_AUCTION_DEF_TEMPLATES = [
  (tm, p, s) => ({ headline: `${tm} add ${p} (${s})`, body: `${tm} pick up ${p} at ${s}. Solid defensive unit to anchor the D/ST slot.` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} at ${s}`, body: `${tm} add ${p} at ${s}. That unit could be a weekly scoring advantage.` }),
  (tm, p, s) => ({ headline: `${tm} secure ${p} (${s})`, body: `${cap(p)} heads to ${tm} for ${s}. Good price for a defense with this much upside.` }),
  (tm, p, s) => ({ headline: `${tm} land ${p} for ${s}`, body: `I'm told ${tm} quietly secured ${p} for ${s}. The sack and turnover potential makes this worthwhile.` }),
  (tm, p, s) => ({ headline: `${tm} pick up ${p} (${s})`, body: `${tm} invest ${s} in ${p}. Defensive scoring is the great equalizer in this league.` }),
];
const MINOR_AUCTION_DEF_TEMPLATES = [
  (tm, p, s) => ({ headline: `${tm} claim ${p} (${s})`, body: `${tm} claims ${p} (${s}). Streaming option for the D/ST slot.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p} (${s})`, body: `${tm} add ${p} at ${s}. Depth piece for bye weeks.` }),
  (tm, p, s) => ({ headline: `${tm} pick up ${p} (${s})`, body: `${cap(p)} to ${tm} at ${s}. Low-cost D/ST fill.` }),
  (tm, p, s) => ({ headline: `${tm} grab ${p} (${s})`, body: `${tm} grab ${p} for ${s}. Keeping their defensive options open.` }),
  (tm, p, s) => ({ headline: `${tm} win ${p} (${s})`, body: `${tm} pick up ${p} (${s}). Schedule-based streamer add.` }),
];
const FA_DEF_TEMPLATES = [
  (tm, p, s) => ({ headline: `${tm} add ${p}${s}`, body: `${tm} add ${p}${s} off the wire. D/ST streaming move.` }),
  (tm, p, s) => ({ headline: `${tm} claim ${p}${s}`, body: `${cap(p)} heads to ${tm}${s}. Adding defensive depth.` }),
  (tm, p, s) => ({ headline: `${tm} pick up ${p}${s}`, body: `${tm} bring in ${p}${s}. That defensive front could produce fantasy points.` }),
  (tm, p, s) => ({ headline: `${tm} grab ${p}${s}`, body: `${tm} claim ${p}${s}. Matchup-based D/ST pickup.` }),
];

/** Capitalize first letter — for defense names at sentence start */
function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

/**
 * Pick a template deterministically, avoiding back-to-back repeats.
 * Uses a tracker object to remember the last index per template pool.
 */
const _lastPick = new Map();
function pickTemplate(templates, timestamp) {
  const poolKey = templates; // identity reference as key
  const idx = parseInt(timestamp) % templates.length;
  const lastIdx = _lastPick.get(poolKey) ?? -1;
  const finalIdx = (idx === lastIdx && templates.length > 1) ? (idx + 1) % templates.length : idx;
  _lastPick.set(poolKey, finalIdx);
  return templates[finalIdx];
}

function generateAuctionPost(raw, players, teams, leagueSlug) {
  const team = teams.get(raw.franchise)?.name ?? `Team ${raw.franchise}`;
  const { playerId, playerName, isDef, salary } = parseAuctionTransaction(raw.transaction, players);
  const tier = classifyTier(raw, salary);
  const salaryStr = salary ? formatSalary(salary) : 'minimum salary';

  let templates;
  if (isDef) {
    templates = tier === 'breaking' ? BREAKING_AUCTION_DEF_TEMPLATES
      : tier === 'standard' ? STANDARD_AUCTION_DEF_TEMPLATES
      : MINOR_AUCTION_DEF_TEMPLATES;
  } else {
    templates = tier === 'breaking' ? BREAKING_AUCTION_TEMPLATES
      : tier === 'standard' ? STANDARD_AUCTION_TEMPLATES
      : MINOR_AUCTION_TEMPLATES;
  }
  const { headline, body } = pickTemplate(templates, raw.timestamp)(team, playerName, salaryStr);

  return {
    id: generatePostId(raw.timestamp),
    timestamp: new Date(parseInt(raw.timestamp) * 1000).toISOString(),
    type: 'transaction',
    transactionSubType: 'AUCTION_WON',
    tier,
    headline,
    body,
    franchiseIds: [raw.franchise],
    ...(playerId ? { playerIds: [playerId] } : {}),
    sourceTimestamp: raw.timestamp,
    league: leagueSlug,
  };
}

const FA_TEMPLATES = [
  (tm, p, s) => ({ headline: `${tm} add ${p}${s}`, body: `${tm} claims ${p}${s}` }),
  (tm, p, s) => ({ headline: `${tm} pick up ${p}${s}`, body: `${tm} add ${p} off the wire${s}` }),
  (tm, p, s) => ({ headline: `${tm} claim ${p}${s}`, body: `${tm} scoop up ${p}${s}. Quiet move.` }),
  (tm, p, s) => ({ headline: `${tm} grab ${p}${s}`, body: `${p} heads to ${tm}${s}. Free agent pickup.` }),
  (tm, p, s) => ({ headline: `${tm} sign ${p}${s}`, body: `${tm} bring in ${p} off the open market${s}.` }),
  (tm, p, s) => ({ headline: `${tm} add ${p}${s}`, body: `${tm} roster ${p}${s}. Filling a hole.` }),
  (tm, p, s) => ({ headline: `${tm} pick up ${p}${s}`, body: `${p} to ${tm}${s}. Waiver wire add.` }),
  (tm, p, s) => ({ headline: `${tm} claim ${p}${s}`, body: `${tm} take a shot on ${p}${s}.` }),
];

// Drop templates — a player released with nothing added in return. These read
// as a roster cut, NOT a pickup. The salary slot is unused (drops have no cost).
const DROP_TEMPLATES = [
  (tm, p) => ({ headline: `${tm} waive ${p}`, body: `${tm} cut ${p} loose. The roster spot opens up.` }),
  (tm, p) => ({ headline: `${tm} release ${p}`, body: `${tm} move on from ${p}. Back on the open market.` }),
  (tm, p) => ({ headline: `${tm} cut ${p}`, body: `${tm} part ways with ${p}. Available to the rest of the league now.` }),
  (tm, p) => ({ headline: `${tm} drop ${p}`, body: `${tm} drop ${p} from the roster. Someone could take a flier here.` }),
  (tm, p) => ({ headline: `${tm} waive ${p}`, body: `${p} is off ${tm}'s roster — a free agent again.` }),
  (tm, p) => ({ headline: `${tm} release ${p}`, body: `${tm} clear ${p} off the books. Roster shuffle in progress.` }),
];
const DROP_DEF_TEMPLATES = [
  (tm, p) => ({ headline: `${tm} drop ${p}`, body: `${tm} cut ${p} loose. The D/ST slot opens back up.` }),
  (tm, p) => ({ headline: `${tm} waive ${p}`, body: `${cap(p)} is off ${tm}'s roster. Streaming defense back on the wire.` }),
  (tm, p) => ({ headline: `${tm} release ${p}`, body: `${tm} move on from ${p}. Available to stream elsewhere.` }),
];
// Big-name drops (>$1M salary). The salary is the headline — a notable cap
// commitment hitting the open market. ${s} is the formatted salary.
const BIG_DROP_TEMPLATES = [
  (tm, p, s) => ({ headline: `${tm} cut ${p}`, body: `Surprise move — ${tm} drop ${p} and the ${s} contract that came with it. He's free for anyone to claim.` }),
  (tm, p, s) => ({ headline: `${tm} release ${p}`, body: `${tm} eat the ${p} deal and move on. A ${s} player just hit the open market — someone's going to pounce.` }),
  (tm, p, s) => ({ headline: `${tm} waive ${p}`, body: `Didn't see this coming. ${tm} waive ${p}, walking away from a ${s} commitment. Available to the whole league now.` }),
  (tm, p, s) => ({ headline: `${tm} move on from ${p}`, body: `${tm} cut ${p} loose — a ${s} contract off the books. The wire just got interesting.` }),
];

/** Build a display descriptor for a player ID, or undefined when absent. */
function describePlayer(playerId, players) {
  if (!playerId) return undefined;
  const player = players.get(playerId);
  return {
    playerId,
    playerName: player ? formatPlayerDisplay(player) : `Player ${playerId}`,
    isDef: player?.position === 'Def' || player?.position === 'DEF',
  };
}

function generateFreeAgentPost(raw, players, teams, leagueSlug, dropAdjustmentMap = new Map()) {
  const team = teams.get(raw.franchise)?.name ?? `Team ${raw.franchise}`;
  const { addedIds, droppedIds, bbidAmount } = parseRosterMove(rosterMoveString(raw));
  const added = describePlayer(addedIds[0], players);
  const salary = Number.isFinite(bbidAmount) && bbidAmount > 100_000 ? bbidAmount : undefined;

  // Transaction with neither a recognizable add nor drop — nothing to report.
  if (!added && droppedIds.length === 0) return null;

  const base = {
    id: generatePostId(raw.timestamp),
    timestamp: new Date(parseInt(raw.timestamp) * 1000).toISOString(),
    type: 'transaction',
    transactionSubType: 'FREE_AGENT',
    franchiseIds: [raw.franchise],
    sourceTimestamp: raw.timestamp,
    league: leagueSlug,
  };

  // Pure drop (a player released with nothing acquired) — a cut, not a claim.
  if (!added) {
    // Feature the priciest dropped player (matters for bulk drops).
    const dropSalary = resolveDropSalary(raw, droppedIds, players, dropAdjustmentMap);
    const featuredId = dropSalary?.playerId ?? droppedIds[0];
    const dropped = describePlayer(featuredId, players);
    const isBig = dropSalary != null && dropSalary.salary > BIG_DROP_THRESHOLD;

    if (isBig) {
      const salaryStr = formatSalary(dropSalary.salary);
      const { headline, body } = pickTemplate(BIG_DROP_TEMPLATES, raw.timestamp)(team, dropped.playerName, salaryStr);
      return {
        ...base,
        tier: 'standard',
        headline,
        body,
        playerIds: [featuredId],
        bigDrop: { playerId: featuredId, salary: dropSalary.salary },
      };
    }

    const dropPool = dropped.isDef ? DROP_DEF_TEMPLATES : DROP_TEMPLATES;
    const { headline, body } = pickTemplate(dropPool, raw.timestamp)(team, dropped.playerName, '');
    return { ...base, tier: 'minor', headline, body };
  }

  // Acquisition (with or without a corresponding drop) — report the add.
  const tier = classifyTier(raw, salary);
  const salaryStr = salary ? ` (${formatSalary(salary)})` : '';
  const faPool = added.isDef ? FA_DEF_TEMPLATES : FA_TEMPLATES;
  const { headline, body } = pickTemplate(faPool, raw.timestamp)(team, added.playerName, salaryStr);
  return { ...base, tier, headline, body, playerIds: [added.playerId] };
}

/**
 * An MFL `IR` row as a tweet-shaped post: "Maverick placed RB Brian Robinson
 * Jr. on injured reserve. Robinson has a knee injury." The injury comes from
 * MFL's own report, keyed by player id — never a name match.
 */
function generateIrPost(raw, players, teams, leagueSlug, injuries, priorPosts, clockZone) {
  const team = teams.get(raw.franchise)?.name;
  if (!team) return null;
  const { placedIds, activatedIds } = irSides(raw);
  const withId = (id) => {
    const p = players.get(id);
    return p ? { ...p, id } : null;
  };
  const placed = placedIds.map(withId);
  const activated = activatedIds.map(withId);
  // A player the players file cannot name would print as "Player 16171".
  if ([...placed, ...activated].some((p) => !p)) return null;
  const day = leagueDay(raw.timestamp, clockZone);
  const text = irPost({
    team,
    placed,
    activated,
    injuries,
    another: placed.length > 0 && placedOnIrEarlier(priorPosts, raw.franchise, day, clockZone),
  });
  if (!text) return null;
  return {
    id: generatePostId(raw.timestamp),
    timestamp: new Date(parseInt(raw.timestamp) * 1000).toISOString(),
    type: 'transaction',
    transactionSubType: IR_SUBTYPE,
    format: 'ir',
    formatVersion: WIRE_FORMAT_VERSION,
    tier: 'minor',
    headline: text.headline,
    body: text.body,
    franchiseIds: [raw.franchise],
    playerIds: [...placedIds, ...activatedIds],
    placedIds,
    activatedIds,
    sourceTimestamp: raw.timestamp,
    league: leagueSlug,
  };
}

// ── AI Commentary (breaking tier) ──

async function generateBreakingCommentary(post, raw) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.log('  [skip AI] No ANTHROPIC_API_KEY — using template body');
    return;
  }

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: HAIKU_MODEL,
        thinking: HAIKU_THINKING,
        max_tokens: 400,
        system: `You are Claude Schefter, a beat reporter for a dynasty fantasy football league. Channel Adam Schefter's energy. Use phrases like "I'm told...", "League sources tell me...", "Boom!". Grade trades A+ to F. Be opinionated and confident. Never break character. Keep it to 2-3 sentences for the body and 1-2 sentences for the analysis/take.`,
        messages: [
          {
            role: 'user',
            content: `Write a breaking news post about this transaction:\n\n${post.body}\n\n${post.transactionSubType === 'TRADE' ? 'Each team RECEIVES exactly the assets listed after its name (separated by semicolons). Never reverse who gets what, and write each player as given, e.g. "WR, Deebo Samuel".\n\n' : ''}Provide:\n1. A punchy body (2-3 sentences, Schefter voice)\n2. A "Schefter's Take" analysis (1-2 sentences, grade the trade if applicable). Do not start it with a label; the page prints "Schefter's Take" above it\n\nFormat as JSON: {"body": "...", "analysis": "..."}`,
          },
        ],
      }),
    });

    if (!res.ok) {
      console.warn(`  [AI] API returned ${res.status} — using template`);
      return;
    }

    const data = await res.json();
    const text = responseText(data);

    // Try to parse JSON from the response
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed.body) post.body = parsed.body;
      if (parsed.analysis) post.analysis = stripTakeLabel(parsed.analysis);
      console.log('  [AI] Commentary generated');
    }
  } catch (err) {
    console.warn(`  [AI] Error: ${err.message} — using template`);
  }
}

// ── GroupMe Bot ──

// Suppressions tracker — populated by the quality gate when it blocks a
// GroupMe send. Flushed to data/schefter/groupme-suppressions.json after
// the scan loop so the workflow can file a follow-up issue.
const groupMeSuppressions = [];
function recordGroupMeSuppression(entry) {
  console.warn(`  [quality-gate] SUPPRESSED GroupMe: ${entry.id} (score ${entry.score}) — ${entry.reason}`);
  groupMeSuppressions.push(entry);
}

/**
 * Post to GroupMe, subject to the league-wide daily cap.
 *
 * `kind` is REQUIRED at every call site and defaults to nothing, because this
 * one function carries two completely different classes of message: routine
 * transaction chatter, which is push-only now, and Roger's DEADLINE REMINDERS,
 * which are exempt and must never be held — an owner who misses a draft or a
 * cut deadline loses real value. Defaulting would eventually swallow one of
 * those silently, so the caller has to say which it is.
 */
/**
 * Push the same news the chat is no longer getting.
 *
 * Transactions are held out of the group chat by the daily cap, so this is the
 * only way they reach anyone — and unlike the chat, an owner chooses between
 * 'transaction-big' (a few a week) and 'transaction-all' (a firehose).
 */
/**
 * The REGISTRY entry for a Schefter league.
 *
 * The two shapes are not interchangeable: a Schefter league's `slug` is the
 * NAV slug ('afl'), while the registry's is the canonical one ('afl-fantasy'),
 * and push fan-out needs the registry entry for the league's canonical origin.
 * Resolved through `registrySlug` rather than guessed.
 */
function registryLeague(league) {
  return REGISTRY_LEAGUES[league?.registrySlug] ?? null;
}

async function pushTransaction({ league, franchiseIds, headline, body, tag, big }) {
  const registry = registryLeague(league);
  if (!registry) return;
  await sendPushFanout({
    league: registry,
    dryRun: DRY_RUN,
    // Big moves go to the smaller, likelier-enabled audience; everything else
    // only to owners who explicitly asked for every add and drop.
    category: big ? 'transaction-big' : 'transaction-all',
    notifications: broadcast({
      franchiseIds,
      title: headline,
      body: (body ?? '').slice(0, 160),
      url: '/news',
      tag,
    }),
  });
}

async function postToGroupMe(text, { botIdOverride, kind, league, attachments = null } = {}) {
  const botId = botIdOverride || process.env.GROUPME_ROGER_BOT_ID;
  if (!kind) throw new TypeError('schefter-scan postToGroupMe: a `kind` is required.');
  await postToGroupMeCapped({
    league,
    kind,
    botId,
    text,
    // Forwarded, NOT left to each call site. The older lanes guarded with
    // `if (DRY_RUN) log else post` at the call site; the deadline lanes did
    // not, and because a dry run reports every owner unreached, a
    // `--dry-run` scan would have fired a live @-mention post at the league.
    dryRun: DRY_RUN,
    onDryRun: (sent) => console.log(`  [dry-run] would post to GroupMe:\n${sent}`),
    // Carries the @-mention loci on the deadline fallback. Dropping this
    // parameter would still post readable text, which is exactly why it is
    // easy to lose — the mentions would silently stop firing anyone's phone
    // and the post would look fine.
    attachments,
    onPosted: () => console.log('  [GroupMe] Posted'),
    onFetchError: (err) => console.log(`  [GroupMe] Failed: ${err.message}`),
  });
}

// ── MFL API ──

async function fetchTransactions(leagueId, year) {
  const url = `https://${MFL_HOST}/${year}/export?TYPE=transactions&L=${leagueId}&JSON=1`;
  console.log(`  Fetching: ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`MFL API returned ${res.status}`);
  const data = await res.json();
  const txns = data?.transactions?.transaction ?? [];
  return Array.isArray(txns) ? txns : [txns];
}

/**
 * MFL's injury report, MFL player id → `{ status, details }`. Only the IR
 * post reads it, for the body part. Best-effort: an empty map on any failure
 * just means no reason is printed.
 */
async function fetchInjuryReport(year) {
  try {
    const url = `https://${MFL_HOST}/${year}/export?TYPE=injuries&JSON=1`;
    const res = await fetch(url);
    if (!res.ok) return new Map();
    const data = await res.json();
    const rows = data?.injuries?.injury ?? [];
    const map = new Map();
    for (const row of Array.isArray(rows) ? rows : [rows]) {
      if (row?.id) map.set(String(row.id), row);
    }
    return map;
  } catch (err) {
    console.warn(`  [injuries] fetch failed: ${err.message}`);
    return new Map();
  }
}

/**
 * Fetch salary adjustments. A FREE_AGENT drop transaction ("|playerId,")
 * carries no salary, but MFL logs a matching adjustment with the dropped
 * player's contract salary in its description — this is how we know whether a
 * drop is a big-name move. Best-effort: returns [] on any failure.
 */
async function fetchSalaryAdjustments(leagueId, year) {
  try {
    const url = `https://${MFL_HOST}/${year}/export?TYPE=salaryAdjustments&L=${leagueId}&JSON=1`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = await res.json();
    const adj = data?.salaryAdjustments?.salaryAdjustment ?? [];
    return Array.isArray(adj) ? adj : [adj];
  } catch (err) {
    console.warn(`  [salaryAdj] fetch failed: ${err.message}`);
    return [];
  }
}


// ── Data Loading ──

async function loadPlayers(filePath) {
  try {
    const raw = JSON.parse(await fs.readFile(filePath, 'utf8'));
    const list = raw?.players?.player ?? [];
    const arr = Array.isArray(list) ? list : [list];
    const map = new Map();
    for (const p of arr) {
      if (p.id) {
        map.set(p.id, {
          name: p.name ?? `Player ${p.id}`,
          position: p.position,
          nflTeam: p.team,
        });
      }
    }
    return map;
  } catch {
    console.warn(`  Players file not found: ${filePath}`);
    return new Map();
  }
}

async function loadTeams(configPath) {
  try {
    const raw = JSON.parse(await fs.readFile(configPath, 'utf8'));
    const teams = raw.teams ?? [];
    const map = new Map();
    for (const t of teams) {
      map.set(t.franchiseId, { name: t.name, abbrev: t.abbrev });
    }
    return map;
  } catch {
    console.warn(`  Config file not found: ${configPath}`);
    return new Map();
  }
}

/** A JSON file's contents, or null when it is missing or unreadable. */
async function readJsonOrNull(file) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function loadFeed(feedPath) {
  try {
    return JSON.parse(await fs.readFile(feedPath, 'utf8'));
  } catch {
    return { lastScanTimestamp: '', lastProcessedMflTimestamp: '0', posts: [] };
  }
}

// ── Main ──

async function scanLeague(league) {
  console.log(`\n=== Scanning ${league.slug} (${league.leagueId}) ===`);

  const feed = await loadFeed(league.feedPath);
  const watermark = feed.lastProcessedMflTimestamp || '0';
  console.log(`  Watermark: ${watermark}`);

  // Determine current year from feed or system
  const now = new Date();
  const year = now.getMonth() >= 1 ? now.getFullYear() : now.getFullYear() - 1;

  const [transactions, salaryAdjustments, players, teams, injuries] = await Promise.all([
    fetchTransactions(league.leagueId, year),
    fetchSalaryAdjustments(league.leagueId, year),
    loadPlayers(league.playersPath(year)),
    loadTeams(league.configPath),
    fetchInjuryReport(year),
  ]);
  const dropAdjustmentMap = buildDropAdjustmentMap(salaryAdjustments);

  console.log(`  Total transactions: ${transactions.length}`);
  console.log(`  Players loaded: ${players.size}`);
  console.log(`  Teams loaded: ${teams.size}`);

  // A league's FIRST scan seeds the watermark and posts nothing. A feed that
  // has never been scanned has no watermark at all (not '0'), and reading
  // that as "everything is new" would post the whole season at once — 1,373
  // moves for Archie's when its scanner was switched on in Nov 2026.
  if (feed.lastProcessedMflTimestamp === undefined) {
    const newest = transactions.reduce((max, t) => Math.max(max, parseInt(t.timestamp) || 0), 0);
    feed.lastProcessedMflTimestamp = String(newest);
    await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
    console.log(`  First scan: watermark seeded at ${newest}; no backlog posted.`);
    return 0;
  }

  const leagueSlug = league.slug;

  // Filter new transactions
  const newTxns = transactions.filter(txn => {
    if (SKIP_TYPES.has(txn.type)) return false;
    return parseInt(txn.timestamp) > parseInt(watermark);
  });

  console.log(`  New transactions: ${newTxns.length}`);
  if (newTxns.length === 0) {
    // Nothing new: leave the feed byte-untouched. Bumping lastScanTimestamp
    // alone committed the feed — and so redeployed production — on every
    // quiet scan. The watermark is lastProcessedMflTimestamp, which a quiet
    // scan never moves, so skipping this write changes no later scan.
    // (lastScanTimestamp now reads "last scan that found a move".)
    // Still drain any big-drop pings held back by quiet hours / spacing.
    await flushPendingBigDrops(now);
    return 0;
  }

  // Sort oldest first so we process chronologically
  newTxns.sort((a, b) => parseInt(a.timestamp) - parseInt(b.timestamp));

  const newPosts = [];
  const drafts = [];
  const registry = registryLeague(league);
  const clockZone = registry?.officialClock?.zone ?? 'America/Los_Angeles';

  for (const txn of newTxns) {
    let post;
    if (txn.type === 'IR') {
      post = generateIrPost(txn, players, teams, leagueSlug, injuries, [...drafts.map((d) => d.post), ...feed.posts], clockZone);
    } else if (txn.type === 'TRADE') {
      post = generateTradePost(txn, players, teams, leagueSlug);
    } else if (txn.type === 'AUCTION_WON') {
      post = generateAuctionPost(txn, players, teams, leagueSlug);
    } else if (txn.type === 'FREE_AGENT' || txn.type === 'WAIVER' || txn.type === 'BBID_WAIVER') {
      post = generateFreeAgentPost(txn, players, teams, leagueSlug, dropAdjustmentMap);
    } else {
      continue;
    }

    // A generator may decline to post (e.g. an unrecognizable roster move).
    if (!post) continue;

    // Check for dedup
    if (feed.posts.some(p => p.sourceTimestamp === txn.timestamp && p.transactionSubType === post.transactionSubType)) {
      continue;
    }

    // One post per topic: a completed TRADE supersedes any prior trade-pending
    // rumor about the same deal. Match by sorted franchise pair + sorted assets.
    if (post.transactionSubType === 'TRADE' && post.tradeSignature) {
      const before = feed.posts.length;
      feed.posts = feed.posts.filter(p => {
        if (p.transactionSubType !== TRADE_PENDING_SUB_TYPE) return true;
        return p.tradeSignature !== post.tradeSignature;
      });
      const removed = before - feed.posts.length;
      if (removed > 0) {
        console.log(`  [dedup] Removed ${removed} pending-trade rumor post(s) superseded by completed TRADE`);
      }
    }

    drafts.push({ post, txn });
  }

  // A team's busy day becomes ONE "Notable … roster moves today" list rather
  // than a run of separate posts (scripts/lib/schefter-wire-formats.mjs).
  // Only routine moves fold in; a list already posted today is extended.
  // A big league opts into "notable + daily notebook" (scripts/lib/beat-notebook.mjs):
  // trades, big bids and IR moves for real players keep their own post; the
  // rest of the day's wire folds into one notebook post.
  const notebookFolded = registry?.schefter?.newsVolume === 'notable'
    ? foldDailyNotebook(drafts, feed, {
      leagueSlug,
      clockZone,
      bidOf: (t) => parseRosterMove(rosterMoveString(t)).bbidAmount,
      adpRank: adpRankLookup(await readJsonOrNull(path.join(projectRoot, registry.dataPath, 'mfl-feeds', String(leagueYearFor(league, now)), 'adp-redraft.json'))),
    })
    : drafts;
  const folded = foldRosterLists(notebookFolded, feed, { players, teams, leagueSlug, clockZone, hasSalaries: !!registry?.features?.salaryCap });

  // Who writes the stories. Schefter's leagues keep his prompt byte-for-byte;
  // a league on the house AI beat reporter (or its commissioner's own writer)
  // gets that persona's voice, delivery examples picked by the kind of move,
  // and the openers its last posts used, so no two stories start alike.
  const persona = await loadLeaguePersona(league.registrySlug);
  const ownVoice = !isDefaultPersona(persona);
  const recentOpeners = ownVoice
    ? recentPersonaOpeners(feed.posts, [...teams.values()].map((t) => t.name))
    : [];

  for (const { post, txn } of folded) {
    // Schefter's write-up of the move — the Transactions page leads with it.
    // About one routine move in three is a plain one-liner; the rest go to
    // the model. Null on any failure, and the template post above stands.
    if (MOVE_STORY_SUBTYPES.has(post.transactionSubType) && txn) {
      const facts = factsFromRawMove(txn, {
        players,
        parseRosterMove,
        leagueName: registry?.name ?? league.slug,
        hasSalaries: !!registry?.features?.salaryCap,
        dropSalary: post.bigDrop ? formatSalary(post.bigDrop.salary) : null,
      });
      const routine = post.tier === 'minor' && !post.bigDrop;
      const line = routine && facts && shouldUseOneLiner(txn.timestamp, txn.franchise)
        ? oneLiner({
          team: teams.get(txn.franchise)?.name ?? `Team ${txn.franchise}`,
          rawType: txn.type,
          added: facts.added.map((p) => players.get(p.id)),
          dropped: facts.dropped.map((p) => players.get(p.id)),
          price: facts.price,
        })
        : null;
      if (line) {
        applyMoveStory(post, line, facts);
        post.format = 'one-liner';
      } else if (!DRY_RUN) {
        const story = await writeMoveStory({
          facts,
          teams,
          apiKey: process.env.ANTHROPIC_API_KEY,
          ...(ownVoice
            ? { persona, examples: pickBeatExamples({ lanes: lanesForNews(txn.type), count: 2 }), recentOpeners }
            : {}),
        });
        if (story) {
          applyMoveStory(post, story, facts);
          if (ownVoice) recentOpeners.unshift(...recentPersonaOpeners([{ body: story.body }], [...teams.values()].map((t) => t.name)));
        }
      }
    }

    // Generate AI commentary for breaking-tier posts
    if (post.tier === 'breaking') {
      await generateBreakingCommentary(post, txn);
    }

    newPosts.push(post);
    console.log(`  [${post.tier}] ${post.headline}`);
  }

  // Prepend new posts (newest first) and update watermark
  feed.posts = [...newPosts.reverse(), ...feed.posts];
  feed.lastScanTimestamp = now.toISOString();
  feed.lastProcessedMflTimestamp = Math.max(
    ...newTxns.map(t => parseInt(t.timestamp))
  ).toString();

  await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
  console.log(`  Wrote ${newPosts.length} new posts. Feed total: ${feed.posts.length}`);

  // Every transaction, to owners who asked for every transaction. Sent AFTER
  // the feed is safely on disk, so a push outage can never cost us the write.
  //
  // Tagged per BATCH, not per day. A per-day tag replaces the previous
  // notification, so an owner who hasn't looked since the last scan loses
  // those headlines entirely — this body only lists the first three of THIS
  // batch, so the replaced one is not recoverable from the new one. The
  // newest post id is stable within a batch and distinct across batches.
  //
  // A big drop in the same batch also pushes as 'transaction-big', under its
  // own post id. An owner with both categories on therefore gets two
  // notifications for that move: the digest and the individual alert. That is
  // the cost of subscribing to a firehose AND its highlights, and it is
  // preferable to collapsing a 12-move digest onto one drop's tag.
  //
  // `newPosts` was reversed IN PLACE just above for the feed prepend, so it is
  // already newest-first here. Reversing a copy again — which is what this did
  // — put the three OLDEST moves in a digest whose headline says "new".
  //
  // An IR shuffle is not a transaction anyone subscribed to be woken for —
  // those owners were never pushed one before IR moves reached the feed.
  const pushable = newPosts.filter((p) => p.transactionSubType !== IR_SUBTYPE);
  if (pushable.length > 0) {
    await pushTransaction({
      league,
      franchiseIds: [...teams.keys()],
      headline: `${pushable.length} new ${pushable.length === 1 ? 'move' : 'moves'}`,
      body: pushable.slice(0, 3).map((p) => p.headline).join(' · '),
      tag: `transactions-${pushable[0]?.id ?? now.toISOString()}`,
      big: false,
    });
  }

  // Direct GroupMe posting for leagues using the directGroupMe feature flag
  // (currently AFL). Feed is already persisted above; post breaking/standard
  // tier transactions to GroupMe using the league's own Schefter bot.
  //
  // Burst protection: hold posts during overnight quiet hours, and cap the
  // number we send per scan so a flood of MFL transactions (e.g. waiver day)
  // doesn't fire 20 GroupMe notifications in one tick. Held posts are logged
  // as suppressions so they're auditable rather than silently dropped.
  const MAX_DIRECT_POSTS_PER_SCAN = 5;
  if (league.features.directGroupMe) {
    const botId = league.groupMeSchefterBotId;
    if (!botId) {
      // Record a suppression for every post that would have been sent so
      // we don't silently lose them — the watermark has already advanced.
      const wouldHaveSent = [...newPosts].reverse().filter(
        p => p.tier === 'breaking' || p.tier === 'standard'
      );
      if (wouldHaveSent.length) {
        console.warn(`  [GroupMe] No bot ID configured for ${league.slug} — recording ${wouldHaveSent.length} suppression(s)`);
        for (const post of wouldHaveSent) {
          recordGroupMeSuppression({
            id: post.id,
            league: leagueSlug,
            headline: post.headline,
            body: post.body,
            score: 0,
            reason: `missing_bot_id:${league.slug}`,
            timestamp: new Date().toISOString(),
          });
        }
      } else {
        console.warn(`  [GroupMe] No bot ID configured for ${league.slug} — skipping GroupMe posts`);
      }
    } else if (isQuietHours(now)) {
      // Quiet hours — log suppressions for any breaking/standard posts so
      // they're visible without paging owners overnight.
      const heldPosts = [...newPosts].reverse().filter(
        p => p.tier === 'breaking' || p.tier === 'standard'
      );
      if (heldPosts.length) {
        console.log(`  [GroupMe] Quiet hours — holding ${heldPosts.length} ${league.slug} post(s)`);
        for (const post of heldPosts) {
          recordGroupMeSuppression({
            id: post.id,
            league: leagueSlug,
            headline: post.headline,
            body: post.body,
            score: 0,
            reason: 'quiet_hours',
            timestamp: new Date().toISOString(),
          });
        }
      }
    } else {
      // newPosts was reversed in-place above for feed prepend; iterate the
      // original scan order (oldest-first) by reversing back.
      const eligible = [...newPosts].reverse().filter(
        p => p.tier === 'breaking' || p.tier === 'standard'
      );
      const postsToSend = eligible.slice(0, MAX_DIRECT_POSTS_PER_SCAN);
      const overflow = eligible.slice(MAX_DIRECT_POSTS_PER_SCAN);
      if (overflow.length) {
        console.warn(`  [GroupMe] Per-scan cap (${MAX_DIRECT_POSTS_PER_SCAN}) — recording ${overflow.length} overflow suppression(s)`);
        for (const post of overflow) {
          recordGroupMeSuppression({
            id: post.id,
            league: leagueSlug,
            headline: post.headline,
            body: post.body,
            score: 0,
            reason: 'per_scan_cap',
            timestamp: new Date().toISOString(),
          });
        }
      }
      for (const post of postsToSend) {
        const groupMeText = `${post.headline}\n\n${post.body}`;
        if (DRY_RUN) {
          console.log(`  [dry-run] Would post to ${league.slug} GroupMe:\n${groupMeText}`);
        } else {
          const gate = await checkGroupMeQuality(
            { headline: post.headline, body: post.body, tier: post.tier },
            { apiKey: process.env.ANTHROPIC_API_KEY },
          );
          if (!gate.allow) {
            recordGroupMeSuppression({
              id: post.id,
              league: leagueSlug,
              headline: post.headline,
              body: post.body,
              score: gate.score,
              reason: gate.reason,
              timestamp: new Date().toISOString(),
            });
          } else {
            await postToGroupMe(groupMeText, { botIdOverride: botId, kind: 'transaction', league });
            // The chat holds this now, so push is how it reaches anyone.
            await pushTransaction({
              league,
              franchiseIds: [...teams.keys()],
              headline: post.headline,
              body: post.body,
              tag: post.id,
              big: true,
            });
            console.log(`  [GroupMe] Posted: ${post.headline}`);
          }
        }
      }
    }
  }

  // Feed-first invariant holds: the file is persisted above before any GroupMe
  // ping. Enqueue big-name drops, then drain the pending queue (respecting
  // quiet hours + spacing and the shared daily budget).
  // directGroupMe leagues (AFL) already posted the drop to their own chat
  // above — staging a big-drop ping would double-post it. The staged lane
  // exists for leagues whose transactions do NOT direct-post (TheLeague).
  // A league with no Schefter bot (Sandbox, the demo) never stages one: the
  // drain below routes every non-AFL entry through TheLeague's bot.
  if (!league.features?.directGroupMe && league.groupMeSchefterBotId) {
    await enqueueBigDrops(newPosts, leagueSlug, now);
  }
  await flushPendingBigDrops(now);

  return newPosts.length;
}

// ── Big-name drops → GroupMe (shared daily budget) ──
//
// Every drop already lands on the league feed (above). Drops of players with a
// contract salary over BIG_DROP_THRESHOLD additionally ping GroupMe and consume
// one of the shared MAX_POSTS_PER_DAY slots (schefter:rumor:posts_today). The
// daily cap does NOT block these — a big drop is real news — but quiet hours
// and minimum spacing DO hold the ping, so we stage pings in a Redis list and
// drain them on later scans once the window opens.

function buildBigDropGroupMeText(post) {
  return `${post.headline}\n\n${post.body}`;
}

/** Stage GroupMe pings for any big-name drops found this scan. */
async function enqueueBigDrops(posts, leagueSlug, now) {
  const bigDrops = posts.filter(p => p.bigDrop);
  if (bigDrops.length === 0) return;

  if (DRY_RUN) {
    for (const post of bigDrops) {
      console.log(`  [dry-run] Would queue big-drop GroupMe ping:\n${buildBigDropGroupMeText(post)}`);
    }
    return;
  }

  const redis = await getRedis();
  if (!redis) {
    console.warn(`  [big-drop] Redis unavailable — ${bigDrops.length} ping(s) feed-only (no GroupMe)`);
    return;
  }
  for (const post of bigDrops) {
    const entry = {
      id: post.id,
      league: leagueSlug,
      headline: post.headline,
      body: post.body,
      text: buildBigDropGroupMeText(post),
      ts: now.getTime(),
    };
    try {
      await redis.rpush(BIG_DROP_PENDING_KEY, JSON.stringify(entry));
      console.log(`  [big-drop] Queued GroupMe ping: ${post.headline}`);
    } catch (err) {
      console.warn(`  [big-drop] enqueue failed: ${err.message} — feed-only`);
    }
  }
}

/**
 * Drain staged big-drop pings. Sends at most one per spacing window (4h), holds
 * everything during quiet hours, and discards pings that have gone stale.
 */
async function flushPendingBigDrops(now) {
  if (DRY_RUN) return;
  const redis = await getRedis();
  if (!redis) return;

  let pendingCount;
  try {
    pendingCount = await redis.llen(BIG_DROP_PENDING_KEY);
  } catch (err) {
    console.warn(`  [big-drop] llen failed: ${err.message}`);
    return;
  }
  if (!pendingCount) return;

  // Bounded by the queue length: each iteration either sends (then spacing
  // blocks the rest), discards a stale entry, or holds (and we stop).
  for (let i = 0; i < pendingCount; i++) {
    let head;
    try {
      head = await redis.lindex(BIG_DROP_PENDING_KEY, 0);
    } catch (err) {
      console.warn(`  [big-drop] lindex failed: ${err.message}`);
      return;
    }
    if (head == null) return;

    let entry;
    try {
      entry = typeof head === 'string' ? JSON.parse(head) : head;
    } catch {
      // Corrupt entry — drop it and continue.
      await redis.lpop(BIG_DROP_PENDING_KEY).catch(() => {});
      continue;
    }

    // Stale guard: discard pings that backed up for too long.
    if (now.getTime() - (entry.ts ?? 0) > BIG_DROP_MAX_AGE_MS) {
      console.warn(`  [big-drop] Discarding stale ping (${entry.headline})`);
      await redis.lpop(BIG_DROP_PENDING_KEY).catch(() => {});
      continue;
    }

    // Route per entry: each staged ping carries its league (navSlug), so the
    // bot and the daily ping budget are that league's own — a queued AFL drop
    // must never post through TheLeague's bot or burn TheLeague's budget.
    const entryLeague = entry.league === 'afl' ? 'afl' : 'theleague';
    const schefterBotId = getSchefterLeague(entryLeague === 'afl' ? 'afl-fantasy' : 'theleague').groupMeSchefterBotId;

    const window = await evaluatePingWindow(redis, now, entryLeague);
    if (window.quietHours) {
      console.log('  [big-drop] Quiet hours — holding pings');
      return;
    }
    if (window.spacingHeld) {
      console.log('  [big-drop] Spacing — holding pings for a later scan');
      return;
    }

    if (!schefterBotId) {
      console.warn(`  [big-drop] Schefter bot id not set for ${entryLeague} — holding ping`);
      return;
    }

    // Quality gate the chat ping (the feed post already shipped).
    const gate = await checkGroupMeQuality(
      { headline: entry.headline, body: entry.body, tier: 'standard' },
      { apiKey: process.env.ANTHROPIC_API_KEY },
    );
    await redis.lpop(BIG_DROP_PENDING_KEY).catch(() => {});
    if (!gate.allow) {
      recordGroupMeSuppression({
        id: entry.id,
        league: entry.league,
        headline: entry.headline,
        body: entry.body,
        score: gate.score,
        reason: gate.reason,
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    // Each staged drop carries its OWN league (see the routing note above), so
    // the cap is charged to that league's day rather than to whichever league
    // happened to be scanning when the queue flushed.
    await postToGroupMe(entry.text, {
      botIdOverride: schefterBotId,
      kind: 'transaction',
      league: { navSlug: entryLeague },
    });
    await consumeDailyPost(redis, now, entryLeague);
    console.log(`  [big-drop] Pinged GroupMe (post ${window.postsToday + 1}, cap ${window.atCap ? 'exceeded' : 'ok'}): ${entry.headline}`);
    // One ping per run: spacing now blocks the rest until a later scan.
    return;
  }
}

// ── Schefter Rumor Mill: Trade-Pending Posts (Phase 1) ──
// When a trade enters pending commish approval, post a breaking-news rumor
// to the feed + GroupMe. Doubles as a nag reminder for the commish.
// Gated by SCHEFTER_RUMOR_MILL_ENABLED. Bypasses rumor-mill rate limits.
// Watermark: feed.pendingTradeWatermark = [offerId, ...] of already-posted trades.

const TRADE_PENDING_SUB_TYPE = 'trade_pending_rumor';

/** Pick the best short-ish team display name from the league config entry */
function pickTeamDisplayName(team) {
  if (!team) return null;
  return team.nameShort || team.nameMedium || team.name || null;
}

/** Load teams WITH short names for rumor posts (the default loadTeams drops those) */
async function loadTeamsWithShortNames(configPath) {
  try {
    const raw = JSON.parse(await fs.readFile(configPath, 'utf8'));
    const teams = raw.teams ?? [];
    const map = new Map();
    for (const t of teams) {
      map.set(t.franchiseId, {
        name: t.name,
        nameMedium: t.nameMedium,
        nameShort: t.nameShort,
        abbrev: t.abbrev,
      });
    }
    return map;
  } catch {
    return new Map();
  }
}

/**
 * Fetch trades pending commish approval. Requires MFL_USER_ID env (commish cookie)
 * because FRANCHISE_ID=0000 is commissioner-scoped.
 *
 * NOTE: This is the ONE non-contract write context that uses the commish cookie
 * for a READ — justified because only the commish can see the "pending approval"
 * queue for the whole league. For all other user-specific write endpoints, use
 * the owner's cookie via getAuthUser() per repo auth rules.
 */
async function readPendingTradesExport(leagueId, year, mflCookie, franchiseId) {
  const fidParam = franchiseId ? `&FRANCHISE_ID=${franchiseId}` : '';
  const url = `https://${MFL_HOST}/${year}/export?TYPE=pendingTrades&L=${leagueId}${fidParam}&JSON=1`;
  try {
    // mflFetch, NOT a bare fetch: MFL_HOST defaults to api.myfantasyleague.com,
    // which 302s to the league's www## host, and undici DROPS the Cookie header
    // on that cross-origin hop. This read arrived anonymous and MFL answered
    // with the login page, which the "Got HTML" guard below turned into a quiet
    // "auth likely failed" — a real outage that looked like a config warning.
    // See tests/mfl-cookie-redirect-guard.test.ts.
    const res = await mflFetch({
      url,
      cookies: { MFL_USER_ID: mflCookie },
      userAgent: 'schefter-scan/1.0',
      timeoutMs: 15_000,
    });
    if (!res.ok) return { trades: null, error: `HTTP ${res.status}` };
    const text = await res.text();
    if (text.trim().startsWith('<')) return { trades: null, error: 'Got HTML — auth likely failed' };
    let data;
    try { data = JSON.parse(text); } catch { return { trades: null, error: 'Invalid JSON' }; }
    if (data?.error) {
      return { trades: null, error: `MFL error: ${JSON.stringify(data.error)}`, lockout: isLockoutImpersonationError(data.error) };
    }
    const pending = data?.pendingTrades;
    if (!pending || pending === '') return { trades: [] };
    const raw = pending?.pendingTrade ?? pending?.trade;
    if (!raw) return { trades: [] };
    return { trades: Array.isArray(raw) ? raw : [raw] };
  } catch (err) {
    return { trades: null, error: err.message };
  }
}

/**
 * Fetch trades pending commish approval. Requires MFL_USER_ID env (the
 * commish cookie). Only ACCEPTED trades are in that queue, never open offers.
 *
 * NOTE: This is the ONE non-contract context that uses the commish cookie
 * for a READ — justified because only the commish can see the "pending approval"
 * queue for the whole league. For all other user-specific write endpoints, use
 * the owner's cookie via getAuthUser() per repo auth rules.
 *
 * FRANCHISE_ID=0000 is MFL's impersonation parameter, and with the league's
 * "commissioner lockout" on (both leagues, `lockout: "Yes"`) MFL refuses it:
 * "Commissioner can not impersonate another franchise with lockout on." That
 * refusal was logged as one quiet line on every scan, and the lane never
 * posted. On that refusal, read the commissioner's OWN view (no FRANCHISE_ID),
 * which does not impersonate anyone. Rows are always filtered through
 * isApprovalQueueRow, so the commish's own open proposals are never announced.
 */
async function fetchPendingCommishTrades(leagueId, year) {
  const mflCookie = process.env.MFL_USER_ID;
  if (!mflCookie) {
    console.log('  [rumor-mill] MFL_USER_ID not set — cannot fetch pending commish trades');
    return { trades: null, error: 'MFL_USER_ID env missing' };
  }
  let result = await readPendingTradesExport(leagueId, year, mflCookie, '0000');
  if (result.lockout) {
    console.log('  [rumor-mill] Commissioner lockout refused FRANCHISE_ID=0000 — reading the commissioner\'s own view instead');
    result = await readPendingTradesExport(leagueId, year, mflCookie, null);
  }
  if (!result.trades) return result;
  const trades = result.trades.filter(isApprovalQueueRow);
  const skipped = result.trades.length - trades.length;
  if (skipped) {
    const shapes = result.trades.filter((t) => !isApprovalQueueRow(t)).map((t) => Object.keys(t).sort().join(','));
    console.log(`  [rumor-mill] Ignored ${skipped} row(s) not shaped like an approval-queue trade (open proposals are never announced). Keys: ${[...new Set(shapes)].join(' | ')}`);
  }
  return { trades };
}

/** Build the natural-language asset phrase for a side of the trade */
function describeSide(assetStr, players, teams) {
  const { playerNames, pickNames } = parseTradeAssets(assetStr, players, teams);
  const all = [...playerNames, ...pickNames];
  if (all.length === 0) return 'assets';
  if (all.length === 1) return all[0];
  if (all.length === 2) return `${all[0]} and ${all[1]}`;
  return `${all.slice(0, 2).join(', ')} and ${all.length - 2} more`;
}

/** Schefter-voiced template fallback when Claude rewrite is unavailable */
function generatePendingTradeTemplate(trade, players, teams) {
  const t1 = teams.get(trade.franchise);
  const t2 = teams.get(trade.franchise2);
  const team1 = pickTeamDisplayName(t1) ?? `Team ${trade.franchise}`;
  const team2 = pickTeamDisplayName(t2) ?? `Team ${trade.franchise2}`;
  const side1 = describeSide(trade.franchise1_gave_up, players, teams);
  const side2 = describeSide(trade.franchise2_gave_up, players, teams);

  return `Deal agreed, per sources: the ${team1} and the ${team2} have a trade on the commish's desk — ${side1} going one way, ${side2} coming back. Only the sign-off remains. Developing.`;
}

/**
 * Call Claude (if key present) to tighten the rumor into Schefter voice.
 * Mirrors generateBreakingCommentary() pattern but with rumor-mill directives.
 */
async function generatePendingTradeAiBody(templateBody, trade, players, teams, { lore, recentPostsBlock } = {}) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return null;

  const t1 = teams.get(trade.franchise);
  const t2 = teams.get(trade.franchise2);
  const team1 = pickTeamDisplayName(t1) ?? `Team ${trade.franchise}`;
  const team2 = pickTeamDisplayName(t2) ?? `Team ${trade.franchise2}`;
  const { playerNames: gave1Players, pickNames: gave1Picks } = parseTradeAssets(trade.franchise1_gave_up, players, teams);
  const { playerNames: gave2Players, pickNames: gave2Picks } = parseTradeAssets(trade.franchise2_gave_up, players, teams);

  let system = `You are Claude Schefter — a dynasty fantasy football beat reporter channeling Adam Schefter's rumor-mill energy. You've just heard a trade has landed on the commissioner's desk awaiting approval. Both sides have already agreed — frame it as essentially done, with only the commish's sign-off left, never as talks or an offer. Voice: breaking-news tease, "I'm told...", "League sources tell me...", "hearing...". 2-3 sentences. End with "Developing." or a similar tease. Reference both franchises by name and loosely name the key assets. Do NOT include a @Brandon tag — that will be appended separately. Never break character.`;

  // Append personality + lore + bits when available. Falls back silently.
  if (lore && lore.ok && lore.assembledSuffix) {
    system += lore.assembledSuffix;
  }

  const recentBlock = recentPostsBlock ? `\n\n${recentPostsBlock}` : '';
  const userContent =
    `Trade pending commish approval:\n\n` +
    `${team1} sends: ${[...gave1Players, ...gave1Picks].join(', ') || 'assets'}\n` +
    `${team2} sends: ${[...gave2Players, ...gave2Picks].join(', ') || 'assets'}${recentBlock}\n\n` +
    `Write a 2-3 sentence Schefter-voiced rumor-mill post teasing this pending deal. Plain text only, no JSON, no formatting.`;

  if (DRY_RUN) {
    console.log('  [dry-run] Would call LLM with pending-trade prompt:');
    console.log('  ─── SYSTEM (first 400 chars) ───');
    console.log('  ' + system.slice(0, 400).replace(/\n/g, '\n  '));
    console.log(`  … (${system.length} chars total)`);
    console.log('  ─── USER ───');
    console.log(userContent.split('\n').map((l) => '  ' + l).join('\n'));
    return null;
  }

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: HAIKU_MODEL,
        thinking: HAIKU_THINKING,
        max_tokens: 290,
        system,
        messages: [{ role: 'user', content: userContent }],
      }),
    });
    if (!res.ok) {
      console.log(`  [rumor-mill AI] ${res.status} — using template`);
      return null;
    }
    const data = await res.json();
    const text = responseText(data).trim();
    return text || null;
  } catch (err) {
    console.log(`  [rumor-mill AI] error: ${err.message} — using template`);
    return null;
  }
}

async function scanPendingTrades(league) {
  if (!process.env.SCHEFTER_RUMOR_MILL_ENABLED ||
      process.env.SCHEFTER_RUMOR_MILL_ENABLED === '0' ||
      process.env.SCHEFTER_RUMOR_MILL_ENABLED.toLowerCase() === 'false') {
    return 0;
  }

  if (!league.features?.rumorMill) {
    return 0;
  }

  console.log(`\n=== Scanning Pending Trades (Rumor Mill) for ${league.slug} ===`);

  const feed = await loadFeed(league.feedPath);
  const prevWatermark = Array.isArray(feed.pendingTradeWatermark) ? feed.pendingTradeWatermark : [];

  const now = new Date();
  // The league's OWN MFL year (AFL rolls June 1, TheLeague Feb 14). A calendar
  // Feb-1 heuristic names an AFL league year MFL has not created yet for four
  // months of the year.
  const year = leagueYearFor(league, now);

  const [result, players, teams] = await Promise.all([
    fetchPendingCommishTrades(league.leagueId, year),
    loadPlayers(league.playersPath(year)),
    loadTeamsWithShortNames(league.configPath),
  ]);

  if (result.error) {
    console.log(`  [rumor-mill] Could not fetch pending trades: ${result.error}`);
    // Still write watermark cleanup below — but we only know what's currently pending if the call succeeded
    return 0;
  }

  const pending = result.trades ?? [];
  const currentOfferIds = pending
    .map(t => String(t.id || t.trade_id || ''))
    .filter(Boolean);
  console.log(`  Pending commish-review trades: ${pending.length}`);

  // New trades = currently pending but not yet posted about
  const newPending = pending.filter(t => {
    const id = String(t.id || t.trade_id || '');
    return id && !prevWatermark.includes(id);
  });

  console.log(`  Already posted: ${prevWatermark.length}, new: ${newPending.length}`);

  const newPosts = [];
  // The SCANNED league. This was a 'theleague' literal, so an AFL pending
  // trade would have been tagged as TheLeague's.
  const leagueSlug = league.slug;

  // Load personality + lore + bits + rolling post-memory ONCE per scan cycle.
  // If anything is missing the lore loader falls back and logs a warning;
  // recentPostsBlock is an empty string when history is empty.
  const lore = await loadLore({ log: console.log, warn: console.warn, navSlug: league.slug });
  const history = await loadPostHistory({ log: console.log, warn: console.warn, navSlug: league.slug });
  // NO masker here, so the block builder drops the post BODIES and keeps only
  // the opener/closer bans. Deliberate: the only correct masker is
  // `redactFranchiseNamesInText`, which lives in the rumor scanner with its
  // edge guards, separator handling and ambiguous-token relaxation. Writing a
  // simpler one for this lane is what produced both an over-masking bug
  // ("a fire sale" → "a [a team] sale") and an under-masking one ("The Blunt
  // Bros." untouched), so this lane takes the safe degradation instead.
  //
  // Cost is small and bounded: this scanner's posts are largely template-built
  // from hard transaction data, and its anti-repetition still works on openers
  // and closers. Wiring the real redactor in — by sharing it rather than
  // copying it — is the way to get the bodies back.
  const recentPostsBlock = buildRecentPostsPromptBlock(history.posts, {
    warn: console.warn,
  });
  console.log(`  [memory] last ${Math.min(history.posts.length, 5)} posts passed to LLM`);

  // Feed-first, GroupMe-second per trade. Previously the whole loop built up a
  // `newPosts[]` array and only flushed to disk AFTER the loop. If any call in
  // the loop (AI, network, history append, next-iteration) threw between a
  // GroupMe send and the post-loop feed write, the GroupMe message was already
  // out but the feed never persisted — resulting in "Schefter posted to the
  // group chat but the rumor is missing from the site". Swap the order per
  // iteration: persist the feed first, THEN fire GroupMe. Each iteration is
  // wrapped in its own try/catch so a single bad trade can't drop the batch.
  for (const trade of newPending) {
    const offerId = String(trade.id || trade.trade_id || '');
    if (!offerId) continue;

    try {
      const templateBody = generatePendingTradeTemplate(trade, players, teams);
      const aiBody = await generatePendingTradeAiBody(templateBody, trade, players, teams, {
        lore,
        recentPostsBlock,
      });
      const body = aiBody || templateBody;

      const t1 = teams.get(trade.franchise);
      const t2 = teams.get(trade.franchise2);
      const team1 = pickTeamDisplayName(t1) ?? `Team ${trade.franchise}`;
      const team2 = pickTeamDisplayName(t2) ?? `Team ${trade.franchise2}`;

      const tradeTs = parseInt(trade.timestamp || `${Math.floor(Date.now() / 1000)}`, 10);
      const post = {
        id: `sf_pending_${offerId}`,
        timestamp: new Date().toISOString(),
        type: 'transaction',
        transactionSubType: TRADE_PENDING_SUB_TYPE,
        tier: 'breaking',
        headline: `Trade on the commish's desk: ${team1} and ${team2}`,
        body,
        authorId: 'claude',
        franchiseIds: [trade.franchise, trade.franchise2].filter(Boolean),
        sourceTimestamp: String(tradeTs),
        offerId,
        tradeSignature: buildTradeSignature(trade.franchise, trade.franchise2, trade.franchise1_gave_up, trade.franchise2_gave_up),
        league: leagueSlug,
      };

      // Dedup guard in case watermark got out of sync with feed
      if (feed.posts.some(p => p.id === post.id)) {
        console.log(`  [rumor-mill] Skip ${offerId} — already in feed`);
        continue;
      }

      // One post per topic: don't post a pending rumor if the completed TRADE
      // already landed on the feed (e.g., approved between scan cycles).
      if (post.tradeSignature && feed.posts.some(p =>
        p.transactionSubType === 'TRADE' && p.tradeSignature === post.tradeSignature
      )) {
        console.log(`  [rumor-mill] Skip ${offerId} — completed TRADE already in feed`);
        continue;
      }

      newPosts.push(post);
      console.log(`  [breaking] ${post.headline}`);

      // Persist the feed BEFORE GroupMe so a GroupMe-without-feed divergence is
      // impossible. If the write fails, we skip GroupMe too — better to miss
      // a group-chat notification than to have the feed lie about what posted.
      if (!DRY_RUN) {
        const feedWithPost = {
          ...feed,
          posts: [post, ...feed.posts],
        };
        await fs.writeFile(league.feedPath, JSON.stringify(feedWithPost, null, 2) + '\n');
        // Mirror the write into our in-memory feed so subsequent iterations
        // and the post-loop watermark update see it.
        feed.posts = feedWithPost.posts;
      }

      // GroupMe: Schefter is the voice of the league — require his bot, never
      // fall back to Roger. The bot is the SCANNED league's: this read
      // GROUPME_SCHEFTER_BOT_ID directly, which is TheLeague's bot, so an AFL
      // pending trade would have been announced in TheLeague's group chat.
      const schefterBotId = league.groupMeSchefterBotId;
      if (!schefterBotId) {
        console.warn(`  [GroupMe] No Schefter bot id for ${league.slug} — skipping GroupMe post (Roger bot is reserved for deadlines)`);
      } else if (DRY_RUN) {
        console.log(`  [dry-run] Would post to GroupMe:\n${post.headline}\n\n${post.body}\n\n@Brandon the league awaits.`);
      } else {
        // Quality gate the GroupMe ping — the website feed is forgiving, the
        // group chat is not. Feed write above already persisted; we only
        // suppress the chat ping for low-scoring posts.
        const gate = await checkGroupMeQuality(
          { headline: post.headline, body: post.body, tier: post.tier },
          { apiKey: process.env.ANTHROPIC_API_KEY },
        );
        if (!gate.allow) {
          recordGroupMeSuppression({
            id: post.id,
            league: leagueSlug,
            headline: post.headline,
            body: post.body,
            score: gate.score,
            reason: gate.reason,
            timestamp: new Date().toISOString(),
          });
        } else {
          const groupMeText = `${post.headline}\n\n${post.body}\n\n@Brandon the league awaits.`;
          await postToGroupMe(groupMeText, { botIdOverride: schefterBotId, kind: 'transaction', league });
          await pushTransaction({
            league,
            franchiseIds: [...teams.keys()],
            headline: post.headline,
            body: post.body,
            tag: post.id,
            big: true,
          });
        }
      }

      // Append to rolling post history (skipped in dry-run). Best-effort.
      if (!DRY_RUN) {
        await appendPostHistory(
          buildHistoryEntry({
            id: post.id,
            timestamp: post.timestamp,
            body: post.body,
            subject: `trade-pending (${team1} ↔ ${team2})`,
            tipSources: ['trade_pending'],
          }),
          { log: console.log, warn: console.warn, navSlug: league.slug },
        );
      }
    } catch (err) {
      // One trade's failure shouldn't block the rest of the batch.
      console.error(`  [rumor-mill] Skipping trade ${offerId} due to error: ${err.message}`);
    }
  }

  // Rebuild watermark: only keep offerIds still pending. Add any new ones we posted.
  const newWatermarkSet = new Set(currentOfferIds);
  // (Trades that disappeared from pending drop off automatically.)
  feed.pendingTradeWatermark = Array.from(newWatermarkSet);

  // Feed body is already persisted per-iteration above; here we just flush the
  // updated watermark (and any non-post-array metadata) back to disk.
  if (DRY_RUN) {
    console.log(`  [dry-run] Would write ${newPosts.length} pending-trade post(s) to feed`);
  } else {
    await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
  }

  const dropped = prevWatermark.filter(id => !newWatermarkSet.has(id));
  if (dropped.length) console.log(`  [rumor-mill] Dropped ${dropped.length} resolved trade(s) from watermark`);
  console.log(`  Wrote ${newPosts.length} pending-trade rumor post(s). Watermark size: ${feed.pendingTradeWatermark.length}`);
  return newPosts.length;
}

// ── Contract moves: applied extensions/options/tags + franchise-tag rumors ──
// The record is the contract-declarations hash (PR #1742); the rules and every
// ruling behind them live in scripts/lib/schefter-contract-moves.mjs. The
// lane's state lives in REDIS, never the feed file: the feed is committed to a
// public repo, and a state row naming a pending tag's player would publish the
// very thing the rumor holds back.

const CONTRACT_DECLARATIONS_KEY = 'contract-declarations';
const contractMoveStateKey = (league) => schefterKey(league.slug, 'contract-moves:state');

async function readContractDeclarations(redis) {
  const result = await redisCommand(redis, ['HGETALL', CONTRACT_DECLARATIONS_KEY]);
  if (!Array.isArray(result)) return [];
  const out = [];
  for (let i = 0; i < result.length; i += 2) {
    try { out.push(JSON.parse(result[i + 1])); } catch { /* skip a malformed row */ }
  }
  return out;
}

async function scanContractMoves(league) {
  if (!registryLeague(league)?.features?.contracts) return 0;
  const redis = getRedisConfig();
  if (!redis) {
    console.log('  [contract-moves] Redis not configured — skipping');
    return 0;
  }

  console.log(`\n=== Scanning Contract Moves for ${league.slug} ===`);
  const now = new Date();
  const year = leagueYearFor(league, now);

  let declarations;
  let state;
  try {
    const [all, rawState] = await Promise.all([
      readContractDeclarations(redis),
      redisCommand(redis, ['GET', contractMoveStateKey(league)]),
    ]);
    declarations = leagueMoves(all, league.leagueId);
    state = normalizeContractMoveState(rawState ? JSON.parse(rawState) : null);
  } catch (err) {
    console.log(`  [contract-moves] Could not read the record: ${err.message}`);
    return 0;
  }

  const [players, teams, rostersFeed, transactionsFeed] = await Promise.all([
    loadPlayers(league.playersPath(year)),
    loadTeamsWithShortNames(league.configPath),
    readJsonOrNull(league.feedFilePath(year, 'rosters.json')),
    readJsonOrNull(league.feedFilePath(year, 'transactions.json')),
  ]);
  const teamName = (fid) => pickTeamDisplayName(teams.get(String(fid)));

  const applied = buildAppliedPosts({ declarations, state, players, teamName, now, leagueSlug: league.slug });

  state = trackPendingTags(state, declarations, players, now);
  const item = nextTagPost({ state, now });
  let tagPost = null;
  if (item) {
    const lateDropIds = lateSeasonDropIds([transactionsFeed?.transactions?.transaction ?? []].flat(), year);
    const candidates = tagCandidates(rostersFeed, players, lateDropIds);
    if (item.kind === 'watch') {
      tagPost = buildWatchPost({ shortlist: watchList(candidates), teamName, now, year: tagWindowGate(now).year, leagueSlug: league.slug });
    } else {
      tagPost = buildRumorPost({ item, tag: state.tags[item.id], candidates, teamName, now, leagueSlug: league.slug });
    }
  }

  const feed = await loadFeed(league.feedPath);
  const known = new Set(feed.posts.map((p) => p.id));
  const posts = [...applied.posts, ...(tagPost ? [tagPost] : [])].filter((p) => !known.has(p.id));
  const nextState = settleContractMoveState(state, { reportedIds: applied.reportedIds, tagPost, tagItem: item, now });

  for (const p of posts) console.log(`  [${p.transactionSubType}] ${p.headline}`);
  if (DRY_RUN) {
    for (const p of posts) console.log(`  [dry-run] ${p.body.replace(/\n/g, '\n    ')}`);
    console.log(`  [dry-run] Would write ${posts.length} contract post(s); state not saved`);
    return posts.length;
  }

  // Feed first, then state, then pushes: a post that failed to write must not
  // be marked reported, and a push must never go out for a post the feed lacks.
  if (posts.length) {
    feed.posts = [...posts, ...feed.posts];
    await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
  }
  try {
    await redisCommand(redis, ['SET', contractMoveStateKey(league), JSON.stringify(nextState)]);
  } catch (err) {
    console.warn(`  [contract-moves] State save failed: ${err.message}`);
  }

  // Feed and opt-in push only — the contract lane never posts to GroupMe.
  for (const p of posts) {
    const big = p.transactionSubType === 'tag_rumor' || p.contractMoveType === 'franchise-tag';
    await pushTransaction({ league, franchiseIds: [...teams.keys()], headline: p.headline, body: p.body, tag: p.id, big });
  }
  console.log(`  Wrote ${posts.length} contract post(s).`);
  return posts.length;
}

// ── Schefter Rumor Mill: Trade-Bait Detector ──
// Owners add players to their MFL trade block to publicly signal availability.
// This scan diffs per-franchise blocks against a committed state, debounces
// activity via a per-franchise settle window (so a six-player dump fires as
// one post, not six), and enqueues attributable rumor-bait tips into the
// same Redis tips queue that the rumor-mill scanner consumes. The detector
// itself is pure (scripts/lib/trade-bait-detector.mjs) and unit-tested;
// everything here is I/O glue.
//
// Silent-seed launch: on the first run for a league, the detector records
// the current block as the committed state and emits nothing. The feature
// surfaces on the first real owner delta post-deploy.

const TRADE_BAIT_SOURCE = 'trade_bait';
const TRADE_BAIT_TOPIC = 'trade_bait';

// MFL's tradeBait export is owner-gated for PRIVATE leagues, and an
// unauthenticated request does not fail: it answers HTTP 200 with
// `{"tradeBaits":{}}`, indistinguishable from "nobody has anyone listed".
// TheLeague is public and works bare; the AFL is private and read as empty
// forever until the key went on (docs/claude/insights/domains/mfl-api.md,
// 2026-07-15). MFL API keys are LEAGUE-scoped, so the secret must be a key
// for the league being scanned — a key for the other league is silently the
// same as no key. Both spellings accepted: roster-sync exports MFL_API_KEY,
// everything else MFL_APIKEY (same trap fetch-mfl-feeds.mjs fell into).
// Query param, never a header — the api→www## redirect keeps the query
// string and strips headers.
const MFL_API_KEY = getNonEmpty(process.env.MFL_APIKEY) || getNonEmpty(process.env.MFL_API_KEY) || '';

async function fetchTradeBaitRaw(leagueId, year) {
  const url = `https://${MFL_HOST}/${year}/export?TYPE=tradeBait&L=${leagueId}&JSON=1`
    + (MFL_API_KEY ? `&APIKEY=${encodeURIComponent(MFL_API_KEY)}` : '');
  const res = await fetch(url, { headers: { 'User-Agent': 'schefter-scan/1.0' } });
  if (!res.ok) throw new Error(`MFL HTTP ${res.status}`);
  const text = await res.text();
  if (text.trim().startsWith('<')) throw new Error('MFL returned HTML for tradeBait');
  const data = JSON.parse(text);
  // MFL reports failures (bad key, a league year it hasn't created yet) as
  // HTTP 200 with an error body. Parsed as "zero franchises" that diffs as
  // "everyone cleared their block", wiping every committedBlock so the next
  // good fetch re-posts every existing listing as new. Throw instead — the
  // caller's catch holds state and retries next tick.
  if (data?.error) {
    throw new Error(`MFL error: ${data.error?.$t ?? JSON.stringify(data.error)}`);
  }
  return data;
}

function parseTradeBaitByFranchise(data) {
  const out = {};
  let entries = data?.tradeBaits?.tradeBait;
  if (!entries) return out;
  if (!Array.isArray(entries)) entries = [entries];
  for (const item of entries) {
    const franchiseId = String(
      item?.franchise_id ?? item?.franchiseId ?? item?.franchise ?? '',
    ).trim();
    if (!franchiseId) continue;
    const ids = item?.willGiveUp
      ? (typeof item.willGiveUp === 'string'
          ? item.willGiveUp.split(',').map((s) => s.trim())
          : [String(item.willGiveUp)])
      : [];
    out[franchiseId] = {
      playerIds: ids.filter((id) => id && /^\d{4,}$/.test(id)),
      willGiveUpComment: typeof item?.willGiveUpComments === 'string'
        ? item.willGiveUpComments.trim()
        : '',
      willTakeComment: typeof item?.willTakeComments === 'string'
        ? item.willTakeComments.trim()
        : '',
    };
  }
  return out;
}

/**
 * Minimal Upstash Redis adapter — mirrors the pattern in
 * schefter-rumor-scan.mjs so both scripts can share the tips queue and the
 * daily GroupMe post budget. Returns null when credentials are missing.
 * getRedisConfig (lib/redis.mjs) + createUpstashClient (lib/redis-client.mjs) are shared.
 * (Deliberately not memoized, matching the original — this adapter always
 * re-resolves credentials and re-imports on every call.)
 */
async function getRedis() {
  const config = getRedisConfig();
  if (!config) return null;
  try {
    return await createUpstashClient(config);
  } catch (err) {
    console.warn(`  [trade-bait] Redis import failed: ${err.message}`);
    return null;
  }
}

// Tips-queue keys are PER LEAGUE (schefter:tips:queue for TheLeague,
// schefter:afl:tips:queue for the AFL) — the rumor-mill scanner runs one
// league per invocation and drains only its own queue, so a tip pushed under
// the wrong league's key is a post in the wrong GroupMe. Built from the
// league in scanTradeBait, never captured here as a TheLeague literal.
const tipsQueueKey = (league) => schefterKey(league.slug, 'tips:queue');
const firstTipTsKey = (league) => schefterKey(league.slug, 'tips:first_tip_ts');

function buildTradeBaitTip({
  franchiseId,
  emission,
  franchiseName,
  players,
  nowMs,
}) {
  const addedPlayers = emission.netAdds.map((id) => {
    const p = players.get(id);
    return {
      id,
      // MFL stores "Last, First". Raw, a comma-joined list of these reads
      // "Samuel, Deebo (WR), Flowers, Zay (WR)" and the AI rewrite splits each
      // player in two — the same bug #1728 fixed for trade posts.
      name: p?.name ? formatPlayerName(p.name) : `Player ${id}`,
      pos: p?.position ?? '',
      nflTeam: p?.nflTeam ?? '',
    };
  });

  const byPos = {};
  for (const p of addedPlayers) {
    if (!p.pos) continue;
    byPos[p.pos] = (byPos[p.pos] ?? 0) + 1;
  }

  const displayedAdds = addedPlayers.slice(0, 10);
  const truncated = emission.truncated || addedPlayers.length > displayedAdds.length;

  const nameList = displayedAdds
    .map((p) => p.pos ? `${p.name} (${p.pos})` : p.name)
    .join(', ');
  const commentSuffix = emission.willGiveUpComment
    ? ` Owner note: "${emission.willGiveUpComment}"`
    : '';
  const text = `${franchiseName} added to the trade block: ${nameList}.${commentSuffix}`;

  const id = `sf_tradebait_${franchiseId}_${nowMs}`;
  return {
    id,
    source: TRADE_BAIT_SOURCE,
    topic: TRADE_BAIT_TOPIC,
    attributable: true,
    author: franchiseName,
    franchiseHint: franchiseId,
    submittedAt: nowMs,
    text,
    meta: {
      adds: displayedAdds,
      removes: emission.netRemoves,
      byPos,
      totalAdds: addedPlayers.length,
      ownerWillGiveUp: emission.willGiveUpComment ?? '',
      ownerWillTake: emission.willTakeComment ?? '',
      truncated,
      reason: emission.reason,
    },
  };
}

/**
 * Store the trade-bait state, stamping `tradeBaitStateAt` only when its content
 * changed. mergeFeed (scripts/lib/merge-schefter-feed.mjs) keeps whichever
 * side's state carries the newer stamp, so an unchanged state must not move it:
 * a stamp on every run would rewrite the feed on every quiet scan.
 */
function setTradeBaitState(feed, nextState) {
  if (JSON.stringify(feed.tradeBaitState ?? null) !== JSON.stringify(nextState)) {
    feed.tradeBaitStateAt = new Date().toISOString();
  }
  feed.tradeBaitState = nextState;
}

async function scanTradeBait(league) {
  if (!process.env.SCHEFTER_RUMOR_MILL_ENABLED ||
      process.env.SCHEFTER_RUMOR_MILL_ENABLED === '0' ||
      process.env.SCHEFTER_RUMOR_MILL_ENABLED.toLowerCase() === 'false') {
    return 0;
  }
  if (!league.features?.tradeBait) {
    return 0;
  }

  console.log(`\n=== Scanning Trade Bait (Rumor Mill) for ${league.slug} ===`);

  const feed = await loadFeed(league.feedPath);
  // "Seeded" = this league has been scanned before. The state is persisted
  // on EVERY run (even as `{}` when nobody has anything listed — the AFL's
  // launch state), so the key's presence is the signal, not its size. A
  // franchise missing from a seeded state had an empty block, and its first
  // listing must post — see the detector's seed notes.
  const leagueSeeded = !!feed.tradeBaitState && typeof feed.tradeBaitState === 'object';
  const prevState = leagueSeeded ? feed.tradeBaitState : {};

  const now = new Date();
  // Per-league clock: the AFL's MFL league year rolls June 1, TheLeague's
  // Feb 14. The calendar heuristic the other lanes use would point the AFL
  // at a league year MFL hasn't created yet from Feb to June.
  const year = leagueYearFor(league, now);

  let raw;
  try {
    raw = await fetchTradeBaitRaw(league.leagueId, year);
  } catch (err) {
    console.log(`  [trade-bait] Fetch failed: ${err.message} — holding state`);
    return 0;
  }
  const currentByFranchise = parseTradeBaitByFranchise(raw);
  const franchiseCount = Object.keys(currentByFranchise).length;
  console.log(`  [trade-bait] MFL returned ${franchiseCount} franchise(s) with listings`);
  if (!MFL_API_KEY) {
    console.warn('  [trade-bait] No MFL_APIKEY / MFL_API_KEY set — a private league reads as EMPTY here, not as an error');
  }
  // "Empty ≠ error": an owner-gated export answers a missing, expired, or
  // other-league key with an empty 200. If this league has committed
  // listings and MFL suddenly reports none, an auth blip is far likelier
  // than every owner clearing their block in one 15-minute tick — and
  // diffing it would wipe every committedBlock, so the next good fetch would
  // re-post every existing listing as new. Hold state. A genuine league-wide
  // clear syncs (silently — pure removes never post) the moment anyone lists
  // again, and the seed run is unaffected because a fresh league has no
  // committed listings to protect.
  const hasCommittedListings = Object.values(prevState)
    .some((entry) => Array.isArray(entry?.committedBlock) && entry.committedBlock.length > 0);
  if (franchiseCount === 0 && hasCommittedListings) {
    console.warn('  [trade-bait] MFL returned 0 franchises while committed listings exist — auth/empty-payload blip, holding state');
    return 0;
  }
  // Same trap on the FIRST run: with no key, an empty answer from a private
  // league is not a seedable "nobody listed" — seeding `{}` would make the
  // first keyed run post every listing already on the block as new. Don't
  // seed until the fetch is one we can believe.
  if (!leagueSeeded && franchiseCount === 0 && !MFL_API_KEY) {
    console.warn('  [trade-bait] Unseeded league read as empty with no MFL API key — not seeding until a key is set');
    return 0;
  }

  const { nextState, emissions, reasons } = detectTradeBaitChanges({
    currentByFranchise,
    prevState,
    leagueSeeded,
    nowMs: now.getTime(),
  });

  const changeSummary = Object.entries(reasons)
    .filter(([, reason]) => reason !== 'seed' && reason !== 'no_change')
    .map(([fid, reason]) => `${fid}=${reason}`);
  if (changeSummary.length) {
    console.log(`  [trade-bait] Drift summary: ${changeSummary.join(', ')}`);
  } else if (!leagueSeeded) {
    console.log('  [trade-bait] Silent-seed run — no tips emitted, state captured');
  } else {
    console.log('  [trade-bait] Nothing drifting — state unchanged');
  }

  if (emissions.length === 0) {
    if (DRY_RUN) {
      console.log('  [dry-run] Would write tradeBaitState (no tips to enqueue)');
      return 0;
    }
    // Always persist state even on no-op so seed + no-change advances
    // drop the drift timers and committed blocks stay current.
    setTradeBaitState(feed, nextState);
    await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
    return 0;
  }

  // We have tips to enqueue. Redis is required — without it we cannot push
  // to the rumor-mill queue, so we must NOT advance committedBlock (which
  // would swallow the signal). Back off cleanly instead.
  const redis = await getRedis();
  if (!redis && !DRY_RUN) {
    console.warn('  [trade-bait] Redis unavailable — holding state, will retry next cycle');
    return 0;
  }

  const teams = await loadTeamsWithShortNames(league.configPath);
  const players = await loadPlayers(league.playersPath(year));
  const tips = emissions.map((emission) => {
    const team = teams.get(emission.franchiseId);
    const franchiseName = pickTeamDisplayName(team) ?? `Team ${emission.franchiseId}`;
    return buildTradeBaitTip({
      franchiseId: emission.franchiseId,
      emission,
      franchiseName,
      players,
      nowMs: now.getTime(),
    });
  });

  for (const tip of tips) {
    console.log(`  [trade-bait] emit ${tip.id} — ${tip.meta.totalAdds} add(s), byPos=${JSON.stringify(tip.meta.byPos)}`);
  }

  if (DRY_RUN) {
    console.log('  [dry-run] Would enqueue the following trade-bait tip(s):');
    for (const tip of tips) console.log(JSON.stringify(tip, null, 2));
    console.log('  [dry-run] Would write tradeBaitState advancing committedBlock');
    return 0;
  }

  // Ensure the first-tip anchor exists so rumor-scan's marinate gate passes.
  const TIPS_QUEUE_KEY = tipsQueueKey(league);
  const FIRST_TIP_TS_KEY = firstTipTsKey(league);
  try {
    const existing = await redis.get(FIRST_TIP_TS_KEY);
    if (!existing) await redis.set(FIRST_TIP_TS_KEY, now.getTime());
  } catch (err) {
    console.warn(`  [trade-bait] first_tip_ts anchor failed: ${err.message}`);
  }

  try {
    for (const tip of tips) {
      await redis.rpush(TIPS_QUEUE_KEY, JSON.stringify(tip));
    }
    console.log(`  [trade-bait] Enqueued ${tips.length} tip(s) to Redis`);
  } catch (err) {
    console.warn(`  [trade-bait] Redis push failed: ${err.message} — holding state`);
    return 0;
  }

  // Only after the push succeeds do we advance committedBlock. If any part
  // of the push failed above, the early return kept committedBlock on the
  // prior value so the next cycle retries cleanly.
  setTradeBaitState(feed, nextState);
  await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');

  return tips.length;
}

// ── ESPN Integration ──
// NOTE: Parsing logic mirrors src/utils/espn-feed.ts but duplicated here because
// this .mjs script runs directly via Node without a TypeScript build step.
// If the ESPN API structure changes, update BOTH files.

// All ESPN contributors to poll
const ESPN_CONTRIBUTORS = [
  { slug: 'adam-schefter', authorId: 'adam-schefter' },
  { slug: 'mel-kiper-jr', authorId: 'mel-kiper' },
  { slug: 'field-yates', authorId: 'field-yates' },
  { slug: 'jeremy-fowler', authorId: 'jeremy-fowler' },
  { slug: 'dan-graziano', authorId: 'dan-graziano' },
  { slug: 'ben-solak', authorId: 'ben-solak' },
  { slug: 'matt-miller', authorId: 'matt-miller' },
  { slug: 'jordan-reid', authorId: 'jordan-reid' },
  { slug: 'kalyn-kahler', authorId: 'kalyn-kahler' },
  { slug: 'lindsey-thiry', authorId: 'lindsey-thiry' },
];

async function fetchEspnPosts(contributorSlug = 'adam-schefter') {
  const url = `https://site.web.api.espn.com/apis/v2/flex?contributor=${contributorSlug}&limit=10&pubkey=contributor-page`;
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.log(`  ESPN API returned ${res.status} — skipping`);
      return [];
    }
    const data = await res.json();
    const articles = [];

    // Navigate: columns[middlecolumn].items[contributor-page].feed.{0,1,2,...}
    const middle = (data.columns || []).find(c => c.name === 'middlecolumn');
    const contribItem = (middle?.items || []).find(i => i.type === 'contributor-page');
    const feed = contribItem?.feed || {};

    for (const key of Object.keys(feed)) {
      if (!/^\d+$/.test(key)) continue;
      const item = feed[key];
      const id = item.id;
      const headline = item.descriptions?.headline || item.descriptions?.title;
      const body = item.payload || headline || '';
      const published = item.dates?.created;
      const webLink = (item.links || []).find(l => l.rels?.includes('web'));

      if (id && headline && published) {
        articles.push({
          id,
          headline,
          body,
          published,
          link: webLink?.href || `https://www.espn.com/contributor/${contributorSlug}/${id}`,
        });
      }
    }

    return articles;
  } catch (err) {
    console.log(`  ESPN fetch error: ${err.message}`);
    return [];
  }
}

function truncateAtSentence(text, maxLen) {
  if (text.length <= maxLen) return text;
  const chunk = text.slice(0, maxLen);
  const lastPeriod = Math.max(chunk.lastIndexOf('. '), chunk.lastIndexOf('! '), chunk.lastIndexOf('? '));
  if (lastPeriod > maxLen * 0.4) return chunk.slice(0, lastPeriod + 1);
  const lastSpace = chunk.lastIndexOf(' ');
  return chunk.slice(0, lastSpace > 0 ? lastSpace : maxLen) + '...';
}

function espnToPost(article, leagueSlug, authorId = 'adam-schefter') {
  return {
    id: `espn_${article.id}`,
    timestamp: article.published,
    type: 'external',
    tier: 'standard',
    headline: article.headline,
    body: truncateAtSentence(article.body, 200),
    link: article.link,
    linkLabel: 'Read on ESPN →',
    authorId,
    franchiseIds: [],
    league: leagueSlug,
  };
}

async function scanEspn(league) {
  console.log(`\n=== Scanning ESPN for ${league.slug} ===`);

  const feed = await loadFeed(league.feedPath);
  const watermark = feed.lastEspnTimestamp || '1970-01-01T00:00:00Z';
  console.log(`  ESPN watermark: ${watermark}`);

  const watermarkDate = new Date(watermark);
  const leagueSlug = league.slug;
  let allNewArticles = [];

  // Poll all ESPN contributors
  for (const contributor of ESPN_CONTRIBUTORS) {
    const articles = await fetchEspnPosts(contributor.slug);
    const newOnes = articles.filter(a => {
      const pubDate = new Date(a.published);
      return pubDate > watermarkDate && !feed.posts.some(p => p.id === `espn_${a.id}`);
    });
    if (newOnes.length > 0) {
      console.log(`  ${contributor.slug}: ${newOnes.length} new`);
      allNewArticles.push(...newOnes.map(a => ({ ...a, authorId: contributor.authorId })));
    }
  }

  console.log(`  Total new ESPN articles: ${allNewArticles.length}`);
  if (allNewArticles.length === 0) return 0;

  // Sort oldest first
  allNewArticles.sort((a, b) => new Date(a.published).getTime() - new Date(b.published).getTime());

  const newPosts = allNewArticles.map(a => espnToPost(a, leagueSlug, a.authorId));

  // Prepend new posts (newest first) and update watermark
  feed.posts = [...newPosts.reverse(), ...feed.posts];
  feed.lastEspnTimestamp = new Date(
    Math.max(...allNewArticles.map(a => new Date(a.published).getTime()))
  ).toISOString();

  await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
  console.log(`  Wrote ${newPosts.length} ESPN posts. Feed total: ${feed.posts.length}`);
  return newPosts.length;
}

// ── Ask Roger: Event Reminders ──
// Ask Roger posts reminders at: 14 days, 7 days, 2 days, day-of.
// Event tiers determine which touches fire: major=all 4, standard=7d+dayof, minor=dayof only.

const REMINDER_TOUCHES = [
  { id: '14d', daysOut: 14, minTier: 'major', postTier: 'standard' },
  { id: '7d', daysOut: 7, minTier: 'standard', postTier: 'standard' },
  { id: '2d', daysOut: 2, minTier: 'major', postTier: 'breaking' },
  { id: 'dayof', daysOut: 0, minTier: 'minor', postTier: 'breaking' },
];

const TIER_RANK = { major: 3, standard: 2, minor: 1 };

// ── Roger Template Pools ──

const ROGER_14D = [
  { h: '{event} — {days} days out', b: 'Mark your calendars. {name} is {days} days away. I shouldn\'t have to tell you this, but here we are.' },
  { h: '{event} in {days} days', b: 'This is your {days}-day heads up for {name}. Start planning now or don\'t — I\'ll remind you again either way.' },
  { h: '{days} days until {event}', b: 'Just a friendly reminder that {name} is coming up. "Friendly" is doing a lot of heavy lifting in that sentence.' },
  { h: '{event} is {days} days away', b: 'Consider this your save-the-date for {name}. I know half of you won\'t read this until the day before.' },
  { h: 'Heads up: {event} approaching', b: '{name} hits in {days} days. You\'ve been warned. No extensions, no exceptions, no excuses.' },
  { h: 'The {event} countdown begins', b: 'We\'re officially {days} days from {name}. If you\'re not thinking about this yet, you\'re already behind.' },
];

const ROGER_7D = [
  { h: 'One week until {event}', b: 'This is your one-week warning for {name}. If you haven\'t started preparing, I admire your confidence.' },
  { h: '{event} — {days} days', b: '{name} is next week. Get your house in order. I will not be fielding "I didn\'t know" messages after the fact.' },
  { h: '{event} is one week away', b: '{days} days until {name}. This is the part where smart owners make their moves and everyone else panics later.' },
  { h: 'Week out: {event}', b: 'We\'re a week from {name}. I\'ve done my part. The rest is on you. Literally.' },
  { h: '{event} next week', b: '{name} lands next week. Some of you are prepared. The rest of you know who you are.' },
  { h: 'T-minus {days} days: {event}', b: 'One week to {name}. I\'ll send one more reminder. After that, you\'re on your own.' },
];

const ROGER_2D = [
  { h: '{event} — 2 days away', b: 'This is your second-to-last reminder about {name}. There will be exactly one more, and then I wash my hands of it.' },
  { h: '{event} is in 48 hours', b: '{name} hits in two days. Whatever you need to do, do it now. Not tomorrow. Now.' },
  { h: 'Final countdown: {event}', b: 'Two days until {name}. If you miss this, that\'s between you and your roster.' },
  { h: '{event} — almost here', b: '{name} is practically knocking on the door. Last chance to get ready before it walks in uninvited.' },
  { h: 'Two days: {event}', b: 'I\'m telling you now so you can\'t tell me later that nobody told you. {name}. Two days.' },
  { h: '{event}: crunch time', b: '48 hours until {name}. Some of you will be ready. The rest will be in my DMs asking for an extension. The answer is no.' },
];

const ROGER_DAYOF = [
  { h: 'TODAY: {event}', b: 'It\'s here. {name} is today. No more reminders. No more warnings. Handle your business.' },
  { h: '{event} — it\'s go time', b: '{name} is happening right now. If you\'re reading this and haven\'t acted yet, close this and go.' },
  { h: '{event} is LIVE', b: '{name} kicks off today. You\'ve had weeks of notice. Make it count.' },
  { h: 'Game day: {event}', b: '{name} is officially underway. Good luck to those who prepared. Thoughts and prayers to those who didn\'t.' },
  { h: '{event} has arrived', b: 'The day is here. {name}. Everything you\'ve been putting off? That bill comes due today.' },
  { h: 'Right now: {event}', b: '{name} is live. I\'ve reminded you four times. My conscience is clear.' },
];

const ROGER_TEMPLATES = {
  '14d': ROGER_14D,
  '7d': ROGER_7D,
  '2d': ROGER_2D,
  'dayof': ROGER_DAYOF,
};

function pickRogerTemplate(touchId, eventId) {
  const pool = ROGER_TEMPLATES[touchId];
  // Deterministic selection based on event ID hash
  const hash = eventId.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
  return pool[hash % pool.length];
}

/**
 * Throwback Week: how many franchises have actually PICKED an era, and how
 * many are still on the commissioner's default (no stored pick in Redis — the
 * same SCOPED keys src/utils/throwback-store.ts writes: `throwback:{id}` in
 * TheLeague, `throwback:{navSlug}:{id}` everywhere else).
 *
 * Returns `{ total, picked, defaults }`, because the Tuesday kickoff post
 * reports BOTH halves — how many are locked in and how many still need to
 * confirm — and "7 still on default" alone does not tell an owner whether that
 * is most of the league or a straggler. Best-effort: any failure (no creds,
 * network, bad payload) returns null and the copy degrades to the generic
 * no-count version.
 */
async function countThrowbackPicks(league) {
  try {
    const redis = await getRedis();
    if (!redis) return null;
    const teams = await loadTeams(league.configPath);
    const franchiseIds = [...teams.keys()];
    if (franchiseIds.length === 0) return null;
    const values = await redis.mget(
      ...franchiseIds.map(id => scopedThrowbackKeyForNavSlug(id, league.slug)),
    );
    let defaults = 0;
    for (const value of values) {
      let pref = value;
      if (typeof pref === 'string') {
        try { pref = JSON.parse(pref); } catch { pref = null; }
      }
      if (!(pref && typeof pref.yearStart === 'number')) defaults++;
    }
    return { total: franchiseIds.length, picked: franchiseIds.length - defaults, defaults };
  } catch (err) {
    console.warn(`  [throwback] pick-count lookup failed: ${err.message} — using generic copy`);
    return null;
  }
}

/**
 * Is the group chat busy with real football right now?
 *
 * Roger's deadline reminders take a different route in season (push only, with
 * a chat fallback for owners push cannot reach) than out of it (the first
 * touch is still a chat announcement, because an empty offseason chat is where
 * a save-the-date actually gets read). This is that switch.
 *
 * Deliberately asks the season-window helper about BOTH candidate years rather
 * than deriving a base year of its own. `getCurrentSeasonYear()`'s pivot is
 * `calendarYear - 1` advanced at Labor Day, and re-porting that formula is the
 * bug that shipped in five files — testing "is this year's window open, or is
 * last year's still open" answers the same question with no pivot to get
 * wrong, and stays correct through January.
 */
function isChatBusySeason(now = new Date()) {
  const year = now.getUTCFullYear();
  return isSeasonWindowOpen(year, now) || isSeasonWindowOpen(year - 1, now);
}

async function scanEventReminders(league) {
  console.log(`\n=== Scanning event reminders for ${league.slug} ===`);

  if (!league.features?.eventReminders) {
    console.log(`  Skipping — eventReminders feature flag is off for ${league.slug}`);
    return 0;
  }

  // Quiet hours (23:00–06:59 PT) — every other GroupMe lane already honors
  // this; Roger's reminders did not, so the 15-minute scan cron fired them
  // at whatever hour the touch first came due (the Aug 2026 AFL draft
  // reminder went out at 1:00am PT).
  //
  // The gate deliberately wraps the WHOLE function rather than just the
  // GroupMe send: the feed post id is the dedup key, so writing the post now
  // and skipping the send would swallow the notification forever. Skipping
  // outright is safe because shouldFireReminder accepts the target day OR one
  // day late, so the first post-07:00 PT tick still fires the same touch.
  if (isQuietHours(new Date())) {
    console.log(`  Quiet hours — holding ${league.slug} reminders until 07:00 PT`);
    return 0;
  }

  // Read resolved events (per-league path)
  const eventsPath = league.eventsPath;
  let eventsData;
  try {
    eventsData = JSON.parse(await fs.readFile(eventsPath, 'utf8'));
  } catch {
    console.log(`  No resolved-events.json found at ${eventsPath}. Run: node scripts/compute-league-events.mjs`);
    return 0;
  }

  const feed = await loadFeed(league.feedPath);
  const now = new Date();
  const newPosts = [];
  // Per-post GroupMe link overrides (postId → URL). Throwback posts point at
  // the era picker / live scoring instead of the calendar; kept out of the
  // feed post object so the feed schema stays unchanged.
  const groupMeUrlOverrides = new Map();
  // Lazily fetched at most once per league scan, and only when a throwback
  // pre-event touch is actually firing (undefined = not fetched yet).
  let throwbackPicks;

  // Which touch produced each post, so the delivery step below can route it.
  // Kept beside the posts rather than inside them for the same reason as
  // groupMeUrlOverrides above: the feed schema stays unchanged.
  const touchById = new Map();

  for (const event of eventsData.events) {
    if (event.isPast) continue;

    // Calendar landmarks that are not deadlines opt out of every touch — push
    // and chat alike (see `remind: false` in compute-league-events.mjs). The
    // date still resolves and still shows on /calendar; there is just nothing
    // to remind anyone about. Skipping here, before any post is built, is what
    // keeps the dedup ids for a silenced event from ever being written.
    if (event.remind === false) continue;

    // WHICH touch, if any, is this event's chat announcement.
    //
    // Default (an obligation on individual owners): the earliest touch its tier
    // qualifies for — the save-the-date. REMINDER_TOUCHES is ordered
    // furthest-out first, so that is the first qualifying entry. A minor event
    // qualifies for `dayof` only, so its first and final touch are the same
    // one, and the fallback lane takes it.
    //
    // `audience: 'league'` (a trade deadline): the 7-day touch instead, and it
    // posts IN SEASON too. This kind of deadline is aimed at the room rather
    // than at anybody in particular — it is the signal to get offers in while
    // there is still time, which is worthless as a private nudge to each owner
    // separately and is exactly the sort of thing the chat is for. One post,
    // not four: the 14-day and 2-day touches stay push-only either way, and
    // using 7d as the announce touch rather than adding to the first-touch rule
    // is what keeps a league-audience event from posting twice.
    // Default announce touch for a league-audience event, overridable per event
    // via `announceTouch`. A deadline wants a week's warning; Throwback Week
    // wants '2d', which on a Thursday-anchored NFL week IS the Tuesday that
    // opens it.
    const LEAGUE_ANNOUNCE_TOUCH = '7d';
    const announceTouchId =
      event.audience === 'league'
        ? event.announceTouch ?? LEAGUE_ANNOUNCE_TOUCH
        : REMINDER_TOUCHES.find(
            (t) => (TIER_RANK[event.tier] || 0) >= (TIER_RANK[t.minTier] || 0),
          )?.id;

    for (const touch of REMINDER_TOUCHES) {
      // Check if this event tier qualifies for this touch
      if ((TIER_RANK[event.tier] || 0) < (TIER_RANK[touch.minTier] || 0)) continue;

      if (!shouldFireReminder(touch.daysOut, event.daysUntil)) continue;

      const postId = `roger_${event.id}_${touch.id}`;

      // Dedup: skip if already posted
      if (feed.posts.some(p => p.id === postId)) continue;

      let headline, body, link, linkLabel;
      if (isThrowbackEventId(event.id)) {
        // Throwback Week — custom copy: pre-event touches nudge owners to
        // pick their era; day-of announces the legacy identities are live.
        if (touch.id !== 'dayof' && throwbackPicks === undefined) {
          throwbackPicks = await countThrowbackPicks(league);
        }
        const counts = touch.id === 'dayof' ? null : throwbackPicks;
        const built = buildThrowbackReminder(touch.id, {
          week: throwbackWeekFromEventId(event.id),
          days: event.daysUntil,
          defaultCount: counts?.defaults ?? null,
          pickedCount: counts?.picked ?? null,
          totalCount: counts?.total ?? null,
        });
        if (!built) continue;
        ({ headline, body } = built);
        // PREFIXED route for THIS league — `league.url` drops the prefix on
        // the league's own apex. Hardcoding /theleague/ here sent every AFL
        // owner to afl-fantasy.com/theleague/..., which 404s.
        if (touch.id === 'dayof') {
          link = `/${league.registrySlug}/live-scoring`;
          linkLabel = 'See the throwbacks';
        } else {
          link = `/${league.registrySlug}/throwback-settings`;
          linkLabel = 'Pick your era';
        }
        groupMeUrlOverrides.set(postId, league.url(link));
      } else {
        const template = pickRogerTemplate(touch.id, event.id);
        const days = String(event.daysUntil);
        headline = template.h.replace(/\{event\}/g, event.name).replace(/\{name\}/g, event.name).replace(/\{days\}/g, days);
        body = template.b.replace(/\{event\}/g, event.name).replace(/\{name\}/g, event.name).replace(/\{days\}/g, days);
        link = `/${league.registrySlug}/calendar`;
        linkLabel = 'View calendar';
      }

      newPosts.push({
        id: postId,
        timestamp: now.toISOString(),
        type: 'ask-roger',
        tier: touch.postTier,
        headline,
        body,
        link,
        linkLabel,
        authorId: 'roger',
        franchiseIds: [],
        league: league.slug,
      });

      touchById.set(postId, {
        touchId: touch.id,
        isAnnounce: touch.id === announceTouchId,
        leagueAudience: event.audience === 'league',
        // The EVENT's own name and distance, for the digest that merges two
        // deadlines landing on the same day. The post headline is Roger
        // riffing on one of them and does not list cleanly beside another.
        eventName: event.name,
        daysUntil: event.daysUntil,
      });
      console.log(`  [${touch.id}] ${headline}`);
    }
  }

  if (newPosts.length === 0) {
    console.log('  No reminders due');
    return 0;
  }

  feed.posts = [...newPosts.reverse(), ...feed.posts];
  await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
  console.log(`  Wrote ${newPosts.length} reminder posts. Feed total: ${feed.posts.length}`);

  // ── Delivery ─────────────────────────────────────────────────────────────
  // PUSH IS THE CHANNEL. Every touch goes to every owner's phone, on by
  // default, because a missed draft or cut deadline costs real value.
  const registry = registryLeague(league);
  const teams = await loadTeams(league.configPath);
  let push = { undelivered: [...teams.keys()] };
  if (registry) {
    push = await sendPushFanout({
      league: registry,
      dryRun: DRY_RUN,
      category: 'roster-deadline',
      notifications: [...teams.keys()].flatMap((franchiseId) =>
        newPosts.map((post) => ({
          franchiseId,
          title: post.headline,
          body: (post.body ?? '').slice(0, 160),
          url: post.link ?? '/calendar',
          // Per post, so the 14-day and 7-day touches for one event are
          // separate notifications rather than one silently replacing the
          // other.
          tag: post.id,
        })),
      ),
    });
  }

  // THE CHAT IS NOW TWO NARROW LANES, not a copy of every touch — and each
  // lane sends AT MOST ONE MESSAGE per run, however many deadlines are due.
  //
  //   1. THE ANNOUNCE TOUCH posts in full. Out of season for a normal event,
  //      whose deadline is an obligation on individual owners: the offseason
  //      chat is quiet, a save-the-date is genuinely news there, and it is the
  //      one post carrying the "turn notifications on" ask to people who are
  //      not reading anything else. In season it does not post at all — there
  //      is real chatter to compete with and the phone already has it. An
  //      `audience: 'league'` event (a trade deadline, Throwback Week) posts
  //      in season too, on the touch it declares.
  //   2. THE FINAL TOUCH posts only if push left somebody unreached, names
  //      exactly those owners, and @-mentions them. Nobody unreached, no post.
  //
  // Every other touch is push only, always.
  const rogerBotId = league.groupMeRogerBotId;
  const inSeason = isChatBusySeason(now);
  const unreachedIds = new Set(push.undelivered ?? []);

  if (!rogerBotId) {
    console.warn(`  [GroupMe] Roger bot id not set — skipping Roger GroupMe sends for ${league.slug}`);
  } else {
    const notificationsUrl = league.url('/notifications');
    const mentions =
      unreachedIds.size > 0
        ? await resolveFranchiseMentions({ league, redis: await getRedis() })
        : new Map();

    // SORT INTO LANES FIRST, THEN SEND ONCE PER LANE. Posting inside the loop
    // meant two deadlines that share a date — TheLeague's "Declare Contracts /
    // Cut to 22" and "Offseason FA Closes" are both the August cutdown day
    // — produced two back-to-back Roger monologues. The events stay separate
    // everywhere else (calendar row, feed entry, push); only the chat message
    // merges, because adjacency is a chat problem and nothing else's.
    const announcing = [];
    const fallbacks = [];
    for (const post of newPosts) {
      const meta = touchById.get(post.id) ?? {};
      // The final touch takes precedence for a normal deadline: on a minor
      // event the announce touch IS the final one, and a callout naming the
      // people who need it beats a broadcast naming nobody.
      //
      // NOT for a league-audience event. Its day-of is not an obligation on
      // anybody — routing "the throwbacks are live" into the unreached lane
      // would wrap a league-wide announcement in a personal "your phone isn't
      // working" scolding, and would drop it entirely once everyone has
      // subscribed. Those events already said their piece on their announce
      // touch; every other touch of theirs is push-only like anyone else's.
      if (meta.touchId === 'dayof' && !meta.leagueAudience) fallbacks.push({ post, meta });
      // A league-audience deadline announces regardless of season; everything
      // else only out of season, where the chat is quiet enough for a
      // save-the-date to get read.
      else if (meta.isAnnounce && (meta.leagueAudience || !inSeason)) {
        announcing.push({ post, meta });
      } else {
        console.log(
          `  [${meta.touchId ?? '?'}] push only${inSeason ? ' (in season)' : ''} — no chat post`,
        );
      }
    }

    const digestItems = (group) =>
      group.map(({ meta }) => ({ name: meta.eventName, daysUntil: meta.daysUntil }));

    // ── Lane 1: the announcement ──────────────────────────────────────────
    if (announcing.length > 0) {
      const digest = buildReminderDigest({ items: digestItems(announcing) });
      // One deadline keeps Roger's full voice and its own deep link. Several
      // get the list and the calendar, which is the one page carrying all of
      // them — and a per-event link would have to pick a winner anyway.
      const { headline, body, url } = digest
        ? { ...digest, url: league.calendarUrl }
        : {
            headline: announcing[0].post.headline,
            body: announcing[0].post.body,
            url: groupMeUrlOverrides.get(announcing[0].post.id) ?? league.calendarUrl,
          };
      console.log(
        `  [announce] ${announcing.length} deadline(s) → ${digest ? 'one merged post' : 'one post'}`,
      );
      // The one place the notifications ask rides along on a normal post.
      const text = `${headline}\n\n${body}\n\n${url}\n\n${buildCta(notificationsUrl, { tagged: false })}`;
      await postToGroupMe(text, { botIdOverride: rogerBotId, kind: 'roger-reminder', league });
    }

    // ── Lane 2: the unreached-owner fallback ──────────────────────────────
    if (fallbacks.length > 0) {
      if (unreachedIds.size === 0) {
        console.log(`  [dayof] every owner reached by push — no chat post`);
      } else {
        const digest = buildReminderDigest({
          items: digestItems(fallbacks),
          lead: `${fallbacks.length} deadlines today`,
        });
        const first = fallbacks[0];
        const url = groupMeUrlOverrides.get(first.post.id) ?? league.calendarUrl;
        // Merging matters more here than in lane 1: two unmerged fallbacks
        // would @-mention the same owners twice in a row.
        const fallback = buildFallbackPost({
          headline: digest ? digest.headline : first.post.headline,
          body: digest
            ? `${digest.body}\n\n${league.calendarUrl}`
            : `${first.post.body}\n\n${url}`,
          unreached: [...unreachedIds].map((franchiseId) => ({
            franchiseId,
            name: teams.get(franchiseId)?.name ?? `Franchise ${franchiseId}`,
          })),
          mentions,
          notificationsUrl,
        });
        if (fallback) {
          console.log(
            `  [dayof] chat fallback for ${unreachedIds.size} unreached owner(s)` +
              `${digest ? ` across ${fallbacks.length} deadlines` : ''}`,
          );
          // EXEMPT from the daily cap: this post exists precisely because
          // these owners have no other channel, and a deadline they never
          // hear about is the outcome the cap was never meant to cause.
          await postToGroupMe(fallback.text, {
            botIdOverride: rogerBotId,
            kind: 'roger-fallback',
            league,
            attachments: fallback.attachments,
          });
        }
      }
    }
  }

  return newPosts.length;
}

// ── NFL Wire: General NFL News ──
// Fetches from ESPN's public NFL news API. Produces content year-round
// (free agency, draft, OTAs, etc.). External posts link to ESPN.
// Uses relevance scoring to filter out low-value beat writer articles.

// Route articles to existing ESPN author personas when byline matches
const BYLINE_TO_AUTHOR = {
  'Mel Kiper Jr.': 'mel-kiper',
  'Jordan Reid': 'jordan-reid',
  'Matt Miller': 'matt-miller',
  'Kalyn Kahler': 'kalyn-kahler',
  'Field Yates': 'field-yates',
  'Dan Graziano': 'dan-graziano',
  'Ben Solak': 'ben-solak',
  'Lindsey Thiry': 'lindsey-thiry',
  'Adam Schefter': 'adam-schefter',
  'Jeremy Fowler': 'jeremy-fowler',
};

// High-value ESPN category topics (always include)
const HIGH_VALUE_CATEGORIES = new Set([
  'NFL Draft', 'NFL draft', 'NFL Free Agency', 'NFL free agency',
  'NFL Trades', 'NFL trades', 'NFL Combine', 'NFL combine',
]);

// Tier A: Completed actions — worth +2, pass threshold alone
const KEYWORDS_HIGH = [
  /\btraded\b/i,                              // completed trade
  /\breleased?\b/i, /\bcuts?\b/i,             // roster moves
  /\bsuspend(?:s|ed)\b/i,                     // discipline
  /\brule change/i, /\bnew rule/i,            // league policy
  /\barrested?\b/i, /\bcharged?\b/i,          // legal
  /\bfined?\b/i, /\bbanned?\b/i,              // discipline
];

// Tier B: Process/discussion words — worth +1, need a second signal to pass
const KEYWORDS_LOW = [
  /\btrade\b/i, /\btrading\b/i,               // discussions/rumors, not completed
  /\binjur(?:y|ed|ies)\b/i, /\btorn\b/i,      // injury news
  /\bACL\b/, /\bPUP\b/,
  /\bfree agent/i,
  /\bexercis(?:e[ds]?|ing) .{0,20}option/i,
  /\bretir(?:e[ds]?|ement)\b/i,               // retirement — needs second signal (rostered name) to pass
];

// Hard-block: off-field celebrity/charity content — irrelevant regardless of player name matches
const NOISE_PATTERNS = [
  /\bawareness day\b/i,   // charity/awareness TV segments
  /\bswag bag\b/i,        // celebrity gifting
];

/** Build a set of player names from rosters for headline matching */
async function loadRosteredPlayerNames(league) {
  try {
    const now = new Date();
    const year = now.getMonth() >= 1 ? now.getFullYear() : now.getFullYear() - 1;
    const players = await loadPlayers(league.playersPath(year));

    const rostersPath = league.slug === 'afl'
      ? path.join(projectRoot, 'data', 'afl-fantasy', 'mfl-feeds', String(year), 'rosters.json')
      : path.join(projectRoot, 'data', 'theleague', 'mfl-feeds', String(year), 'rosters.json');
    const rostersRaw = JSON.parse(await fs.readFile(rostersPath, 'utf8'));
    const franchises = rostersRaw?.rosters?.franchise ?? [];
    const rosteredIds = new Set();
    for (const f of franchises) {
      const pList = f.player ?? [];
      const arr = Array.isArray(pList) ? pList : [pList];
      for (const p of arr) rosteredIds.add(p.id);
    }
    // Common last names and words that cause false positives in headlines
    const LAST_NAME_BLOCKLIST = new Set([
      'Brown', 'Moore', 'Smith', 'Allen', 'Wilson', 'Adams', 'Johnson', 'Davis',
      'Jones', 'Thomas', 'White', 'Harris', 'Martin', 'Lewis', 'Young', 'Walker',
      'Hall', 'King', 'Green', 'Baker', 'Carter', 'Evans', 'Turner', 'Parker',
      'Collins', 'Edwards', 'Howard', 'Cooper', 'Reed', 'Bailey', 'Ward', 'Gray',
      'Hunter', 'Henry', 'Ross', 'Graham', 'Long', 'Price', 'Gordon',
      // 5-char common names
      'Grant', 'Scott', 'Bruce', 'Craig', 'Cross', 'Floyd', 'Lloyd', 'Perry',
      'Dixon', 'Burke', 'Stone', 'Chase', 'Brady', 'Woods', 'Mills', 'Byrd',
    ]);

    // Build name set: full names + distinctive last names for matching
    const names = { full: new Set(), last: new Set() };
    for (const id of rosteredIds) {
      const p = players.get(id);
      if (!p?.name) continue;
      // Skip DEF positions — their "names" are team names (Browns, 49ers, etc.)
      if (p.position === 'Def' || p.position === 'DEF') continue;
      // MFL names are "Last, First" format
      const commaIdx = p.name.indexOf(',');
      const fullName = commaIdx > 0
        ? `${p.name.slice(commaIdx + 1).trim()} ${p.name.slice(0, commaIdx).trim()}`
        : p.name;
      const lastName = commaIdx > 0 ? p.name.slice(0, commaIdx).trim() : p.name.split(' ').pop();
      names.full.add(fullName);
      // Only use last name if 5+ chars and not a common name that causes false positives
      if (lastName.length >= 5 && !LAST_NAME_BLOCKLIST.has(lastName)) {
        names.last.add(lastName);
      }
    }
    return names;
  } catch (err) {
    console.log(`  Could not load rostered names: ${err.message}`);
    return { full: new Set(), last: new Set() };
  }
}

/** Score an article for relevance. Higher = more relevant. Threshold: 2+ to publish. */
function scoreArticle(article, rosteredNames) {
  let score = 0;
  const reasons = [];
  const headline = article.headline ?? article.title ?? '';

  // Hard-block noise regardless of player name matches
  if (NOISE_PATTERNS.some(re => re.test(headline))) {
    return { score: 0, reasons: ['noise-blocked'] };
  }
  const desc = article.description ?? '';
  const text = `${headline} ${desc}`;
  const categories = (article.categories ?? []).map(c => c.description);

  // +3: Draft content (always valuable)
  if (categories.some(c => c === 'NFL Draft' || c === 'NFL draft') ||
      /\bdraft\b/i.test(headline)) {
    score += 3;
    reasons.push('draft');
  }

  // +3: Rostered player full name in headline
  for (const name of rosteredNames.full) {
    if (headline.includes(name)) {
      score += 3;
      reasons.push(`rostered:${name}`);
      break;
    }
  }

  // Last-name matching intentionally removed — too many collisions between
  // rostered players and coaches/executives with the same last name.

  // +2: High-value ESPN category
  if (categories.some(c => HIGH_VALUE_CATEGORIES.has(c))) {
    score += 2;
    reasons.push('category');
  }

  // +2: Tier A keyword — completed transaction/event (passes alone)
  if (KEYWORDS_HIGH.some(re => re.test(headline))) {
    score += 2;
    reasons.push('keyword-high');
  }
  // +1: Tier B keyword — discussion/process word (needs another signal)
  else if (KEYWORDS_LOW.some(re => re.test(headline))) {
    score += 1;
    reasons.push('keyword-low');
  }

  // +2: Known reporter byline — always meets threshold on its own
  if (BYLINE_TO_AUTHOR[article.byline]) {
    score += 2;
    reasons.push(`reporter:${article.byline}`);
  }

  return { score, reasons };
}

async function scanNflWire(league) {
  console.log(`\n=== Scanning NFL Wire for ${league.slug} ===`);

  const feed = await loadFeed(league.feedPath);
  const watermark = feed.lastNflWireTimestamp || '1970-01-01T00:00:00Z';
  console.log(`  NFL Wire watermark: ${watermark}`);

  const watermarkDate = new Date(watermark);
  const leagueSlug = league.slug;

  try {
    // Load rostered player names for relevance scoring
    const rosteredNames = await loadRosteredPlayerNames(league);
    console.log(`  Rostered player names loaded: ${rosteredNames.full.size} full, ${rosteredNames.last.size} last`);

    const url = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=25';
    const res = await fetch(url);
    if (!res.ok) {
      console.log(`  NFL Wire API returned ${res.status} — skipping`);
      return 0;
    }

    const data = await res.json();
    const articles = data.articles ?? [];
    console.log(`  ESPN returned ${articles.length} articles`);

    const newArticles = articles.filter(a => {
      const pubDate = new Date(a.published);
      const articleId = `wire_${a.id ?? ''}`;
      return pubDate > watermarkDate && !feed.posts.some(p => p.id === articleId);
    });

    console.log(`  New articles: ${newArticles.length}`);
    if (newArticles.length === 0) return 0;

    // Score and filter articles — threshold of 2+ to publish
    const RELEVANCE_THRESHOLD = 2;
    const scored = newArticles.map(a => ({
      article: a,
      ...scoreArticle(a, rosteredNames),
    }));

    const relevant = scored.filter(s => s.score >= RELEVANCE_THRESHOLD);
    const skipped = scored.filter(s => s.score < RELEVANCE_THRESHOLD);

    console.log(`  Relevance scoring: ${relevant.length} pass (≥${RELEVANCE_THRESHOLD}), ${skipped.length} filtered out`);
    for (const s of scored) {
      const mark = s.score >= RELEVANCE_THRESHOLD ? '✓' : '✗';
      console.log(`    ${mark} [${s.score}] ${s.reasons.join(', ') || 'no signals'} — ${(s.article.headline ?? '').substring(0, 60)}`);
    }

    if (relevant.length === 0) {
      // Still advance watermark so we don't re-evaluate these articles
      feed.lastNflWireTimestamp = new Date(
        Math.max(...newArticles.map(a => new Date(a.published).getTime()))
      ).toISOString();
      await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
      console.log(`  No relevant articles — watermark advanced.`);
      return 0;
    }

    // Sort oldest first so newest end up at top after prepend
    relevant.sort((a, b) => new Date(a.article.published).getTime() - new Date(b.article.published).getTime());

    const newPosts = relevant.map(({ article: a }) => {
      const headline = a.headline ?? a.title ?? 'NFL News';
      const body = truncateAtSentence(a.description ?? headline, 200);
      const link = a.links?.web?.href ?? a.links?.api?.news?.href ?? '';

      const isDraft = (a.categories ?? []).some(
        c => c.description === 'NFL Draft' || c.description === 'NFL draft'
      ) || /\bdraft\b/i.test(a.headline ?? '');

      // Draft content → nfl-draft persona; known byline → their persona; else nfl-wire
      const authorId = isDraft
        ? (BYLINE_TO_AUTHOR[a.byline] ?? 'nfl-draft')
        : (BYLINE_TO_AUTHOR[a.byline] ?? 'nfl-wire');

      return {
        id: `wire_${a.id}`,
        timestamp: a.published,
        type: 'external',
        tier: 'standard',
        headline,
        body,
        link,
        linkLabel: isDraft ? 'Read draft analysis →' : 'Read on ESPN →',
        authorId,
        franchiseIds: [],
        league: leagueSlug,
      };
    });

    feed.posts = [...newPosts.reverse(), ...feed.posts];
    feed.lastNflWireTimestamp = new Date(
      Math.max(...newArticles.map(a => new Date(a.published).getTime()))
    ).toISOString();

    await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
    console.log(`  Wrote ${newPosts.length} NFL Wire posts. Feed total: ${feed.posts.length}`);
    return newPosts.length;
  } catch (err) {
    console.log(`  NFL Wire fetch error: ${err.message}`);
    return 0;
  }
}

// ── Doc Rivers: Injury Reporter ──
// Fetches injury data from ESPN's per-team injuries API.
// Only generates posts when a player's status CHANGES (snapshot diffing).
// Rostered fantasy players get higher tiers.

// Doc Rivers template pools — direct, no-nonsense medical correspondent
const INJURY_TEMPLATES_BREAKING = [
  (p) => `Major update: ${p.name} (${p.nflTeam}) is now listed as ${p.status}. ${p.detail ? `Dealing with ${p.detail.toLowerCase()}.` : ''} If he's on your roster, it's time for Plan B.`,
  (p) => `This is a big one. ${p.name} has been moved to ${p.status}${p.detail ? ` with ${p.detail.toLowerCase()}` : ''}. Fantasy managers, adjust accordingly.`,
  (p) => `Confirmed: ${p.name} (${p.position}, ${p.nflTeam}) → ${p.status}.${p.detail ? ` ${p.detail}.` : ''} This changes lineup calculations across the league.`,
  (p) => `${p.name} officially ${p.status}.${p.detail ? ` ${p.detail}.` : ''} If you were counting on him this week, you need a new plan. Now.`,
  (p) => `Breaking from the medical tent: ${p.name} (${p.nflTeam}) is ${p.status}.${p.detail ? ` Diagnosis: ${p.detail.toLowerCase()}.` : ''} Fantasy impact is significant.`,
];

const INJURY_TEMPLATES_STANDARD = [
  (p) => `${p.name} (${p.position}, ${p.nflTeam}) now listed as ${p.status}.${p.detail ? ` ${p.detail}.` : ''} Monitor through the week.`,
  (p) => `Injury update: ${p.name} (${p.nflTeam}) — ${p.status}.${p.detail ? ` Dealing with ${p.detail.toLowerCase()}.` : ''} Keep an eye on practice reports.`,
  (p) => `${p.name} has been moved to ${p.status}.${p.detail ? ` ${p.detail}.` : ''} Not ideal, but not panic time yet.`,
  (p) => `Status change for ${p.name} (${p.nflTeam}): now ${p.status}.${p.detail ? ` ${p.detail}.` : ''} Watch the injury report closely.`,
  (p) => `${p.name} (${p.position}, ${p.nflTeam}) → ${p.status}.${p.detail ? ` ${p.detail}.` : ''} Could go either way by game day.`,
];

const INJURY_TEMPLATES_MINOR = [
  (p) => `${p.name} (${p.nflTeam}) — ${p.status}${p.detail ? ` (${p.detail.toLowerCase()})` : ''}.`,
  (p) => `${p.name} listed as ${p.status}${p.detail ? ` with ${p.detail.toLowerCase()}` : ''}.`,
];

async function fetchEspnInjuries() {
  // One league-wide request (all 32 clubs). The parser lives in
  // scripts/lib/espn-injuries.mjs, pinned by tests/espn-injuries.test.ts —
  // ESPN changed this shape once already and Doc went silent for months.
  try {
    const res = await fetch(ESPN_INJURIES_URL);
    if (!res.ok) {
      console.warn(`  ESPN injuries: HTTP ${res.status}`);
      return new Map();
    }
    return parseEspnInjuries(await res.json());
  } catch (err) {
    console.warn(`  ESPN injuries: ${err instanceof Error ? err.message : err}`);
    return new Map();
  }
}

/** Load all rostered player IDs for a league to determine fantasy relevance */
async function loadRosteredPlayerIds(league) {
  const year = leagueYearFor(league);
  const rostersPath = league.slug === 'afl'
    ? path.join(projectRoot, 'data', 'afl-fantasy', 'mfl-feeds', String(year), 'rosters.json')
    : path.join(projectRoot, 'data', 'theleague', 'mfl-feeds', String(year), 'rosters.json');

  try {
    const raw = JSON.parse(await fs.readFile(rostersPath, 'utf8'));
    const franchises = raw?.rosters?.franchise ?? [];
    const playerToFranchise = new Map(); // playerId → franchiseId
    for (const f of (Array.isArray(franchises) ? franchises : [franchises])) {
      const players = f.player ?? [];
      for (const p of (Array.isArray(players) ? players : [players])) {
        if (p.id) playerToFranchise.set(p.id, f.id);
      }
    }
    return playerToFranchise;
  } catch {
    console.log('  Could not load rosters for injury cross-reference');
    return new Map();
  }
}

/** The league's MFL players keyed by ESPN id — the ONLY join Doc makes (never a name). */
async function loadPlayersByEspnId(league) {
  const year = leagueYearFor(league);
  try {
    return mflPlayersByEspnId(JSON.parse(await fs.readFile(league.playersPath(year), 'utf8')));
  } catch {
    console.log('  Could not load players for the ESPN id join');
    return new Map();
  }
}

async function scanInjuries(league) {
  console.log(`\n=== Scanning Injuries (Doc Rivers) for ${league.slug} ===`);

  // Season guard: check if there are upcoming NFL games. The same scoreboard
  // says whose game has already kicked off: once it has, that player is
  // locked in every lineup, so Doc must not tell anyone to adjust one.
  let gameStates = new Map();
  try {
    const sbRes = await fetch('https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard');
    if (sbRes.ok) {
      const sbData = await sbRes.json();
      gameStates = gameStatesByTeam(sbData);
      if (!sbData.events || sbData.events.length === 0) {
        console.log('  No upcoming NFL games — skipping injury scan (offseason)');
        return 0;
      }
    }
  } catch {
    // If scoreboard check fails, proceed with scan anyway
  }

  const feed = await loadFeed(league.feedPath);
  const previousSnapshot = feed.lastInjurySnapshot ?? {};
  const leagueSlug = league.slug;

  // Fetch current injury data from ESPN
  const currentInjuries = await fetchEspnInjuries();
  console.log(`  ESPN injuries: ${currentInjuries.size} players`);

  if (currentInjuries.size === 0) {
    console.log('  No injury data returned — skipping');
    return 0;
  }

  const snapshotOf = () => Object.fromEntries([...currentInjuries].map(([id, inj]) => [id, inj.status]));

  // First run (or the first since the parser fix): no snapshot to diff
  // against, so EVERY current injury would read as a change — ~280 posts in
  // one scan. Record the baseline and post nothing; changes start next scan.
  if (Object.keys(previousSnapshot).length === 0) {
    feed.lastInjurySnapshot = snapshotOf();
    await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
    console.log(`  No previous injury snapshot — recorded a baseline of ${currentInjuries.size}, posting nothing`);
    return 0;
  }

  // Load roster data for fantasy relevance
  const rosteredPlayers = await loadRosteredPlayerIds(league);
  const playersByEspnId = await loadPlayersByEspnId(league);

  // Diff against previous snapshot. Doc reports only players rostered in THIS
  // league: his posts run in the league's main feed (Brandon, Nov 2026), and
  // the report names ~280 NFL players a week, most of them nobody's.
  const statusChanges = [];
  for (const [espnId, inj] of currentInjuries) {
    const prevStatus = previousSnapshot[espnId];
    if (prevStatus === inj.status) continue;
    const mflPlayer = playersByEspnId.get(espnId);
    const franchiseId = mflPlayer ? rosteredPlayers.get(mflPlayer.id) : null;
    if (!franchiseId) continue;
    statusChanges.push({
      ...inj,
      mflId: mflPlayer.id,
      franchiseId,
      isRostered: true,
      prevStatus: prevStatus ?? null,
    });
  }

  console.log(`  Status changes detected (rostered): ${statusChanges.length}`);
  if (statusChanges.length === 0) {
    // Update snapshot even with no changes (capture new players)
    feed.lastInjurySnapshot = snapshotOf();
    await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
    return 0;
  }

  // Classify tiers and generate posts
  const HIGH_VALUE_STATUSES = new Set(['Out', 'Injured Reserve', 'IR', 'Suspended']);
  const MEDIUM_STATUSES = new Set(['Questionable', 'Doubtful']);
  const newPosts = [];

  for (const change of statusChanges) {
    let tier = 'minor';
    let templates = INJURY_TEMPLATES_MINOR;

    if (change.isRostered && HIGH_VALUE_STATUSES.has(change.status)) {
      tier = 'breaking';
      templates = INJURY_TEMPLATES_BREAKING;
    } else if (change.isRostered && MEDIUM_STATUSES.has(change.status)) {
      tier = 'standard';
      templates = INJURY_TEMPLATES_STANDARD;
    } else if (HIGH_VALUE_STATUSES.has(change.status)) {
      tier = 'standard';
      templates = INJURY_TEMPLATES_STANDARD;
    }

    // Skip minor non-rostered injuries to avoid feed spam
    if (tier === 'minor' && !change.isRostered) continue;

    // His game has started: lineups are locked for him this week, so the
    // copy reports the in-game news instead of asking for a lineup change.
    const locked = hasKickedOff(gameStates, change.nflTeam);
    if (locked && tier === 'breaking') templates = INJURY_TEMPLATES_LOCKED_BREAKING;
    else if (locked && tier === 'standard') templates = INJURY_TEMPLATES_LOCKED_STANDARD;

    const template = pickTemplate(templates, change.espnId);
    const body = template({ ...change, gameState: gameStates.get(String(change.nflTeam).toUpperCase()) });
    const headline = `${change.name} (${change.nflTeam}) → ${change.status}`;

    const post = {
      id: `inj_${change.espnId}_${Date.now()}`,
      timestamp: new Date().toISOString(),
      type: 'injury',
      tier,
      headline,
      body,
      authorId: 'doc-rivers',
      franchiseIds: change.franchiseId ? [change.franchiseId] : [],
      playerIds: change.mflId ? [change.mflId] : [],
      league: leagueSlug,
    };

    newPosts.push(post);
    console.log(`  [${tier}] ${headline}`);
  }

  if (newPosts.length > 0) {
    feed.posts = [...newPosts.reverse(), ...feed.posts];
  }

  // Update snapshot
  const newSnapshot = {};
  for (const [espnId, inj] of currentInjuries) {
    newSnapshot[espnId] = inj.status;
  }
  feed.lastInjurySnapshot = newSnapshot;

  await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
  console.log(`  Wrote ${newPosts.length} injury posts. Feed total: ${feed.posts.length}`);
  return newPosts.length;
}

// ── Vegas Vic: Odds & Lines ──
// Fetches weekly opening lines from ESPN Scoreboard API.
// Posts once per NFL week when lines first appear. Season-only.

// Vegas Vic template pools — confident, numbers-focused, slightly cocky
const ODDS_TEMPLATES = [
  (g) => `${g.away} at ${g.home}: ${g.spread}, O/U ${g.overUnder}. The book is talking.`,
  (g) => `Opening number: ${g.home} ${g.spread} vs ${g.away}. Over/under sits at ${g.overUnder}.`,
  (g) => `${g.away} at ${g.home} — line opens at ${g.spread}, total ${g.overUnder}. Market will move. Get in early.`,
  (g) => `${g.home} ${g.spread} hosting ${g.away}. O/U: ${g.overUnder}. Sharp money hasn't spoken yet.`,
];

/**
 * Current NFL week, from the published NFL schedule.
 *
 * Was a local `seasonConfigs` map of Week 1 Thursdays plus a "first Thursday of
 * September" fallback — one of six such tables in this repo, all of which had
 * 2026 opening Thursday Sep 10 when it actually opened Wednesday Sep 9.
 * week-resolver walks the real week starts (see src/utils/nfl-week-starts.mjs).
 */
function getCurrentNFLWeekForOdds() {
  const { currentSeasonYear: seasonYear } = getCurrentYears();
  // 0 = offseason. Reads nflWeekFor directly rather than week-resolver's
  // wrapper, which caps at the regular season — Vegas Vic prices the NFL
  // playoff weeks too, as it always has.
  return nflWeekFor(seasonYear, new Date());
}

async function scanOdds(league) {
  console.log(`\n=== Scanning Odds (Vegas Vic) for ${league.slug} ===`);

  const currentWeek = getCurrentNFLWeekForOdds();
  if (currentWeek === 0) {
    console.log('  Offseason — no NFL games. Skipping odds scan.');
    return 0;
  }

  const feed = await loadFeed(league.feedPath);
  const lastWeek = feed.lastOddsWeek ?? 0;
  const leagueSlug = league.slug;

  if (lastWeek >= currentWeek) {
    console.log(`  Already posted Week ${currentWeek} odds. Skipping.`);
    return 0;
  }

  // Fetch scoreboard for current week
  const seasonType = currentWeek <= 18 ? 2 : 3;
  const url = `https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?week=${currentWeek}&seasontype=${seasonType}`;

  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.log(`  ESPN scoreboard returned ${res.status} — skipping`);
      return 0;
    }

    const data = await res.json();
    const events = data.events ?? [];

    if (events.length === 0) {
      console.log('  No games found for this week — skipping');
      return 0;
    }

    console.log(`  Found ${events.length} games for Week ${currentWeek}`);

    const newPosts = [];

    for (const event of events) {
      const comp = event.competitions?.[0];
      if (!comp) continue;

      const homeTeam = comp.competitors?.find(c => c.homeAway === 'home');
      const awayTeam = comp.competitors?.find(c => c.homeAway === 'away');
      if (!homeTeam || !awayTeam) continue;

      const odds = comp.odds?.[0];
      if (!odds) continue; // No odds available for this game

      const spread = odds.details || 'N/A';
      const overUnder = odds.overUnder ? `${odds.overUnder}` : 'N/A';

      if (spread === 'N/A' && overUnder === 'N/A') continue;

      const home = homeTeam.team?.abbreviation ?? 'HOME';
      const away = awayTeam.team?.abbreviation ?? 'AWAY';
      const homeFull = homeTeam.team?.shortDisplayName ?? home;
      const awayFull = awayTeam.team?.shortDisplayName ?? away;

      const template = pickTemplate(ODDS_TEMPLATES, event.id);
      const body = template({ home: homeFull, away: awayFull, spread, overUnder });

      newPosts.push({
        id: `odds_wk${currentWeek}_${event.id}`,
        timestamp: new Date().toISOString(),
        type: 'odds',
        tier: 'standard',
        headline: `Week ${currentWeek}: ${away} at ${home} — ${spread}`,
        body,
        authorId: 'vegas-vic',
        franchiseIds: [],
        league: leagueSlug,
      });
    }

    if (newPosts.length === 0) {
      console.log('  No games with odds data — skipping');
      return 0;
    }

    feed.posts = [...newPosts.reverse(), ...feed.posts];
    feed.lastOddsWeek = currentWeek;
    await fs.writeFile(league.feedPath, JSON.stringify(feed, null, 2) + '\n');
    console.log(`  Wrote ${newPosts.length} odds posts for Week ${currentWeek}. Feed total: ${feed.posts.length}`);
    return newPosts.length;
  } catch (err) {
    console.log(`  Odds fetch error: ${err.message}`);
    return 0;
  }
}

// Run
console.log('🎙️ Schefter Scanner starting...');
let totalPosts = 0;

for (const league of LEAGUES) {
  try {
    // Scan MFL transactions
    totalPosts += await scanLeague(league);
    // Scan pending trades (Schefter Rumor Mill — Phase 1)
    totalPosts += await scanPendingTrades(league);
    // Contract moves (extensions, options, tags) + franchise-tag rumors
    totalPosts += await scanContractMoves(league);
    // Scan trade bait (per-franchise availability listings → rumor-mill tips)
    totalPosts += await scanTradeBait(league);
    // The NFL news lanes (ESPN reporters, NFL Wire, Doc Rivers, Vegas Vic)
    // run unless a league opts out with `lanes.nflNews: false`.
    const nflNews = league.features.nflNews !== false;
    // Scan ESPN contributors
    if (nflNews) totalPosts += await scanEspn(league);
    // Scan event reminders (Ask Roger)
    totalPosts += await scanEventReminders(league);
    // Scan NFL Wire (general NFL news)
    if (nflNews) totalPosts += await scanNflWire(league);
    // Scan injuries (Doc Rivers)
    if (nflNews) totalPosts += await scanInjuries(league);
    // Scan odds (Vegas Vic)
    if (nflNews) totalPosts += await scanOdds(league);
    // Roger's reply lane — answer owners who took a shot at his reminders.
    // Runs AFTER scanEventReminders so a reminder posted this tick is already
    // in GroupMe (and cached as a Roger post id) before anyone can reply to it.
    // Deliberately excluded from totalPosts: a clapback is a GroupMe-only
    // message, not a Schefter feed post, and totalPosts drives the feed commit.
    await scanRogerReplies({ league });
  } catch (err) {
    console.error(`  Error scanning ${league.slug}:`, err.message);
  }
}

// Flush GroupMe quality-gate suppressions for the workflow to act on. We
// always write the file (even when empty) so the workflow's "did anything
// get suppressed?" check is a single read, not a does-the-file-exist dance.
//
// `writeJsonIfChanged` with `generatedAt` ignored, NOT a plain write: this file
// is rewritten every scan and is empty on almost all of them, so a plain write
// left a one-line timestamp diff behind on a scan that suppressed nothing —
// which committed to `main`, which is a production build (91% of the Vercel
// bill). "Always write" above means "always leave a readable file", and a file
// whose content is already correct satisfies that without a diff.
try {
  const suppressionsPath = path.join(projectRoot, 'data', 'schefter', 'groupme-suppressions.json');
  await fs.mkdir(path.dirname(suppressionsPath), { recursive: true });
  writeJsonIfChanged(
    suppressionsPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), suppressions: groupMeSuppressions }, null, 2) + '\n',
    { ignoreKeys: ['generatedAt'] },
  );
  if (groupMeSuppressions.length > 0) {
    console.log(`⚠️  Suppressed ${groupMeSuppressions.length} GroupMe send(s) (see ${path.relative(projectRoot, suppressionsPath)})`);
  }
} catch (err) {
  console.warn(`Failed to write GroupMe suppressions log: ${err.message}`);
}

console.log(`\n✅ Done. Generated ${totalPosts} new posts.`);
process.exit(0);
