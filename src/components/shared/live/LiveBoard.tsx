/**
 * The one hydrated island for every live-scoring surface.
 *
 * ── THE SHELL OUTLIVES THE SCREEN SWITCH ──────────────────────────────────
 * Opening a matchup replaces the BOARD, not the page (decided: drill-in
 * everywhere). The NFL games rail and the red-zone banner are rendered OUTSIDE
 * the `selected ? detail : board` branch, deliberately: red zone is a
 * persistent STATE, not an event, and a live drive that disappears because
 * somebody opened a matchup is the same mistake the broadcast board made one
 * level up, where the banner sat on the stage layer and the next reveal
 * preempted it.
 *
 * `selected` is island state, not a route, so going back returns to the same
 * scroll position on a 24-matchup AFL board or a six-league MFL Live one.
 *
 * ── POLLING IS NOT DONE HERE ──────────────────────────────────────────────
 * This renders what it is handed. The page assembles the first paint IN
 * PROCESS and the poller replaces it wholesale — a board that fetches its own
 * API to render itself puts our edge in the path of its first paint, which is
 * an outage this repo has already shipped.
 */
import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import type { LiveBoard as Board, LiveMatchup, LivePanel } from '../../../types/live';
import type { NflGame } from '../../../types/live-scoring';
import LvMatchupCard from './LvMatchupCard';
import LvMatchupDetail from './LvMatchupDetail';
import LvNflGameDetail from './LvNflGameDetail';
import {
  registerNflGameBoard,
  selectNflGame,
  useSelectedNflGame,
} from '../../../utils/live/nfl-game-select';
import LvRedZoneBanner from './LvRedZoneBanner';
import LvEmptyState from './LvEmptyState';
import LvFeedStatus from './LvFeedStatus';
import LvStaleNotice from './LvStaleNotice';
import LvWeekPicker from './LvWeekPicker';
import LvStandings from './LvStandings';
import LvStandingsSections from './LvStandingsSections';
import { isMatchupFinal } from '../../../utils/live/standings-projection';
import LvLeaders from './LvLeaders';
import LvGroupPicker from './LvGroupPicker';
import {
  ALL_GROUPS,
  filterMatchupsByGroup,
  viewerGroupId as groupOfViewer,
} from '../../../utils/live/board-groups';
import {
  nextHoldExpiry,
  resolvePanelViews,
  type PanelMemory,
} from '../../../utils/live/stale';
import { orderPanelMatchups, pairingKey, selectMatchupMoments } from '../../../utils/live/model';
import { LIVE_MATCHUP_PARAM } from '../../../utils/live/matchup-link';
import { buildLiveMoments } from '../../../utils/live/moments';
import { useNflGameDetail } from '../../../hooks/useNflGameDetail';
import type { FeedSnapshot, KickoffClock } from '../../../utils/live-scoring-view';
import { KickoffClockContext } from './LvPlayerRow';
import { ScorePrecisionContext } from './score-format';
import { DEFAULT_SCORE_PRECISION } from '../../../utils/live/score-precision';
import { shouldPollLive, useNflScoreboard } from '../../../hooks/useNflScoreboard';
import { fromMflLiveBoard } from '../../../utils/live/from-mfl-live';
import type { MflLiveBoard } from '../../../types/mfl-live';
import { PLAYER_FIX_HREF } from '../../../utils/sleeper/ids';
import LvWeekStats from './LvWeekStats';
import LvHauntedScene from './LvHauntedScene';
import LvCabinScene from './LvCabinScene';
import { weekStats } from '../../../utils/live/week-stats';
import { boardFreshForOverlay, overlayPanel, type OverlayMemory } from '../../../utils/live/espn-overlay';
import { useLeagueRules } from './rules-cache';

/** Matches the cadence the board this replaces used. */
const POLL_LIVE_MS = 25_000;
const POLL_IDLE_MS = 90_000;
/**
 * A board older than this when the page opens, or when the owner comes back
 * to the tab, is re-asked for at once instead of waiting out a 25 s / 90 s
 * timer. An Android phone hands back a page it already had (tab restore, the
 * back/forward cache, a reopened app) with the scores it held then, and
 * "I keep having to refresh Live Scoring" (Brandon, Dec 17 2026) was that
 * page sitting on old scores for up to a minute and a half.
 */
const STALE_ON_OPEN_MS = 15_000;
/**
 * The first failed poll in a row retries this soon, not a full cadence later.
 * A phone waking up often drops the very first request (the radio is still
 * coming back), and that one failure used to leave the old scores up for
 * another 25-90 seconds.
 */
const RETRY_AFTER_FAILURE_MS = 4_000;

