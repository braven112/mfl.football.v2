/**
 * MFL API Integration for Matchup Previews
 * Handles starting lineups, player status, and matchup data
 */

import type { FantasyPlayer, StartingLineup, PlayerStatus, FantasyTeam } from '../types/matchup-previews';
import { mflFetch, describeMflFailure } from './mfl-fetch';
import { asArray } from './mfl-normalize';
import { LEAGUES, DEFAULT_LEAGUE_SLUG } from '../config/leagues';
import { getLeagueYearForMflId } from './league-year';

/**
 * MFL API configuration
 */
export interface MFLApiConfig {
  leagueId: string;
  year: string;
  host?: string;
  mflUserId?: string;
  mflApiKey?: string;
}

/**
 * One roster slot as MFL reports it: a player id plus the bucket he sits in.
 *
 * `status` is `ROSTER`, `INJURED_RESERVE` or `TAXI_SQUAD`. Only `ROSTER`
 * consumes one of the league's `rosterSize` slots — IR and taxi have their own
 * limits (`injuredReserve`, `taxiSquad` on the league export). Normalised, so
 * it is always present here even though the raw payload can omit it.
 */
export interface RosterEntry {
  id: string;
  status: string;
}

/**
 * Raw MFL roster response
 */
interface MFLRosterResponse {
  rosters: {
    franchise: Array<{
      id: string;
      player: Array<{
        id: string;
        // OPTIONAL, matching the real payload: MFL omits `status` for ordinary
        // roster players in some exports. Typing it required told every reader
        // it was guaranteed while getRosterEntries() defaulted it, which is
        // the kind of gap that gets "simplified" back out.
        status?: string;
        salary?: string;
        contractYear?: string;
      }>;
    }>;
  };
}

/**
 * Raw MFL player response
 */
interface MFLPlayerResponse {
  players: {
    player: Array<{
      id: string;
      name: string;
      position: string;
      team: string;
      injury_status?: string;
      birthdate?: string;
    }>;
  };
}

/**
 * Raw MFL starting lineup response
 */
interface MFLStartingLineupResponse {
  startingLineups: {
    franchise: Array<{
      id: string;
      player: Array<{
        id: string;
        status: 'starter' | 'nonstarter';
      }>;
    }>;
  };
}

/**
 * Raw MFL league response for team info
 */
interface MFLLeagueResponse {
  league: {
    franchises: {
      franchise: Array<{
        id: string;
        name: string;
        owner_name?: string;
        icon?: string;
        logo?: string;
      }>;
    };
  };
}

/**
 * Raw MFL schedule response
 */
interface MFLScheduleResponse {
  schedule: {
    weeklySchedule: Array<{
      week: string;
      matchup: Array<{
        franchise: Array<{
          id: string;
          isHome?: string;
        }>;
      }>;
    }>;
  };
}

/**
 * Create MFL API client
 */
export class MFLMatchupApiClient {
  private config: MFLApiConfig;
  private baseUrl: string;

  constructor(config: MFLApiConfig) {
    this.config = config;
    this.baseUrl = config.host || 'https://api.myfantasyleague.com';
  }

