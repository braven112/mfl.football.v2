/**
 * The AFL's season brackets, seeded the AFL's way: per conference (AL/NL,
 * 1-4 each), the AFL Championship from the conference winners, and the NIT for
 * everyone else by Power Rank. Shared by the Playoffs page
 * (src/pages/afl-fantasy/playoffs.astro) and the homepage playoff cards, so
 * both read one seeding. Moved whole out of the route (Dec 2026); a route-only
 * concern (redirects, cookies, tabs) stays in the route.
 *
 * Returns null when the season's standings or config are missing — the route
 * turns that into its redirect.
 */
import { getConferenceStandings } from './standings';

type StandingsConfig = Parameters<typeof getConferenceStandings>[1];
import { formatRecord, type SeededTeam } from './playoffs';
import {
  bracketWeeks,
  buildBracketViews,
  loadSeasonBrackets,
  weeklyScoresFor,
  type BracketMode,
  type TeamResolver,
} from './playoff-bracket-views';
import { chooseTeamName, resolveConfigForYear, type TeamConfig } from './team-names';
import { extractSeasonStructure, applySeasonStructure } from './afl-structure';
import { getLeagueConfig } from './league-config';

const aflConfig = getLeagueConfig('afl-fantasy') as any;
import { getLeagueBySlug } from '../config/leagues';
import { loadLeagueData } from './league-data';
import { buildBracketKindResolver } from './afl-bracket-kind.mjs';

