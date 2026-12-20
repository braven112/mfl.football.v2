/**
 * One league's live-scoring payload, read from MFL. SERVER-SIDE ONLY.
 *
 * Why this exists: `/api/live-scoring` used to be the only way to assemble
 * this payload, so the live-scoring PAGE fetched its own public API during
 * SSR — `https://<our domain>/api/live-scoring?...` from inside the render.
 * That put our own edge in the path of the page's first paint, and on
 * 2026-09-09 it started failing: the page rendered with `ok:false` and zero
 * matchups (so not even the offseason sample fallback fired, which requires
 * `ok`), and the board printed "Scores will appear here when games begin"
 * over a live Wednesday-night slate. The self-fetch never reached the route —
 * no `/api/live-scoring` entry appeared in the runtime logs next to the page
 * render — which is the same edge-block signature the removed gameday health
 * check hit with a `host=<hostname>` param on a datacenter IP
 * (docs/claude/rules/live-scoring.md).
 *
 * The fix is structural, not a retry: a server that already knows the league's
 * registry host has no reason to ask itself over the public internet for
 * something it can read directly. The route is now a thin wrapper over this,
 * and the page calls it in-process — same payload, one hop, nothing between
 * the render and MFL.
 *
 * `parseLiveScoringPayload` stays the ONE parse (it is pure and
 * fixture-tested); this module owns only the fetching and the playoff-bracket
 * merge that used to live in the route.
 */

import { ALL_LEAGUES, getLeagueById, getLeagueBySlug, DEFAULT_LEAGUE_SLUG } from '../config/leagues';
import { buildMflExportUrl } from './mfl-url';
import { PLAYOFFS_START_WEEK } from './fantasy-bracket.mjs';
import {
  emptyLiveSnapshot,
  hasLiveSignal,
  parseLiveScoringPayload,
  type LiveSnapshot,
} from './live-scoring-snapshot';
import { readRegisteredSchedulePairings } from './mfl-schedule-pairings';
import { getRedis } from './redis-client';
import { STALE_HOLD_MS } from './live/stale';

/** The wire shape `/api/live-scoring` answers with. */
export interface LiveScoringPayload extends LiveSnapshot {
  /**
   * Whether the upstream MFL `liveScoring` request itself succeeded. An
   * offseason feed is a healthy 200 with empty collections (`ok: true`); an
   * upstream outage must not read as "no games" — the page's auto-demo uses
   * this to tell the two apart.
   */
  ok: boolean;
  week: number;
  /**
   * Epoch ms of the read these scores came from, set ONLY when they are an
   * earlier read served because MFL refused this one. `ok` stays true — the
   * scores are real and were confirmed — but they are not current, and every
   * board labels them from this (`LivePanel.heldSince`). Absent = current.
   */
  heldSince?: number;
}

export interface LoadLiveScoringOptions {
  /** MFL league id, e.g. '13522'. */
  leagueId: string;
  /** SEASON year — live scoring is results-shaped. */
  year: string | number;
  /** Week number, already validated by the caller. */
  week: string | number;
  /**
   * A host HINT, consulted only when `leagueId` names no league in the
   * registry. Never trusted for a known league — see `resolveHost`.
   */
  hostHint?: string | null;
}

const DEFAULT_HOST = `https://${getLeagueBySlug(DEFAULT_LEAGUE_SLUG)!.mflHost}`;

/**
 * The MFL hosts we are willing to fetch from. A hint is interpolated into a
 * server-side fetch, so an unconstrained value is SSRF.
 */
const ALLOWED_HOSTS = new Set(ALL_LEAGUES.map((l) => l.mflHost.toLowerCase()));

/**
 * `L` and the host are ONE composite key and MFL validates neither against the
 * other: every league lives on a different `www##` server, and a server asked
 * for a league id it does not host answers with its OWN league rather than
 * erroring. The wrong pairing is a 200, well-formed, right schema, wrong
 * league — invisible to `res.ok` and to any shape check.
 *
 * So a `leagueId` in the registry resolves to THAT league's host outright and
 * the hint is not consulted at all. This lives here, not in the route, because
 * the page reads MFL through this module too: `getLeagueContext` applies a
 * global `PUBLIC_MFL_HOST` override to EVERY league, so a page handing its own
 * `league.host` straight to the fetch is exactly how one league's page ends up
 * SSR'ing another league's scores. One implementation, both callers.
 */
