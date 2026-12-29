import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { pathClaimErrors, pathLines, playoffPath, recentStreak } from '../src/utils/playoff-path.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';

/** Checked against the 2025 postseason, which is complete. */
const L = LEAGUES as Record<string, any>;
const pathOf = (slug: string, week: number, fid: string) => {
  const read = (f: string) => JSON.parse(readFileSync(`${L[slug].dataPath}/mfl-feeds/2025/${f}`, 'utf8'));
  return playoffPath({ leagueSlug: slug, feed: read('playoff-brackets.json'), weeklyResults: read('weekly-results.json'), week, fid })!;
};
const text = (p: any) => pathLines(p, (id: string) => `Team ${id}`).join(' ');

describe('playoffPath', () => {
  it('follows a title team into the bracket its loss dropped it to', () => {
    const p = pathOf('theleague', 16, '0012');
    expect(p).toMatchObject({ titleBracket: true, seed: 7, bye: false, status: 'knocked-out', knockout: { week: 15, opp: '0002' } });
    expect(p.steps.map((s) => [s.week, s.stage, s.result])).toEqual([[15, 'round 1', 'L'], [16, 'semifinal', 'W']]);
    expect(p.next).toMatchObject({ week: 17, opp: '0001', stage: 'final', stakes: 'the winner finishes 5th' });
  });
  it('never gives a title run to a team that started in a consolation bracket', () => {
    const p = pathOf('theleague', 16, '0001');
    expect(p).toMatchObject({ titleBracket: false, status: 'consolation', knockout: null });
    expect(text(p)).toMatch(/^Never in the title bracket\. Started in the 5th Place Bracket/);
  });
  it('knows a bye, and that a consolation bye is not one', () => {
    expect(pathOf('theleague', 15, '0009').bye).toBe(true);
    expect(pathOf('theleague', 16, '0007').bye).toBe(false);
  });
  it('names the champion and the title game stakes', () => {
    expect(pathOf('afl-fantasy', 16, '0015').next).toMatchObject({ stage: 'game', stakes: 'the winner is the champion' });
    expect(pathOf('afl-fantasy', 17, '0015').status).toBe('champion');
    expect(text(pathOf('afl-fantasy', 17, '0017'))).toContain('They finished 5th.');
  });
  it('a place in the NIT is said to be in the NIT', () => {
    expect(pathOf('afl-fantasy', 17, '0004').next!.stakes).toBe('the winner finishes 5th in the NIT');
  });
});

describe('pathClaimErrors', () => {
  const facts = {
    path: pathOf('theleague', 16, '0001'),
    self: ['Own Team'],
    others: [{ id: '0011', names: ['First Foe'] }, { id: '0012', names: ['Next Foe'] }, { id: '0099', names: ['Stranger'] }],
    games: [{ opp: '0011', result: 'W' }],
    related: new Set(['0011', '0012']),
    longestStreak: 3,
    brackets: ['League Championship', '5th Place Bracket', 'Toilet Bowl Challenge'],
  };
  const errors = (t: string) => pathClaimErrors(t, facts as any);

  it('passes a true recap', () => {
    expect(errors('Own Team beat First Foe and have won three straight. They play Next Foe in the 5th Place final next week.')).toEqual([]);
    expect(errors('Own Team had the lowest score in the league and finally woke up.')).toEqual([]);
  });
  it.each([
    ['Own Team lost to First Foe.', /loss to First Foe/],
    ['Own Team edged Next Foe.', /win over Next Foe/],
    ['Own Team are chasing Stranger.', /not in this team's facts/],
    ['Own Team have won five in a row.', /5 straight/],
    ['Own Team saw their title run end.', /never in the title bracket/],
    ['Own Team are headed to the Toilet Bowl.', /Toilet Bowl bracket/],
  ])('refuses %s', (t, why) => {
    expect(errors(t).join()).toMatch(why);
  });
  it('counts the current streak or the one it just ended', () => {
    expect(recentStreak(['W', 'W', 'W', 'W', 'L', 'W', 'L'].map((result) => ({ result })))).toBe(1);
    expect(recentStreak(['L', 'W', 'W', 'W', 'L'].map((result) => ({ result })))).toBe(3);
  });
});
