/**
 * TheLeague's season brackets, seeded TheLeague's way: division winners 1-4,
 * wild cards 5-7 (MFL's standings order, never re-sorted), the 8v9 play-in
 * and the Toilet Bowl. Shared by the Playoffs page
 * (src/pages/theleague/playoffs.astro) and the homepage playoff cards so both
 * read one seeding. Moved whole out of the route (Dec 2026).
 *
 * Returns null when the season's standings are missing — the route turns
 * that into its redirect.
 */
import { getLeagueStandings } from './standings';
import { seedSortOptions } from './standings-seed-options';
import { buildSeedMaps, formatRecord, type SeededTeam } from './playoffs';
import {
  bracketWeeks,
  buildBracketViews,
  loadSeasonBrackets,
  weeklyScoresFor,
  type BracketMode,
  type TeamResolver,
} from './playoff-bracket-views';
import { chooseTeamName, resolveConfigForYear } from './team-names';
import { applyHistoricalDivisions } from './historical-divisions';
import { getLeagueConfig } from './league-config';

const leagueConfigRaw = getLeagueConfig('theleague');
import { getLeagueBySlug } from '../config/leagues';
import { loadLeagueData } from './league-data';

export async function loadTheLeagueSeasonBrackets(year: number, bracketMode: BracketMode = 'projected') {
  const THELEAGUE = getLeagueBySlug('theleague')!;
  const feedPath = (y: number, file: string) => `${THELEAGUE.dataPath}/mfl-feeds/${y}/${file}`;
  const [standingsFile, bracketFeed, weeklyResultsFeed, seasonLeagueFeed] = await Promise.all([
    loadLeagueData<any>(feedPath(year, 'standings.json')),
    loadLeagueData<any>(feedPath(year, 'playoff-brackets.json')),
    loadLeagueData<any>(feedPath(year, 'weekly-results.json')),
    loadLeagueData<any>(feedPath(year, 'league.json')),
  ]);

  const selectedFeed = (standingsFile ?? undefined) as
    | { version: string; leagueStandings?: { franchise: any[] }; error?: any }
    | undefined;

  if (!selectedFeed || !selectedFeed.leagueStandings || selectedFeed.error) {
    return null;
  }

  const franchises = selectedFeed.leagueStandings.franchise;

  // Era-correct team identities for the selected year, re-aligned to that
  // season's own divisions — seeds 1-4 go to division winners, so an archived
  // year grouped by today's map assigns the wrong seeds entirely.
  const leagueConfig = applyHistoricalDivisions(resolveConfigForYear(leagueConfigRaw, year), seasonLeagueFeed);

  // MFL's row order is the league's official standings order; only the current
  // season's cross-division ties take the constitution's Wild Card chain
  // (utils/standings-seed-options.ts). Never re-sort within a division.
  const leagueStandings = getLeagueStandings(franchises, leagueConfig, seedSortOptions('theleague', year));

  const assetMap = new Map(
    (leagueConfig?.teams ?? []).map(team => [
      team.franchiseId,
      {
        icon: team.icon,
        banner: team.banner,
        aliases: team.aliases || [],
        name: team.name,
        nameMedium: team.nameMedium,
        nameShort: team.nameShort,
        abbrev: team.abbrev,
      },
    ])
  );

  const seedMaps = buildSeedMaps(leagueStandings, assetMap);

  const { brackets: sortedBrackets } = loadSeasonBrackets(bracketFeed);

  const winnersSet = new Set(['1', '2', '3']);
  const toiletSet = new Set(['5', '6', '7']);

  const weeksNeeded = bracketWeeks(sortedBrackets);
  const weeklyScores = weeklyScoresFor(weeklyResultsFeed, weeksNeeded);

  const getSeedMapForBracket = (bracketId: string) => {
    if (bracketId === '3') return seedMaps.playInSeeds;
    if (toiletSet.has(bracketId)) return seedMaps.toiletSeeds;
    return seedMaps.championshipSeeds;
  };

  // TheLeague's seeding: a resolved franchise is looked up in the standings; a
  // bare seed comes from the bracket's own seed map (championship, play-in or
  // Toilet Bowl); a winner/loser ref follows the game already walked.
  const resolveTeam: TeamResolver = (ref, bracketId, resolvedGames): SeededTeam | undefined => {
    if (ref?.franchise_id) {
      const franchiseId = String(ref.franchise_id).padStart(4, '0');
      const team = leagueStandings.find(t => t.id === franchiseId);
      if (team) {
        const assets = assetMap.get(franchiseId);
        return {
          ...team,
          bracketSeed: ref.seed || 0,
          originalSeed: team.seed || 0,
          record: formatRecord(team.h2hwlt),
          icon: assets?.icon || '',
          banner: assets?.banner || '',
          displayName: chooseTeamName({
            fullName: assets?.name || team.teamName,
            nameMedium: assets?.nameMedium,
            nameShort: assets?.nameShort,
            abbrev: assets?.abbrev,
            mflTeamName: team.teamName,
            aliases: assets?.aliases,
          }),
        } as SeededTeam;
      }
    }

    const sourceBracket = ref?.bracket ? String(ref.bracket) : bracketId;
    const seedMap = getSeedMapForBracket(sourceBracket);
    if (ref?.seed && seedMap.has(ref.seed)) return seedMap.get(ref.seed);
    if (ref?.seed && seedMaps.playInSeeds.has(ref.seed)) return seedMaps.playInSeeds.get(ref.seed);
    // The 5th-place bracket numbers its play-in teams within the bracket (seeds
    // 4 and 5 of its five teams are league seeds 8 and 9), so until MFL fills
    // the franchise in, map the bracket seed onto the league seed.
    if (sourceBracket === '3' && ref?.seed && seedMaps.playInSeeds.size > 0) {
      const meta = sortedBrackets.find(b => b.id === '3');
      const offset = Math.max(...seedMaps.playInSeeds.keys()) - Number(meta?.teamsInvolved ?? 0);
      const team = offset > 0 ? seedMaps.playInSeeds.get(Number(ref.seed) + offset) : undefined;
      if (team) return team;
    }

    if (ref?.winner_of_game || ref?.loser_of_game) {
      const result = resolvedGames.get(`${sourceBracket}-${ref.winner_of_game || ref.loser_of_game}`);
      return ref.winner_of_game ? result?.winner : result?.loser;
    }
    return undefined;
  };

  const bracketViews = buildBracketViews({ brackets: sortedBrackets, mode: bracketMode, resolveTeam, weeklyScores });

  return { franchises, leagueConfig, seedMaps, weeksNeeded, weeklyResultsFeed, bracketViews, winnersSet, toiletSet };
}
