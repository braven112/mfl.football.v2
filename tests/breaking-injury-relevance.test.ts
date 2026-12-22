import { describe, it, expect } from 'vitest';
import { isBreakingPostForViewer } from '../src/utils/breaking-injury-relevance';

// Brandon (Dec 2026): an injury takes the homepage hero ONLY for a signed-in
// owner whose own roster has the player. No league-wide "star" exception.
describe('isBreakingPostForViewer', () => {
  const injury = (playerId: string, franchiseId: string) => ({
    type: 'injury', tier: 'breaking', playerIds: [playerId], franchiseIds: [franchiseId],
  });

  it('never shows an injury to a signed-out visitor, star or not', () => {
    expect(isBreakingPostForViewer(injury('any', '0003'), { franchiseId: null })).toBe(false);
    expect(isBreakingPostForViewer(injury('any', '0003'), { franchiseId: undefined })).toBe(false);
  });

  it('shows an injury only to the owner who rosters the player', () => {
    const post = injury('depth', '0003');
    expect(isBreakingPostForViewer(post, { franchiseId: '0003' })).toBe(true);
    expect(isBreakingPostForViewer(post, { franchiseId: '0001' })).toBe(false);
  });

  it('leaves non-injury breaking news league-wide', () => {
    const trade = { type: 'transaction', tier: 'breaking', playerIds: ['depth'], franchiseIds: ['0003'] };
    expect(isBreakingPostForViewer(trade, { franchiseId: null })).toBe(true);
  });
});

describe('isBreakingPostForViewer — current ownership', () => {
  it('reaches every owner who rosters the player now (AFL: both conferences)', () => {
    const post = { type: 'injury', playerIds: ['p'], franchiseIds: ['0003'] };
    const ownersOf = (id: string) => (id === 'p' ? ['0003', '0015'] : []);
    expect(isBreakingPostForViewer(post, { franchiseId: '0015', ownersOf })).toBe(true);
    expect(isBreakingPostForViewer(post, { franchiseId: '0020', ownersOf })).toBe(false);
  });

  it('drops a player the owner has since released, even though Doc filed it to him', () => {
    const post = { type: 'injury', playerIds: ['p'], franchiseIds: ['0003'] };
    const ownersOf = (id: string) => (id === 'p' ? ['0009'] : []);
    expect(isBreakingPostForViewer(post, { franchiseId: '0003', ownersOf })).toBe(false);
  });
});
