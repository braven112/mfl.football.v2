/**
 * SSR data assembly for TheLeague's Front Office League Planner
 * (components/shared/front-office-hub/TheLeaguePlannerPanel.astro).
 *
 * DELIBERATE DUPLICATION, not extraction — see front-office-pages.ts's header
 * and docs/plans (Front Office Phase 2). This module re-derives the same
 * "League Planner" slice that `src/pages/theleague/rosters.astro`'s
 * `?view=planner` tab computes (roughly its lines 632–1390), but narrowed to
 * exactly what the planner needs:
 *
 * - ONE season (the current league year) — rosters.astro carries ~20 seasons
 *   for its season picker; Front Office has none.
 * - No roster-table / analytics fields (weekly scores, odds, injuries, trend
 *   weeks, snap counts, college logos for the table) — those are irrelevant
 *   here and were the bulk of rosters.astro's per-player payload.
 * - Per-team cap metrics are PRECOMPUTED server-side for all 16 teams, as
 *   ready-to-render display strings, not raw numbers recomputed client-side.
 *   Front Office has no cut/declare/extend actions — it's read-only planning
 *   — so unlike rosters.astro there is no live client-side cap math at all;
 *   switching teams just swaps in a different team's already-computed
 *   strings. This is the single biggest simplification versus rosters.astro.
 *
 * Where rosters.astro's own logic is already extracted into a shared module
 * (scripts/lib/roster-season-payload.mjs — the per-player salary/contract
 * resolution that actually matters for cap correctness), THIS FILE IMPORTS
 * IT rather than re-deriving it, so a same-day roster move or contract edit
 * resolves identically on both pages. Only small, already-duplicated-by-the-
 * page pure helpers (getCollegeAssets, the salary-averages row shape) are
 * copied — the same helpers rosters.astro itself has never extracted.
 */
import { getActiveTeams, getCurrentIconPath, getCurrentBannerPath } from './league-assets';
import leagueAssets from '../data/theleague.assets.json';
import collegeLogos from '../data/college-logos.json';
import espnCollegeIds from '../../data/theleague/espn-college-ids.json';
import { getPlayerMap, preloadPlayerIdentity } from './player-map';
import { leagueFeedPath, loadLeagueData } from './league-data';
import { getPlayerHeadshot, divisionOrder } from '../constants/roster-constants';
import { getCachedRosters } from './mfl-roster-cache';
import { getCachedRecentTransactions, mergeTransactionRows } from './mfl-transactions-cache';
import { getLeagueBySlug } from '../config/leagues';
import { getCurrentLeagueYear, getCurrentSeasonYear } from './league-year';
import { analyzeFreeAgentNeeds, type PositionNeed } from './free-agent-needs';
import { getPlannerPhase, type PlannerPhaseInfo } from './planner-phase';
import {
  calculateDraftOrder,
  buildActualDraftPicks,
  convertActualPicksToPredictions,
  formatTradeChain,
} from './draft-utils';
import { extractToiletBowlWinners, extractLeagueChampion } from './toilet-bowl-utils';
import { convertAssetsToPredictions, isValidAssetsData, extractAssetsFromTransactions } from './assets-utils';
import { calculateAverageAge } from './age-utils';
import {
  buildRosterAnalytics,
  buildCapAnalytics,
  groupByNflTeam,
  groupByCollege,
  type AnalyticsPlayer,
  type RosterAnalytics,
  type CapAnalytics,
  type RosterGroup,
} from './roster-analytics';
import { currencyFormatter, formatCapSpaceDisplay } from './formatters';
import {
  SALARY_CAP,
  ROSTER_LIMIT,
  TARGET_ACTIVE_COUNT,
  RESERVE_FOR_ROOKIES,
  calculateCapCharges,
  aggregateDeadMoney,
  getFrozenSalaryAveragesYear,
} from './salary-calculations';
import {
  buildSeasonPayload as buildSeasonPayloadShared,
  indexPlayersFeed,
  indexRosterFeed,
  buildSeasonSalaryAdjustments,
  buildSeasonLeagueMeta,
} from '../../scripts/lib/roster-season-payload.mjs';

const THELEAGUE_ID = getLeagueBySlug('theleague')!.id;

