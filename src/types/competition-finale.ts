/** The `finale` block of an AFL Week 17 issue, as scripts/lib/afl-competition-finale.mjs writes it. */
export interface AllPlayRecord {
  wins: number;
  losses: number;
  ties: number;
  pct: number;
}

export interface FinaleTeamRow {
  franchiseId: string;
  place: number;
  allPlay: AllPlayRecord;
  points: number;
  best: { week: number; score: number } | null;
  topWeeks: number;
  lastYear: { competition: string; place: number } | null;
  premierTitles: number[];
  dleagueTitles: number[];
  /** Consecutive seasons in one competition under the current owner, oldest first. */
  spells: Array<{ competition: string; from: number; to: number }>;
}

export interface FinalePaidRow extends FinaleTeamRow {
  rank: number;
  tied: boolean;
  prize: number;
}

export interface FinaleMoverRow extends FinaleTeamRow {
  how: 'automatic' | 'playoff' | 'ruling';
}

export interface FinaleWeek {
  week: number;
  score: number;
  /** Place among every score in the league that week. */
  rank: number;
  of: number;
  /** All-play wins that week. */
  wins: number;
}

export interface CompetitionFinale {
  kind: 'afl-competition';
  year: number;
  throughWeek: number;
  money: FinalePaidRow[];
  dleagueChampions: FinalePaidRow[];
  promoted: FinaleMoverRow[];
  relegated: FinaleMoverRow[];
  swing: Array<{ franchiseId: string; from: string; place: number; allPlay: AllPlayRecord; next: string }> | null;
  rename: FinaleTeamRow & {
    weeks: FinaleWeek[];
    high: FinaleWeek;
    low: FinaleWeek;
    bottomWeeks: number;
    topHalfWeeks: number;
    bestPlace: { place: number; week: number };
    headToHead: Omit<AllPlayRecord, 'pct'> | null;
    bench: { total: number; rank: number; of: number; worst: { week: number; points: number } } | null;
    leaders: Array<{
      label: string;
      id: string;
      name: string;
      position: string;
      nflTeam: string;
      espnId?: string;
      starts: number;
      points: number;
    }>;
    escaped: { franchiseId: string; allPlay: AllPlayRecord; points: number };
    pastNames: Array<{ name: string; year: number; banner?: string }>;
  };
  /** Names and art as they were: the last-place team's name changes after this runs. */
  teams: Record<string, { name: string; icon: string }>;
  stories: Record<'money' | 'dleague' | 'up' | 'down' | 'rename', string[]>;
}