export function resolveHost(hint: string | null | undefined, leagueId: string): string {
  const league = getLeagueById(leagueId);
  if (league) return `https://${league.mflHost}`;
  if (hint) {
    try {
      const u = new URL(hint.includes('://') ? hint : `https://${hint}`);
      if (u.protocol === 'https:' && ALLOWED_HOSTS.has(u.hostname.toLowerCase())) {
        return `https://${u.hostname}`;
      }
    } catch {
      /* fall through to the default league */
    }
  }
  return DEFAULT_HOST;
}

const MFL_HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; FantasyLeague/1.0)' };

/**
 * How long one league's week stays good in process.
 *
 * ── WHY THERE IS A CACHE AT ALL ───────────────────────────────────────────
 * On 2026-09-20 an owner screenshotted `/live` with both leagues reading
 * "Couldn't read this league" while the freshness pill said "Live · updated
 * just now"; the production logs for that minute show every
 * `/api/live-board` answering 200, so the failure was here — the LEAGUE reads
 * inside a healthy board. Nothing in this file was cached, so every board
 * poll, on every device, for every viewer, asked MFL again: at the 25s live
 * cadence that is ~2.4 requests per league per minute per open tab, and MFL
 * answers a client it considers noisy with an HTML page under a 200, which is
 * exactly the shape that becomes `ok: false` below.
 *
 * ── WHAT IT DOES AND DOES NOT FIX ─────────────────────────────────────────
 * It collapses CONCURRENT readers sharing a process — a phone and a laptop on
 * one lambda, a page render and the poll that follows it, the league board and
 * MFL Live open at once. It does NOT collapse readers on different instances,
 * so this is a real reduction rather than a fix, and it is paired with the
 * bracket skip below, which removes half the requests outright.
 *
 * Twenty seconds: under the 25s live poll, so a single viewer's own next poll
 * still reaches MFL and the board never shows a number older than one cycle
 * for want of asking.
 */
const LIVE_PAYLOAD_TTL_MS = 20_000;

/**
 * Keyed by everything that changes the ANSWER, host included.
 *
 * `L` and the host are one composite key and MFL validates neither against the
 * other — a server asked for a league it does not host answers with its own
 * league — so a key that left the host out could serve one league's scores
 * under another's id, which is the exact failure `resolveHost` exists to
 * prevent. It would be a poor trade to reintroduce it for a cache.
 */
const payloadCache = new Map<string, { at: number; payload: LiveScoringPayload }>();

/** Exported for tests only — a module-level cache leaks between them otherwise. */
export function clearLiveScoringPayloadCache(): void {
  payloadCache.clear();
  bracketCache.clear();
}

/**
 * Why a read failed, named, on one line.
 *
 * The failures this exists for were INVISIBLE: `readCrossLeagueLive` turns
 * every one of them into `ok: false` and the assembler turns that into a panel
 * that says "couldn't read this league", so the only evidence a request ever
 * failed was a screenshot from an owner. That is the same "a request that
 * never reaches the route leaves no entry beside the page render" signature as
 * the 2026-09-09 outage in `docs/claude/rules/live-scoring.md`, and it is why
 * that one took hours to triage.
 *
 * `warn`, not `error`: a single failed league read is survivable by design
 * (the board holds its last confirmed scores), and a level that pages someone
 * for a recoverable blip is a level that gets muted.
 */
function noteFailure(where: string, url: string, reason: string): void {
  console.warn(`[live-scoring] ${where} failed for ${url}: ${reason}`);
}

/**
 * Bounded because this now runs inside a PAGE render, not just an API route:
 * an MFL read that hangs would hang the whole first paint. Generous enough
 * that a merely slow MFL still lands.
 */
const MFL_TIMEOUT_MS = 8000;