// ---- small feed loaders: just the years the panel shows, no glob. League
// data, read through src/utils/league-data.ts (the store, in production). ----

const THELEAGUE_DATA_PATH = getLeagueBySlug('theleague')!.dataPath;

// Missing/malformed feed — caller treats as absent.
const loadFeedJson = (year: string | number, filename: string): Promise<any> =>
  loadLeagueData(leagueFeedPath(THELEAGUE_DATA_PATH, year, filename)).catch(() => null);

// Missing/malformed file — caller treats as absent.
const loadSrcDataJson = (filename: string): Promise<any> =>
  loadLeagueData(`src/data/${filename}`).catch(() => null);

const collegeLogosNormalized = Object.fromEntries(
  Object.entries(collegeLogos ?? {}).map(([name, data]) => [name.toLowerCase(), data]),
);

/** Verbatim copy of rosters.astro's inline helper (never extracted there either). */
const getCollegeAssets = (collegeName?: string | null) => {
  if (!collegeName) return null;
  return (collegeLogosNormalized as any)[collegeName.toLowerCase()] ?? null;
};

/** Verbatim copy of rosters.astro's salaryAveragesBySeason row shape (line ~1050). */
const buildSalaryAveragesEntry = (data: any) => {
  if (!data?.positions) return null;
  return {
    extensionSalaries: {
      QB: data.positions.QB?.top5Average ?? 0,
      RB: data.positions.RB?.top5Average ?? 0,
      WR: data.positions.WR?.top5Average ?? 0,
      TE: data.positions.TE?.top5Average ?? 0,
      PK: data.positions.PK?.top5Average ?? 0,
      DEF: data.positions.Def?.top5Average ?? 0,
    },
    franchiseSalaries: {
      QB: data.positions.QB?.top3Average ?? 0,
      RB: data.positions.RB?.top3Average ?? 0,
      WR: data.positions.WR?.top3Average ?? 0,
      TE: data.positions.TE?.top3Average ?? 0,
      PK: data.positions.PK?.top3Average ?? 0,
      DEF: data.positions.Def?.top3Average ?? 0,
    },
    teamOptionSalaries: {
      QB: data.positions.QB?.top10Average ?? 0,
      RB: data.positions.RB?.top10Average ?? 0,
      WR: data.positions.WR?.top10Average ?? 0,
      TE: data.positions.TE?.top10Average ?? 0,
      PK: data.positions.PK?.top10Average ?? 0,
      DEF: data.positions.Def?.top10Average ?? 0,
    },
  };
};

export interface FrontOfficeTeamSummary {
  id: string;
  name: string;
  division: string;
  icon: string;
  banner: string;
}

/** Precomputed, ready-to-render metric strings for one team. No raw numbers ship. */
export interface FrontOfficeTeamMetrics {
  capSpaceDisplay: string;
  avgPerPlayerDisplay: string;
  playersSignedDisplay: string;
  cutHint: string | null;
  deadMoneyDisplay: string;
  averageAgeDisplay: string;
}

/** Trimmed player shape for the extension components — see rosters.astro:7963-7982. */
export interface FrontOfficeTagPlayer {
  id: string;
  name: string;
  position: string;
  salary: number;
  points: number;
  franchiseId: string;
  nflTeam: string;
  headshot: string;
  nflLogo: string;
  contractYears: number;
  /** MFL contract designation ('RC', 'TO', '' …) — rookie contracts cannot take a veteran extension. */
  contractInfo: string;
  /** Roster bucket, for the cap rules (IR and practice squad count differently). */
  status?: 'ACTIVE' | 'PRACTICE' | 'INJURED';
  gamesPlayed?: number;
  birthdate: number | null;
}

/**
 * One team's analytics bundle. Precomputed for EVERY team, like
 * `teamMetrics` — the hub's switcher swaps a hidden panel rather than
 * fetching, so all 16 have to be rendered up front. Charts are SVG and
 * cheap; the stacks are the heavy part and are already thresholded to
 * groups of 2+ by `groupByNflTeam` / `groupByCollege`.
 */
