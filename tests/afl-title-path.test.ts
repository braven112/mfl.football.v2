import { describe, it, expect, vi } from 'vitest';

// No MFL reads from a unit test: the outlook falls back to season scoring.
vi.mock('../src/utils/playoff-live-read', () => ({ readOutlookLive: async () => null }));

const view = vi.hoisted(() => (id: string, name: string, week: number, home: string, away: string) => ({
  id,
  name,
  rounds: [{ week, games: [{ id: '1', home: { franchise_id: home }, away: { franchise_id: away } }] }],
  roundsView: [[{
    id: '1', week, status: 'scheduled', scores: {},
    home: { team: { id: home }, label: home }, away: { team: { id: away }, label: away },
  }]],
}));

vi.mock('../src/utils/afl-playoff-brackets', async () => {
  const { bracketKindFromName } = await import('../src/utils/afl-bracket-kind.mjs');
  const views = [
    view('1', 'AFL Championship', 17, '0015', '0012'),
    view('4', 'AFL 3rd Place Game', 17, '0022', '0002'),
    view('5', 'AFL 5th Place Game', 17, '0001', '0008'),
  ];
  return {
    loadAflSeasonBrackets: async () => ({
      bracketViews: views,
      weeklyResultsFeed: { weeks: [] },
      bracketKind: (id: string) => bracketKindFromName(views.find((v) => v.id === id)?.name, id),
    }),
  };
});

import { loadAflHomepagePlayoffs } from '../src/utils/homepage-playoffs';

describe('the AFL round hero in title week', () => {
  it('sees the title game alone, never the 3rd and 5th place games', async () => {
    const p = await loadAflHomepagePlayoffs(2026, null, true);
    expect(p!.titlePath.map((g) => g.gameId)).toEqual(['1-1']);
  });
});