/**
 * Fetch + parse one league's `liveScoring` week, merging in playoff-bracket
 * scores and pairings for the weeks a bracket covers.
 *
 * Never throws on an upstream failure: a dead or throttled MFL yields
 * `ok: false` with empty collections, which callers must keep distinct from
 * "the feed is healthy and says nothing" (`ok: true`, empty) — the two look
 * identical in the data and mean opposite things.
 */
export async function loadLiveScoringPayload(
  opts: LoadLiveScoringOptions
): Promise<LiveScoringPayload> {
  const { leagueId } = opts;
  const host = resolveHost(opts.hostHint, leagueId);
  const year = String(opts.year);
  const week = String(opts.week);

  /**
   * A recent READ of this exact league-week, if one is in this process.
   *
   * Only successes are ever in here (see the write below), so a hit is always
   * a payload we actually read. The copy is shallow and the collections under
   * it are SHARED: every consumer of a snapshot reads it — `buildBoardFromSnapshot`
   * copies before it writes, the broadcast source only indexes — and this
   * keeps that contract explicit rather than handing out the same object
   * reference to be mutated behind everyone's back.
   */
  const cacheKey = `${host}|${leagueId}|${year}|${week}`;
  const hit = payloadCache.get(cacheKey);
  if (hit && Date.now() - hit.at < LIVE_PAYLOAD_TTL_MS) return { ...hit.payload };

  /**
   * ── ONE MFL READ PER LEAGUE-WEEK FOR THE WHOLE SITE ──────────────────────
   * The in-process cache above only helps readers on the SAME lambda. On
   * 2026-12-19 (playoff Saturday, Week 15) production was serving TheLeague's
   * live reads from four regions at once — pdx1, sfo1, iad1, cle1 — each with
   * its own cold cache, so every viewer's poll was its own MFL request, and
   * MFL answered us with timeouts, refused connections and its HTML throttle
   * page for minutes on end while answering an unthrottled client in ~3s.
   *
   * So the read is shared through Redis:
   *  - a copy younger than `LIVE_PAYLOAD_TTL_MS` is served as current;
   *  - otherwise ONE server claims the refresh (`SET NX`, `REFRESH_CLAIM_S`)
   *    and everyone else serves the shared copy meanwhile. The claim is never
   *    released early, so it doubles as the site-wide rate limit: at most one
   *    MFL refresh per league-week per `REFRESH_CLAIM_S`, however many people
   *    are watching — including after a FAILED refresh, which is what stops a
   *    throttle from feeding itself with instant retries;
   *  - when MFL refuses, the last good copy is served, labelled with
   *    `heldSince`, for up to `STALE_HOLD_MS` (the owner's five minutes) —
   *    instead of "Couldn't read this league" on every fresh page load.
   *
   * No Redis (local dev, tests, a misconfigured env) degrades to exactly the
   * old per-process behaviour. `tests/live-scoring-shared-read.test.ts` pins it.
   */
  const shared = await liveSharedStore();
  const sharedKey = `mfl:live:v1:${cacheKey}`;
  let sharedCopy: SharedLiveCopy | null = null;
  if (shared) {
    sharedCopy = await sharedGet(shared, sharedKey);
    const age = sharedCopy ? Date.now() - sharedCopy.at : Infinity;
    if (sharedCopy && age < LIVE_PAYLOAD_TTL_MS) {
      payloadCache.set(cacheKey, { at: sharedCopy.at, payload: sharedCopy.payload });
      return { ...sharedCopy.payload };
    }
    const claimed = await sharedClaim(shared, `${sharedKey}:refresh`);
    if (!claimed) {
      const held = servedFromCopy(sharedCopy);
      if (held) return held;
      // Another server is refreshing and we have nothing to show: read MFL
      // ourselves rather than print an error. Only a cold key gets here.
    }
  }

  const payload = await readLiveScoringFromMfl({ leagueId, host, year, week });

  if (!payload.ok) {
    const held = servedFromCopy(sharedCopy);
    if (held) {
      noteFailure('liveScoring', `${host} L=${leagueId} W=${week}`, `serving the read from ${Math.round((Date.now() - held.heldSince!) / 1000)}s ago`);
      return held;
    }
    return payload;
  }

  /**
   * ONLY A SUCCESSFUL READ IS REMEMBERED.
   *
   * Caching a failure would pin the outage in front of every reader for the
   * whole TTL, and turn a one-poll blip into twenty seconds of "couldn't read
   * this league" for everybody — the identical mistake
   * `PROJECTION_EMPTY_TTL_MS` and `/api/nfl-game-detail`'s
   * never-memoize-a-partial-read rule are each written to avoid. A failed
   * read leaves the previous good copy in place, which is what the hold
   * above serves.
   */
  const at = Date.now();
  payloadCache.set(cacheKey, { at, payload });
  /**
   * BOUNDED, because the key is caller-supplied.
   *
   * `/api/live-scoring` accepts any numeric league id, a year across a
   * century and 25 weeks, so the key space is effectively open and a warm
   * lambda would otherwise grow until it OOMs — on a `no-store` route that
   * nothing else caps. An expired entry is ignored by the read but never
   * deleted by it, so time alone frees nothing.
   */
  if (payloadCache.size > 64) {
    const oldest = [...payloadCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) payloadCache.delete(oldest[0]);
  }
  if (shared) await sharedSet(shared, sharedKey, { at, payload }, SHARED_COPY_EXPIRE_S);

  return payload;
}