export interface FrontOfficeTeamAnalytics {
  analytics: RosterAnalytics;
  cap: CapAnalytics;
  playersByNflTeam: RosterGroup<AnalyticsPlayer>[];
  playersByCollege: RosterGroup<AnalyticsPlayer>[];
}

/**
 * Draft assets for one team, already shaped for <DraftAssetChips>.
 *
 * ON THE MISSING TRADE CHAIN: the chip type supports a multi-hop
 * `chain` ("from A via B"), but the hub's own source cannot supply one
 * today. `extractAssetsFromTransactions` walks trades chronologically into
 * an `ownershipMap` that is OVERWRITTEN on each hop, so by the time
 * `convertAssetsToPredictions` runs, only the original franchise and the
 * current one survive — `tradeHistory` is never populated on this path (the
 * only producer is `future-draft-picks-utils.ts`, which the hub does not
 * call, and even that records two entries). So a twice-traded pick reads
 * the same as a once-traded one here.
 *
 * `via` therefore carries everything the data knows, and `chain` is passed
 * through whenever a prediction does happen to carry `tradeHistory` rather
 * than being synthesized. Retaining the intermediate owners means keeping
 * the history in that shared util, which is a change with its own callers
 * and its own test — deliberately not smuggled into a layout change.
 */
export interface FrontOfficeDraftChipGroup {
  year: string;
  chips: Array<{ id: string; label: string; via: string | null; chain: string | null }>;
}

export interface FrontOfficePlannerData {
  teamsList: FrontOfficeTeamSummary[];
  leagueYear: number;
  plannerPhase: PlannerPhaseInfo;
  extensionSeason: string;
  salaryAveragesBySeason: Record<string, ReturnType<typeof buildSalaryAveragesEntry>>;
  allPlayers: FrontOfficeTagPlayer[];
  freeAgentNeedsByTeam: Record<string, PositionNeed[]>;
  teamMetrics: Record<string, FrontOfficeTeamMetrics>;
  teamAnalytics: Record<string, FrontOfficeTeamAnalytics>;
  /** Footnote under the metric strip. Built here because it quotes the same
   *  cap constants the metrics above it were computed from. */
  metricsNote: string;
  /** The SELECTED team's roster, for the cut card. Selected team only —
   *  `/api/cut-player` acts on the viewer's own roster, so there is nothing
   *  to pre-render for anyone else. */
  cutCandidates: FrontOfficeTagPlayer[];
  /** Existing dead money for the selected team, by year offset. */
  deadMoneyByYearForTeam: number[];
  /** Per-position averages in the nested shape the cap model reads. */
  nestedSalaryAverages: unknown;
  /** The league's cap for the year, from the feed rather than the constant. */
  capLimit: number;
  /** Per-team, already grouped by year, for the chip row. */
  draftChipsByTeam: Record<string, FrontOfficeDraftChipGroup[]>;
  draftNextYear: number;
  draftPredictions: any[];
  actualDraftPicks: any[];
  assetsPredictions: any[];
  assetTeamIds: string[];
  assets2027Predictions: any[];
  asset2027TeamIds: string[];
}

