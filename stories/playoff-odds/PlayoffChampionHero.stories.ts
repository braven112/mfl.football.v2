import PlayoffChampionHero from '../../src/components/shared/playoffs/PlayoffChampionHero.astro';
import { themeModes } from '../../.storybook/modes';

const champion = {
  year: 2026,
  title: 'AFL Championship',
  winner: { id: '0007', name: 'Mariachi Ninjas' },
  loser: { id: '0001', name: 'Smokane FC' },
  winnerScore: 142.35,
  loserScore: 128.9,
};

/** The homepage hero the week after the title game: the champion, the score, the confetti art on its own panel. */
export default {
  title: 'Shared/Playoff Odds/Champion Hero',
  component: PlayoffChampionHero,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

export const Champion = { args: { champion, href: '/afl-fantasy/playoffs' } };
export const YouWon = { args: { champion, href: '/afl-fantasy/playoffs', myTeamId: '0007' } };
