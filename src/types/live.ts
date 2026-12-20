/**
 * The canonical live-scoring model — ONE shape for every live-scoring surface.
 *
 * Replaces the two that existed: `LiveScoringPageProps`' `home`/`away`
 * pairings (the per-league board, which shows every matchup in one league) and
 * `MflLiveMatchup`'s `mine`/`opponent` (MFL Live, which shows the viewer's
 * matchups across every league they are in).
 *
 * ── WHY `sides` AND NOT `mine`/`opponent`, OR `home`/`away` ───────────────
 * Both of the shapes this replaces name a side, and both names are lies on the
 * other board:
 *
 *  - **`mine`/`opponent` is a lie on a league board.** It shows the seven
 *    matchups the viewer is NOT in, and every one of them would carry a
 *    "mine". That is the exact shape of the composite-hero bug — "prefer your
 *    team, else the league" is what put a rival's player on somebody's own
 *    homepage (`docs/claude/insights/features/player-composites.md`).
 *  - **`home`/`away` is a lie on a cross-league board.** A home-relative win
 *    probability means the opposite thing depending on which side of the
 *    pairing MFL happened to put the owner on — which is precisely why both
 *    `scoreLeague` and `MflLiveMatchup` state theirs from the viewer instead.
 *
 * So the pairing is an ordered pair with no claim attached, and the viewer is
 * a separate, nullable INDEX into it. A board with a viewer reads `viewerSide`
 * and gets exactly what it has today; a board without one renders both sides
 * neutrally and cannot accidentally assert anything.
 *
 * `sides` is MFL's own pairing order and is never re-sorted — the same posture
 * as never re-sorting MFL's standings rows.
 *
 * ── WHAT IS DELIBERATELY NOT HERE ────────────────────────────────────────
 * No slot labels. MFL's `liveScoring` says WHO is starting and never WHERE, so
 * a FLEX label has to be derived by filling the required slots and calling the
 * leftovers flex — and MFL returns arrays in nondeterministic order, so that
 * chip can swap between two polls of an unchanged lineup. Rows carry their
 * POSITION and are ordered by it (`orderLineupRows`).
 */

import type { CanonicalLeagueSlug } from '../config/leagues';
import type { LivePlayerRow, NflGame, PlayerMeta } from './live-scoring';
import type { IdentityRung } from '../utils/mfl-live-identity';
import type { RedZoneAlert } from '../utils/broadcast-moments';

/**
 * One franchise in one matchup: who they are, and what they have scored.
 *
 * Identity comes off the three-rung ladder (`resolveFranchiseIdentity`), which
 * is why `rung` travels with it — a row has to be able to render honestly. A
 * league we run always answers on rung 1, so the league boards never see the
 * other two.
 */
export interface LiveTeam {
  franchiseId: string;
  name: string;
  nameShort: string;
  /** Up to two characters — the mark on the text rung, and the icon's fallback. */
  initials: string;
  /** Crest, NFL club mark, or '' when the identity ladder reached text. */
  icon: string;
  iconAlt: string;
  rung: IdentityRung;
  /**
   * The franchise's PRESENT-DAY name, set only while Throwback Week dresses it
   * in an era whose name differs from today's — the board prints it under the
   * era name so an owner can still tell who is who. Absent otherwise,
   * including for an era that kept today's name.
   */
  currentName?: string;

  /** Live fantasy points. */
  live: number;
  /** Live points plus the projection still tied to unplayed game-time. */
  projectedFinal: number;
  /** Projected points still to come. Drives the win-probability spread. */
  remainingPoints: number;
  /** Starters whose NFL game has not kicked off. */
  yetToPlay: number;

  /**
   * STARTERS only, in reading order: QB, RB, WR, TE, K, DEF.
   *
   * Bench rows travel SEPARATELY, below. Two lists rather than one list with a
   * flag, because everything downstream reads this one as "the rows that score
   * this matchup": a bench row folded in here inflates the projected final AND
   * the win-probability bar with points that cannot be scored, and puts bench
   * touchdowns in a matchup ticker. Two lists makes that impossible rather
   * than merely unlikely.
   */
  players: LivePlayerRow[];
  /** The bench, ordered the same way. Never summed into anything. */
  bench: LivePlayerRow[];
}

