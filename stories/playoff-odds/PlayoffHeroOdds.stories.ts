import PlayoffHeroOdds from '../../src/components/shared/playoffs/PlayoffHeroOdds.astro';
import { themeModes } from '../../.storybook/modes';
import { titleOddsTeams as teams, titleOdds as odds } from '../fixtures/playoff-title-odds';

const rows = Object.entries(odds)
  .sort((a, b) => b[1] - a[1])
  .map(([id, p]) => ({ id, name: teams[id as keyof typeof teams].name, p }));

/** The title race as it sits inside a homepage playoff hero: best four, the viewer's team ringed. */
export default {
  title: 'Shared/Playoff Odds/Hero Odds Strip',
  component: PlayoffHeroOdds,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

export const TopFour = { args: { rows, myTeamId: '0001' } };

/** The viewer's team is alive but outside the top four: it takes the last chip. */
export const MineOutsideTop = { args: { rows, myTeamId: '0006' } };