export async function loadAflSeasonBrackets(year: number, bracketMode: BracketMode = 'projected') {
  const AFL_LEAGUE = getLeagueBySlug('afl-fantasy')!;
  const feedPath = (file: string) => `${AFL_LEAGUE.dataPath}/mfl-feeds/${year}/${file}`;
  const [standingsFile, bracketFeed, seasonLeagueFeed, weeklyResultsFeed, reconstructedBracketsFile] = await Promise.all([
    loadLeagueData(feedPath( 'standings.json')),
    loadLeagueData<any>(feedPath( 'playoff-brackets.json')),
    // Per-season division/conference structure — see applySeasonStructure below.
    loadLeagueData(feedPath( 'league.json')),
    loadLeagueData(feedPath( 'weekly-results.json')),
    loadLeagueData<any>(`${AFL_LEAGUE.dataPath}/derived/reconstructed-playoff-brackets.json`),
  ]);

  const selectedFeed = (standingsFile ?? undefined) as
    | { version: string; leagueStandings?: { franchise: any[] }; error?: any }
    | undefined;

  if (!selectedFeed || !selectedFeed.leagueStandings || selectedFeed.error) {
    return null;
  }

  const franchises = selectedFeed.leagueStandings.franchise;

  // Resolve team identities for the selected year (era-correct names/icons for historical seasons)
  // Type cast is needed because JSON imports don't preserve strict type info, but the runtime config always has teams[]
  const yearResolvedConfig = resolveConfigForYear(
    aflConfig as unknown as StandingsConfig & { teams: TeamConfig[] },
    year
  );

  if (!yearResolvedConfig?.teams || yearResolvedConfig.teams.length === 0) {
    return null;
  }

  // Overlay the SELECTED season's division/conference structure from its league
  // feed, exactly as /afl-fantasy/standings does. resolveConfigForYear handles
  // identity but NOT division membership, and the AFL re-parented its divisions:
  // 2003-2012 ran SIX divisions, three per conference (North/Central/South in the
  // American, East/West/Pacific in the National) against today's four. Without
  // this, seeding an archived season groups it by today's map — 12 conference
  // seasons between 2003 and 2016 seeded differently than the standings page for
  // the same year, which is a self-contradiction, not just a cosmetic drift.
  const seasonStructure = extractSeasonStructure(seasonLeagueFeed);
  const seasonConfig = applySeasonStructure(yearResolvedConfig, seasonStructure);

  // Get conference standings for both conferences. MFL's feed order is the
  // AFL's official final order — preserve it instead of re-sorting locally.
  const conferenceAStandings = getConferenceStandings(franchises, seasonConfig, '00', { preserveFeedOrder: true });
  const conferenceBStandings = getConferenceStandings(franchises, seasonConfig, '01', { preserveFeedOrder: true });
  const assetMap = new Map(
    (yearResolvedConfig?.teams ?? []).map(team => [
      team.franchiseId,
      {
        icon: team.icon,
        banner: team.banner,
        aliases: team.aliases || [],
        name: team.name,
      },
    ])
  );

  // Create conference-specific seed maps for AFL structure
  // AL Conference (Bracket 2): Seeds 1-4 based on conferenceSeed
  const alConferenceTeams = [...conferenceAStandings.divisionWinners, ...conferenceAStandings.wildCards];
  const alSeeds = new Map(
    alConferenceTeams.map(team => [
      team.conferenceSeed,
      {
        ...team,
        seed: team.conferenceSeed,
        bracketSeed: team.conferenceSeed,
        originalSeed: team.conferenceSeed,
        record: formatRecord(team.h2hwlt),
        icon: assetMap.get(team.id)?.icon || '',
        banner: assetMap.get(team.id)?.banner || '',
        displayName: chooseTeamName([
          team.teamName,
          assetMap.get(team.id)?.name || '',
          ...(assetMap.get(team.id)?.aliases || []),
        ]),
      }
    ])
  );

  // NL Conference (Bracket 3): Seeds 1-4 based on conferenceSeed
  const nlConferenceTeams = [...conferenceBStandings.divisionWinners, ...conferenceBStandings.wildCards];
  const nlSeeds = new Map(
    nlConferenceTeams.map(team => [
      team.conferenceSeed,
      {
        ...team,
        seed: team.conferenceSeed,
        bracketSeed: team.conferenceSeed,
        originalSeed: team.conferenceSeed,
        record: formatRecord(team.h2hwlt),
        icon: assetMap.get(team.id)?.icon || '',
        banner: assetMap.get(team.id)?.banner || '',
        displayName: chooseTeamName([
          team.teamName,
          assetMap.get(team.id)?.name || '',
          ...(assetMap.get(team.id)?.aliases || []),
        ]),
      }
    ])
  );

  // NIT/Toilet Bowl (Brackets 6-9): Non-playoff teams
  const allConferenceTeams = [
    ...conferenceAStandings.allTeams,
    ...conferenceBStandings.allTeams,
  ];
  const playoffTeamIds = new Set([...alConferenceTeams.map(t => t.id), ...nlConferenceTeams.map(t => t.id)]);
  const nitTeams = allConferenceTeams
    .filter(team => !playoffTeamIds.has(team.id))
    .sort((a, b) => {
      // Sort by Power Rank (highest to lowest for NIT seeding)
      const aPower = parseFloat(a.pwr);
      const bPower = parseFloat(b.pwr);
      return bPower - aPower; // Descending order (highest power rank = seed 1)
    });

  const nitSeeds = new Map(
    nitTeams.map((team, idx) => [
      idx + 1,
      {
        ...team,
        seed: idx + 1,
        bracketSeed: idx + 1,
        originalSeed: idx + 1,
        record: formatRecord(team.h2hwlt),
        icon: assetMap.get(team.id)?.icon || '',
        banner: assetMap.get(team.id)?.banner || '',
        displayName: chooseTeamName([
          team.teamName,
          assetMap.get(team.id)?.name || '',
          ...(assetMap.get(team.id)?.aliases || []),
        ]),
      }
    ])
  );

  // For overall championship bracket (Bracket 1), use conference winners
  const championshipSeeds = new Map([
    ...Array.from(alSeeds.entries()).filter(([seed]) => seed <= 2),
    ...Array.from(nlSeeds.entries()).filter(([seed]) => seed <= 2).map(([seed, team]) => [seed + 2, team] as [number, typeof team]),
  ]);

  // Store all teams for auto-bracket selection
  const playoffTeamsWithSeeds = [...alConferenceTeams, ...nlConferenceTeams];
  const toiletBowlTeams = nitTeams;

  const bracketMetasFromFeed = bracketFeed?.playoffBrackets?.playoffBracket || [];
  // Brackets rebuilt from schedule.json for seasons MFL only ever gave seeds for
  // (2003-2023). Advisory, never a substitute for real MFL data — see
  // scripts/reconstruct-afl-playoff-brackets.mjs.
  const {
    bracketIds: bracketIdsToFetch,
    brackets: sortedBrackets,
    usedReconstructed: usedReconstructedBracket,
  } = loadSeasonBrackets(bracketFeed, (reconstructedBracketsFile as any)?.seasons?.[String(year)] ?? {});

  // Bracket ids do not mean the same thing across eras — see afl-bracket-kind.mjs.
  const bracketNameById = new Map<string, string>(
    (bracketMetasFromFeed as any[])
      .filter((b: any) => b?.id && b?.name)
      .map((b: any) => [String(b.id), String(b.name)])
  );
  const bracketKind = buildBracketKindResolver(bracketMetasFromFeed as any[], bracketMetasFromFeed as any[]);

  const weeksNeeded = bracketWeeks(sortedBrackets);
  const weeklyScores = weeklyScoresFor(
    weeklyResultsFeed,
    weeksNeeded
  );

  const getSeedMapForBracket = (bracketId: string) => {
    // Keyed off bracketKind rather than the id, because the id↔meaning mapping
    // changed twice (see the bracketKind comment). The AFL Championship and the
    // placement games share the championship seeds.
    const kind = bracketKind(bracketId);
    if (kind === 'al') return alSeeds;
    if (kind === 'nl') return nlSeeds;
    if (kind === 'nit') return nitSeeds;
    return championshipSeeds;
  };

  const resolveTeam: TeamResolver = (ref, bracketId, resolvedGames): SeededTeam | undefined => {
    // If franchise_id is present, MFL has resolved the team - use it directly
    if (ref?.franchise_id) {
      const franchiseId = String(ref.franchise_id);
      // Use the seed from the MFL bracket API if available
      let apiSeed = ref?.seed ? Number(ref.seed) : undefined;

      // If no seed but we have a reference to another bracket's game, look up the seed from there
      if (!apiSeed && (ref?.winner_of_game || ref?.loser_of_game) && ref?.bracket) {
        const sourceBracket = String(ref.bracket);
        const gameRef = ref.winner_of_game || ref.loser_of_game;
        const key = `${sourceBracket}-${gameRef}`;
        const result = resolvedGames.get(key);

        // Try to get from winner/loser first (for final games)
        let teamFromGame = ref.winner_of_game ? result?.winner : result?.loser;

        // If not found (game not final yet), check home/away teams
        if (!teamFromGame && result) {
          if (result.home?.id === franchiseId) {
            teamFromGame = result.home;
          } else if (result.away?.id === franchiseId) {
            teamFromGame = result.away;
          }
        }

        if (teamFromGame?.id === franchiseId) {
          apiSeed = teamFromGame.originalSeed;
        }
      }

      // Try to find in playoff teams first
      const playoffTeam = playoffTeamsWithSeeds.find(t => t.id === franchiseId);
      if (playoffTeam) {
        const seedToUse = apiSeed ?? playoffTeam.conferenceSeed;
        return {
          ...playoffTeam,
          seed: seedToUse,
          bracketSeed: seedToUse,
          originalSeed: seedToUse,
          record: formatRecord(playoffTeam.h2hwlt),
          icon: assetMap.get(franchiseId)?.icon || '',
          banner: assetMap.get(franchiseId)?.banner || '',
          displayName: chooseTeamName([
            playoffTeam.teamName,
            assetMap.get(franchiseId)?.name || '',
            ...(assetMap.get(franchiseId)?.aliases || []),
          ]),
        };
      }
      // Try NIT teams
      const nitTeam = toiletBowlTeams.find(t => t.id === franchiseId);
      if (nitTeam) {
        // For NIT brackets (6-9):
        // - Bracket 6: Use MFL API seed from bracket data
        // - Brackets 7-9: Use seed from resolvedGames lookup (from bracket 6)
        // - Fallback: Use nitSeeds from standings as backup
        let seedToUse = apiSeed;

        // Fall back to nitSeeds from standings if API/resolvedGames lookup failed
        if (!seedToUse) {
          for (const [seed, team] of nitSeeds.entries()) {
            if (team.id === franchiseId) {
              seedToUse = seed;
              break;
            }
          }
        }

        return {
          ...nitTeam,
          seed: seedToUse || 0,
          bracketSeed: seedToUse || 0,
          originalSeed: seedToUse || 0,
          record: formatRecord(nitTeam.h2hwlt),
          icon: assetMap.get(franchiseId)?.icon || '',
          banner: assetMap.get(franchiseId)?.banner || '',
          displayName: chooseTeamName([
            nitTeam.teamName,
            assetMap.get(franchiseId)?.name || '',
            ...(assetMap.get(franchiseId)?.aliases || []),
          ]),
        };
      }
    }

    const sourceBracket = ref?.bracket ? String(ref.bracket) : bracketId;
    const seedMap = getSeedMapForBracket(sourceBracket);

    // Try to resolve from the bracket-specific seed map
    if (ref?.seed && seedMap.has(ref.seed)) {
      return seedMap.get(ref.seed);
    }

    // Resolve winner/loser references from previous games
    if (ref?.winner_of_game || ref?.loser_of_game) {
      const key = `${sourceBracket}-${ref.winner_of_game || ref.loser_of_game}`;
      const result = resolvedGames.get(key);
      return ref.winner_of_game ? result?.winner : result?.loser;
    }

    return undefined;
  };

  const bracketViews = buildBracketViews({ brackets: sortedBrackets, mode: bracketMode, resolveTeam, weeklyScores });

  return {
    franchises,
    yearResolvedConfig,
    conferenceAStandings,
    conferenceBStandings,
    playoffTeamsWithSeeds,
    toiletBowlTeams,
    bracketIdsToFetch,
    usedReconstructedBracket,
    bracketNameById,
    bracketKind,
    weeksNeeded,
    weeklyResultsFeed,
    bracketViews,
  };
}
