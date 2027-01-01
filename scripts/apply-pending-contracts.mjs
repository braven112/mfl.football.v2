#!/usr/bin/env node
/**
 * Apply Pending Contract Declarations
 *
 * Owners submit contract declarations via /api/contracts/declare, which
 * writes a `status: 'pending'` record to Redis (contract-declarations hash)
 * but does NOT touch MFL. Previously the only way to push that change to
 * MFL was the commissioner clicking "Apply" on /theleague/contracts/manage
 * (src/pages/api/contracts/approve.ts), which used the commissioner's own
 * session cookie.
 *
 * This script does the same MFL write + status flip, but headless — reads
 * every 'pending' declaration and applies it immediately, so no manual
 * click is required. If an owner updates a declaration while it's still
 * pending (declare.ts overwrites the same record in place), the next run
 * picks up the latest requestedYears/requestedSalary automatically.
 *
 * Talks to Redis over the raw REST API (not src/utils/contract-storage.ts)
 * because that module gates Redis-vs-filesystem on `process.env.VERCEL`,
 * which is never set in a GitHub Actions runner — mirrors the pattern in
 * scripts/sync-draft-pick-contracts.mjs.
 *
 * Usage:
 *   node scripts/apply-pending-contracts.mjs              # write to MFL
 *   node scripts/apply-pending-contracts.mjs --dry-run     # just print
 *
 * Env:
 *   MFL_USERNAME + MFL_PASSWORD              PREFERRED (logs in; does not expire)
 *   MFL_USER_ID + (optional) MFL_IS_COMMISH  fallback, for when MFL's login is down
 *   MFL_LEAGUE_ID                  defaults to '13522'
 *   UPSTASH_REDIS_REST_URL/TOKEN   (or KV_REST_API_URL/TOKEN, or
 *                                   STORAGE_REST_API_URL/TOKEN) required
 */

import { getRedisConfig, redisCommand } from './lib/redis.mjs';
import { mflFetch, loginToMFL } from './lib/mfl-api.mjs';
import { getCurrentYears } from './lib/league-years.mjs';
import { DEFAULT_LEAGUE_ID, defaultMflWriteHost } from '../src/config/leagues-data.mjs';
import { isFranchiseTagWritable, isWaitingForNewSeason } from '../src/utils/franchise-tag-window.mjs';

const REDIS_KEY = 'contract-declarations';
// Commissioner writes fail on the api subdomain — see defaultMflWriteHost.
const MFL_WRITE_HOST = defaultMflWriteHost();

async function getAllDeclarations(redis) {
  const result = await redisCommand(redis, ['HGETALL', REDIS_KEY]);
  if (!Array.isArray(result)) return [];
  const declarations = [];
  for (let i = 0; i < result.length; i += 2) {
    try {
      declarations.push(JSON.parse(result[i + 1]));
    } catch {
      // skip malformed record
    }
  }
  return declarations;
}

async function saveDeclaration(redis, declaration) {
  await redisCommand(redis, ['HSET', REDIS_KEY, declaration.id, JSON.stringify(declaration)]);
}

// ── MFL write (mflFetch + loginToMFL now shared — see scripts/lib/mfl-api.mjs) ──