/**
 * One pairing. A franchise can legitimately appear in two of these in one
 * week — the AFL plays doubleheaders — and that comes from the FEED, never
 * from the calendar.
 */
export interface LiveMatchup {
  /** Position in the league's own matchup list. Stable within one read. */
  index: number;
  /** MFL's pairing order. Never re-sorted; carries no claim about either side. */
  sides: [LiveTeam, LiveTeam];
  /**
   * Which side the viewer owns, or null when they own neither.
   *
   * PER MATCHUP, not per board: a doubleheader week puts the viewer in several
   * matchups, and on a league board most matchups are nobody's.
   */
  viewerSide: 0 | 1 | null;
  /**
   * Probability that `sides[0]` wins, 0-1.
   *
   * Named for an INDEX rather than for "home" or "you", so it means the same
   * thing on a board with a viewer and a board without one. Read it through
   * `winProbabilityFor`, which flips it for side 1.
   */
  p0: number;
  /**
   * No projections back this matchup, so `p0` and every `projectedFinal` are
   * meaningless and the UI draws neither the win-probability bar nor a
   * projected figure. Set for Sleeper leagues on MFL Live, which ship live
   * scores only. Absent means projections exist.
   */
  noProjections?: boolean;
  /**
   * The two franchise colours as CSS custom properties, resolved SERVER-SIDE
   * and once PER THEME.
   *
   * Two of each, always. A single resolved colour bakes in one theme's ground
   * and this renders on a light card and a dark one: seven TheLeague
   * franchises are `#181818` and several NFL primaries are near-black, all
   * invisible on a dark card and perfectly fine on a light one. It cannot be
   * decided in frontmatter either — with `theme_pref: auto` the server does
   * not know the resolved theme.
   */
  colorVars: Record<string, string>;
}

/**
 * Why a league has no matchups to show. FOUR states, not two:
 *
 *  - `ok`          — matchups below.
 *  - `no-matchup`  — the feed is fine and scoring; this viewer has no pairing
 *                    this week. A bye is a fact, not a fault.
 *  - `not-played`  — the feed is fine and nothing has kicked off. An unplayed
 *                    week is a well-formed payload of ZEROS — every franchise
 *                    present, every score "0.00", every player `nonstarter` —
 *                    and `res.ok`, `data.ok`, a shape check and a franchise
 *                    count all pass it. Only `hasLiveSignal` tells it from a
 *                    real 0-0, and printing it as "0.0 – 0.0" is the bug this
 *                    state exists to prevent.
 *  - `unavailable` — we could not read it. Never conflated with the above:
 *                    "the feed says nothing" and "we could not reach the feed"
 *                    stay different facts all the way to the UI.
 */
export type LiveLeagueStatus = 'ok' | 'no-matchup' | 'not-played' | 'unavailable';

/**
 * One league's worth of board. A league board renders exactly one of these
 * (chromeless); MFL Live renders one per league the viewer has switched on.
 */