export interface LiveBoardProps {
  board: Board;
  /**
   * Where to re-read the board. Omitted, the island renders what it was handed
   * and never polls — which is right for a story or a bundled sample.
   */
  pollUrl?: string;
  /**
   * The shape that endpoint answers with.
   *
   * TRANSITIONAL. `/api/live-board` still answers MFL Live's viewer-relative
   * shape, so the island converts on arrival. It disappears when the assembler
   * emits the canonical model directly; until then an explicit, serializable
   * two-value prop beats guessing from the payload.
   */
  pollShape?: 'canonical' | 'mfl-live';
  /**
   * A game-day HINT, and nothing more. It may RAISE the cadence and may never
   * decide WHETHER to poll: it comes from a Thu/Sun/Mon hero schedule, and the
   * 2026 season opened on a WEDNESDAY — a board gated on it never asked for a
   * score all game. It is also fixed for the life of the page and stays open
   * long past the last whistle, so it is only good as the seed, which is
   * exactly what `shouldPollLive` uses it for.
   */
  isLive?: boolean;
  /** Put the viewer's own side first on a card. True for a cross-league board. */
  viewerFirst?: boolean;
  /** The NFL games rail, rendered by the page so it keeps its own poller. */
  rail?: ReactNode;
  /**
   * The clock a not-yet-started game's kickoff prints in on the player rows
   * (`viewerClockZone`, resolved by the route). Omitted, the rows keep ESPN's
   * own text, which is always Eastern.
   */
  kickoffClock?: KickoffClock | null;
  /**
   * There is no NFL week yet — the pre-Week-1 window.
   *
   * Its own state, not a flavour of `not-played`. MFL serves no live scoring
   * before the Week 1 Thursday and `getCurrentNFLWeek` answers `null` until
   * then, so "this week hasn't kicked off" is the wrong sentence: the SEASON
   * has not started. `/live` has said so since it shipped; the league boards
   * clamped the week to 1 instead, so they could never reach it.
   */
  preSeason?: boolean;
  /** Page heading. */
  title?: string;
  /**
   * The seasonal theme open for this page, or omitted. It renames the header's
   * two stat cards (LvWeekStats: Player of the Week and Nail-Biter year-round)
   * and adds its scene's moving parts: `'halloween'` the haunted house's,
   * `'christmas'` the snowed-in cabin's. The scene
   * behind them is CSS keyed on <html data-season> (seasonal-themes.css).
   */
  season?: string;
  /**
   * Bundled-sample mode. The label is shown as a badge and the pill is
   * suppressed, because with the pollers off there is no freshness to report
   * and a pill stuck on "Connecting…" would be a lie.
   */
  demoLabel?: string;
  /**
   * Feed snapshots from pollers this island does NOT own — the NFL scoreboard
   * one that the rail runs. Its own board poll is tracked internally, so the
   * pill reports every enabled feed without the page having to assemble them.
   */
  extraFeeds?: FeedSnapshot[];
  /**
   * Base path a panel's league heading links to — the panel's MFL league id is
   * appended. `/live` passes `/live/league/`, sending each league to its own
   * full board.
   *
   * A STRING, not a callback, and not because a callback would be worse
   * design: island props are JSON-serialized across the server/client
   * boundary, so a function prop does not survive the trip at all. Omitted,
   * the heading renders unlinked — which is what the single-league boards
   * need, since a link there would point at the page you are already on.
   */
  panelHrefBase?: string;
  /** Hide the week selector. A story does; no production surface should. */
  hideWeekPicker?: boolean;
  /** Intercept the week change instead of navigating. For a story. */
  onSelectWeek?: (week: number) => void;
  /**
   * MFL Live's free tier: the Standings tab opens on Final with Live and
   * Projected locked (`src/utils/mfl-live-pro.ts`). League sites never pass it.
   */
  standingsProLocked?: boolean;
  /**
   * Every panel holds the WHOLE league — true on a league board. MFL Live's
   * cross-league board holds only the viewer's own matchup per league, so a
   * player on neither side there may still be on somebody's roster, and the
   * NFL game drill-in must not tag him a free agent (`buildNflGamePlayers`).
   */
  rostersComplete?: boolean;
}

/**
 * One panel's cards: the lead row, then the rest.
 *
 * A component rather than an inline block so the ordering is computed once per
 * panel per render and the empty arm above keeps `panel.status` narrowed —
 * branching on a derived `ordered ?? null` widened it back to including 'ok'.
 */
function PanelCards({
  panel,
  card,
}: {
  panel: LivePanel;
  card: (panel: LivePanel, matchup: LiveMatchup, lead: boolean) => JSX.Element;
}): JSX.Element {
  // A panel with divisions (Archie's) gets the picker; every other board
  // renders exactly as it always has.
  if (panel.groups && panel.groups.length > 1) {
    return <GroupedPanelCards panel={panel} groups={panel.groups} card={card} />;
  }
  const ordered = orderPanelMatchups(panel.matchups);
  return (
    <>
      {ordered.featured.length > 0 && (
        <div className="lv-cards lv-cards--lead">
          {ordered.featured.map((m) => card(panel, m, true))}
        </div>
      )}
      {ordered.rest.length > 0 && (
        <div className="lv-cards">{ordered.rest.map((m) => card(panel, m, false))}</div>
      )}
    </>
  );
}

/**
 * A board too long for one scroll, cut by division.
 *
 * The viewer's own games stay ABOVE the chips and are never filtered: they
 * are the reason anyone opened the page, and a division pick that hid them
 * would be a way to lose your own score. The rest follow the pick, still in
 * the board's usual closest-first order. Signed in, the pick starts on the
 * viewer's division; signed out there is no division to start on, so it
 * starts on All.
 *
 * The choice is component state, keyed by the panel's league like the
 * section around it, so a poll (which replaces the board wholesale) keeps it.
 */
