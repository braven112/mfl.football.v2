/**
 * TheLeague seeds across divisions with the constitution's Wild Card chain
 * (All-Play, points, Power Rank, VP, points allowed), not MFL's one
 * standingsSort list, which applies head-to-head to every tie. In 2026 MFL put
 * Gridiron Geeks (14-4, won the head-to-head, .667 All-Play) ahead of Vitside
 * Mafia (14-4, .714) for the 2 seed, and the standings page copied it
 * (Brandon, 2026-12-15). See getLeagueStandings / seedSortOptions.
 */
import { describe, it, expect } from 'vitest';
import { getLeagueStandings } from '../src/utils/standings';
import { seedSortOptions } from '../src/utils/standings-seed-options';

const config = {
  teams: [
    { franchiseId: 'A1', division: 'A', name: 'A1' },
    { franchiseId: 'A2', division: 'A', name: 'A2' },
    { franchiseId: 'B1', division: 'B', name: 'B1' },
    { franchiseId: 'B2', division: 'B', name: 'B2' },
  ],
} as any;

// MFL's feed order: B1 over A1 (head-to-head), A2 over B2 (head-to-head).
const rows = [
  { id: 'B1', h2hwlt: '14-4-0', all_play_pct: '.667', pf: '1651.93', pwr: '44.5' },
  { id: 'A1', h2hwlt: '14-4-0', all_play_pct: '.714', pf: '1658.77', pwr: '46.4' },
  { id: 'A2', h2hwlt: '11-7-0', all_play_pct: '.543', pf: '1431.56', pwr: '36.6' },
  { id: 'B2', h2hwlt: '11-7-0', all_play_pct: '.552', pf: '1410.74', pwr: '38.5' },
] as any;

const seeds = (opts: any) => getLeagueStandings(rows, config, opts).map((t) => `${t.seed}${t.id}`);

describe('cross-division seeding (TheLeague Wild Card chain)', () => {
  it('orders division winners and wild cards by All-Play, not feed order', () => {
    expect(seeds({ preserveFeedOrder: true, crossDivisionChain: ['PCT', 'ALL_PLAY_PCT', 'PTS'] }))
      .toEqual(['1A1', '2B1', '3B2', '4A2']);
  });

  it('keeps MFL order without a chain', () => {
    expect(seeds({ preserveFeedOrder: true })).toEqual(['1B1', '2A1', '3A2', '4B2']);
  });

  it("uses TheLeague's registry chain for the current season only", () => {
    const now = new Date('2026-12-15T12:00:00Z');
    expect(seedSortOptions('theleague', 2026, now).crossDivisionChain?.[1]).toBe('ALL_PLAY_PCT');
    expect(seedSortOptions('theleague', 2025, now).crossDivisionChain).toBeUndefined();
  });
});
