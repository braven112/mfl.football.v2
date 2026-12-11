import PlayoffTitleOdds from '../../src/components/shared/playoffs/PlayoffTitleOdds.astro';
import { themeModes } from '../../.storybook/modes';
import { titleOddsTeams as teams, titleOdds as odds } from '../fixtures/playoff-title-odds';

/** Each team still alive, with its chance to win the bracket (season scoring blended with this week's projections). */
export default {
  title: 'Shared/Playoff Odds/Title Odds',
  component: PlayoffTitleOdds,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

export const ChanceToWinItAll = {
  args: { bracketId: '1', title: 'TheLeague Championship', odds, teams, myTeamId: '0001', isTitle: true, limit: 4 },
};

export const SideBracket = {
  args: { bracketId: '2', title: 'Toilet Bowl', odds, teams, limit: 8 },
};