export interface LivePanel {
  leagueId: string;
  leagueName: string;
  /** Registry slug, or null for a league this site does not run. */
  slug: CanonicalLeagueSlug | null;
  /** True when this site runs the league — drives the "not on this site" tag. */
  registered: boolean;
  /**
   * Absent for an MFL league. A Sleeper panel has no league board page and no
   * MFL scoring rules, so the UI links to neither.
   */
  provider?: 'sleeper';
  /**
   * Sleeper only: how many of the viewer's own players could not be matched
   * to an MFL player. Absent when none, and for every MFL league. Drives the
   * panel's link to the fix list on Live settings.
   */
  unmatched?: number;
  /**
   * The viewer's franchise in THIS league, or null.
   *
   * League-scoped, and that is load-bearing: franchise ids collide across
   * leagues (all three registry leagues have an `0001`), so a session from one
   * league must never light up "YOUR MATCHUP" on another league's franchise.
   */
  viewerFranchiseId: string | null;
  status: LiveLeagueStatus;
  matchups: LiveMatchup[];
  /**
   * Set only when these scores are an EARLIER confirmed read, served because
   * MFL refused the current one (epoch ms of that read). The server-side half
   * of the island's hold (`src/utils/live/stale.ts`): it is what lets a FRESH
   * page load show the last scores, labelled, instead of "Couldn't read this
   * league". Absent means the scores are current.
   */
  heldSince?: number;
  /**
   * Decimal places this league shows fantasy points with — MFL's own
   * `precision` league setting. Absent where it could not be read; the board
   * then shows `DEFAULT_SCORE_PRECISION`.
   */
  scorePrecision?: number;
  /**
   * MFL's official standings, in MFL's order — the Standings tab.
   *
   * OPTIONAL, and the three states are distinct on purpose:
   *
   *  - `undefined` — nobody asked. A cross-league board does not read
   *    standings (one export per league, on a surface that already fans out
   *    over all of them), so its panels simply carry nothing and the tab is
   *    never offered.
   *  - `null` — asked for, and we could not read it. The tab renders a
   *    "couldn't load the standings" state rather than an empty table, for
   *    the same reason `unavailable` is not `no-matchup`: "the feed says
   *    nothing" and "we could not reach the feed" are different facts.
   *  - an array — MFL's rows, untouched and unsorted.
   */
  standings?: LiveStandingsRow[] | null;
  /**
   * The Standings tab cut into several tables — today only the AFL's live
   * board (`utils/live/afl-live-standings.ts`): its Premier League and
   * D-League on all-play, then its divisions on head-to-head.
   *
   * Every row still comes from `standings` above; a section only names WHICH
   * franchises it holds and in what official order. `undefined` keeps the
   * single-table tab every other board draws, byte for byte.
   */
  standingsSections?: LiveStandingsSections;
  /**
   * The week's top scorers, teams and individuals.
   *
   * DERIVED from `matchups`, never fetched — the snapshot already carries
   * every franchise's starters. `undefined` where nobody asked; a league with
   * no football played yet yields empty arrays, which the strip renders as
   * nothing rather than as a row of zeros.
   */
  leaders?: LiveLeaders | null;
  /**
   * The league's divisions, for the board's division picker.
   *
   * Only a league whose matchup count outgrows one scroll carries these
   * (`panelGroupsFor` — today Archie's, 99 franchises in nine divisions and 99
   * games a week). `undefined` everywhere else, and a board without them
   * renders exactly as it did before the picker existed. Static per league,
   * so it rides the league board's own assembly rather than a second read.
   */
  groups?: LivePanelGroup[];
}

/** One division on a league board: a label and the franchises in it. */
export interface LivePanelGroup {
  id: string;
  name: string;
  franchiseIds: string[];
}

/**
 * One scoring play, credited to one franchise in one league.
 *
 * ── WHY THIS IS NOT `BroadcastMoment` ─────────────────────────────────────
 * That type carries `side: 'mine' | 'opponent'`, which is viewer-relative and
 * therefore a LIE on a league board: most of a 16-team board's matchups are
 * nobody's, and every moment on them would have to claim to be one or the
 * other. It is the same objection the canonical matchup answers with a
 * nullable `viewerSide`, so this answers it the same way — by not carrying the
 * claim at all. A caller that wants it asks the PANEL who the viewer is.
 *
 * Everything else is the same shape, and `fromMflLiveBoard` maps one to the
 * other by dropping `side`.
 */
export interface LiveMoment {
  /**
   * Stable across polls and unique per (play, league, franchise).
   *
   * The league id is load-bearing, not decoration: both leagues have a
   * franchise `0001`, so `playId:0001` would merge my TheLeague team's
   * touchdown with my AFL opponent's.
   */
  key: string;
  playId: string;
  leagueId: string;
  leagueName: string;
  /** The franchise that started the credited player, in THIS league. */
  franchiseId: string;
  franchiseName: string;
  playerId: string;
  playerName: string;
  /** Canonical NFL team code of the scoring team. */
  team: string;
  /** ESPN's own one-line summary. Never rewritten. */
  text: string;
  /** Real game clock, "Q3 4:08". '' when ESPN gave us neither period nor clock. */
  clock: string;
}

/**
 * One row of MFL's `leagueStandings` export, in MFL's OWN order.
 *
 * ── `rank` IS A POSITION, NOT A JUDGEMENT ────────────────────────────────
 * It is the row's index in the feed, 1-based, and nothing here computes it.
 * MFL returns standings in the league's official final order with that
 * league's constitution tiebreaker chain already applied — Power Rank,
 * Victory Points, head-to-head — and homebrew re-sorting miscredited 22 AFL
 * and 10 TheLeague division titles before the rule existed that forbids it.
 * `docs/claude/rules/standings-brackets-draft-order.md`.
 *
 * So: never sort an array of these, never derive `rank` from `wins`, and
 * never present a row's position as anything but the position MFL gave it.
 */
