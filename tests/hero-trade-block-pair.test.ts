import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { castTradeBlockPair } from '../src/utils/hero-casting';
import type { PlayerIdentity } from '../src/utils/player-map';

const player = (id: string, position = 'WR', photo = true) =>
  [id, {
    mflId: id, name: `Player ${id}`, position, nflTeam: 'KC',
    headshot: photo ? `https://a.espncdn.com/i/headshots/nfl/players/full/${id}.png` : '/x.jpg',
  } as unknown as PlayerIdentity] as const;
const players = new Map([player('1'), player('2'), player('3'), player('4'), player('9', 'DEF'), player('8', 'RB', false)]);
const on = (playerId: string, ...franchiseIds: string[]) => ({ playerId, franchiseId: franchiseIds[0], franchiseIds });
const ids = (pair: ReturnType<typeof castTradeBlockPair>) => pair?.map((s) => `${s.franchiseId}:${s.model.mflId}`);

describe('castTradeBlockPair', () => {
  it('takes the two best-ranked players from two different teams', () => {
    expect(ids(castTradeBlockPair([on('3', '0003'), on('2', '0001'), on('1', '0001')], players, ['1', '2', '3']))).toEqual(['0001:1', '0003:3']);
  });

  it("puts the signed-in owner's own player first", () => {
    expect(ids(castTradeBlockPair([on('1', '0001'), on('3', '0003')], players, ['1', '3'], { viewerFranchiseId: '0003' }))).toEqual(['0003:3', '0001:1']);
  });

  it('never pairs teams that cannot trade with each other', () => {
    const poolOf = (id: string) => (id < '0010' ? 'AL' : 'NL');
    const block = [on('1', '0001'), on('2', '0011'), on('3', '0012')];
    expect(ids(castTradeBlockPair(block, players, ['1', '2', '3'], { poolOf }))).toEqual(['0011:2', '0012:3']);
    expect(ids(castTradeBlockPair(block, players, ['1', '2', '3'], { poolOf, viewerFranchiseId: '0002' }))).toBeUndefined();
  });

  it('never shows one player on both sides, a defense, or a player with no cutout', () => {
    expect(castTradeBlockPair([on('1', '0001', '0013')], players, ['1'])).toBeNull();
    expect(castTradeBlockPair([on('1', '0001'), on('9', '0002'), on('8', '0003')], players, ['1'])).toBeNull();
  });

  it('is empty when nobody is on the block', () => {
    expect(castTradeBlockPair([], players, [])).toBeNull();
  });
});

describe('a hero never writes across a player’s face', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  it('names sit in their own strip under the photo, not over it', () => {
    const board = read('src/styles/composite-panel-board.css').match(/\.cpb__player \{[^}]*\}/)![0];
    expect(board).toContain('position: relative');
    const title = read('src/styles/playoff-round-hero.css').match(/\.pch__model \{[^}]*\}/)![0];
    expect(title).toContain('position: relative');
    expect(read('src/components/shared/FaceoffComposite.astro')).toMatch(/\.foc--hero \.foc__player \{\s*position: relative/);
  });
  it('phones show the player at full strength', () => {
    expect(read('src/styles/composite-hero.css')).toContain('--cmh-model-opacity-mobile: 1;');
  });
});
