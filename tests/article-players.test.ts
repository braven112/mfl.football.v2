import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { articlePlayerFinder } from '../src/utils/article-players';
import type { PlayerIdentity } from '../src/utils/player-map';

const who = (mflId: string, name: string, position: string, nflTeam: string) =>
  ({ mflId, name, position, nflTeam, headshot: `h/${mflId}`, espnId: mflId, nflEspnId: mflId, draftYear: '' }) as PlayerIdentity;
const map = (...ps: PlayerIdentity[]) => new Map(ps.map((p) => [p.mflId, p]));

const find = articlePlayerFinder([
  map(who('1', 'Josh Allen', 'QB', 'BUF'), who('2', 'Mike Williams', 'WR', 'LAC'), who('3', 'Mike Williams', 'WR', 'TB'), who('4', 'Kenneth Walker III', 'RB', 'KC')),
  map(who('9', 'Old Timer', 'RB', 'SF')),
]);

describe('article player photos', () => {
  it('resolve by id first', () => {
    expect(find({ id: '1', name: 'anything' })?.headshot).toBe('h/1');
    expect(find({ id: '9', name: 'Old Timer' })?.mflId).toBe('9');
  });

  it('never fall back to the name when the id is unknown', () => {
    expect(find({ id: '77', name: 'Josh Allen', position: 'QB' })).toBeUndefined();
  });

  it('resolve a post that stored only a name, by name and position', () => {
    expect(find({ name: 'Kenneth Walker III', position: 'RB' })?.mflId).toBe('4');
    expect(find({ name: 'Josh Allen', position: 'LB' })).toBeUndefined();
  });

  it('use the team to split a shared name, and give up rather than guess', () => {
    expect(find({ name: 'Mike Williams', position: 'WR', nflTeam: 'TBB' })?.mflId).toBe('3');
    expect(find({ name: 'Mike Williams', position: 'WR' })).toBeUndefined();
  });

  it('are what ArticlePlayerList passes to the cell', () => {
    const src = readFileSync('src/components/shared/ArticlePlayerList.astro', 'utf8');
    expect(src).toMatch(/headshot=\{p\.who\?\.headshot\}/);
  });
});
