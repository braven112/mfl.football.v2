import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { pathClaimErrors, pathLines, playoffPath, recentStreaks } from '../src/utils/playoff-path.mjs';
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
    streaks: { W: 3, L: 2 },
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
    ['Own Team beat Next Foe to get here.', /win over Next Foe/],
    ['After a win over Next Foe, Own Team rest.', /win over Next Foe/],
    ['Own Team rolled past Stranger. Own Team rolled past Next Foe.', /win over Next Foe/],
    ['Own Team are on a four-game losing streak.', /4 straight losses/],
    ['Own Team lost their last three straight.', /3 straight losses/],
    ['Losers of three straight, Own Team rest.', /3 straight losses/],
    ['Own Team are chasing Stranger.', /not in this team's facts/],
    ['Own Team have won five in a row.', /5 straight/],
    ['Own Team saw their title run end.', /never in the title bracket/],
    ['Own Team are headed to the Toilet Bowl.', /Toilet Bowl bracket/],
  ])('refuses %s', (t, why) => {
    expect(errors(t).join()).toMatch(why);
  });
  it.each([
    'Own Team are the best story in the AFL.',
    'Get past Next Foe and fifth place is theirs. Beat Next Foe and it is over.',
    'Own Team play for the 5th Place title next week.',
    'Own Team had lost two straight before this.',
    'If they beat Next Foe, fifth place is theirs. A win over Next Foe makes it official.',
    'Beating Next Foe is the job. With a win over Next Foe, they finish fifth.',
    'It is the final game of the season.',
    'The win snapped a two-game losing streak.',
    'The run of three straight died when they lost at home.',
    'Own Team hold a five-game lead, and what a run it has been.',
  ])('passes %s', (t) => {
    expect(pathClaimErrors(t, { ...facts, brackets: [...facts.brackets, 'AFL Championship'] } as any)).toEqual([]);
  });
  it('judges wins and losses apart, in either wording', () => {
    expect(errors('Own Team are on a five-game winning streak.').join()).toMatch(/5 straight wins/);
    expect(errors('Own Team have dropped three straight.').join()).toMatch(/3 straight losses/);
    expect(errors('Own Team ended a 3-game winning streak.')).toEqual([]);
  });
  it('lets the champion win "the final" of a one-game title bracket', () => {
    const won = { ...facts, path: pathOf('afl-fantasy', 17, '0015') };
    expect(pathClaimErrors('Own Team won it all in the final.', won as any)).toEqual([]);
  });
  it('does not call a one-game consolation bracket the final', () => {
    const path = { ...facts.path, steps: [{ week: 16, bracket: 'AFL 5th Place Game', stage: 'game', opp: '2', mine: 2, theirs: 1, result: 'W' }], next: null };
    expect(pathClaimErrors('Own Team won the final.', { ...facts, path } as any).join()).toMatch(/final/);
  });
  it('lets an NIT finalist play for the NIT championship', () => {
    const nit = { ...facts, path: pathOf('afl-fantasy', 17, '0012'), brackets: ['NIT Championship'] };
    expect(pathClaimErrors('Own Team play in the NIT championship game next week.', nit as any)).toEqual([]);
  });
  it('counts the current streak or the one it just ended', () => {
    const runs = (r: string) => recentStreaks([...r].map((result) => ({ result })));
    expect(runs('WWWWLWL')).toEqual({ W: 1, L: 1 });
    expect(runs('LWWWL')).toEqual({ W: 3, L: 1 });
  });
});

describe('an incomplete feed', () => {
  const read = (f: string) => JSON.parse(readFileSync(`${L.theleague.dataPath}/mfl-feeds/2025/${f}`, 'utf8'));
  it('says nothing about the route before the title bracket can be read', () => {
    const args = { leagueSlug: 'theleague', feed: read('playoff-brackets.json'), weeklyResults: { weeks: [] }, week: 14, fid: '0012' };
    const p = playoffPath(args);
    expect(p === null || p.titleBracket).toBe(true);
  });
  it('takes a score the bracket lacks from the weekly results', () => {
    const feed = JSON.parse(JSON.stringify(read('playoff-brackets.json')).replace(/"points":"[^"]*"/g, '"points":""'));
    const p = playoffPath({ leagueSlug: 'theleague', feed, weeklyResults: read('weekly-results.json'), week: 16, fid: '0012' })!;
    expect(p.steps.map((x) => [x.mine, x.result])).toEqual(pathOf('theleague', 16, '0012').steps.map((x) => [x.mine, x.result]));
  });
});
