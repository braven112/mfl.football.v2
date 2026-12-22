import { describe, it, expect, vi } from 'vitest';

// Brandon (Dec 2026): an injury to one of the owner's own players leads the
// homepage hero ONCE — eligible for 48 hours, gone after the first view.
vi.mock('../src/utils/hero-casting', () => ({
  castStoryModel: (ids: string[]) => (ids.length ? { playerId: ids[0] } : null),
}));
vi.mock('../src/utils/offseason-hero-data', async (orig) => {
  const real: any = await orig();
  return {
    ...real,
    preloadOffseasonHeroData: async () => undefined,
    getOwnersByPlayer: () => new Map([['p1', ['0001']], ['p2', ['0001']]]),
  };
});

const { resolveViewerBreakingStory } = await import('../src/utils/breaking-story-hero');
import type { InjurySeenStore } from '../src/utils/breaking-injury-seen';

const NOW = new Date('2026-12-20T18:00:00Z');
const injury = (id: string, playerId: string, hoursAgo: number) => ({
  id, type: 'injury', tier: 'breaking', playerIds: [playerId], franchiseIds: ['0001'],
  timestamp: new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString(), headline: id,
});

function memoryStore(): InjurySeenStore & { ids: Set<string> } {
  const ids = new Set<string>();
  return { ids, read: async () => new Set(ids), mark: async (id) => void ids.add(id) };
}

const base = { league: 'theleague' as const, now: NOW, viewerFranchiseId: '0001', leagueYear: 2026, players: new Map() };

describe('own-player injury leads the hero once', () => {
  it('shows it, then skips it after markSeen', async () => {
    const seenStore = memoryStore();
    const posts = [injury('inj-a', 'p1', 2)];
    const first = await resolveViewerBreakingStory({ ...base, posts, seenStore });
    expect(first?.story.id).toBe('inj-a');
    // Finding it does not spend it: only the hero that renders it does.
    expect(seenStore.ids.size).toBe(0);
    await first!.markSeen!();
    expect(await resolveViewerBreakingStory({ ...base, posts, seenStore })).toBeNull();
  });

  it('falls through to the next unseen injury', async () => {
    const seenStore = memoryStore();
    seenStore.ids.add('inj-new');
    const posts = [injury('inj-new', 'p1', 1), injury('inj-old', 'p2', 10)];
    expect((await resolveViewerBreakingStory({ ...base, posts, seenStore }))?.story.id).toBe('inj-old');
  });

  it('never spends a trade, which stays up for its whole window', async () => {
    const seenStore = memoryStore();
    const trade = { ...injury('trade-1', 'p1', 1), type: 'transaction' };
    const r = await resolveViewerBreakingStory({ ...base, posts: [trade], seenStore });
    expect(r?.story.id).toBe('trade-1');
    expect(r?.markSeen).toBeUndefined();
  });
});
