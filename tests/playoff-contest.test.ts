import { describe, expect, it } from 'vitest';
import {
  buildContestView,
  checkContestLineup,
  lineupRound,
  matchContestFranchise,
  parseContestLeague,
  parseContestLiveScoring,
  parseNflRound,
  usedPlayers,
} from '../src/utils/playoff-contest';

// Shaped like Archie's 2025 contest league (MFL 65410).
const leagueFeed = {
  league: {
    name: "Archie's Fantasy Football League Playoffs",
    startWeek: '19',
    endWeek: '22',
    timesPlayerCanStart: '1',
    starters: {
      count: '1-9',
      position: [
        { name: 'QB', limit: '0-2' },
        { name: 'RB', limit: '0-5' },
        { name: 'WR', limit: '0-5' },
        { name: 'TE', limit: '0-5' },
        { name: 'Def', limit: '0-1' },
      ],
    },
    franchises: { franchise: [{ id: '0001', name: 'Phantoms ' }, { id: '0002', name: 'Bandits' }, { id: '0003', name: 'Aces' }] },
  },
};

describe('parseContestLeague', () => {
  it('reads weeks, rules and trims names', () => {
    const l = parseContestLeague(leagueFeed)!;
    expect(l.weeks).toEqual([19, 20, 21, 22]);
    expect(l.rules).toMatchObject({ min: 1, max: 9 });
    expect(l.rules.positions.find((p) => p.pos === 'Def')).toEqual({ pos: 'Def', min: 0, max: 1 });
    expect(l.franchises[0].name).toBe('Phantoms');
    expect(l.timesPlayerCanStart).toBe(1);
  });
});

describe('parseContestLiveScoring', () => {
  it('reads franchises listed directly, counts players still playing, sums when score is missing', () => {
    const out = parseContestLiveScoring({
      liveScoring: {
        franchise: [
          { id: '0001', score: '20.5', players: { player: [{ id: '1', score: '12.5', gameSecondsRemaining: '600', status: 'starter' }, { id: '2', score: '8', gameSecondsRemaining: '0', status: 'starter' }] } },
          { id: '0002', players: { player: { id: '3', score: '7.25', gameSecondsRemaining: '0', status: 'starter' } } },
        ],
      },
    });
    expect(out['0001']).toMatchObject({ score: 20.5, playersLeft: 1 });
    expect(out['0002'].score).toBe(7.25);
    expect(out['0002'].starters).toEqual([{ id: '3', score: 7.25, secondsLeft: 0 }]);
  });
});

describe('leaderboard', () => {
  it('ranks by total over the rounds played and pays the top places', () => {
    const l = parseContestLeague(leagueFeed)!;
    const v = buildContestView({
      league: l,
      points: { 19: { '0001': 100, '0002': 120, '0003': 90 }, 20: { '0001': 50, '0002': 10, '0003': 70 } },
      prizes: [500, 250, 250],
      complete: false,
    });
    expect(v.rows.map((r) => r.id)).toEqual(['0003', '0001', '0002']);
    expect(v.rows[0]).toMatchObject({ total: 160, rank: 1, prize: 500, weekPoints: [90, 70, null, null] });
    expect(v.started).toBe(true);
  });

  it('pays nothing before the first round', () => {
    const v = buildContestView({ league: parseContestLeague(leagueFeed)!, points: {}, prizes: [500], complete: false });
    expect(v.started).toBe(false);
    expect(v.rows.every((r) => r.prize === 0)).toBe(true);
  });
});

describe('used players and lineup checks', () => {
  const rules = parseContestLeague(leagueFeed)!.rules;
  const pos: Record<string, string> = { a: 'QB', b: 'QB', c: 'QB', d: 'DEF', e: 'Def', f: 'WR', g: 'Def' };
  const base = {
    rules,
    positionOf: (id: string) => pos[id],
    timesUsed: (id: string) => (id === 'f' ? 1 : 0),
    timesPlayerCanStart: 1,
    playsThisRound: (id: string) => id !== 'e',
  };

  it('lists a franchise\'s used players oldest round first', () => {
    const used = usedPlayers(
      { 20: { '0001': { score: 5, starters: [{ id: 'x', score: 5 }] } }, 19: { '0001': { score: 9, starters: [{ id: 'y', score: 9 }] } } },
      '0001',
    );
    expect(used.map((u) => u.week)).toEqual([19, 20]);
  });

  it('accepts a legal lineup and names each kind of problem', () => {
    expect(checkContestLineup({ ...base, starters: ['a', 'd'] })).toBeNull();
    expect(checkContestLineup({ ...base, starters: [] })).toMatch(/between 1 and 9/);
    expect(checkContestLineup({ ...base, starters: ['a', 'b', 'c'] })).toMatch(/no more than 2 at QB/);
    expect(checkContestLineup({ ...base, starters: ['f'] })).toMatch(/already been used/);
    expect(checkContestLineup({ ...base, starters: ['e'] })).toMatch(/not playing this round/);
    expect(checkContestLineup({ ...base, starters: ['a', 'a'] })).toMatch(/twice/);
    // 'DEF' (site player map) and 'Def' (MFL) are the same position.
    expect(checkContestLineup({ ...base, starters: ['d', 'g'] })).toMatch(/no more than 1 at Def/);
  });
});

describe('NFL rounds', () => {
  const feed = {
    nflSchedule: {
      matchup: [
        { kickoff: '2000', gameSecondsRemaining: '3600', team: [{ id: 'SEA', isHome: '0' }, { id: 'NEP', isHome: '1' }] },
        { kickoff: '1000', gameSecondsRemaining: '0', team: [{ id: 'BUF', isHome: '0', score: '20' }, { id: 'KCC', isHome: '1', score: '17' }] },
      ],
    },
  };

  it('maps each team to its kickoff and opponent, earliest game first', () => {
    const r = parseNflRound(feed, (c) => c.replace(/(..)./, '$1'));
    expect(r.games[0]).toMatchObject({ away: 'BU', home: 'KC', awayScore: 20, homeScore: 17 });
    expect(r.kickoffByTeam.SE).toBe(2000);
    expect(r.opponent.NE).toBe('SE');
  });

  it('opens the earliest round with a game still to kick off', () => {
    const r19 = parseNflRound(feed);
    const empty = parseNflRound({ nflSchedule: { matchup: [] } });
    expect(lineupRound([19, 20], { 19: r19, 20: empty }, 1500)).toBe(19);
    expect(lineupRound([19, 20], { 19: r19, 20: empty }, 2500)).toBeNull();
  });
});

describe('matchContestFranchise', () => {
  it('matches a parent team by name, ignoring case and stray spaces, and refuses a tie', () => {
    const fr = parseContestLeague(leagueFeed)!.franchises;
    expect(matchContestFranchise(fr, 'phantoms')).toBe('0001');
    expect(matchContestFranchise(fr, 'Nobody')).toBeNull();
    expect(matchContestFranchise([...fr, { id: '0009', name: 'Aces' }], 'Aces')).toBeNull();
  });
});