/**
 * How long a refresh claim holds. Also the site-wide floor between two MFL
 * reads of one league-week: under the 25s live poll so a board still moves
 * every cycle, and short enough that the claim of a server that died
 * mid-read cannot strand the key.
 */
const REFRESH_CLAIM_S = 15;

/**
 * How long Redis keeps a league-week's last good read. Only the hold
 * (`STALE_HOLD_MS`) decides whether it is SERVED; this only has to outlive it
 * comfortably, and lets a quiet Sunday night expire on its own.
 */
const SHARED_COPY_EXPIRE_S = 6 * 60 * 60;

/**
 * A copy within this age is current, not held. One live poll (25s) plus a
 * refresh claim (15s) plus slack: a copy that is merely mid-refresh on
 * another server must not flash an "as of" notice on a healthy afternoon.
 */
const HELD_LABEL_AFTER_MS = 45_000;

interface SharedLiveCopy {
  at: number;
  payload: LiveScoringPayload;
}

type LiveSharedStore = {
  get: <T = unknown>(key: string) => Promise<T | null>;
  set: (key: string, value: unknown, opts?: { ex?: number; nx?: boolean }) => Promise<unknown>;
};

let storeOverride: LiveSharedStore | null | undefined;

/** Tests only: inject a shared store (or `null` for none); `undefined` restores Redis. */
export function setLiveSharedStoreForTests(store: LiveSharedStore | null | undefined): void {
  storeOverride = store;
}

async function liveSharedStore(): Promise<LiveSharedStore | null> {
  if (storeOverride !== undefined) return storeOverride;
  try {
    return await getRedis();
  } catch {
    return null;
  }
}

/** Redis is an accelerator here, never a dependency: any error reads as a miss. */
async function sharedGet(store: LiveSharedStore, key: string): Promise<SharedLiveCopy | null> {
  try {
    const raw = await store.get<SharedLiveCopy | string>(key);
    const copy = typeof raw === 'string' ? (JSON.parse(raw) as SharedLiveCopy) : raw;
    return copy && Number.isFinite(copy.at) && copy.payload?.ok ? copy : null;
  } catch {
    return null;
  }
}

/** True when THIS server should read MFL. A Redis error says yes — fail open. */
async function sharedClaim(store: LiveSharedStore, key: string): Promise<boolean> {
  try {
    const res = await store.set(key, Date.now(), { nx: true, ex: REFRESH_CLAIM_S });
    return res !== null && res !== 0 && res !== false;
  } catch {
    return true;
  }
}

async function sharedSet(store: LiveSharedStore, key: string, copy: SharedLiveCopy, ex: number): Promise<void> {
  try {
    await store.set(key, copy, { ex });
  } catch {
    /* the read already succeeded; a missed write only costs the next reader a fetch */
  }
}