export interface LiveStandingsRow {
  franchiseId: string;
  /** 1-based index in MFL's feed order. Never derived from the columns. */
  rank: number;
  name: string;
  nameShort: string;
  initials: string;
  icon: string;
  iconAlt: string;
  rung: IdentityRung;
  wins: number;
  losses: number;
  ties: number;
  /** Season points for. MFL sends it as a string; this is the parsed number. */
  pointsFor: number;
  /** The viewer's own franchise in this league. */
  isViewer: boolean;
  /**
   * How many of the board's week's games MFL has already folded into this
   * record: games played minus the schedule's games BEFORE that week, floored
   * at 0. A NUMBER, not a flag, because an AFL doubleheader can be half
   * counted. `null` when the schedule could not be read. The Live and
   * Projected views add only the games not yet counted, so a finished game is
   * never added twice. See `utils/live/standings-projection`.
   */
  weekGamesCounted?: number | null;
  /**
   * MFL's Victory Points, where the league keeps them (Archie's ranks on
   * them). Absent where the export carries no `vp` column.
   */
  victoryPoints?: number;
}

/** A marker on one standings position — promotion, relegation and the like. */
export interface LiveStandingsZone {
  tone: 'up' | 'down' | 'danger' | 'rename';
  label: string;
}

/**
 * One table on a sectioned Standings tab.
 *
 * `record` tables (divisions) rank on the head-to-head record, the same maths
 * as the single table. `all-play` tables (tiers) rank on every team's score
 * against every other team's that week; see
 * `utils/live/all-play-projection.ts`.
 */
export interface LiveStandingsSection {
  id: string;
  title: string;
  basis: 'record' | 'all-play' | 'mad';
  /** The section's franchises in their OFFICIAL order (the Final view). */
  franchiseIds: string[];
  /**
   * Position markers, index 0 = first place. They belong to the POSITION, not
   * the team: a live re-rank that moves a team into 11th moves it into the
   * relegation zone, which is the whole point of watching it live.
   */
  zones?: (LiveStandingsZone | null)[];
  /** A light and a dark mark for the section heading. */
  logo?: { src: string; darkSrc: string };
  /**
   * `mad` only: the league's playoff seeding (Archie's MAD POWER 99) and each
   * franchise's division. `franchiseIds` is then MFL's whole-league feed
   * order, which is what the seeding is taken from.
   */
  seeding?: { divisionLeaders: number; runnersUp: number; wildCards: number };
  divisionOf?: Record<string, string>;
  /** Show this many rows, with the rest behind a "show all" button. */
  collapseAfter?: number;
}

/** How a league awards Victory Points — MFL's `victoryPoints*` settings. */
export interface LiveVictoryPointRules {
  win: number;
  loss: number;
  tie: number;
  /**
   * Weekly scoring buckets, best first: "3 2 1" splits the week's scores
   * into thirds worth 3, 2 and 1. Empty when the league has none.
   */
  buckets: number[];
}

export interface LiveStandingsSectionGroup {
  id: string;
  title: string;
  sections: LiveStandingsSection[];
}

/** One franchise's all-play record. */
export interface LiveAllPlayRecord {
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
}

/**
 * The all-play record every `all-play` section starts from.
 *
 * `records` holds the completed weeks only. `weekCounted` says the board's own
 * week is ALREADY inside them (MFL folded it in before the next kickoff), so
 * Live and Projected must not add it a second time. `weekInCompetition` is
 * false once the board's week is past the competition's last week.
 */
export interface LiveAllPlayBase {
  records: Record<string, LiveAllPlayRecord>;
  weekCounted: boolean;
  weekInCompetition: boolean;
}

export interface LiveStandingsSections {
  groups: LiveStandingsSectionGroup[];
  /** Null when the all-play read failed; the all-play tables then say so. */
  allPlay: LiveAllPlayBase | null;
  /** The league's Victory Point rules, for `mad` sections. */
  victoryPoints?: LiveVictoryPointRules;
}

/**
 * One franchise on the week's top-scorers strip.
 *
 * STARTERS only, by construction — it is built from the same `players` array
 * the matchup cards sum, and the bench travels in its own map precisely so
 * nothing can fold it in by accident.
 */
