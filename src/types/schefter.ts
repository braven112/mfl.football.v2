// ── Schefter Report Types ──

import { HISTORIAN } from '../data/historian';

// ── Author System ──

/** A news feed author/contributor */
export interface SchefterAuthor {
  id: string;
  name: string;
  handle: string;
  /** Avatar filename — resolved to /assets/schefter/{avatar} or /assets/{avatar} */
  avatar: string;
  bio: string;
  /** True for external sources (ESPN, etc.) — posts link out instead of showing inline */
  external?: boolean;
}

/** Known authors — keyed by authorId */
export const SCHEFTER_AUTHORS: Record<string, SchefterAuthor> = {
  claude: {
    id: 'claude',
    name: 'Claude Schefter',
    handle: '@schefter',
    avatar: 'claude-schefter-avatar.webp',
    bio: 'League insider. Beat reporter. I\'m told I have the best sources in the building. Breaking trades, grading picks, and calling out overpays since 2026.',
  },
  'adam-schefter': {
    id: 'adam-schefter',
    name: 'Adam Schefter',
    handle: '@AdamSchefter',
    avatar: 'adam-schefter-avatar.webp',
    bio: 'ESPN Senior NFL Insider. Host of The Adam Schefter Podcast.',
    external: true,
  },
  'mel-kiper': {
    id: 'mel-kiper',
    name: 'Mel Kiper Jr.',
    handle: '@MelKiperESPN',
    avatar: 'mel-kiper-avatar.webp',
    bio: 'ESPN NFL Draft Analyst. Big board season is year-round.',
    external: true,
  },
  'field-yates': {
    id: 'field-yates',
    name: 'Field Yates',
    handle: '@FieldYates',
    avatar: 'field-yates-avatar.webp',
    bio: 'ESPN NFL Insider.',
    external: true,
  },
  'jeremy-fowler': {
    id: 'jeremy-fowler',
    name: 'Jeremy Fowler',
    handle: '@JFowlerESPN',
    avatar: 'jeremy-fowler-avatar.webp',
    bio: 'ESPN Senior NFL National Reporter.',
    external: true,
  },
  'dan-graziano': {
    id: 'dan-graziano',
    name: 'Dan Graziano',
    handle: '@DanGraziano',
    avatar: 'dan-graziano-avatar.webp',
    bio: 'ESPN Senior NFL National Reporter.',
    external: true,
  },
  'ben-solak': {
    id: 'ben-solak',
    name: 'Ben Solak',
    handle: '@BenSolak',
    avatar: 'ben-solak-avatar.webp',
    bio: 'ESPN NFL Analyst.',
    external: true,
  },
  'matt-miller': {
    id: 'matt-miller',
    name: 'Matt Miller',
    handle: '@MattMillerNFL',
    avatar: 'matt-miller-avatar.webp',
    bio: 'ESPN NFL Draft Analyst.',
    external: true,
  },
  'jordan-reid': {
    id: 'jordan-reid',
    name: 'Jordan Reid',
    handle: '@JReidNFL',
    avatar: 'jordan-reid-avatar.webp',
    bio: 'ESPN NFL Draft Analyst.',
    external: true,
  },
  'kalyn-kahler': {
    id: 'kalyn-kahler',
    name: 'Kalyn Kahler',
    handle: '@KalynKahler',
    avatar: 'kalyn-kahler-avatar.webp',
    bio: 'ESPN NFL Reporter.',
    external: true,
  },
  'lindsey-thiry': {
    id: 'lindsey-thiry',
    name: 'Lindsey Thiry',
    handle: '@LindseyThiry',
    avatar: 'lindsey-thiry-avatar.webp',
    bio: 'ESPN NFL Reporter.',
    external: true,
  },
  roger: {
    id: 'roger',
    name: 'Ask Roger',
    handle: '@askroger',
    avatar: 'commissioner-avatar.webp',
    bio: 'AI rules expert and deadline enforcer. He\'s read the constitution so you don\'t have to. His dates are probably right — check the calendar to be sure.',
  },
  'nfl-wire': {
    id: 'nfl-wire',
    name: 'NFL Wire',
    handle: '@NFLWire',
    avatar: 'nfl-wire-avatar.webp',
    bio: 'The latest from around the league. Free agency moves, transactions, and everything that moves the needle.',
    external: true,
  },
  'nfl-draft': {
    id: 'nfl-draft',
    name: 'NFL Draft',
    handle: '@NFLDraft',
    avatar: 'nfl-draft-avatar.webp',
    bio: 'Draft intel, big boards, scouting reports, and prospect news. The offseason\'s most important feed.',
    external: true,
  },
  'doc-rivers': {
    id: 'doc-rivers',
    name: 'Doc Rivers',
    handle: '@DocRivers',
    // `?v=2`: the cartoon avatar (#1735) replaced the file in place, so a
    // browser or the service worker holding the old cross kept showing it.
    // Same version the /features page links. A league can override it with
    // `reporterAvatars` in the registry.
    avatar: 'doc-rivers-avatar.webp?v=2',
    bio: 'League medical correspondent. If your guy tweaked something in practice, I already know about it. Fantasy-relevant injury intel, no sugarcoating.',
  },
  'vegas-vic': {
    id: 'vegas-vic',
    name: 'Vegas Vic',
    handle: '@VegasVic',
    // `?v=2` — see doc-rivers above.
    avatar: 'vegas-vic-avatar.webp?v=2',
    bio: 'Weekly lines, spreads, and over/unders for every NFL matchup. Not financial advice. Okay, maybe a little.',
  },
  // Buck's Notebook (scripts/buck-notebook.mjs): the Ask the History
  // historian's Tuesday history facts. Name and art come from historian.ts,
  // the one place the character is defined.
  'buck-archives': {
    id: 'buck-archives',
    name: HISTORIAN.name,
    handle: '@BuckArchives',
    avatar: HISTORIAN.avatar.replace(/^\/assets\//, ''),
    bio: 'League historian. Every season on record, every number checked. Posts a few facts about the coming week every Tuesday.',
  },
  'nfl-insider': {
    id: 'nfl-insider',
    name: 'NFL Insider',
    handle: '@NFLInsider',
    avatar: 'nfl-insider-avatar.webp',
    bio: 'Injury reports, betting lines, and the intel that moves lineups. If it affects your start/sit decision, it\'s here.',
    external: true,
  },
};

/** Resolve an authorId to its author config, defaulting to Claude */
export function getAuthor(authorId?: string): SchefterAuthor {
  return SCHEFTER_AUTHORS[authorId ?? 'claude'] ?? SCHEFTER_AUTHORS.claude;
}

/** Resolve avatar path for an author.
 * Internal authors (Claude, Roger) live in /assets/. ESPN contributors in /assets/schefter/. */
export function getAuthorAvatar(author: SchefterAuthor): string {
  if (author.external) return `/assets/schefter/${author.avatar}`;
  return `/assets/${author.avatar}`;
}

// ── Post Types ──

/** Post types — MVP ships 'transaction' only; others architected for Phase 2 */
export type SchefterPostType =
  | 'transaction'
  | 'article'
  | 'external'
  | 'milestone'
  | 'power-ranking'
  | 'matchup-preview'
  | 'board'
  | 'ask-roger'
  | 'injury'
  | 'odds'
  | 'groupme'
  /**
   * A nudge addressed to ONE franchise — lineup warnings, deadlines. Always
   * carries `franchiseIds: [thatTeam]`, often names no player at all, and is
   * how the For You feed surfaces things that used to live only in a push.
   * Written by scripts/lib/schefter-assistant-post.mjs.
   */
  | 'assistant';

/**
 * Transaction sub-types. UPPER_CASE values come straight from MFL's
 * transactions feed; lower_case values are site-generated lanes.
 */
export type TransactionSubType =
  // MFL transaction types
  | 'TRADE'
  | 'AUCTION_WON'
  | 'FREE_AGENT'
  | 'BBID_WAIVER'
  | 'TRADE_PENDING'
  /** A team's injured-reserve move (scripts/lib/schefter-wire-formats.mjs) */
  | 'IR'
  /** "Notable … roster moves today:" — several routine moves in one post */
  | 'ROSTER_MOVES'
  /** Thursday's list of the waiver run's claims + the FCFS adds after it (scripts/lib/schefter-waiver-wire.mjs) */
  | 'WAIVER_WIRE'
  // Site-generated lanes
  | 'milestone'
  | 'rumor_mill'
  | 'trade_speculation'
  | 'trade_pending_rumor'
  /** An extension, option or franchise tag that reached MFL (scripts/lib/schefter-contract-moves.mjs) */
  | 'CONTRACT'
  /** Franchise-tag window posts: the tag watch, a pending-tag rumor, "plans have changed" */
  | 'tag_rumor';

/** Badge metadata attached to franchise milestone posts
 *  (emitted by scripts/lib/franchise-milestone-posts.mjs) */
export interface SchefterMilestoneMeta {
  badgeId: string;
  badgeName: string;
  icon: string;
  /** Badge tier from scripts/badges.mjs */
  tier: 'career' | 'season' | 'game' | 'trade';
  awardKey: string;
  award: { year?: number; week?: number; value?: number; suffix?: string; label?: string };
}

/** Visual treatment and content depth. 'rumor' is the rumor-mill /
 *  speculation card treatment (see isRumorLikePost) — it appears in the
 *  committed feed JSON, so the union must carry it. */
export type PostTier = 'breaking' | 'standard' | 'minor' | 'rumor';

/** Feed category for filtering */
export type SchefterCategory = 'transactions' | 'articles';

/** A single auction grade entry (enriched by deterministic data + AI commentary) */
export interface AuctionGrade {
  /** Franchise ID */
  franchiseId: string;
  /** Letter grade: A+ through F */
  grade: string;
  /** Punchy 5-8 word summary */
  headline: string;
  /** 2-3 sentence HTML explanation */
  body: string;
  /** Deterministic fields (enriched post-generation) */
  teamName?: string;
  abbrev?: string;
  color?: string;
  auctionSpend?: number;
  auctionSpendDisplay?: string;
  playerCount?: number;
  holesBefore?: string[];
  holesRemaining?: string[];
  holesFilled?: string[];
  postCapSpace?: number;
  postCapSpaceDisplay?: string;
  /** `id`, `nflTeam` and `espnId` are absent on posts before Dec 2026. */
  pickups?: Array<{ id?: string; nflTeam?: string; espnId?: string | null; name: string; position: string; salary: string }>;
}

/** One MFL move folded into a roster-list post. */
export interface SchefterRosterListMove {
  sourceTimestamp: string;
  transactionSubType: 'FREE_AGENT' | 'IR';
  addedIds?: string[];
  droppedIds?: string[];
  placedIds?: string[];
  activatedIds?: string[];
  headline?: string;
  body?: string;
  storyVersion?: number;
}

/** A single Schefter feed post */
export interface SchefterPost {
  /** Unique ID: sf_{timestamp}_{hash} */
  id: string;
  /** ISO 8601 timestamp */
  timestamp: string;
  /** Post classification */
  type: SchefterPostType;
  /** Transaction sub-type (only when type === 'transaction') */
  transactionSubType?: TransactionSubType;
  /** Badge metadata (only when transactionSubType === 'milestone') */
  milestone?: SchefterMilestoneMeta;
  /** Feed category for filtering (defaults to 'transactions') */
  category?: SchefterCategory;
  /** Visual/content tier */
  tier: PostTier;
  /** Short headline (~60 chars, for card display and widget) */
  headline: string;
  /** Post body — excerpt for articles, full text for transactions */
  body: string;
  /** Schefter hot take / trade grade (breaking tier only) */
  analysis?: string;
  /** Full article content — array of HTML paragraph strings (articles only) */
  content?: string[];
  /** Intro paragraphs for grade-card articles (rendered before grades) */
  intro?: string[];
  /** Auction grade entries (grade-card articles only) */
  grades?: AuctionGrade[];
  /**
   * The Gauntlet articles: pointer to the derived schedule-strength JSON
   * (data/<league>/derived/schedule-strength-<year>-w<week>.json) that the
   * article page renders its rankings table / luck callout / trap weeks from.
   */
  scheduleStrength?: { year: number; week: number };
  /**
   * Matchup Preview articles: the Game of the Week rivalry panel and the
   * tale-of-the-tape cards, snapshotted when the column was written
   * (src/utils/matchup-preview-visuals.mjs).
   */
  matchupVisuals?: MatchupVisuals;
  /**
   * Combined-playoff Saturday preview (Archie's): the race, the contenders'
   * cards and the Skins box, snapshotted when the column was written
   * (scripts/article-editions/combined-playoff-preview.mjs).
   */
  playoffRace?: PlayoffRaceVisuals;
  /**
   * Championship preview: the two finalists' deep dive, snapshotted when the
   * column was written (src/utils/championship-preview.mjs).
   */
  championship?: ChampionshipPreview;
  /** Featured image path relative to /assets/schefter/ (articles only) */
  image?: string;
  /** Image alt text (articles only) */
  imageAlt?: string;
  /** Franchise IDs involved (for "my team" filtering) */
  franchiseIds: string[];
  /** Player IDs involved (for linking to player modals) */
  playerIds?: string[];
  /**
   * Player ids resolved from the post's PROSE by scripts/schefter-tag-players.mjs
   * (full-name matching). Kept apart from `playerIds`, whose first entry is
   * the hero the OG composite renders; read both via `postPlayerIds`.
   */
  namedPlayerIds?: string[];
  /**
   * MFL player id of the player this article most prominently features — the
   * "hero" the composite article hero casts (ESPN cutout over that player's
   * NFL team gradient). Chosen deterministically by the article generator from
   * the players named/graded in the body (top scorer, biggest waiver bid,
   * marquee projection). Optional: heroless posts fall back to the static
   * image / team logo. See docs/claude/insights/features/player-composites.md.
   */
  heroPlayerId?: string;
  /** Link to source page (transaction detail, article, etc.) */
  link?: string;
  /** Link CTA label */
  linkLabel?: string;
  /**
   * Phase 7 — Whisper back: continuity thread id. When present, this post is
   * part of a rumor thread and can be looked up via GET /api/schefter/thread.
   * First post in a thread has `threadId === id` (or a dedicated UUID).
   */
  threadId?: string;
  /** Author ID — defaults to 'claude' for backward compatibility */
  authorId?: string;
  /** MFL transaction timestamp (Unix epoch string, for dedup) */
  sourceTimestamp?: string;
  /**
   * Set when Schefter wrote this move's story (scripts/lib/schefter-move-story.mjs)
   * rather than a template. The Transactions page leads only with these.
   */
  storyVersion?: number;
  /** The move's players, stamped with the story — the Transactions page's join key. */
  addedIds?: string[];
  droppedIds?: string[];
  /**
   * The tweet-shaped formats (scripts/lib/schefter-wire-formats.mjs): a plain
   * one-liner, an IR move, or a roster list. Absent on everything else.
   * A 'roster-list' body is line-broken text; cards render it with pre-line.
   */
  format?: 'one-liner' | 'ir' | 'roster-list' | 'notebook';
  formatVersion?: number;
  /** IR posts: players moved to / activated from injured reserve. */
  placedIds?: string[];
  activatedIds?: string[];
  /**
   * Roster lists: each folded MFL move. A pickup or cut keeps its own
   * one-liner here, which the Transactions page leads that row with.
   */
  moves?: SchefterRosterListMove[];
  /** MFL pending-trade offer ID (rumor posts only) */
  offerId?: string;
  /** CONTRACT posts: the declaration type that reached MFL */
  contractMoveType?: 'veteran-extension' | 'rookie-extension' | 'team-option' | 'franchise-tag';
  /** tag_rumor posts: which of the three the post is */
  tagRumorKind?: 'watch' | 'leak' | 'changed';
  /** Stable trade dedup key — sorted franchise pair + sorted asset IDs.
   *  Lets a completed TRADE post supersede an earlier trade-pending rumor. */
  tradeSignature?: string | null;
  /** League slug for multi-league support */
  league: 'theleague' | 'afl';
}

/** The full feed file structure */
export interface SchefterFeed {
  /** ISO timestamp of last agent scan */
  lastScanTimestamp: string;
  /** MFL transaction timestamp watermark — only process newer transactions */
  lastProcessedMflTimestamp: string;
  /** ESPN article timestamp watermark — only process newer articles */
  lastEspnTimestamp?: string;
  /** NFL Wire news timestamp watermark — only process newer articles */
  lastNflWireTimestamp?: string;
  /** Injury snapshot — playerId → last known status, for change detection */
  lastInjurySnapshot?: Record<string, string>;
  /** Last NFL week we posted opening odds for */
  lastOddsWeek?: number;
  /** All posts, newest first */
  posts: SchefterPost[];
  /**
   * Ids taken down by scripts/schefter-retract-post.mjs. `mergeFeed` unions
   * this list across both sides of a push and filters `posts` by it, so a
   * concurrent cron holding a pre-retraction checkout cannot resurrect a
   * retracted post. Permanent: re-publishing an id means deleting its entry.
   */
  retractedIds?: string[];
}

/** Fixed reaction emoji set — ❤️ is the primary "like" action */
export const SCHEFTER_REACTIONS = ['❤️', '🔥', '💰', '💩', '🏆', '📉', '💯', '🤔', '😂', '📈', '💉'] as const;
export type SchefterReaction = (typeof SCHEFTER_REACTIONS)[number];

/**
 * Rumor-mill reaction subset — four semantic verdicts for rumor_mill posts.
 * These render via the anonymous reaction path: counts only, reactor identity
 * is stored under the one-way tipster hash so "Pigskins reacted 🔥" cannot
 * be surfaced to other owners (engagement plan Phase 5).
 */
export const SCHEFTER_RUMOR_REACTIONS = ['🔥', '💯', '🤔', '📉'] as const;
export type SchefterRumorReaction = (typeof SCHEFTER_RUMOR_REACTIONS)[number];

export function isValidRumorReaction(emoji: string): boolean {
  return (SCHEFTER_RUMOR_REACTIONS as readonly string[]).includes(emoji);
}

/** Emoji → array of franchiseIds who reacted */
export interface SchefterReactionMap {
  [emoji: string]: string[];
}

/** API response for reactions on a single post */
export interface SchefterReactionResponse {
  reactions: Record<string, number>;
  userReaction: string | null;
}

/** Parsed transaction data (intermediate, before post generation) */
export interface ParsedTransaction {
  type: TransactionSubType;
  franchiseId: string;
  franchiseId2?: string;
  timestamp: string;
  /** Players acquired by franchise1 (for TRADE: from franchise2) */
  playersAcquired: ParsedTransactionItem[];
  /** Players given up by franchise1 (for TRADE: to franchise2) */
  playersGivenUp: ParsedTransactionItem[];
  /** Draft picks acquired by franchise1 */
  picksAcquired: ParsedDraftPick[];
  /** Draft picks given up by franchise1 */
  picksGivenUp: ParsedDraftPick[];
  /** Salary involved (for auction/FA) */
  salary?: number;
  /** Raw MFL comments field */
  comments?: string;
  /** Was this a commissioner-executed transaction? */
  byCommish: boolean;
}

/** A player in a transaction */
export interface ParsedTransactionItem {
  playerId: string;
  playerName?: string;
  position?: string;
  nflTeam?: string;
  salary?: number;
}

/** A draft pick in a transaction */
export interface ParsedDraftPick {
  originalFranchiseId: string;
  year: number;
  round: number;
  /** Resolved display string: "Team's 2026 1st" */
  display?: string;
}

/** Raw MFL transaction from transactions.json */
export interface MFLRawTransaction {
  type: string;
  franchise: string;
  franchise2?: string;
  timestamp: string;
  transaction: string;
  franchise1_gave_up?: string;
  franchise2_gave_up?: string;
  comments?: string;
  by_commish?: string;
  dropped?: string;
  expires?: string;
}

/** One team's tale of the tape in a Matchup Preview (matchup-preview-visuals.mjs#sideSnapshot). */
export interface MatchupVisualsSide {
  franchiseId: string;
  wins: number;
  losses: number;
  ties: number;
  /** "W4" / "L2"; null before the team has played. */
  streak: string | null;
  /** Up to the last 10 results, oldest first. */
  form: Array<'W' | 'L' | 'T'>;
  /** One score per week played, oldest first. */
  weekly: number[];
  ppg: number | null;
  allPlay: { wins: number; losses: number; ties: number } | null;
  /** Actual wins minus all-play expected wins. */
  luck: number | null;
}

export interface MatchupVisualsGame {
  year: number;
  week: number;
  winnerId: string | null;
  score: number;
  opp: number;
}

/** The all-time series, from side A's perspective (matchup-preview-visuals.mjs#seriesSnapshot). */
export type MatchupVisualsSeries =
  | { disputed: true; games: number }
  | {
      disputed: false;
      games: number;
      aWins: number;
      bWins: number;
      ties: number;
      since: number;
      streak: { franchiseId: string; count: number } | null;
      playoffGames: number;
      playoffWins: number;
      playoffLosses: number;
      lastPlayoff?: MatchupVisualsGame;
      biggest?: MatchupVisualsGame;
      closest?: MatchupVisualsGame;
      /** Game of the Week only: every meeting, A's score first. */
      meetings?: Array<{
        year: number; week: number; score: number; opp: number; playoff: boolean;
        /** Championship preview only: the bracket a playoff meeting belonged to. */
        bracket?: string | null;
        /** Which round of that bracket, of how many. */
        round?: number;
        rounds?: number;
      }>;
    };

export interface MatchupVisuals {
  year: number;
  week: number;
  /** Index into `matchups`, or null when no pairing qualifies. */
  gameOfWeek: number | null;
  matchups: MatchupVisualsMatchup[];
  /** The closing broadcast guide, plain text, rendered after the cards (Nov 2026). */
  closing?: string[];
  /**
   * The chart-led preview (Nov 2026; matchup-preview-visuals.mjs#addPreviewExtras).
   * Absent on older posts, which keep their tale-of-the-tape layout.
   */
  race?: PlayoffRace | null;
  /** A league that seeds each conference on its own gets one board per conference instead. */
  raceGroups?: Array<{ label: string; race: PlayoffRace }>;
  /** Games left off the cards (a large league shows only the biggest). */
  moreGames?: number;
  /**
   * Every final-week scenario, exact (src/utils/playoff-scenarios.mjs), with
   * each team's record and each group's name. Only in the last regular week.
   */
  scenarios?: PlayoffScenarioSet | null;
  /** The playoff edition's masthead (AFL, Dec 2026). Absent on every regular-season preview. */
  playoffEdition?: {
    label: string;
    week: number;
    /** The season the playoffs belong to: stamped on the championship trophy. */
    year?: number;
    bracket: PlayoffBracketStrip | null;
    /** The NIT's prize and draft bonus, worded once (playoff-preview.mjs#nitDraftNote). */
    nitNote: string | null;
  };
}

export interface ChampionshipGame {
  week: number;
  franchiseId: string;
  score: number;
  opp: number;
  result: 'W' | 'L' | 'T';
}

export interface ChampionshipWeek {
  week: number;
  score: number;
  /** Rank among every score in the league that week. */
  rank: number;
  of: number;
  /** One per game: a doubleheader week has two. */
  results: Array<'W' | 'L' | 'T'>;
  opponents: string[];
  playoff: boolean;
}

export interface ChampionshipPlayer {
  playerId: string;
  name: string;
  position: string;
  nflTeam: string;
  espnId: string | null;
}

export interface ChampionshipReview {
  weeks: ChampionshipWeek[];
  average: number;
  /** `seasonRank`: where the score sits among every team's weeks this season. */
  high: ChampionshipWeek & { seasonRank: number };
  low: ChampionshipWeek;
  /** Weeks this team had the league's top score. */
  topWeeks: number;
  biggestWin: ChampionshipGame | null;
  closestWin: ChampionshipGame | null;
  worstLoss: ChampionshipGame | null;
  winStreak: { count: number; from: number; to: number } | null;
  losingStreak: { count: number; from: number; to: number } | null;
  /** Top starters by points scored in this team's lineup. */
  leaders: Array<ChampionshipPlayer & { starts: number; points: number }>;
  bestGame: (ChampionshipPlayer & { week: number; score: number }) | null;
}

export interface ChampionshipTeam extends MatchupVisualsSide {
  seed: number | null;
  resume: PlayoffResume | null;
  titleGames: Array<{ year: number; won: boolean; score: number; opp: number; opponent: string }>;
  ledger: Array<{ year: number; record: string; finish: 'live' | 'champion' | 'final' | 'playoffs' | 'missed' }>;
  vsPlayoffTeams: { wins: number; losses: number };
  review: ChampionshipReview | null;
}

/** The playoff opponent a finalist's route is told through (championship-preview.mjs#hurdle). */
export interface ChampionshipHurdle {
  franchiseId: string;
  /** `avenged`: they had beaten the finalist earlier this season. `survived`: the closest playoff win. */
  kind: 'avenged' | 'survived';
  /** Every game between them this season; `round` names a playoff one. */
  games: Array<{ week: number; score: number; opp: number; result: 'W' | 'L' | 'T'; round: string | null }>;
}

/** One finalist against the split opponent; `margin` is per game. */
export interface ChampionshipSplitSide {
  result: 'W' | 'L' | 'T';
  games: number;
  margin: number;
}

export interface ChampionshipPreview {
  year: number;
  week: number;
  a: ChampionshipTeam;
  b: ChampionshipTeam;
  series: MatchupVisualsSeries | null;
  opponents: {
    a: ChampionshipHurdle | null;
    b: ChampionshipHurdle | null;
    /** Beat one finalist, lost to the other; null when nobody did. */
    split: { franchiseId: string; a: ChampionshipSplitSide; b: ChampionshipSplitSide } | null;
  };
  /** The last back-to-back champion in league history. */
  lastRepeat: { years: number[]; name: string } | null;
  /** The write-ups that sit with each section, plain text. */
  stories?: { history: string[]; a: string[]; b: string[] };
}

export interface MatchupKeyNflGame {
  away: string;
  home: string;
  /** Epoch seconds; 0 when the schedule had none. */
  kickoff: number;
  projTotal: number;
  /** `id`/`espnId` (headshots) are absent on posts before Dec 2026. */
  players: Array<{ franchiseId: string; id?: string; espnId?: string | null; name: string; position: string; nflTeam: string; proj: number }>;
}

export interface MatchupLiveStart {
  /** Weekday of the last NFL game already final, in the league's clock ("Friday"). */
  through: string | null;
  a: MatchupLiveSide;
  b: MatchupLiveSide;
  /** The best finished starters across both lineups, highest first (up to four). */
  done: Array<{ franchiseId: string; id?: string; espnId?: string | null; name: string; position: string; nflTeam: string; score: number }>;
}

export interface MatchupLiveSide {
  score: number;
  /** Starters whose NFL game had not finished. */
  left: number;
  /** Points so far plus the projection of the starters still to play; null with no lineup. */
  projFinal: number | null;
}

export interface MatchupVisualsMatchup {
  /** Schefter's write-up for this game, plain text, one paragraph per entry (Nov 2026). */
  story?: string[];
  /**
   * The NFL game carrying the most projected points across both teams'
   * starters (Nov 2026), from the same schedule feed the Sunday Ticket board
   * reads. MFL team codes; `players` is the top four by projection.
   */
  keyGame?: MatchupKeyNflGame;
  /**
   * The week so far (Nov 2026): the score when the preview was written, after
   * the week's early NFL games (Thursday, Thanksgiving, a Wednesday opener).
   * Absent when neither side had a starter in a game that had kicked off.
   */
  live?: MatchupLiveStart;
  a: MatchupVisualsSide;
  b: MatchupVisualsSide;
  series: MatchupVisualsSeries | null;
  /** The last five meetings, A's score first, oldest first. */
  recent?: Array<{ year: number; week: number; score: number; opp: number }>;
  /** Each side's last five weeks ('S' = a split doubleheader week). */
  lastFive?: { a: LastFiveWeek[]; b: LastFiveWeek[] };
  stakes?: MatchupStakes | null;
  gauntlet?: { a: GauntletStrip | null; b: GauntletStrip | null };
  /** The playoff edition (AFL, Dec 2026; src/utils/playoff-preview.mjs). */
  playoff?: MatchupPlayoffInfo;
}

/** One playoff-week game: its tournament, round, seeds, stakes and (title path) playoff history. */
export interface MatchupPlayoffInfo {
  section: 'title' | 'pride' | 'nit';
  round: string;
  stakes: string;
  seedA: number | null;
  seedB: number | null;
  /** 'AL' | 'NL' | 'NIT': the bracket a seed was given in. */
  poolA: string | null;
  poolB: string | null;
  /** Title-path cards only: their playoff meetings (A's score first, oldest first). */
  meetings?: Array<{ year: number; week: number; score: number; opp: number }>;
  resumeA?: PlayoffResume | null;
  resumeB?: PlayoffResume | null;
  /** Buck Archives' one-line playoff note, code-written from the history. */
  buck?: string;
}

/** A team's playoff record under its current owner (src/utils/playoff-preview.mjs#playoffResume). */
export interface PlayoffResume {
  franchiseId: string;
  since: number | null;
  seasons: number;
  trips: number;
  lastTrip: number | null;
  wins: number;
  losses: number;
  /** Trips to the AFL title game. */
  finals: number;
  titles: number[];
}

/** The bracket the playoff masthead draws. A side not decided yet has a null franchise. */
export interface PlayoffBracketSide { franchiseId: string | null; seed: number | null; points: number | null; /** AFL Championship sides: the bracket ('al' | 'nl') each comes from. */ from?: string | null }
export interface PlayoffBracketGame { week: number; current: boolean; a: PlayoffBracketSide; b: PlayoffBracketSide; winner: string | null }
export interface PlayoffBracketStrip {
  conferences: Array<{ label: string; rounds: Array<{ week: number; games: PlayoffBracketGame[] }> }>;
  final: PlayoffBracketGame | null;
}

export interface LastFiveWeek { week: number; score: number; result: 'W' | 'L' | 'T' | 'S' }

export interface OddsPair { playoff: number; bye: number }

export interface MatchupStakesSide {
  franchiseId: string;
  now: OddsPair;
  win: OddsPair;
  loss: OddsPair;
  winChance: number | null;
}

export interface MatchupStakes {
  /** What the game is played for: the bye once playoff odds are settled either way. */
  kind: 'playoff' | 'bye';
  swing: number;
  a: MatchupStakesSide | null;
  b: MatchupStakesSide | null;
}

export interface GauntletStrip {
  /** The Gauntlet's run-in rank (1 = hardest schedule left). */
  rank: number | null;
  cells: Array<{ week: number; bye: boolean; opps: string[]; step: number }>;
}

/** The race board (matchup-preview-visuals.mjs#raceBoard). Odds are 0..1. */
export interface PlayoffRace {
  week: number;
  lastWeek: number;
  spots: number;
  hasByes: boolean;
  teams: Array<{
    franchiseId: string;
    wins: number;
    losses: number;
    ties: number;
    playoff: number;
    bye: number;
    /** This week's range: odds with a loss / with a win. Null for a team not playing. */
    low: number | null;
    high: number | null;
    /** The Gauntlet's run-in rank. */
    sked: number | null;
  }>;
  aboveCount?: number;
  /** Index in `teams` of the first team outside the playoff spots. */
  lineAt?: number;
  lockedIds: string[];
  outIds: string[];
  teamCount: number;
}

/** One team's fate in one set of final-week results: seed 0 = out; several seeds = points decide. */
export interface PlayoffScenarioResult {
  seeds: number[];
  /** Each term: [game index, winner id] pairs, all of which must happen. Empty term = no matter what. */
  terms: Array<Array<[number, string]>>;
}

export interface PlayoffScenarioSet {
  week: number;
  approx: boolean;
  /** Seeding group ('' for a league seeded as one) → its field, byes and play-in seeds. */
  groups: Record<string, { field: number; byes: number; playIn: number }>;
  games: Array<{ a: string; b: string; affects: string[] }>;
  teams: Array<{ franchiseId: string; group: string; results: PlayoffScenarioResult[] }>;
  /** Group id → display name (conference names); empty for a one-group league. */
  groupNames?: Record<string, string>;
  /** franchiseId → "W-L" or "W-L-T" before the final week. */
  records?: Record<string, string>;
}

/** One qualifier on the combined-playoff preview's race board. */
export interface PlayoffRaceRow {
  id: string;
  seed: number;
  tier: 'leader' | 'runnerUp' | 'wildCard';
  rank: number;
  move: number | null;
  total: number;
  weekPoints: Array<number | null>;
  projectedTotal: number;
  projectedRank: number;
  prize: number;
  /** Starters still to play in the week being previewed; null = unknown. */
  left: number | null;
}

/** One finished Skins week, as the preview's ledger shows it. */
export interface SkinsWeekSnapshot {
  week: number;
  bar: number;
  pot: number;
  winners: number;
  winnerId: string | null;
  payoutEach: number;
  carriedOut: number;
  high: { franchiseId: string; points: number } | null;
}

/** The combined-playoff preview's snapshot (post.playoffRace). */
export interface PlayoffRaceVisuals {
  /** 'playoffs' = the Saturday preview; 'wrap' = the Wednesday wrap-up of a finished week; 'final' = the race is over. */
  edition: 'playoffs' | 'wrap' | 'final';
  week: number;
  weeks: number[];
  prizes: number[];
  moneyLine: number;
  moneyLineProjected: number;
  rows: PlayoffRaceRow[];
  contenders: Array<{ franchiseId: string; story?: string[] }>;
  skins: {
    week: number;
    bar: number | null;
    pot: number | null;
    carriedIn: number;
    lastWeek: number;
    /** The wrap-up: the week's settled result (overNow = the teams that cleared the bar). */
    result?: boolean;
    /** The wrap-up: next week's bar and pot, null after the last Skins week. */
    next?: { week: number; bar: number; pot: number } | null;
    overNow: Array<{ franchiseId: string; score: number; projected: number }>;
    contenders: Array<{ franchiseId: string; score: number; projected: number }>;
    recent: SkinsWeekSnapshot[];
    story?: string[];
  } | null;
}