  /**
   * Build authenticated URL
   */
  private buildUrl(endpoint: string, params: Record<string, string> = {}): string {
    const url = new URL(`${this.baseUrl}/${this.config.year}/export`);
    
    // Add base parameters
    url.searchParams.set('TYPE', endpoint);
    url.searchParams.set('L', this.config.leagueId);
    url.searchParams.set('JSON', '1');

    // Add additional parameters
    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.set(key, value);
    });

    // Add authentication if available
    if (this.config.mflApiKey) {
      url.searchParams.set('APIKEY', this.config.mflApiKey);
    }

    return url.toString();
  }

  /**
   * Make API request
   */
  private async makeRequest<T>(url: string): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    // Add user ID cookie if available
    if (this.config.mflUserId) {
      headers['Cookie'] = `MFL_USER_ID=${this.config.mflUserId}`;
    }

    const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });

    if (!response.ok) {
      throw new Error(`MFL API error: ${response.status} ${response.statusText}`);
    }

    return response.json();
  }

  /**
   * Fetch starting lineups for a specific week
   */
  async getStartingLineups(week: number): Promise<Record<string, string[]>> {
    const url = this.buildUrl('rosters', { W: week.toString() });
    const response = await this.makeRequest<MFLStartingLineupResponse>(url);

    const lineups: Record<string, string[]> = {};

    if (response.startingLineups?.franchise) {
      response.startingLineups.franchise.forEach(franchise => {
        const starters = franchise.player
          ?.filter(p => p.status === 'starter')
          ?.map(p => p.id) || [];
        lineups[franchise.id] = starters;
      });
    }

    return lineups;
  }

  /**
   * Fetch player data with injury status
   */
  async getPlayers(): Promise<Record<string, FantasyPlayer>> {
    const url = this.buildUrl('players', { DETAILS: '1' });
    const response = await this.makeRequest<MFLPlayerResponse>(url);

    const players: Record<string, FantasyPlayer> = {};

    if (response.players?.player) {
      response.players.player.forEach(player => {
        players[player.id] = {
          id: player.id,
          name: player.name,
          position: player.position,
          nflTeam: player.team,
          fantasyTeamId: '', // Will be populated from roster data
          isStarting: false, // Will be populated from lineup data
          injuryStatus: this.normalizeInjuryStatus(player.injury_status),
        };
      });
    }

    return players;
  }

  /**
   * Fetch injury report data from MFL
   * MFL has a separate injury endpoint that might have more current data
   */
  async getInjuryReport(): Promise<Record<string, PlayerStatus>> {
    try {
      const url = this.buildUrl('injuries');
      const response = await this.makeRequest<any>(url);
      
      const injuries: Record<string, PlayerStatus> = {};
      
      // MFL injury report structure may vary, this is a best guess
      if (response.injuries?.injury) {
        response.injuries.injury.forEach((injury: any) => {
          if (injury.id && injury.status) {
            injuries[injury.id] = this.normalizeInjuryStatus(injury.status);
          }
        });
      }
      
      return injuries;
    } catch (error) {
      console.warn('Failed to fetch MFL injury report:', error);
      return {};
    }
  }

  /**
   * Fetch roster data for all teams, KEEPING MFL's per-player `status`.
   *
   * Prefer this over {@link getRosters} for anything that counts a roster
   * against a limit. `status` is the only thing that separates the three
   * buckets MFL keeps under one `<player>` list — `ROSTER`, `INJURED_RESERVE`
   * and `TAXI_SQUAD` — and only the first consumes one of the league's
   * `rosterSize` slots. Flattening them to ids reads a legal 14-of-16 roster
   * with two players on IR as 16/16 full, which is exactly how the AFL's
   * free-agent add refused every owner holding an injured player (2026-09-09).
   *
   * When an MFL_USER_ID cookie is configured, route through mflFetch() so the
   * Cookie header survives the api → www49 redirect (Node's undici strips
   * sensitive headers on cross-origin redirects). Required for any caller
   * that uses the result for auth-gated decisions like roster-membership
   * preflight on write endpoints.
   */
  async getRosterEntries(week?: number): Promise<Record<string, RosterEntry[]>> {
    const params: Record<string, string> = week ? { W: week.toString() } : {};
    const url = this.buildUrl('rosters', params);

    let response: MFLRosterResponse;
    if (this.config.mflUserId) {
      const res = await mflFetch({
        url,
        method: 'GET',
        mflUserCookie: this.config.mflUserId,
        timeoutMs: 8000,
      });
      if (!res.ok) {
        throw new Error(`MFL rosters fetch failed: ${res.status}`);
      }
      response = (await res.json()) as MFLRosterResponse;
    } else {
      response = await this.makeRequest<MFLRosterResponse>(url);
    }

    type RosterFranchise = MFLRosterResponse['rosters']['franchise'][number];
    const isFranchise = (x: unknown): x is RosterFranchise =>
      !!x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string';

    const rosters: Record<string, RosterEntry[]> = {};
    const raw: unknown = response.rosters?.franchise;
    const list: unknown[] = Array.isArray(raw) ? raw : raw ? [raw] : [];
    for (const item of list) {
      if (!isFranchise(item)) continue;
      // asArray: MFL collapses single-element arrays to a bare object, so a
      // one-player franchise anywhere in the league would otherwise throw.
      rosters[item.id] = asArray(item.player).map((p) => ({
        id: String(p.id),
        // MFL omits `status` for ordinary roster players in some exports, so
        // absent means ACTIVE. Guessing the other way would under-count the
        // roster and wave through an add that genuinely overfills it.
        status: p.status ? String(p.status) : 'ROSTER',
      }));
    }

    return rosters;
  }

  /**
   * Fetch roster data for all teams as bare player ids.
   *
   * OWNERSHIP ONLY — "who holds this player", where an IR or taxi-squad player
   * counts exactly as much as a starter. Anything that measures a roster
   * AGAINST A LIMIT must use {@link getRosterEntries} instead and filter on
   * `status`; see that method for what flattening costs.
   */
  async getRosters(week?: number): Promise<Record<string, string[]>> {
    const entries = await this.getRosterEntries(week);
    const rosters: Record<string, string[]> = {};
    for (const [id, players] of Object.entries(entries)) {
      rosters[id] = players.map((p) => p.id);
    }
    return rosters;
  }

  /**
   * Fetch fantasy team information
   */
  async getFantasyTeams(): Promise<Record<string, FantasyTeam>> {
    const url = this.buildUrl('league');
    const response = await this.makeRequest<MFLLeagueResponse>(url);

    const teams: Record<string, FantasyTeam> = {};

    if (response.league?.franchises?.franchise) {
      response.league.franchises.franchise.forEach(franchise => {
        teams[franchise.id] = {
          id: franchise.id,
          name: franchise.name,
          ownerName: franchise.owner_name || '',
          icon: franchise.icon,
          banner: franchise.logo,
        };
      });
    }

    return teams;
  }

  /**
   * Get complete starting lineup data for a team
   */
  async getTeamStartingLineup(teamId: string, week: number): Promise<StartingLineup | null> {
    try {
      const [players, rosters, startingLineups] = await Promise.all([
        this.getPlayers(),
        this.getRosters(week),
        this.getStartingLineups(week),
      ]);

      const teamRoster = rosters[teamId] || [];
      const teamStarters = startingLineups[teamId] || [];

      if (teamRoster.length === 0) {
        return null;
      }

      // Build fantasy players with starting status
      const fantasyPlayers = teamRoster.map(playerId => {
        const player = players[playerId];
        if (!player) return null;

        return {
          ...player,
          fantasyTeamId: teamId,
          isStarting: teamStarters.includes(playerId),
        };
      }).filter((p): p is FantasyPlayer => p !== null);

      // Organize by position
      const positions = {
        QB: fantasyPlayers.filter(p => p.position === 'QB' && p.isStarting),
        RB: fantasyPlayers.filter(p => p.position === 'RB' && p.isStarting),
        WR: fantasyPlayers.filter(p => p.position === 'WR' && p.isStarting),
        TE: fantasyPlayers.filter(p => p.position === 'TE' && p.isStarting),
        FLEX: fantasyPlayers.filter(p => ['RB', 'WR', 'TE'].includes(p.position) && p.isStarting),
        K: fantasyPlayers.filter(p => p.position === 'K' && p.isStarting),
        DEF: fantasyPlayers.filter(p => p.position === 'Def' && p.isStarting),
      };

      const bench = fantasyPlayers.filter(p => !p.isStarting);

      return {
        teamId,
        week,
        positions,
        bench,
        totalProjected: 0, // Will be calculated elsewhere
        optimizationOpportunities: [], // Will be calculated elsewhere
      };
    } catch (error) {
      console.error(`Failed to get starting lineup for team ${teamId}:`, error);
      return null;
    }
  }

  /**
   * Normalize injury status from MFL API
   */
  private normalizeInjuryStatus(status?: string): PlayerStatus {
    if (!status) return 'Healthy';

    const normalized = status.toLowerCase().trim();
    
    switch (normalized) {
      case 'out':
      case 'o':
        return 'Out';
      case 'doubtful':
      case 'd':
        return 'Doubtful';
      case 'questionable':
      case 'q':
        return 'Questionable';
      case 'ir':
      case 'injured reserve':
        return 'IR';
      default:
        return 'Healthy';
    }
  }

  /**
   * Check if a player is IR eligible based on injury status
   * In The League, players must be on NFL IR to be fantasy IR eligible
   * Also, bench players with 'Out' status may be IR eligible
   */
  isPlayerIReligible(player: FantasyPlayer): boolean {
    // Players on NFL IR are always eligible
    if (player.injuryStatus === 'IR') {
      return true;
    }
    
    // Bench players with 'Out' status are eligible for IR
    if (player.injuryStatus === 'Out' && !player.isStarting) {
      return true;
    }
    
    return false;
  }

  /**
   * Fetch live projected scores for all players
   */
  async getProjectedScores(week?: number): Promise<Record<string, number>> {
    const params: Record<string, string> = {};
    if (week) {
      params.W = week.toString();
    }
    
    const url = this.buildUrl('projectedScores', params);
    
    interface ProjectedScore {
      id: string;
      score: string;
    }

    interface ProjectedScoresResponse {
      projectedScores: {
        playerScore: ProjectedScore[] | ProjectedScore | '';
      };
    }

    const response = await this.makeRequest<ProjectedScoresResponse>(url);
    const projections: Record<string, number> = {};

    asArray(response.projectedScores?.playerScore).forEach(player => {
      const score = parseFloat(player.score);
      if (player.id && !isNaN(score)) {
        projections[player.id] = score;
      }
    });

    return projections;
  }

  /**
   * Fetch fantasy schedule for a specific week
   */
  async getFantasySchedule(week: number): Promise<MFLScheduleResponse> {
    const url = this.buildUrl('schedule', { W: week.toString() });
    return this.makeRequest<MFLScheduleResponse>(url);
  }

  /**
   * Update trade bait for the authenticated user's franchise.
   * MFL's tradeBait import OVERWRITES the entire list, so we must:
   *   1. Read the current trade bait for all franchises
   *   2. Find the authenticated user's franchise entries
   *   3. Add or remove the player ID
   *   4. POST the complete updated list back
   *
   * @param playerId - The MFL player ID to add or remove
   * @param action - 'add' to put the player on the trade block, 'remove' to take them off
   * @param franchiseId - The franchise ID of the authenticated user (used to filter current entries)
   * @returns Object with success status and optional error message
   */
  async updateTradeBait(
    playerId: string,
    action: 'add' | 'remove',
    franchiseId: string
  ): Promise<{
    success: boolean;
    error?: string;
    /** True when this deployment refused to send — see describeMflFailure. */
    blocked?: boolean;
    allPlayerIds?: string[];
    byFranchise?: Record<string, { playerIds: string[]; willGiveUpComment: string; willTakeComment: string }>;
  }> {
    if (!this.config.mflUserId) {
      return { success: false, error: 'Authentication required for trade bait updates' };
    }

    try {
      // Step 1: Read current trade bait for all franchises
      // Use mflFetch instead of makeRequest — MFL 302-redirects from api.myfantasyleague.com
      // to www49.myfantasyleague.com, and Node.js undici strips Cookie headers on cross-origin
      // redirects. mflFetch handles this by following redirects manually.
      const readUrl = this.buildUrl('tradeBait');
      const readResponse = await mflFetch({
        url: readUrl,
        method: 'GET',
        mflUserCookie: this.config.mflUserId!,
      });
      const response = await readResponse.json() as any;

      // Step 2: Parse the current trade bait entries for this franchise
      // MFL returns single object (not array) when there's only one franchise with trade bait
      let tradeBaitEntries: any[] = [];
      const rawEntries = response?.tradeBaits?.tradeBait;
      if (rawEntries) {
        tradeBaitEntries = Array.isArray(rawEntries) ? rawEntries : [rawEntries];
      }

      // Find the current franchise's entry
      const franchiseEntry = tradeBaitEntries.find(
        (entry: any) => entry.franchise_id === franchiseId
      );

      // Get current player IDs for this franchise
      let currentPlayerIds: string[] = [];
      if (franchiseEntry?.willGiveUp) {
        currentPlayerIds = typeof franchiseEntry.willGiveUp === 'string'
          ? franchiseEntry.willGiveUp.split(',').map((id: string) => id.trim()).filter(Boolean)
          : [String(franchiseEntry.willGiveUp)];
      }

      // Step 3: Merge or remove the player ID
      if (action === 'add') {
        if (currentPlayerIds.includes(playerId)) {
          return { success: true }; // Already on trade block
        }
        currentPlayerIds.push(playerId);
      } else {
        if (!currentPlayerIds.includes(playerId)) {
          return { success: true }; // Already not on trade block
        }
        currentPlayerIds = currentPlayerIds.filter(id => id !== playerId);
      }

      // Step 4: POST the complete updated list
      // Use the same baseUrl — api.myfantasyleague.com redirects to the correct www## host
      const importUrl = `${this.baseUrl}/${this.config.year}/import`;

      const params = new URLSearchParams();
      params.set('TYPE', 'tradeBait');
      params.set('L', this.config.leagueId);
      params.set('WILL_GIVE_UP', currentPlayerIds.join(','));
      params.set('IN_EXCHANGE_FOR', '');

      const importResponse = await mflFetch({
        url: importUrl,
        method: 'POST',
        mflUserCookie: this.config.mflUserId!,
        body: params.toString(),
      });

      // MFL returns HTTP 200 even for errors — check response body for error XML
      const responseText = await importResponse.text();
      if (responseText.includes('<error>')) {
        const errorMatch = responseText.match(/<error>(.*?)<\/error>/);
        const errorMsg = errorMatch?.[1] || 'Unknown MFL error';
        return { success: false, error: errorMsg };
      }

      // Build the complete list of all trade bait player IDs across ALL
      // franchises (tradeBait.json shape) plus the franchise-attributed
      // shape (tradeBait-by-franchise.json). Prefer a fresh POST-import
      // re-read: building this from the PRE-import read means two owners
      // flagging players within seconds would stamp each other's flag out
      // of the caches (the read each holds predates the other's import).
      // NOTE: comment fields are whatever MFL reports — the import above
      // always sends IN_EXCHANGE_FOR='', so don't trust cached comments to
      // round-trip until that param mapping is verified.
      let entriesForCaches: any[] | null = null;
      try {
        const rereadResponse = await mflFetch({
          url: readUrl,
          method: 'GET',
          mflUserCookie: this.config.mflUserId!,
        });
        const reread = await rereadResponse.json() as any;
        let rereadEntries = reread?.tradeBaits?.tradeBait;
        if (rereadEntries && !Array.isArray(rereadEntries)) rereadEntries = [rereadEntries];
        if (Array.isArray(rereadEntries)) entriesForCaches = rereadEntries;
      } catch (rereadErr) {
        console.warn('Trade bait post-import re-read failed; falling back to merged pre-import snapshot:', rereadErr);
      }

      const VALID_PLAYER_ID = /^\d{4,}$/;
      const parseIds = (willGiveUp: unknown): string[] => {
        if (!willGiveUp) return [];
        const raw = typeof willGiveUp === 'string'
          ? willGiveUp.split(',').map((id: string) => id.trim())
          : [String(willGiveUp)];
        return raw.filter((id) => VALID_PLAYER_ID.test(id));
      };

      const allPlayerIds = new Set<string>();
      const byFranchise: Record<string, { playerIds: string[]; willGiveUpComment: string; willTakeComment: string }> = {};

      if (entriesForCaches) {
        // Authoritative post-import state straight from MFL.
        for (const entry of entriesForCaches) {
          const entryFranchiseId = String(entry.franchise_id ?? '').trim();
          const ids = parseIds(entry.willGiveUp);
          ids.forEach(id => allPlayerIds.add(id));
          if (entryFranchiseId && ids.length > 0) {
            byFranchise[entryFranchiseId] = {
              playerIds: ids,
              willGiveUpComment: typeof entry.willGiveUpComments === 'string' ? entry.willGiveUpComments.trim() : '',
              willTakeComment: typeof entry.willTakeComments === 'string' ? entry.willTakeComments.trim() : '',
            };
          }
        }
      } else {
        // Fallback: merge our updated list into the pre-import snapshot.
        for (const entry of tradeBaitEntries) {
          const entryFranchiseId = String(entry.franchise_id ?? '').trim();
          if (entryFranchiseId === franchiseId) continue; // Skip — we'll use our updated list
          const ids = parseIds(entry.willGiveUp);
          ids.forEach(id => allPlayerIds.add(id));
          if (entryFranchiseId && ids.length > 0) {
            byFranchise[entryFranchiseId] = {
              playerIds: ids,
              willGiveUpComment: typeof entry.willGiveUpComments === 'string' ? entry.willGiveUpComments.trim() : '',
              willTakeComment: typeof entry.willTakeComments === 'string' ? entry.willTakeComments.trim() : '',
            };
          }
        }
        const updatedIds = currentPlayerIds.filter((id) => VALID_PLAYER_ID.test(id));
        updatedIds.forEach(id => allPlayerIds.add(id));
        if (updatedIds.length > 0) {
          byFranchise[franchiseId] = {
            playerIds: updatedIds,
            willGiveUpComment: typeof franchiseEntry?.willGiveUpComments === 'string' ? franchiseEntry.willGiveUpComments.trim() : '',
            willTakeComment: typeof franchiseEntry?.willTakeComments === 'string' ? franchiseEntry.willTakeComments.trim() : '',
          };
        }
      }

      return { success: true, allPlayerIds: Array.from(allPlayerIds), byFranchise };
    } catch (error) {
      // A deployment that refuses to send says so in the owner's words; every
      // other throw keeps its own message (mfl-fetch#describeMflFailure).
      const failure = describeMflFailure(error);
      if (failure.blocked) return { success: false, error: failure.message, blocked: true };
      console.error('Failed to update trade bait:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to update trade bait',
      };
    }
  }

  /**
   * Move a player to / from Injured Reserve via MFL's import?TYPE=ir endpoint.
   *
   * Owner-mode auth (MFL_USER_ID cookie). Uses mflFetch() to survive the
   * api → www49 redirect that strips Cookie headers from raw fetch().
   *
   * direction='to'   → ACTIVATED=<id> (player moves ONTO IR)
   * direction='from' → DEACTIVATED=<id> (player moves OFF IR back to active)
   *
   * MFL's transaction record uses the same field names — `ACTIVATED` is the
   * player who has been "activated to IR status," not "activated to play."
   *
   * MFL parameter names (per the live api_info spec, verified 2026-05-07):
   * - DEACTIVATE: list of player ids to move FROM Active TO IR
   * - ACTIVATE:   list of player ids to move FROM IR TO Active
   * Note: these are verb-form (no D), opposite of the past-tense field names
   * used in transaction logs ("activated"/"deactivated").
   */
  async movePlayerToIR(
    playerId: string,
    franchiseId: string,
    direction: 'to' | 'from' = 'to',
  ): Promise<{ success: boolean; error?: string; blocked?: boolean }> {
    return this.runRosterMove({
      type: 'ir',
      onParam: 'DEACTIVATE',
      offParam: 'ACTIVATE',
      playerId,
      franchiseId,
      direction,
    });
  }

  /**
   * Move a rookie to / from the Taxi (Practice) Squad via MFL's
   * import?TYPE=taxi_squad endpoint.
   *
   * MFL parameter names (per the live api_info spec, verified 2026-05-07):
   * - DEMOTE:  list of player ids to move FROM Active TO Taxi Squad (demote down)
   * - PROMOTE: list of player ids to move FROM Taxi Squad TO Active (promote up)
   * Note: these are verb-form (no D), and PROMOTE/DEMOTE here are the OPPOSITE
   * of how the transaction log's `promoted`/`demoted` fields read — those
   * record "promoted ONTO the taxi", whereas the import verbs treat the
   * active roster as the higher status.
   *
   * MFL enforces taxi-squad cap and rookie eligibility based on league rules;
   * caller should preflight where possible for friendlier UX.
   */
  async movePlayerToTaxi(
    playerId: string,
    franchiseId: string,
    direction: 'to' | 'from' = 'to',
  ): Promise<{ success: boolean; error?: string; blocked?: boolean }> {
    return this.runRosterMove({
      type: 'taxi_squad',
      onParam: 'DEMOTE',
      offParam: 'PROMOTE',
      playerId,
      franchiseId,
      direction,
    });
  }

  /**
   * Shared internal helper for owner-mode roster bucket moves
   * (IR + Taxi share the exact same call shape, only param names differ).
   */
  private async runRosterMove(opts: {
    type: 'ir' | 'taxi_squad';
    onParam: 'DEACTIVATE' | 'DEMOTE';
    offParam: 'ACTIVATE' | 'PROMOTE';
    playerId: string;
    franchiseId: string;
    direction: 'to' | 'from';
  }): Promise<{ success: boolean; error?: string; blocked?: boolean }> {
    if (!this.config.mflUserId) {
      return { success: false, error: 'Authentication required for roster moves' };
    }

    // POST to MFL's import endpoint with the parameter names from the live
    // api_info spec page (verified 2026-05-07 by Brandon copying the
    // taxi_squad and ir entries directly from MFL's API Test Form):
    //
    //   IR:    L, ACTIVATE (off IR → active), DEACTIVATE (active → IR)
    //   Taxi:  L, PROMOTE (taxi → active), DEMOTE (active → taxi)
    //
    // The verb-form names (no trailing D) differ from the past-tense
    // transaction-log fields (`activated`/`deactivated`/`promoted`/`demoted`)
    // we previously inferred from. That misinference was the root cause of
    // the silent `<status>OK</status>` no-op we'd been chasing — MFL accepted
    // the request shape but didn't recognize the parameter names.
    //
    // FRANCHISE_ID is only required when the commissioner is impersonating
    // an owner; for owner-mode (cookie-only auth) the franchise is implied.
    // Don't send it — adding it on a non-impersonating request is the same
    // class of issue that broke the cron under league lockout.
    //
    // Single-direction body matches the cut-player.ts working pattern.
    const url = `https://api.myfantasyleague.com/${this.config.year}/import`;
    const params = new URLSearchParams({
      TYPE: opts.type,
      L: this.config.leagueId,
    });
    const activeParam = opts.direction === 'to' ? opts.onParam : opts.offParam;
    params.set(activeParam, opts.playerId);

    const requestBody = params.toString();
    console.log(
      `[runRosterMove] POST ${url} body=${requestBody}`,
    );

    try {
      const response = await mflFetch({
        url,
        method: 'POST',
        mflUserCookie: this.config.mflUserId,
        body: requestBody,
      });

      const text = await response.text();
      console.log(
        `[runRosterMove] MFL response: ${response.status} ${response.headers.get('content-type') ?? ''} | body=${text.slice(0, 500)}`,
      );

      if (text.includes('<error>') || text.includes('"error"')) {
        const errorMatch =
          text.match(/<error[^>]*>(.*?)<\/error>/s) ||
          text.match(/"error"\s*:\s*"([^"]+)"/);
        return { success: false, error: errorMatch?.[1] || 'MFL rejected the request' };
      }

      if (!response.ok) {
        return { success: false, error: `MFL API error: ${response.status}` };
      }

      if (text.includes('<html') || text.includes('<!DOCTYPE')) {
        return { success: false, error: 'MFL did not process the request. Try again.' };
      }

      return { success: true };
    } catch (error) {
      const failure = describeMflFailure(error);
      if (failure.blocked) return { success: false, error: failure.message, blocked: true };
      console.error(`Failed to ${opts.direction === 'to' ? 'move to' : 'remove from'} ${opts.type}:`, error);
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Roster move failed',
      };
    }
  }
}

/**
 * Create MFL API client from environment or config
 */
export function createMFLApiClient(config: Partial<MFLApiConfig> = {}): MFLMatchupApiClient {
  const defaultConfig: MFLApiConfig = {
    leagueId: config.leagueId || process.env.MFL_LEAGUE_ID || LEAGUES[DEFAULT_LEAGUE_SLUG].id,
    year: config.year || String(getLeagueYearForMflId(config.leagueId || process.env.MFL_LEAGUE_ID || LEAGUES[DEFAULT_LEAGUE_SLUG].id)),
    host: config.host || process.env.MFL_HOST || 'https://api.myfantasyleague.com',
    mflUserId: config.mflUserId || process.env.MFL_USER_ID,
    mflApiKey: config.mflApiKey || process.env.MFL_APIKEY,
  };

  return new MFLMatchupApiClient(defaultConfig);
}