function GroupedPanelCards({
  panel,
  groups,
  card,
}: {
  panel: LivePanel;
  groups: NonNullable<LivePanel['groups']>;
  card: (panel: LivePanel, matchup: LiveMatchup, lead: boolean) => JSX.Element;
}): JSX.Element {
  const mine = groupOfViewer(groups, panel.viewerFranchiseId);
  const [pick, setPick] = useState<string>(mine ?? ALL_GROUPS);

  const ordered = orderPanelMatchups(panel.matchups);
  const yours = ordered.hasYours ? ordered.featured : [];
  const others = orderPanelMatchups(
    filterMatchupsByGroup(
      panel.matchups.filter((m) => !yours.includes(m)),
      groups,
      pick,
    ),
  );
  // With no games of the viewer's own, the closest game in the pick leads, as
  // on every other board.
  const rest = ordered.hasYours ? [...others.featured, ...others.rest] : others.rest;
  const lead = ordered.hasYours ? yours : others.featured;

  return (
    <>
      {ordered.hasYours && lead.length > 0 && (
        <div className="lv-cards lv-cards--lead">{lead.map((m) => card(panel, m, true))}</div>
      )}
      <LvGroupPicker groups={groups} viewerGroupId={mine} value={pick} onChange={setPick} />
      {!ordered.hasYours && lead.length > 0 && (
        <div className="lv-cards lv-cards--lead">{lead.map((m) => card(panel, m, true))}</div>
      )}
      {rest.length > 0 && <div className="lv-cards">{rest.map((m) => card(panel, m, false))}</div>}
    </>
  );
}

