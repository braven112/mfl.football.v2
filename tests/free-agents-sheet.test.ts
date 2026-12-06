import { describe, expect, it } from 'vitest';
import { buildFreeAgentSheetFields, freeAgentThisWeek, liftFreeAgentRank } from '../src/utils/free-agents-sheet';

/** A row stub that answers `querySelector` from a selector → text map. */
function row(cells: Record<string, string>): ParentNode {
  return {
    querySelector: (sel: string) => (sel in cells ? { textContent: cells[sel] } : null),
  } as unknown as ParentNode;
}

describe('free-agents sheet', () => {
  it('opens the Roster sheet: Summary + Game log, on Summary', () => {
    const fields = buildFreeAgentSheetFields(row({}));
    expect(fields.tabbed).toBe(true);
    expect(fields.sheetTab).toBe('summary');
    expect(fields).not.toHaveProperty('salarySheet');
    // An unsigned player's "FA / Free Agent" tile says nothing on this page.
    expect(fields.hideFreeAgentContract).toBe(true);
  });

  it('prefers the My Rank composite over the other ranking columns', () => {
    expect(liftFreeAgentRank(row({
      'td.col-ranking-composite': ' 12 ',
      'td.col-group--rankings': '40',
    }))).toBe('12');
  });

  it('falls back to the first ranking column', () => {
    expect(liftFreeAgentRank(row({ 'td.col-group--rankings': '40' }))).toBe('40');
  });

  it('treats a dash, an empty cell, or no row as no rank', () => {
    expect(liftFreeAgentRank(row({ 'td.col-ranking-composite': '-' }))).toBeNull();
    expect(liftFreeAgentRank(row({}))).toBeNull();
    expect(liftFreeAgentRank(null)).toBeNull();
  });
});

describe('free-agents sheet: This week', () => {
  const ctx = {
    week: 13,
    teams: {
      KC: { opp: '@ LAR', spread: '+2.5', ou: '42.5', wx: '72° · Dome', fpa: { WR: [4, 24.1] as [number, number] } },
      JAX: { opp: 'vs TEN', spread: null, ou: null, wx: null },
    },
  };

  it('uses the roster sheet labels, with the position-specific matchup', () => {
    expect(freeAgentThisWeek(ctx, 'KC', 'WR')).toEqual({
      rows: [
        { label: 'Opponent', value: '@ LAR' },
        { label: 'Spread', value: '+2.5' },
        { label: 'Opp rank vs pos', value: '#4' },
        { label: 'Opp avg allowed', value: '24.1' },
        { label: 'O/U', value: '42.5' },
        { label: 'Weather', value: '72° · Dome' },
      ],
    });
  });

  it('skips the matchup lines for a position the opponent has none for', () => {
    expect(freeAgentThisWeek(ctx, 'KC', 'DEF')?.rows.map((r) => r.label)).toEqual(['Opponent', 'Spread', 'O/U', 'Weather']);
  });

  it("finds a club under MFL's spelling", () => {
    expect(freeAgentThisWeek(ctx, 'JAC', 'RB')?.rows).toEqual([{ label: 'Opponent', value: 'vs TEN' }]);
  });

  it('calls a club missing from the slate a bye', () => {
    expect(freeAgentThisWeek(ctx, 'BUF', 'QB')).toEqual({ rows: [], empty: 'Bye week — no game this week.' });
  });

  it('shows nothing for an unsigned player or with no slate at all', () => {
    expect(freeAgentThisWeek(ctx, 'FA', 'WR')).toBeNull();
    expect(freeAgentThisWeek(ctx, 'NFL', 'WR')).toBeNull();
    expect(freeAgentThisWeek(null, 'KC', 'WR')).toBeNull();
  });

  it('rides along in the sheet fields', () => {
    expect(buildFreeAgentSheetFields(row({}), { nflTeam: 'KC', position: 'WR' }, ctx).thisWeek?.rows[0])
      .toEqual({ label: 'Opponent', value: '@ LAR' });
  });
});

describe('espnIdFromHeadshot', async () => {
  const { espnIdFromHeadshot } = await import('../src/utils/player-modal-trigger');
  it('reads the id from an ESPN NFL headshot', () => {
    expect(espnIdFromHeadshot('https://a.espncdn.com/i/headshots/nfl/players/full/3127310.png')).toBe('3127310');
    expect(espnIdFromHeadshot('https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/4241478.png&w=96')).toBe('4241478');
  });
  it('ignores college and non-ESPN images', () => {
    expect(espnIdFromHeadshot('https://a.espncdn.com/i/headshots/college-football/players/full/123.png')).toBeNull();
    expect(espnIdFromHeadshot('/assets/silhouette.svg')).toBeNull();
    expect(espnIdFromHeadshot(null)).toBeNull();
  });
});