/**
 * The shared copy as something to SERVE, or null when there is none or it is
 * past the hold. Inside `HELD_LABEL_AFTER_MS` it is current and unlabelled;
 * past it, it carries `heldSince` so every surface says how old it is.
 */
function servedFromCopy(copy: SharedLiveCopy | null): LiveScoringPayload | null {
  if (!copy) return null;
  const age = Date.now() - copy.at;
  if (!(age <= STALE_HOLD_MS)) return null;
  if (age <= HELD_LABEL_AFTER_MS) return { ...copy.payload };
  return { ...copy.payload, heldSince: copy.at };
}

/**
 * The actual MFL read: `liveScoring`, plus the playoff bracket for weeks a
 * bracket can cover, plus schedule pairings for a flat feed. Never throws.
 */
async function readLiveScoringFromMfl(ids: {
  leagueId: string;
  host: string;
  year: string;
  week: string;
}): Promise<LiveScoringPayload> {
  const { leagueId, host, year, week } = ids;

  /**
   * The bracket feed is a PLAYOFF-WEEK read, and it used to run every week.
   *
   * `mergePlayoffBrackets` only does anything for a week a bracket covers, so
   * in Week 2 this was a second MFL request per league per poll whose entire
   * contribution was to find no round for the week and return.
   *
   * Both leagues run the same three-round shape (see `fantasy-bracket.mjs`),
   * so one constant governs it. Asking one week EARLY is deliberate slack: a
   * league that opens its bracket a week sooner than the shared shape still
   * merges correctly. `tests/live-scoring-read-load.test.ts` pins both halves.
   * In a playoff week the bracket games are themselves cached
   * (`loadWeekBracketGames`), so steady state is ONE request per refresh.
   */
  const wantsBrackets = Number(week) >= PLAYOFFS_START_WEEK - 1;

  const liveUrl = buildMflExportUrl({
    type: 'liveScoring',
    leagueId,
    year,
    params: { W: week, DETAILS: 1 },
    host,
  });
  const [liveScoreResponse, bracketGames] = await Promise.all([
    // DETAILS=1 so each franchise carries its per-player breakdown
    // (players.player[] with id, score, gameSecondsRemaining, status).
    fetchMfl(liveUrl),
    wantsBrackets ? loadWeekBracketGames({ leagueId, year, week, host }) : Promise.resolve(null),
  ]);

  // `.json()` REJECTS on a non-JSON body, and MFL answers a throttled or
  // errored request with an HTML page under a 200 often enough that this is a
  // real path, not a hypothetical.
  //
  // The status alone therefore cannot decide `ok`. A 200 carrying HTML parses
  // to an EMPTY snapshot, and `ok: true` + no matchups is precisely the
  // offseason shape — so the live-scoring page would swap in last season's
  // sample replay, badge and all, in the middle of an in-season MFL outage.
  // A body we could not read is a FAILED read, not an empty week — the same
  // "no games" / "couldn't read it" merge this whole file exists to prevent.
  let ok = !!liveScoreResponse?.ok;
  let snapshot = emptyLiveSnapshot();
  if (!liveScoreResponse) {
    // `fetchMfl` already logged the network reason; this names the league, so
    // a board with one dead panel can be told from MFL being down for everyone.
    noteFailure('liveScoring', liveUrl, 'no response');
  } else if (!liveScoreResponse.ok) {
    noteFailure('liveScoring', liveUrl, `HTTP ${liveScoreResponse.status}`);
  } else {
    const body = await liveScoreResponse.json().catch(() => null);
    // MFL also reports some failures as well-formed JSON with an `error` key
    // rather than a status — same conclusion, same reason.
    if (body === null) {
      ok = false;
      // The throttle signature: a 200 carrying an HTML page. Named explicitly
      // because it is the one failure whose fix is "ask MFL less", not "retry".
      noteFailure('liveScoring', liveUrl, 'body did not parse as JSON (HTML under a 200?)');
    } else if (body?.error) {
      ok = false;
      noteFailure('liveScoring', liveUrl, `MFL error: ${String(body.error).slice(0, 120)}`);
    } else {
      snapshot = parseLiveScoringPayload(body);
    }
  }

  if (bracketGames) applyBracketGames(snapshot, bracketGames);

  /**
   * SCORING, BUT UNPAIRED — ask the league's own schedule who is playing.
   *
   * MFL serves `liveScoring` in two shapes and only the matchup-grouped one
   * names opponents. Archie's (99 franchises, two games a week each) serves
   * the flat one: real starters, real scores, `matchups: []`, which every
   * board reads as "no game this week". Doing it HERE is what reaches the
   * league board, the homepage live hero and `/broadcast` too, since all of
   * them read through this function.
   *
   * Registered leagues only — the registry names the host and the committed
   * feed, so no owner cookie is needed. Gated on `hasLiveSignal`: an unplayed
   * week is `not-played` whatever its pairings say. Pairings travel INSIDE
   * the cached payload, so a poll inside the TTL costs nothing extra.
   */
  const registered = getLeagueById(leagueId);
  if (ok && registered && snapshot.matchups.length === 0 && hasLiveSignal(snapshot)) {
    const pairings = await readRegisteredSchedulePairings(registered, Number(year), Number(week));
    if (pairings.length > 0) snapshot = { ...snapshot, matchups: pairings };
  }

  return { ok, week: Number(week), ...snapshot };
}