async function writeContractToMFL({ leagueId, cookies, declaration }) {
  // Flips Feb 14 at 8:45 PM PT, the same minute the site's contract writer does.
  const { currentLeagueYear: year } = getCurrentYears();
  const url = `${MFL_WRITE_HOST}/${year}/import?TYPE=salaries&L=${leagueId}&APPEND=1`;
  const salary = String(declaration.requestedSalary ?? declaration.currentSalary);
  const contractYear = String(declaration.requestedYears);
  const contractInfo = declaration.requestedContractInfo ?? declaration.currentContractInfo;
  const xml =
    '<salaries><leagueUnit unit="LEAGUE">' +
    `<player id="${declaration.playerId}" salary="${salary}" contractYear="${contractYear}" contractInfo="${contractInfo}" />` +
    '</leagueUnit></salaries>';
  const body = new URLSearchParams({ DATA: xml }).toString();

  const delays = [500, 1500];
  let lastError = '';
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    const res = await mflFetch({ url, method: 'POST', cookies, body });
    if (res.ok) {
      const text = await res.text();
      if (text.toLowerCase().includes('error')) {
        lastError = `MFL error response: ${text.slice(0, 200)}`;
      } else {
        return { success: true, attempts: attempt + 1 };
      }
    } else {
      lastError = `HTTP ${res.status}`;
    }
    if (attempt < delays.length) {
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
  return { success: false, attempts: delays.length + 1, error: lastError };
}

// ── CLI ─────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { dryRun: false };
  for (const a of argv) {
    if (a === '--dry-run') args.dryRun = true;
  }
  return args;
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));
  const leagueId = process.env.MFL_LEAGUE_ID || DEFAULT_LEAGUE_ID;

  const redis = getRedisConfig();
  if (!redis) {
    throw new Error('No Redis config found. Set UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.');
  }

  const all = await getAllDeclarations(redis);
  // A franchise tag is queued Feb 1-14 and written on Feb 15, into the new
  // league year, as the Constitution's 1-year contract (Brandon, 2026-11-15).
  // Until then it waits here untouched.
  // Other contracts queued before the rollover are stated in the old season's
  // terms, so they still go to that league; MFL's renewal copies them forward.
  const now = new Date();
  const waitingForMfl = isWaitingForNewSeason(getCurrentYears(now).currentLeagueYear, now);
  const pending = all.filter(
    (d) => d.status === 'pending' &&
      (d.type !== 'franchise-tag' || (!waitingForMfl && isFranchiseTagWritable(d.submittedAt, now))),
  );
  const heldTags = all.filter((d) => d.status === 'pending' && d.type === 'franchise-tag').length
    - pending.filter((d) => d.type === 'franchise-tag').length;
  if (heldTags > 0) console.log(`[apply-contracts] Holding ${heldTags} franchise tag(s) until Feb 15, or until MFL opens the new season.`);

  if (pending.length === 0) {
    console.log('[apply-contracts] No pending declarations. Nothing to do.');
    return;
  }

  console.log(`[apply-contracts] ${pending.length} pending declaration(s):`);
  for (const d of pending) {
    console.log(
      `  ${d.franchiseName.padEnd(20)} ${d.playerName.padEnd(24)} ${d.currentYears}yr -> ${d.requestedYears}yr`,
    );
  }

  if (cli.dryRun) {
    console.log('[apply-contracts] --dry-run: not writing to MFL.');
    return;
  }

  const envUserId = process.env.MFL_USER_ID;
  const envCommish = process.env.MFL_IS_COMMISH;
  const username = process.env.MFL_USERNAME;
  const password = process.env.MFL_PASSWORD;

  // LOG IN FIRST; the stored cookie is the FALLBACK, not the preference.
  //
  // This used to read `if (envUserId)`, which could never reach the login: the
  // failure mode of a cookie secret is that it is PRESENT AND EXPIRED, and a
  // present cookie is a non-empty string forever. So the login sat behind a
  // branch that only fired when the secret was missing — i.e. never — and on
  // 2026-09-08 the stored cookie expired and every queued declaration failed
  // to reach MFL until it was rotated by hand.
  //
  // docs/claude/rules/accounting.md records this exact lesson from the
  // accounting job ("a login must be PREFERRED over a stored cookie, not used
  // only when one is missing"); it was never ported here. The credentials do
  // not expire, so preferring them removes the manual rotation entirely.
  //
  // Each source is used WHOLE — a fresh identity is never paired with the
  // stored commissioner flag, which MFL refuses as "not authorized". A
  // commissioner's freshly-logged-in MFL_USER_ID alone is accepted for this
  // write (2026-09-05 probe, .github/workflows/probe-commish-cookie.yml).
  let mflUserId;
  let mflIsCommish;
  let loginError;
  if (username && password) {
    try {
      ({ mflUserId, mflIsCommish } = await loginToMFL(username, password));
      console.log('[apply-contracts] Authenticated by login.');
    } catch (err) {
      // Never fail here: MFL being briefly unreachable should fall through to
      // the stored cookie rather than strand a queue that retries anyway.
      loginError = err.message;
      console.warn(`[apply-contracts] MFL login failed, falling back to the stored cookie: ${err.message}`);
    }
  }
  if (!mflUserId && envUserId) {
    mflUserId = envUserId;
    mflIsCommish = envCommish;
    console.log('[apply-contracts] Authenticated by the stored cookie (fallback).');
  }
  if (!mflUserId) {
    // Say what happened, not what to configure: on a REJECTED login the
    // secrets are already set, and an operator told to set them looks in
    // the wrong place. MFL's own reason is the useful half.
    throw new Error(
      loginError
        ? `MFL login was rejected and no stored cookie is available. MFL said: ${loginError}`
        : 'No MFL credentials available. Set MFL_USERNAME + MFL_PASSWORD (preferred) or MFL_USER_ID.',
    );
  }
  const cookies = { MFL_USER_ID: mflUserId, MFL_IS_COMMISH: mflIsCommish };

  let applied = 0;
  let failed = 0;
  for (const declaration of pending) {
    const result = await writeContractToMFL({ leagueId, cookies, declaration });
    if (result.success) {
      applied++;
      await saveDeclaration(redis, {
        ...declaration,
        status: 'applied',
        mflSynced: true,
        mflSyncedAt: new Date().toISOString(),
        reviewedBy: 'Contract Auto-Apply',
        reviewedAt: new Date().toISOString(),
      });
      console.log(`[apply-contracts] Applied ${declaration.playerName} (${declaration.franchiseName}).`);
    } else {
      failed++;
      await saveDeclaration(redis, { ...declaration, mflError: result.error });
      console.error(`[apply-contracts] Failed ${declaration.playerName}: ${result.error}`);
    }
  }

  console.log(`[apply-contracts] Done. ${applied} applied, ${failed} failed.`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[apply-contracts] Fatal error:', err);
  process.exit(1);
});