export default function LiveBoard({
  board: initialBoard,
  pollUrl,
  pollShape = 'canonical',
  isLive = false,
  viewerFirst = false,
  panelHrefBase,
  rail,
  kickoffClock = null,
  preSeason = false,
  title = 'Live Scoring',
  season,
  demoLabel,
  extraFeeds,
  hideWeekPicker = false,
  onSelectWeek,
  standingsProLocked = false,
  rostersComplete = true,
}: LiveBoardProps): JSX.Element {
  const [board, setBoard] = useState<Board>(initialBoard);
  /**
   * When THIS page last received the board, on the client's own clock: the
   * server's stamp for the first paint, then the moment each poll landed. A
   * tab restored from the background holds an old value here, which is what
   * keeps the ESPN overlay off a board from hours ago (`boardFreshForOverlay`).
   */
  const boardReceivedAt = useRef<number>(Date.parse(initialBoard.fetchedAt) || Date.now());
  /**
   * The open NFL GAME — chosen on the rail, which is a separate island, so it
   * arrives through a shared module store rather than a prop
   * (`nfl-game-select.ts`). Registering is what turns the rail's cards into
   * buttons; a page with no board never offers the tap.
   */
  const selectedGameId = useSelectedNflGame();
  useEffect(() => registerNflGameBoard(), []);
  /**
   * WHAT IS OPEN, AS AN IDENTITY — never the matchup object itself.
   *
   * `LiveMatchup` carries its own scores, projections, yet-to-play counts and
   * player rows, and every poll REPLACES the board with fresh objects. So
   * storing the object that was clicked freezes the drill-in at the moment it
   * was opened: the reader watches a dead screen while the rail, the pill and
   * the ticker beside it keep updating. That is the worst version of this bug,
   * because everything around it proves the page is live.
   *
   * The island this replaced stored `{ home, away }` — two franchise ids — and
   * passed the LIVE `teams`/`players`/`bench` maps alongside it, so its detail
   * stayed current. The canonical model moved the data inside the matchup, and
   * carrying the old pattern across without noticing is what broke it.
   *
   * `leagueId` is not redundant with the pairing: both leagues have a
   * franchise `0001`, so a cross-league board needs the league to resolve the
   * right panel AND to select the ticker's rows.
   */
  const [selected, setSelected] = useState<{ leagueId: string; pairing: string } | null>(null);
  /**
   * A link that names ONE game (`?matchup=`, the homepage scoreboard's cards)
   * opens it on arrival. Read once, after hydration — the server render is the
   * board either way, so there is nothing to mismatch — and only against the
   * board this island was handed. Not found (last week's link, a typo): the
   * board, exactly as without the parameter.
   *
   * The parameter is then dropped from the address bar, so Back from the
   * drill-in followed by a reload shows the board rather than re-opening the
   * game the reader just closed.
   */
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const wanted = url.searchParams.get(LIVE_MATCHUP_PARAM);
    if (!wanted) return;
    for (const panel of initialBoard.panels) {
      const hit = panel.matchups.find((m) => pairingKey(m) === wanted);
      if (hit) {
        setSelected({ leagueId: panel.leagueId, pairing: wanted });
        break;
      }
    }
    url.searchParams.delete(LIVE_MATCHUP_PARAM);
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);
  /**
   * Opening a matchup swaps the board for its detail IN PLACE, so the page
   * kept the board's scroll position: from low on a long board (the demo's
   * big league has 48 matchups) the far shorter detail opened above the
   * viewport and the reader landed at the bottom of the page. Opening now
   * brings the detail's top into view, and Back returns to where they were.
   */
  const rootRef = useRef<HTMLDivElement>(null);
  const boardScrollY = useRef<number | null>(null);
  const selectedKey = selectedGameId
    ? `nfl|${selectedGameId}`
    : selected
      ? `${selected.leagueId}|${selected.pairing}`
      : '';
  /**
   * A game opened from the rail. The rail sits BELOW the board on the league
   * pages, so the tap happens far down the page: remember where the reader
   * was before the scroll effect below brings the drill-in's top into view,
   * and close any open matchup — one drill-in at a time.
   */
  const lastGameId = useRef<string | null>(null);
  if (selectedGameId !== lastGameId.current) {
    if (selectedGameId && lastGameId.current === null && !selected && typeof window !== 'undefined') {
      boardScrollY.current = window.scrollY;
    }
    lastGameId.current = selectedGameId;
  }
  useEffect(() => {
    if (selectedGameId) setSelected(null);
  }, [selectedGameId]);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (selectedKey) {
      const top = rootRef.current?.getBoundingClientRect().top;
      if (top !== undefined && top < 0) window.scrollTo({ top: window.scrollY + top - 16 });
    } else if (boardScrollY.current !== null) {
      window.scrollTo({ top: boardScrollY.current });
      boardScrollY.current = null;
    }
  }, [selectedKey]);
  /**
   * This island's own poll, as the pill reads it. `fetchedAt` stays 0 until a
   * poll SUCCEEDS — treating 0 as a timestamp prints "56 years ago" — and a
   * failure raises the status without clearing the last good time, which is
   * what lets the pill say "we could not confirm these" while the scores from
   * a minute ago stay on screen.
   */
  const [feed, setFeed] = useState<FeedSnapshot>({ status: 'idle', fetchedAt: 0 });

  // Read inside the loop so the cadence follows the LATEST slate without the
  // effect re-subscribing on every poll.
  const boardRef = useRef(board);
  boardRef.current = board;
  /**
   * The slate the cadence is judged against, read inside the loop so it
   * follows the LATEST games without the effect re-subscribing every poll.
   *
   * SEEDED from `board.games` and then REWRITTEN every render from the live
   * `useNflScoreboard` slate (below). The seed is the server's copy, which
   * never moves after the first paint — judging the cadence on it was the bug
   * this ref exists to fix, so do not read the seed as "this ref is stable".
   */
  const slateRef = useRef<NflGame[]>(board.games ?? []);

  useEffect(() => {
    if (!pollUrl) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    // One request at a time. A return to the tab can land while a poll is
    // still out, and two ticks would each arm a timer — two loops forever.
    let inFlight = false;
    let failuresInARow = 0;

    const tick = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const res = await fetch(`${pollUrl}${pollUrl.includes('?') ? '&' : '?'}week=${board.week}`, {
          credentials: 'include',
          headers: { Accept: 'application/json' },
          // Never a copy the browser kept: a restored tab must get today's scores.
          cache: 'no-store',
        });
        const data = await res.json();
        if (cancelled) return;
        // `res.ok` is NOT "the data is good" and `{}` is truthy, so neither is
        // a guard. Gate on the FLAG: a failed poll keeps the last good board
        // rather than wiping a live screen, so "the feed says nothing" and "we
        // could not reach the feed" stay separate all the way to the screen.
        if (data && data.ok !== false) {
          boardReceivedAt.current = Date.now();
          failuresInARow = 0;
          setBoard(pollShape === 'mfl-live' ? fromMflLiveBoard(data as MflLiveBoard) : (data as Board));
          setFeed({ status: 'ok', fetchedAt: Date.now() });
        } else {
          // A payload that arrived but says it is not ok is a FAILURE, not
          // silence. `res.ok` and a truthy `{}` are both worthless as guards.
          failuresInARow += 1;
          setFeed((prev) => ({ status: 'error', fetchedAt: prev.fetchedAt }));
        }
      } catch {
        // Keep the last good board. A dropped poll must degrade to "numbers
        // from a minute ago", never to a blank screen.
        if (!cancelled) {
          failuresInARow += 1;
          setFeed((prev) => ({ status: 'error', fetchedAt: prev.fetchedAt }));
        }
      } finally {
        inFlight = false;
        if (!cancelled) {
          clearTimeout(timer);
          const live = shouldPollLive(slateRef.current, isLive);
          timer = setTimeout(
            tick,
            failuresInARow === 1 ? RETRY_AFTER_FAILURE_MS : live ? POLL_LIVE_MS : POLL_IDLE_MS,
          );
        }
      }
    };

    // Polling is UNCONDITIONAL. A flag that can be wrong must never be able to
    // stop the board asking for a score; it only sets how often.
    // ...except on OPEN with a board that is already old. A fresh server
    // render waits for the timer as before; a page the phone handed back from
    // its cache (stamped minutes or hours ago) asks right away.
    timer = Date.now() - boardReceivedAt.current >= STALE_ON_OPEN_MS
      ? setTimeout(tick, 0)
      : setTimeout(tick, shouldPollLive(slateRef.current, isLive) ? POLL_LIVE_MS : POLL_IDLE_MS);

    /**
     * BACK FROM THE BACKGROUND: ask now, not when the frozen timer gets round
     * to it. A phone freezes a background tab's timers and restores the page
     * as it was (also from the back/forward cache, `pageshow` persisted), so
     * the board on screen can be hours old while the ESPN feeds beside it are
     * already current. Waiting out the old timer showed that mix (Dec 6 2026);
     * a refresh "fixed" it only because a refresh is a fresh read.
     */
    const resume = () => {
      if (cancelled || inFlight || document.visibilityState !== 'visible') return;
      if (Date.now() - boardReceivedAt.current < STALE_ON_OPEN_MS) return;
      clearTimeout(timer);
      void tick();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) resume();
    };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [pollUrl, pollShape, board.week, isLive]);

  // A cross-league board names each league; a single-league board would just
  // repeat its own name over every card.
  const multiLeague = board.panels.length > 1;

  /**
   * Show the league heading — which is NOT the same question as `multiLeague`.
   *
   * The heading earns its place for a second reason once it is a LINK: it is
   * the only way into that league's full board. Gated on `multiLeague` alone,
   * an owner with exactly one league on MFL Live saw no heading and therefore
   * had no route to the drill-down at all — the single-league case being one
   * of the commonest, not an edge.
   *
   * It stays off where there is nothing to link to and one league to name,
   * which is every league board: there the heading would repeat the page's own
   * title over its only panel.
   */
  const showPanelName = multiLeague || Boolean(panelHrefBase);

  /**
   * Standings and top scorers belong to ONE league, so they ride on the single
   * panel and are offered only when there is one.
   *
   * The tab is gated on `standings !== undefined` — "nobody asked" — rather
   * than on truthiness. A failed read is `null` and still deserves the tab,
   * which then says it could not read them; collapsing the two would hide the
   * failure behind a missing control.
   */
  const [tab, setTab] = useState<'scores' | 'standings'>('scores');

  /**
   * The last panel we could CONFIRM, per (week, league).
   *
   * This is the second half of the "a failed read never wipes a live screen"
   * rule, and the half that was missing. The poller above keeps the last good
   * BOARD when the poll fails — but the failure owners actually hit is a poll
   * that SUCCEEDS carrying panels that could not be read, so that guard never
   * fired and live scores were replaced by an error card while the pill beside
   * them still said "Live · updated just now". `resolvePanelViews` owns the
   * decision; see its header for what is held and what deliberately is not.
   *
   * A ref, not state: it is memory about renders, not an input to one, and
   * setting state from the render that reads it is a loop. It is also why the
   * hold is session-scoped — a first paint whose server-side assembly failed
   * has nothing to hold, which is accepted.
   */
  const panelMemory = useRef<Map<string, PanelMemory>>(new Map());
  /** Retires a held panel at its exact expiry — see `holdExpiry` below. */
  const [, setHoldTick] = useState(0);
  /**
   * The NFL slate.
   *
   * Through `useNflScoreboard` rather than off `board.games`, for three
   * reasons: it SHARES the poll store with the games rail, so there is no
   * second poller; it keeps the slate current between board polls, which a
   * board payload carrying `games: []` would otherwise blank; and it supplies
   * `byTeam` and the live count the rows and the pill both need.
   *
   * The server-rendered slate rides in on `board.games` as the fallback, which
   * is what puts it in the markup — the store is empty during SSR.
   */
  const slate = useNflScoreboard(board.week, board.year, {
    enabled: !demoLabel && !!pollUrl,
    live: isLive,
    fallbackGames: board.games,
  });

  /**
   * "Live" is claimed from the NFL SLATE, never from a franchise still having
   * seconds left — that is true all week and says nothing about right now.
   */
  const gamesLive = slate.liveCount;
  // Kept current for the poll loop's cadence, which reads it at tick time.
  slateRef.current = slate.games;

  /**
   * ESPN box scores and scoring plays.
   *
   * Off in bundled-sample mode so a live fetch cannot overwrite the replay,
   * and off when the board itself is not polling — a static render (a story, a
   * server snapshot) has no business opening a second poller, and `pollUrl` is
   * the one prop that already says "this board is live".
   *
   * Everything it returns is keyed by MFL PLAYER ID. The join to ESPN athlete
   * ids happens server-side, deliberately: `PlayerMeta.espnId` can hold a
   * COLLEGE athlete id and both are plain digits, so a bad join resolves the
   * wrong person instead of failing.
   */
  const detail = useNflGameDetail(board.week, board.year, {
    enabled: !demoLabel && !!pollUrl,
    anyLive: gamesLive > 0,
  });

  /**
   * The newest score for every row: ESPN's box score, scored by each league's
   * own MFL rules, moves a player the moment ESPN has the stat, and MFL takes
   * back over once it catches up (`espn-overlay.ts`). Totals and win odds move
   * with the rows. Off wherever the detail feed is off (sample, static render).
   */
  const overlayEnabled = !demoLabel && !!pollUrl;
  const leagueRules = useLeagueRules(
    board.panels.filter((p) => p.provider !== 'sleeper').map((p) => p.leagueId),
    board.year,
    overlayEnabled,
  );
  const overlayMemory = useRef<OverlayMemory>(new Map());
  const overlayNow = Date.now();
  // Never lay current ESPN points over an MFL board from hours ago: the rows
  // would move and the team's "yet to play" and projection would not.
  const overlayOn = overlayEnabled && boardFreshForOverlay(boardReceivedAt.current, overlayNow);
  const panelViews = resolvePanelViews({
    panels: board.panels,
    week: board.week,
    memory: panelMemory.current,
    now: overlayNow,
  }).map((v) =>
    overlayOn
      ? {
          ...v,
          panel: overlayPanel(v.panel, {
            boxScore: detail.boxScore,
            rules: leagueRules.get(v.panel.leagueId),
            meta: board.playerMeta,
            memory: overlayMemory.current,
            now: overlayNow,
          }),
        }
      : v,
  );
  /**
   * The oldest confirmation still on screen, or 0 when nothing is held.
   *
   * The OLDEST rather than the newest: it is the age the board can honestly
   * claim for everything it is showing, and it is what the pill reports.
   */
  /**
   * The single panel's standings and leaders come from the panel AS DRAWN —
   * the held one when a read failed — so the tab, the table and the leaders
   * strip can never describe a different moment from the scores above them.
   */
  const soloPanel = panelViews.length === 1 ? panelViews[0].panel : null;
  const hasStandings = soloPanel ? soloPanel.standings !== undefined : false;
  // Scores is the board's job; a poll that drops the standings must not strand
  // the reader on a tab that no longer has anything behind it.
  const activeTab = hasStandings && soloPanel ? tab : 'scores';

  // From the panels AS DRAWN, like the leaders strip, so the header cards
  // describe the same moment as the scores under them.
  // Year-round (Player of the Week, Nail-Biter); a seasonal theme only
  // renames them. Not before the season: there is no week to have a star.
  const stats = preSeason ? null : weekStats(panelViews.map((v) => v.panel), board.playerMeta);
  const haunted = season === 'halloween';
  // Every score on the board, in one string: when it changes, the haunted
  // house (LvHauntedScene) or the snowed-in cabin (LvCabinScene) stirs.
  const scenePulse = haunted || season === 'christmas'
    ? panelViews
        .map((v) => v.panel.matchups.map((m) => m.sides.map((side) => side.live).join(',')).join(';'))
        .join('|')
    : '';

  const heldSince = panelViews.reduce(
    (oldest, v) => (v.heldSince === null ? oldest : oldest === 0 ? v.heldSince : Math.min(oldest, v.heldSince)),
    0,
  );

  /**
   * Re-render exactly when the hold runs out.
   *
   * Without this the expiry is only ever evaluated by the next POLL, and the
   * idle cadence is 90 seconds — so the five minutes this feature states out
   * loud would in fact be up to six and a half, which is the one number it
   * cannot afford to be wrong about. Terminates by construction: the tick
   * re-renders, `resolvePanelViews` drops the expired panel, and `holdExpiry`
   * goes to 0.
   */
  const holdExpiry = nextHoldExpiry(panelViews);
  useEffect(() => {
    if (!holdExpiry) return;
    const ms = holdExpiry - Date.now();
    if (ms <= 0) {
      setHoldTick((n) => n + 1);
      return;
    }
    const t = setTimeout(() => setHoldTick((n) => n + 1), ms);
    return () => clearTimeout(t);
  }, [holdExpiry]);


  /**
   * This island's own feed, as the pill should read it.
   *
   * A HELD PANEL OVERRIDES A SUCCESSFUL POLL. The poll genuinely succeeded —
   * that is why `feed` says so — but what it carried was a league we could not
   * read, and a pill reporting the transport while the panel reports the data
   * is exactly the contradiction an owner screenshotted: "Live · updated just
   * now" over two error cards. The scores on screen were last confirmed at
   * `heldSince`, so that is the timestamp, and the status is `error` because
   * we cannot currently confirm them.
   */
  const boardFeed: FeedSnapshot = heldSince
    ? { status: 'error', fetchedAt: heldSince }
    : feed;

  /**
   * Only the pollers actually RUNNING for this render. In bundled-sample mode
   * there are none, so `LvFeedStatus` renders nothing rather than a pill that
   * can never age — a disabled poller neither fails nor goes stale, so
   * including one would pin the pill at "Connecting…" forever.
   */
  const feeds: FeedSnapshot[] = demoLabel || !pollUrl
    ? (extraFeeds ?? [])
    : [
        boardFeed,
        { status: slate.status, fetchedAt: slate.fetchedAt },
        { status: detail.status, fetchedAt: detail.fetchedAt },
        ...(extraFeeds ?? []),
      ];

  const pill = (
    <LvFeedStatus feeds={feeds} anyLive={gamesLive > 0} gamesLive={gamesLive} />
  );

  /** A row's real NFL game, by club code. `byTeam` already holds both sides. */
  const gamesByTeam = useMemo(
    () => Object.fromEntries(slate.byTeam) as Record<string, NflGame>,
    [slate.byTeam],
  );

  /**
   * `error` SUPPRESSES the stat-line slot rather than rendering every starter
   * as though he had done nothing. Silence must mean "no stats yet", never
   * "feed down".
   */
  const detailStatus: 'ok' | 'error' | 'pending' =
    detail.status === 'error' ? 'error' : detail.loaded ? 'ok' : 'pending';

  /**
   * Derived from the CURRENT payload every poll, never accumulated.
   *
   * The board's own `moments` are the server's (MFL Live's assembler fills
   * them; a league read leaves them empty, because ESPN is per-NFL-GAME and is
   * read client-side). Once the play feed has landed the client list is the
   * better one — it covers every franchise on the board rather than only the
   * viewer's — so it wins, and both are keyed `playId:leagueId:franchiseId`,
   * which is what makes the swap invisible.
   */
  const moments = useMemo(
    () =>
      detail.loaded
        ? buildLiveMoments(detail.plays, board.panels, board.playerMeta)
        : board.moments,
    [detail.loaded, detail.plays, board.panels, board.playerMeta, board.moments],
  );

  /**
   * Resolve what is open against the LATEST board, every render.
   *
   * This is the half that makes the identity above worth storing: the drill-in
   * renders from `open.matchup`, which is re-found in the current payload each
   * poll, so scores, projections, the win-probability bar and both lineups
   * move exactly as the cards behind it do.
   *
   * THE FALLBACK IS DELIBERATE. A poll can legitimately arrive without this
   * matchup in it — on a cross-league board one league's panel can come back
   * `unavailable` while the rest are fine — and throwing the reader back out
   * to the board mid-read would be a worse answer than briefly holding the
   * last good screen. That is the same posture the poller already takes with
   * `data.ok !== false`: a feed we could not read never wipes what is on
   * screen. `openRef` lags one render behind by construction (an effect
   * writes it after commit), which is exactly the previous good resolution.
   *
   * Resolved against the VIEWS, not the raw payload: a drill-in is the one
   * screen where a dropped league is most obvious — the reader is watching one
   * game — so it holds the same confirmed scores the cards behind it do, and
   * says so with the same strip.
   */
  const openRef = useRef<{ matchup: LiveMatchup; panel: LivePanel; heldSince: number | null } | null>(
    null,
  );
  let open: { matchup: LiveMatchup; panel: LivePanel; heldSince: number | null } | null = null;
  if (selected) {
    const view = panelViews.find((v) => v.panel.leagueId === selected.leagueId) ?? null;
    const matchup = view?.panel.matchups.find((m) => pairingKey(m) === selected.pairing) ?? null;
    open = view && matchup ? { matchup, panel: view.panel, heldSince: view.heldSince } : openRef.current;
  }
  useEffect(() => {
    openRef.current = open;
  });

  /**
   * The open NFL game, re-found in the CURRENT slate every render so the
   * drill-in's score and clock move with the rail beside it. A poll that
   * briefly drops it holds the last good game rather than closing the screen.
   */
  const openGameRef = useRef<NflGame | null>(null);
  const openGame: NflGame | null = selectedGameId
    ? slate.games.find((g) => g.id === selectedGameId) ?? openGameRef.current
    : null;
  useEffect(() => {
    openGameRef.current = openGame;
  });

  // Each league's own MFL decimal setting — a cross-league board can mix them.
  const card = (panel: LivePanel, matchup: LiveMatchup, lead: boolean) => (
    <ScorePrecisionContext.Provider
      key={`${panel.leagueId}:${matchup.index}:${matchup.sides[0].franchiseId}`}
      value={panel.scorePrecision ?? DEFAULT_SCORE_PRECISION}
    >
    <LvMatchupCard
      matchup={matchup}
      viewerFirst={viewerFirst}
      isFinal={isMatchupFinal(matchup)}
      lead={lead}
      onOpen={() => {
        boardScrollY.current = window.scrollY;
        selectNflGame(null);
        setSelected({ leagueId: panel.leagueId, pairing: pairingKey(matchup) });
      }}
    />
    </ScorePrecisionContext.Provider>
  );

  return (
    <KickoffClockContext.Provider value={kickoffClock}>
    <div className="lv" ref={rootRef}>
      <div className="lv-head">
        {haunted && <LvHauntedScene pulse={scenePulse} />}
        {season === 'christmas' && <LvCabinScene pulse={scenePulse} />}
        <h1>
          {title}
          {demoLabel && <span className="lv-sample">{demoLabel}</span>}
        </h1>
        <div className="lv-head__right">
          {!hideWeekPicker && <LvWeekPicker week={board.week} onSelect={onSelectWeek} />}
          {pill}
        </div>
        {stats && (
          <LvWeekStats
            stats={stats}
            season={season}
            onOpenClosest={(game) => {
              boardScrollY.current = window.scrollY;
              selectNflGame(null);
              setSelected({ leagueId: game.leagueId, pairing: game.pairing });
            }}
          />
        )}
      </div>

      {/* Outside the branch, on purpose — see the header. */}
      {rail}
      <LvRedZoneBanner alerts={board.redZone} showLeague={multiLeague} />

      {/* Two toggle buttons rather than `role="tab"`. Real tab semantics owe
          the reader a `tabpanel`, `aria-controls` and arrow-key roving, and a
          half-implemented tablist announces a contract this does not keep —
          `aria-pressed` states exactly what these are. Hidden while a matchup
          is open: the detail screen replaces the board, and a Standings tab
          there would leave the matchup with no way back. */}
      {!open && !openGame && hasStandings && (
        <div className="ui-tabs lv-tabs" role="group" aria-label="Board view">
          <button
            type="button"
            className={`ui-tab lv-tabs__btn${activeTab === 'scores' ? ' ui-tab--active' : ''}`}
            aria-pressed={activeTab === 'scores'}
            onClick={() => setTab('scores')}
          >
            Scores
          </button>
          <button
            type="button"
            className={`ui-tab lv-tabs__btn${activeTab === 'standings' ? ' ui-tab--active' : ''}`}
            aria-pressed={activeTab === 'standings'}
            onClick={() => setTab('standings')}
          >
            Standings
          </button>
        </div>
      )}

      {openGame ? (
        <LvNflGameDetail
          game={openGame}
          panels={panelViews.map((v) => v.panel)}
          meta={board.playerMeta}
          gamesByTeam={gamesByTeam}
          boxScore={detail.boxScore}
          detailStatus={detailStatus}
          rules={leagueRules}
          rostersComplete={rostersComplete}
          year={board.year}
          interactive={!demoLabel && !!pollUrl}
          kickoffClock={kickoffClock}
          onBack={() => selectNflGame(null)}
        />
      ) : open ? (
        <>
        {/* The drill-in is where a dropped league is LEAST obvious and matters
            most — the reader is watching one game, and every number on this
            screen is a held one. Uncaptioned, that is the worse bug in the
            other direction, so it gets the same strip the cards get. */}
        {open.heldSince !== null && <LvStaleNotice heldSince={open.heldSince} />}
        <ScorePrecisionContext.Provider value={open.panel.scorePrecision ?? DEFAULT_SCORE_PRECISION}>
        <LvMatchupDetail
          matchup={open.matchup}
          meta={board.playerMeta}
          gamesByTeam={gamesByTeam}
          boxScore={detail.boxScore}
          detailStatus={detailStatus}
          moments={selectMatchupMoments(moments, open.panel.leagueId, open.matchup)}
          momentStatus={
            detail.status === 'error' ? 'error' : detail.loaded ? 'ok' : 'idle'
          }
          momentPartial={detail.partial}
          viewerFirst={viewerFirst}
          isFinal={isMatchupFinal(open.matchup)}
          // Only on a LIVE board: the bundled sample has no box scores to
          // itemize, so every sheet there would read "Loading stats…" forever.
          // Never for a Sleeper league either: the sheet itemizes a score
          // against MFL's scoring rules, and Sleeper's league has none there.
          leagueId={
            demoLabel || !pollUrl || open.panel.provider === 'sleeper'
              ? undefined
              : open.panel.leagueId
          }
          year={board.year}
          onBack={() => setSelected(null)}
        />
        </ScorePrecisionContext.Provider>
        </>
      ) : activeTab === 'standings' && soloPanel && soloPanel.standingsSections ? (
        // A league that cuts its standings into tables (the AFL: tiers, then
        // divisions). League sites only, so never Pro-locked.
        <LvStandingsSections
          rows={soloPanel.standings ?? null}
          sections={soloPanel.standingsSections}
          leagueName={soloPanel.leagueName}
          matchups={soloPanel.matchups}
        />
      ) : activeTab === 'standings' && soloPanel ? (
        <LvStandings
          rows={soloPanel.standings ?? null}
          leagueName={soloPanel.leagueName}
          matchups={soloPanel.matchups}
          proLocked={standingsProLocked}
        />
      ) : (
        <>
          {panelViews.map(({ panel, heldSince: panelHeld }) => {
            // No league board exists for a Sleeper league, so it gets neither
            // a linked heading nor the "See all games" button.
            const panelHref =
              panelHrefBase && panel.leagueId && panel.provider !== 'sleeper'
                ? `${panelHrefBase}${encodeURIComponent(panel.leagueId)}`
                : null;
            return (
            <section key={panel.leagueId} className="lv-panel">
              {showPanelName && (
                <h2 className="lv-panel__name">
                  {panelHref ? (
                    // The heading IS the link — the whole line, so it is a
                    // thumb target rather than a word. A bare arrow beside the
                    // name was too quiet (owners did not know it opened every
                    // game), so the line now says so at its right end, on the
                    // same line so it pushes nothing down.
                    <a className="lv-panel__link" href={panelHref}>
                      <span className="lv-panel__label">{panel.leagueName}</span>
                      <span className="lv-panel__all">See all games</span>
                    </a>
                  ) : (
                    panel.leagueName
                  )}
                </h2>
              )}

              {/* A Sleeper team with players the id join could not match:
                  they score, but miss headshots and the ticker. The owner
                  can fix them, and their fix helps everyone. */}
              {panel.unmatched ? (
                <p className="lv-panel__fix">
                  {panel.unmatched === 1
                    ? '1 player on your team isn\u2019t matched yet.'
                    : `${panel.unmatched} players on your team aren\u2019t matched yet.`}{' '}
                  <a className="cta-link" href={PLAYER_FIX_HREF}>
                    Match players
                  </a>
                </p>
              ) : null}

              {/* A held panel renders as an ordinary one, so the strip is the
                  only thing telling the reader these numbers have stopped
                  moving. It sits ABOVE the cards rather than replacing them —
                  that is the whole point of holding them. */}
              {panelHeld !== null && <LvStaleNotice heldSince={panelHeld} />}

              {panel.status === 'ok' ? (
                // Featured first, then the closest game. Ordered per PANEL, so
                // a cross-league board leads each league with that league's own
                // matchup rather than picking one winner for the whole page.
                // The branch is on `panel.status` itself and not on a derived
                // value, so the empty arm keeps its narrowed reason type.
                <PanelCards panel={panel} card={card} />
              ) : (
                // A league with nothing to show still gets its place in the
                // list, saying why. Dropping it would re-order the board
                // mid-afternoon and make an owner wonder where a team went.
                <LvEmptyState
                  reason={
                    preSeason
                      ? 'pre-season'
                      : rostersComplete && panel.status === 'no-matchup'
                        ? 'not-scheduled'
                        : panel.status
                  }
                  leagueName={multiLeague ? panel.leagueName : undefined}
                />
              )}
            </section>
            );
          })}

          {/* Under the cards, on the Scores tab. Derived from the same panel
              those cards render, so it cannot disagree with them, and it
              renders NOTHING for a week with no football rather than a strip
              of zeros. */}
          <LvLeaders leaders={soloPanel?.leaders} meta={board.playerMeta} />
        </>
      )}
    </div>
    </KickoffClockContext.Provider>
  );
}