export async function buildFrontOfficePlannerData(selectedTeamId: string): Promise<FrontOfficePlannerData> {
  const leagueYear = getCurrentLeagueYear();
  const leagueYearStr = String(leagueYear);

  const activeTeams = getActiveTeams(leagueAssets as any);
  const teamsList: FrontOfficeTeamSummary[] = activeTeams
    .map((team: any) => ({
      id: team.id,
      name: team.name,
      division: team.division ?? '',
      icon: getCurrentIconPath(team) ?? '',
      banner: getCurrentBannerPath(team) ?? '',
    }))
    .sort((a, b) => {
      const divIndexA = (divisionOrder as readonly string[]).indexOf(a.division);
      const divIndexB = (divisionOrder as readonly string[]).indexOf(b.division);
      if (divIndexA !== divIndexB) return divIndexA - divIndexB;
      return a.name.localeCompare(b.name);
    });

  // ---- one-season SeasonPayloadContext (see roster-season-payload.mjs's
  // SeasonPayloadContext typedef) — real values for what affects salary/cap
  // math, neutral/empty for everything display-only (odds, injuries, weekly
  // scores, trend weeks). Same "neutral live-only inputs" pattern the
  // historical-season prebuild script already uses for every OTHER season. ----
  const [playersData, rostersData, leagueData, salaryAdjustmentsData, projectedScoresData, rawSalaryData] =
    await Promise.all([
      loadFeedJson(leagueYearStr, 'players.json'),
      loadFeedJson(leagueYearStr, 'rosters.json'),
      loadFeedJson(leagueYearStr, 'league.json'),
      loadFeedJson(leagueYearStr, 'salaryAdjustments.json'),
      loadFeedJson(leagueYearStr, 'projectedScores.json'),
      loadSrcDataJson(`mfl-player-salaries-${leagueYearStr}.json`),
      // getPlayerMap(leagueYear) below is sync; the middleware preloads the
      // current years, this covers a `?testDate=` that moved them.
      preloadPlayerIdentity([leagueYear]),
    ]);

  const playersFeedBySeason: Record<string, any> = {
    [leagueYearStr]: indexPlayersFeed(playersData) ?? {},
  };

  const cachedRosterPlayers = await getCachedRosters(leagueYearStr, THELEAGUE_ID);
  const liveRosterDataByPlayerId: Record<string, any> = {
    [leagueYearStr]: cachedRosterPlayers ?? indexRosterFeed(rostersData) ?? {},
  };

  const feedSalaryAdjustmentsBySeason: Record<string, any> = {
    [leagueYearStr]: buildSeasonSalaryAdjustments(salaryAdjustmentsData, getPlayerMap(leagueYear)) ?? [],
  };

  const leagueMetaBySeason: Record<string, any> = {
    [leagueYearStr]: buildSeasonLeagueMeta(leagueData) ?? null,
  };

  const seasonPayloadContext = {
    playersFeedBySeason,
    getIdentityMap: (year: number) => getPlayerMap(year),
    liveRosterDataByPlayerId,
    projectedScoresBySeason: { [leagueYearStr]: projectedScoresData },
    currentSeasonYearStr: leagueYearStr,
    currentLeagueYear: leagueYear,
    liveOddsData: {},
    isDemoMode: false,
    fantasyPointsAllowedBySeason: {},
    trendWeeks: [],
    playerScoresMap: new Map(),
    // Stated rather than omitted: the planner renders no scoring column at
    // all (same reason playerScoresMap is empty above), so Trend, Avg and
    // Total are all "-" here by choice. The builder reads this optionally, so
    // leaving it out would look identical and mean nothing.
    ytdPointsByPlayer: new Map<string, number>(),
    espnCollegeIds,
    // buildSeasonPayloadShared's JSDoc-inferred context type wants a
    // 2-arg (mflId, espnId) shape; the real getPlayerHeadshot also takes an
    // optional teamCode third arg. Adapt rather than widen the shared type.
    getPlayerHeadshot: (mflId?: string, espnId?: string | null) => getPlayerHeadshot(mflId, espnId ?? undefined),
    getCollegeAssets,
    mflInjuryData: {},
    recordsBySeason: {},
    leagueMetaBySeason,
    feedSalaryAdjustmentsBySeason,
  };

  // buildSeasonPayloadShared is plain JS (JSDoc only); its return type
  // doesn't carry the {metadata, teams, salaryAdjustments} shape into TS.
  const seasonData: any = buildSeasonPayloadShared(seasonPayloadContext, leagueYearStr, rawSalaryData, new Set());
  const capLimit = seasonData.metadata?.capLimit ?? SALARY_CAP;

  // ---- extension salary averages (Extensions section) ----
  const currentYearAverages = await loadSrcDataJson(`mfl-salary-averages-${leagueYearStr}.json`);
  const priorYearStr = String(leagueYear - 1);
  const priorYearAverages = await loadSrcDataJson(`mfl-salary-averages-${priorYearStr}.json`);
  const extensionSeason = String(
    getFrozenSalaryAveragesYear({ [`mfl-salary-averages-${leagueYearStr}.json`]: currentYearAverages }, (d) => d),
  );
  const salaryAveragesBySeason: Record<string, ReturnType<typeof buildSalaryAveragesEntry>> = {};
  const currentEntry = buildSalaryAveragesEntry(currentYearAverages);
  if (currentEntry) salaryAveragesBySeason[leagueYearStr] = currentEntry;
  const priorEntry = buildSalaryAveragesEntry(priorYearAverages);
  if (priorEntry) salaryAveragesBySeason[priorYearStr] = priorEntry;

  // ---- league-wide player list, trimmed, for FranchiseOptions /
  // VeteranExtensionCandidates (both filter this by franchiseId themselves —
  // see those components' own client scripts) ----
  // ---- points fallback ----
  //
  // `points` arrives from src/data/mfl-player-salaries-<year>.json, which a
  // cron refreshes. Between the February league rollover and the first
  // scored week of the new season every row in it reads 0 — and the file can
  // still be pre-scoring for a while after kickoff. That matters here and
  // nowhere else on this page: FranchiseOptions and VeteranExtensionCandidates
  // pick their candidates by position rank OR points, so a league-wide zero
  // makes both cards rank arbitrarily, and the cap-efficiency chart divides
  // by points and renders empty.
  //
  // rosters.astro has carried this exact fallback for as long as it has had
  // those cards (its ~line 1242). The hub is meant to replace that page's
  // planner tab, so it has to agree with it — a different candidate list on
  // each page is worse than a stale one on both.
  //
  // NOT a clock check: whether the file has scoring is the question, and the
  // file itself answers it. `data/<league>/mfl-feeds/<year>/playerScores-ytd.json`
  // is fresher than this and would be the better source, but switching to it
  // is a change both pages must make together or they diverge.
  const priorSalaryData = await loadSrcDataJson(`mfl-player-salaries-${priorYearStr}.json`);
  const priorPointsById = new Map<string, number>();
  for (const p of (priorSalaryData?.players ?? []) as any[]) {
    const pts = Number(p?.points) || 0;
    if (pts > 0) priorPointsById.set(String(p.id), pts);
  }

  // Applied to the SOURCE rows, before anything projects off them: the
  // extension cards read `allPlayers` but the cap-efficiency chart reads
  // seasonData.teams directly, and patching only one would have the two
  // disagreeing on the same page.
  const seasonRows: any[] = Object.values(seasonData.teams ?? {}).flatMap((team: any) => [
    ...(team.players ?? []),
    ...(team.practiceSquad ?? []),
    ...(team.injuredReserve ?? []),
  ]);
  // Only when the WHOLE league reads zero — one player with no points is a
  // real fact about that player, and overwriting it would be a lie.
  if (priorPointsById.size > 0 && seasonRows.every((p) => (Number(p?.points) || 0) === 0)) {
    for (const row of seasonRows) {
      const prior = priorPointsById.get(String(row.id));
      if (prior !== undefined) row.points = prior;
    }
  }

  const allPlayers: FrontOfficeTagPlayer[] = Object.values(seasonData.teams ?? {}).flatMap((team: any) =>
    [
      ...(team.players ?? []).map((p: any) => ({ ...p, __bucket: 'ACTIVE' })),
      ...(team.practiceSquad ?? []).map((p: any) => ({ ...p, __bucket: 'PRACTICE' })),
      ...(team.injuredReserve ?? []).map((p: any) => ({ ...p, __bucket: 'INJURED' })),
    ].map((player: any) => ({
      id: player.id,
      name: player.name,
      position: player.position,
      salary: player.salary,
      points: player.points || 0,
      franchiseId: player.franchiseId,
      nflTeam: player.nflTeam,
      headshot: player.headshot,
      nflLogo: player.nflLogo,
      contractYears: player.contractYears,
      contractInfo: player.contractInfo ?? '',
      gamesPlayed: player.gamesPlayed ?? undefined,
      birthdate: player.birthdate ?? null,
      status: player.__bucket,
    })),
  );


  // ---- per-team precomputed metrics (Front Office is read-only — no cap
  // math ships to the client at all, only these ready-made strings) ----
  const teamMetrics: Record<string, FrontOfficeTeamMetrics> = {};
  const teamAnalytics: Record<string, FrontOfficeTeamAnalytics> = {};
  for (const team of teamsList) {
    const teamData = seasonData.teams?.[team.id] ?? {
      players: [],
      practiceSquad: [],
      injuredReserve: [],
    };
    const rows = [
      ...(teamData.players ?? []).map((p: any) => ({ ...p, displayTag: 'active' })),
      ...(teamData.practiceSquad ?? []).map((p: any) => ({ ...p, displayTag: 'practice' })),
      ...(teamData.injuredReserve ?? []).map((p: any) => ({ ...p, displayTag: 'injured' })),
    ];
    const capCharges = calculateCapCharges(rows);
    const deadMoney = aggregateDeadMoney(seasonData.salaryAdjustments ?? [], team.id);
    const capChargesWithDead = capCharges.map((v, i) => v + (deadMoney[i] ?? 0));
    const nextYearCapCharge = capChargesWithDead[1] ?? 0;
    const playersNextYear = rows.filter((p) => (p.contractYears ?? 0) > 1).length;
    const remainingSlots = Math.max(TARGET_ACTIVE_COUNT - playersNextYear, 1);
    const playersToCut = Math.max(playersNextYear - TARGET_ACTIVE_COUNT, 0);
    const deadMoneyNextYear = deadMoney[1] ?? 0;
    const capSpaceNextYear = Math.max(capLimit - nextYearCapCharge - RESERVE_FOR_ROOKIES, 0);
    const avgPerPlayer = capSpaceNextYear / remainingSlots;
    const averageAge = calculateAverageAge(rows as any);

    teamMetrics[team.id] = {
      // Deliberately NOT clamped to 0 like the avgPerPlayer math below: a team
      // over the cap should read as a negative number ("-$36,255"), not as
      // "$0" — clamping here would make an over-cap team look identical to
      // one that's exactly at the wire.
      capSpaceDisplay: formatCapSpaceDisplay(capLimit - nextYearCapCharge),
      avgPerPlayerDisplay: `${currencyFormatter.format(avgPerPlayer)} × ${remainingSlots}`,
      playersSignedDisplay: String(playersNextYear),
      cutHint:
        playersToCut > 0
          ? `Must cut ${playersToCut} ${playersToCut === 1 ? 'player' : 'players'} by cutdown`
          : null,
      deadMoneyDisplay: currencyFormatter.format(deadMoneyNextYear),
      averageAgeDisplay: averageAge !== null ? `${averageAge} years` : 'N/A',
    };

    // ---- analytics for the same team, off the SAME `rows` ----
    //
    // The cap charts describe the CURRENT year (index 0), not the next-year
    // planning figures above them: "where is my money right now" is a
    // different question from "what will I have to spend", and mixing the
    // two in one panel is how a chart ends up quietly disagreeing with the
    // metric strip beside it.
    const analyticsRoster: AnalyticsPlayer[] = rows.map((p: any) => ({
      id: p.id,
      name: p.name,
      position: p.position ?? 'N/A',
      team: p.nflTeam ?? 'FA',
      espnId: p.espnId ?? undefined,
      status: p.status ?? 'ROSTER',
      college: p.college ?? null,
      birthdate: p.birthdate ?? null,
      height: p.height ?? null,
      weight: p.weight ?? null,
      jersey: p.number != null ? String(p.number) : null,
      draftYear: p.draftYear ?? null,
      draftRound: p.draftRound ?? null,
      draftPick: p.draftPick ?? null,
      draftTeam: p.draftTeam ?? null,
      headshot: p.headshot ?? undefined,
    }));

    teamAnalytics[team.id] = {
      analytics: buildRosterAnalytics(analyticsRoster),
      cap: buildCapAnalytics(rows, capLimit, deadMoney[0] ?? 0, ROSTER_LIMIT),
      playersByNflTeam: groupByNflTeam(analyticsRoster),
      playersByCollege: groupByCollege(analyticsRoster),
    };
  }

  // ---- planner phase (drives section order + whether both draft years show) ----
  const plannerPhase = getPlannerPhase();

  // ---- free agent needs, per team (rosters.astro:1365-1390) ----
  const faProjScores = projectedScoresData?.projectedScores?.playerScore || [];
  const faPlayerFeed = playersFeedBySeason[leagueYearStr] ?? {};
  const faRosterData = liveRosterDataByPlayerId[leagueYearStr] ?? {};
  const freeAgentNeedsByTeam: Record<string, PositionNeed[]> = {};
  const faPlayerIdentityMap = getPlayerMap(leagueYear);
  teamsList.forEach((team) => {
    const needs = analyzeFreeAgentNeeds(team.id, faProjScores, faPlayerFeed, faRosterData);
    for (const need of needs) {
      for (const fa of need.topFreeAgents) {
        const faIdentity = faPlayerIdentityMap.get(fa.id);
        const feedPlayer = faPlayerFeed[fa.id];
        fa.headshot =
          faIdentity?.headshot ??
          getPlayerHeadshot(fa.id, feedPlayer?.espn_id || (espnCollegeIds as any).players?.[fa.id]?.espnCollegeId);
        if (feedPlayer?.birthdate) fa.birthdate = Number(feedPlayer.birthdate);
      }
    }
    freeAgentNeedsByTeam[team.id] = needs;
  });

  // ---- draft predictions / assets (rosters.astro:1256-1363) — season year,
  // not league year: standings/brackets/draft results describe the season
  // that was PLAYED, not the roster-management clock. ----
  const draftSeasonYear = getCurrentSeasonYear();
  const draftNextYear = draftSeasonYear + 1;
  const standingsData = await loadFeedJson(draftSeasonYear, 'standings.json');
  const bracketData = await loadFeedJson(draftSeasonYear, 'playoff-brackets.json');
  const draftResultsData = await loadFeedJson(draftNextYear, 'draftResults.json');
  // In season that is the league year, whose committed feed is a once-a-day
  // snapshot (scripts/lib/held-sync-files.mjs): the last 3 days come live, so a
  // pick traded today shows up in the draft assets.
  const committedTransactionsData = await loadFeedJson(draftSeasonYear, 'transactions.json');
  const transactionsData = committedTransactionsData && draftSeasonYear === leagueYear
    ? { transactions: { transaction: mergeTransactionRows(
        [committedTransactionsData.transactions?.transaction ?? []].flat(),
        await getCachedRecentTransactions(String(draftSeasonYear), THELEAGUE_ID),
      ) } }
    : committedTransactionsData;

  let draftPredictions: any[] = [];
  let actualDraftPicks: any[] = [];
  let assetsPredictions: any[] = [];
  let assetTeamIds: string[] = [];
  let assets2027Predictions: any[] = [];
  let asset2027TeamIds: string[] = [];

  if (standingsData?.leagueStandings?.franchise) {
    const teamConfigMap = new Map(
      teamsList.map((team) => [team.id, { id: team.id, name: team.name, icon: team.icon, banner: team.banner }]),
    );

    const toiletBowlWinners = bracketData ? extractToiletBowlWinners(bracketData) : [];
    const leagueWinnerId = bracketData ? extractLeagueChampion(bracketData) : '';

    draftPredictions = calculateDraftOrder(
      standingsData.leagueStandings.franchise,
      teamConfigMap,
      leagueWinnerId,
      toiletBowlWinners,
    );

    if (draftResultsData) {
      actualDraftPicks = buildActualDraftPicks(draftResultsData, teamConfigMap);
    }

    if (actualDraftPicks.length > 0) {
      assetsPredictions = convertActualPicksToPredictions(actualDraftPicks, teamConfigMap);
    } else if (transactionsData) {
      const assetsData = extractAssetsFromTransactions(transactionsData, standingsData, draftNextYear, draftPredictions);
      if (isValidAssetsData(assetsData)) {
        assetsPredictions = convertAssetsToPredictions(assetsData, teamConfigMap);
      }
    }

    assetTeamIds = Array.from(new Set(assetsPredictions.map((p) => p.franchiseId))).filter(Boolean);
    if (selectedTeamId && !assetTeamIds.includes(selectedTeamId)) assetTeamIds.unshift(selectedTeamId);

    if (plannerPhase.showDualDraftCards && transactionsData) {
      const teamConfigMap2027 = new Map(
        teamsList.map((team) => [team.id, { id: team.id, name: team.name, icon: team.icon, banner: team.banner }]),
      );
      const assets2027Data = extractAssetsFromTransactions(
        transactionsData,
        standingsData,
        draftNextYear + 1,
        draftPredictions,
      );
      if (isValidAssetsData(assets2027Data)) {
        assets2027Predictions = convertAssetsToPredictions(assets2027Data, teamConfigMap2027);
      }
      asset2027TeamIds = Array.from(new Set(assets2027Predictions.map((p) => p.franchiseId))).filter(Boolean);
      if (selectedTeamId && !asset2027TeamIds.includes(selectedTeamId)) asset2027TeamIds.unshift(selectedTeamId);
    }
  }

  // ---- draft assets, shaped for the chip row ----
  //
  // Source preference mirrors what the two ChartCards used to choose
  // between: real assets-after-trades when we have them, the raw predicted
  // order otherwise. Picking here rather than in the component keeps the
  // component a pure renderer.
  const chipSource = assetsPredictions.length > 0 ? assetsPredictions : draftPredictions;

  const toChips = (predictions: any[], teamId: string) =>
    predictions
      .filter((p) => p.franchiseId === teamId)
      .sort((a, b) => (a.overallPickNumber ?? 0) - (b.overallPickNumber ?? 0))
      .map((p) => {
        const pickInRound = p.pickInRound ?? p.pick ?? 0;
        // "1.03", the same format DraftPicksCard prints, so an owner reading
        // both pages sees one notation.
        const label = `${p.round}.${String(pickInRound).padStart(2, '0')}`;
        const chainTeams: string[] = (p.tradeHistory?.chain ?? []).map((c: any) => c.team).filter(Boolean);
        return {
          id: String(p.overallPickNumber ?? `${p.round}-${pickInRound}`),
          label,
          via: p.isTraded && p.originalTeamName ? `via ${p.originalTeamName}` : null,
          // Only a genuine multi-hop history earns the reveal; a single hop
          // is already fully stated by `via`. See this module's
          // FrontOfficeDraftChipGroup comment for why this is usually null.
          chain: chainTeams.length > 1 ? formatTradeChain(chainTeams) : null,
        };
      });

  const draftChipsByTeam: Record<string, FrontOfficeDraftChipGroup[]> = {};
  for (const team of teamsList) {
    const groups: FrontOfficeDraftChipGroup[] = [
      { year: String(draftNextYear), chips: toChips(chipSource, team.id) },
    ];
    if (plannerPhase.showDualDraftCards && assets2027Predictions.length > 0) {
      groups.push({ year: String(draftNextYear + 1), chips: toChips(assets2027Predictions, team.id) });
    }
    draftChipsByTeam[team.id] = groups;
  }

  return {
    teamsList,
    leagueYear,
    plannerPhase,
    extensionSeason,
    salaryAveragesBySeason,
    allPlayers,
    freeAgentNeedsByTeam,
    teamMetrics,
    teamAnalytics,
    cutCandidates: allPlayers.filter((p) => p.franchiseId === selectedTeamId),
    deadMoneyByYearForTeam: aggregateDeadMoney(seasonData.salaryAdjustments ?? [], selectedTeamId),
    // The projection prices tags and extensions, which need MFL's nested
    // shape; the client config ships flattened per-season maps.
    nestedSalaryAverages: (() => {
      const flat = (salaryAveragesBySeason[extensionSeason] ?? {}) as any;
      const positions: Record<string, { top3Average: number; top5Average: number; top10Average: number }> = {};
      for (const pos of Object.keys(flat.extensionSalaries ?? {})) {
        positions[pos] = {
          top3Average: flat.franchiseSalaries?.[pos] ?? 0,
          top5Average: flat.extensionSalaries?.[pos] ?? 0,
          top10Average: flat.teamOptionSalaries?.[pos] ?? 0,
        };
      }
      return { positions };
    })(),
    capLimit,
    metricsNote:
      `*Based on filling to ${TARGET_ACTIVE_COUNT} active players. Reserves ` +
      `$${(RESERVE_FOR_ROOKIES / 1_000_000).toFixed(0)}M for practice squad rookies and free agents.`,
    draftChipsByTeam,
    draftNextYear,
    draftPredictions,
    actualDraftPicks,
    assetsPredictions,
    assetTeamIds,
    assets2027Predictions,
    asset2027TeamIds,
  };
}
