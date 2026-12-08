import AnchorNav from '../../src/components/shared/AnchorNav.astro';
import { allModes } from '../../.storybook/modes';

/**
 * The section list a long rules page carries: a sticky sidebar on wide
 * screens (1280px and up) and a floating Menu button that opens the list as
 * a sheet below that. TheLeague's and the AFL's /rules both render it.
 */
export default {
  title: 'Shared/Anchor Nav',
  component: AnchorNav,
  parameters: { chromatic: { modes: allModes } },
};

export const Default = {
  args: {
    title: 'Quick Navigation',
    links: [
      { id: 'league-information', label: 'League Information' },
      { id: 'important-dates', label: 'Important Dates' },
      { id: 'trades', label: 'Trades' },
      { id: 'game-tiebreakers', label: 'Game Tiebreakers' },
      { id: 'standings-tiebreakers', label: 'Standings Tiebreakers' },
      { id: 'playoff-structure', label: 'Playoff Structure' },
      { id: 'payouts', label: 'Payouts' },
    ],
  },
};