export interface LiveLeaderTeam {
  franchiseId: string;
  name: string;
  nameShort: string;
  initials: string;
  icon: string;
  iconAlt: string;
  rung: IdentityRung;
  live: number;
  /** Starters whose NFL game has not kicked off — "still has 4 to play". */
  yetToPlay: number;
}

/** One franchise starting a player on the top-scorers strip. */
export interface LiveLeaderOwner {
  franchiseId: string;
  /** Short form — the strip lists every owner on one line. */
  franchiseName: string;
}

/**
 * One individual performance on the week's top-scorers strip.
 *
 * Carries no player NAME: identity for every row on the board already travels
 * once, in `LiveBoard.playerMeta`, keyed by this `playerId`. A second copy
 * here is a second thing to keep in step, and the one that drifts is the one
 * nobody is looking at.
 *
 * ONE row per player, carrying EVERY franchise that started him. In the AFL a
 * player is routinely rostered — and started — in both conferences, and both
 * sides of one matchup can start him. Listing him once per owner filled the
 * strip with the same name twice; listing him once with one owner would drop
 * the credit from every other roster. So the row is the player and `owners`
 * is the full list — never empty, never truncated.
 */
export interface LiveLeaderPlayer {
  playerId: string;
  /** Every franchise starting him, ordered by franchise id. */
  owners: LiveLeaderOwner[];
  points: number;
  /** 0 when his game is over. Drives the "final" vs "still playing" mark. */
  secondsRemaining: number;
}

/** The week's top scorers in one league — teams and individuals. */
export interface LiveLeaders {
  teams: LiveLeaderTeam[];
  players: LiveLeaderPlayer[];
}

/** One assembly of a whole board. A poll replaces this wholesale. */
export interface LiveBoard {
  /**
   * False when the ASSEMBLER failed. An individual league's failure rides on
   * its own `status` — one dead feed is not an outage, and an island must be
   * able to keep its last good payload when this is false rather than wiping
   * a live screen.
   */
  ok: boolean;
  /** Which question this board answers. Drives nothing but the empty states. */
  scope: 'league' | 'cross-league';
  week: number;
  /** SEASON year. Everything here is results-shaped. */
  year: number;
  fetchedAt: string;
  panels: LivePanel[];
  /**
   * The NFL slate for the week — the rail across the top.
   *
   * ESPN's scoreboard is a WEEK, not a day: Thursday through Monday arrive
   * together, so anything deciding "is football happening" from this must read
   * the CLOCK rather than count states ("some game is `pre`" is true from
   * Thursday lunchtime to Monday night, and `[].every()` is true for an empty
   * slate, which is "nothing loaded" rather than "all final").
   */
  games: NflGame[];
  /**
   * Scoring and big plays, already attributed to a franchise in a league.
   *
   * DERIVED every poll, never accumulated — the whole slate's plays arrive
   * each time, so recomputing is idempotent and there is no seen-set to drift.
   *
   * A play can legitimately appear MORE than once: the same NFL player is
   * routinely started in several of an owner's leagues, and in the AFL — whose
   * rosters duplicate players — by both sides of one matchup. Each row names
   * its league and franchise, which is what keeps that honest; collapsing them
   * silently drops the credit from every league but one.
   */
  moments: LiveMoment[];
  /**
   * Teams with the ball inside the 20, right now.
   *
   * Possession-gated: `isRedZone` belongs to the team WITH THE BALL, not to
   * the game, or a receiver gets flagged while his team is on defense.
   * Derived fresh each poll rather than latched, so a drive that ends in a
   * score, a turnover or a punt simply stops producing an alert.
   */
  redZone: RedZoneAlert[];
  /**
   * Player identity for every row on the board, keyed by MFL player id.
   *
   * Resolved for starters AND bench in one pass: the bench renders the same
   * row component, so a bench id missing from here does not degrade
   * gracefully — it prints "Unknown Player" with no headshot and no team code,
   * which is the whole row.
   *
   * `projected` here is NOT read. A projection belongs to a player IN A
   * LEAGUE — the same back is worth different points under two rule sets — so
   * a map shared across leagues cannot hold one. That is what pinned every
   * win-probability bar on the first cross-league board to 100%.
   */
  playerMeta: Record<string, PlayerMeta>;
}