/** A failed MFL read is `null`, never a throw — every caller treats it as "not ok". */
async function fetchMfl(url: string): Promise<Response | null> {
  try {
    return await fetch(url, { headers: MFL_HEADERS, signal: AbortSignal.timeout(MFL_TIMEOUT_MS) });
  } catch (err) {
    // The one place that knows WHY — a timeout and a refused connection are
    // the same `null` to every caller, and they mean different things about
    // MFL. Swallowing this is what made the failures unfalsifiable.
    noteFailure('fetch', url, err instanceof Error ? `${err.name}: ${err.message}` : String(err));
    return null;
  }
}

/**
 * Playoff weeks: MFL's `liveScoring` does not always group bracket games, so
 * the pairings and final points come from the bracket feed too, merged one
 * card per pairing (never appended twice). Best-effort — a bracket that will
 * not load leaves the regular-season snapshot untouched.
 */
interface BracketGameSide {
  id: string | null;
  points: number | null;
}
interface BracketGame {
  home: BracketGameSide;
  away: BracketGameSide;
}

/**
 * How long one league-week's bracket games are reused.
 *
 * The bracket is STRUCTURE: who plays whom only changes when a round is
 * seated, and MFL leaves `points` blank until a game is final (checked live,
 * TheLeague 2026 Week 15). Re-reading it on every refresh cost a list request
 * plus one request PER BRACKET — TheLeague has six, so a playoff-week refresh
 * was 8 MFL requests where the regular season costs 1. That multiplier is why
 * the failures clustered on playoff Saturdays.
 */
const BRACKET_TTL_MS = 5 * 60 * 1000;
const bracketCache = new Map<string, { at: number; games: BracketGame[] }>();

/** Exported for tests only. */
export function clearLiveBracketCache(): void {
  bracketCache.clear();
}

/**
 * Every bracket game MFL lists for this week, or null when the read failed.
 *
 * Only brackets that have STARTED by this week are fetched: a bracket whose
 * `startWeek` is later cannot have a round in it (TheLeague's 3rd-place and
 * second Toilet Bowl consolation start in Week 17, its other consolation in
 * Week 16). Only a COMPLETE read is cached — one bracket that would not load
 * must not hide its games for five minutes.
 */
async function loadWeekBracketGames(ids: {
  leagueId: string;
  year: string;
  week: string;
  host: string;
}): Promise<BracketGame[] | null> {
  const key = `${ids.host}|${ids.leagueId}|${ids.year}|${ids.week}`;
  const hit = bracketCache.get(key);
  if (hit && Date.now() - hit.at < BRACKET_TTL_MS) return hit.games;

  const shared = await liveSharedStore();
  const sharedKey = `mfl:live-brackets:v1:${key}`;
  if (shared) {
    try {
      const raw = await shared.get<{ at: number; games: BracketGame[] } | string>(sharedKey);
      const copy = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (copy && Array.isArray(copy.games) && Date.now() - copy.at < BRACKET_TTL_MS) {
        bracketCache.set(key, copy);
        return copy.games;
      }
    } catch {
      /* a miss */
    }
  }

  const listResponse = await fetchMfl(
    buildMflExportUrl({ type: 'playoffBrackets', leagueId: ids.leagueId, year: ids.year, host: ids.host })
  );
  if (!listResponse?.ok) return null;
  const listData = await listResponse.json().catch(() => null);
  if (!listData || listData.error) return null;
  const listed = listData?.playoffBrackets?.playoffBracket;
  const brackets: any[] = !listed ? [] : Array.isArray(listed) ? listed : [listed];
  const started = brackets.filter((b) => {
    const start = Number(b?.startWeek);
    return !Number.isFinite(start) || start <= Number(ids.week);
  });

  let complete = true;
  const games: BracketGame[] = [];
  const responses = await Promise.all(
    started.map((bracket) =>
      fetchMfl(
        buildMflExportUrl({
          type: 'playoffBracket',
          leagueId: ids.leagueId,
          year: ids.year,
          params: { BRACKET_ID: bracket.id },
          host: ids.host,
        })
      )
    )
  );
  for (const response of responses) {
    if (!response?.ok) {
      complete = false;
      continue;
    }
    const bracketData = await response.json().catch(() => null);
    if (!bracketData || bracketData.error) {
      complete = false;
      continue;
    }
    const rounds = bracketData?.playoffBracket?.playoffRound;
    if (!rounds) continue;
    const roundsArray = Array.isArray(rounds) ? rounds : [rounds];
    const weekRound = roundsArray.find((r: any) => String(r.week) === ids.week);
    if (!weekRound) continue;
    const raw = weekRound.playoffGame;
    for (const game of Array.isArray(raw) ? raw : [raw]) {
      const side = (s: any): BracketGameSide => ({
        id: s?.franchise_id ? String(s.franchise_id) : null,
        points: s?.points ? Number(s.points) || 0 : null,
      });
      games.push({ home: side(game?.home), away: side(game?.away) });
    }
  }

  if (complete) {
    const entry = { at: Date.now(), games };
    bracketCache.set(key, entry);
    if (bracketCache.size > 64) {
      const oldest = [...bracketCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) bracketCache.delete(oldest[0]);
    }
    if (shared) {
      try {
        await shared.set(sharedKey, entry, { ex: Math.ceil(BRACKET_TTL_MS / 1000) });
      } catch {
        /* best-effort */
      }
    }
  }
  return games;
}

function applyBracketGames(snapshot: LiveSnapshot, games: readonly BracketGame[]): void {
  for (const game of games) {
    const homeId = game.home.id;
    const awayId = game.away.id;

    if (homeId && game.home.points !== null) {
      snapshot.scores[homeId] = game.home.points;
      snapshot.remaining[homeId] = 0;
    }
    if (awayId && game.away.points !== null) {
      snapshot.scores[awayId] = game.away.points;
      snapshot.remaining[awayId] = 0;
    }
    if (homeId && awayId) {
      // MFL's `liveScoring` DOES list a playoff game itself in some leagues
      // (the AFL's 2026 Week 15 named all 12 bracket games there), and in
      // the opposite orientation, so a blind push drew every playoff game
      // twice, once from each side. One card per pairing: the bracket's
      // orientation replaces liveScoring's, because the bracket's home side
      // is the higher seed and liveScoring's order means nothing.
      const pair = { home: homeId, away: awayId };
      const existing = snapshot.matchups.findIndex(
        (m) => (m.home === homeId && m.away === awayId) || (m.home === awayId && m.away === homeId)
      );
      if (existing >= 0) snapshot.matchups[existing] = pair;
      else snapshot.matchups.push(pair);
    }
  }
}
