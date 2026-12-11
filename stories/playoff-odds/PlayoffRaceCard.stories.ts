import PlayoffRaceCard from '../../src/components/shared/playoffs/PlayoffRaceCard.astro';
import { themeModes } from '../../.storybook/modes';
import { titleOddsTeams as teams, titleOdds as odds } from '../fixtures/playoff-title-odds';

export default {
  title: 'Shared/Playoff Odds/Homepage Race Card',
  component: PlayoffRaceCard,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

/** The homepage card: top four, the rest behind Show all, and a link to the bracket. No live refresh in a story (no game in progress). */
export const HomepageRaceCard = {
  args: {
    data: {
      leagueId: '0',
      year: 2026,
      spec: { currentWeek: null, games: [], strength: {}, finals: {} },
      initial: { games: {}, titleOdds: { '1': odds } },
      title: { bracketId: '1', name: 'TheLeague Championship', odds },
      teams,
      mine: null,
      bracketPath: '/playoffs',
    },
    bracketHref: '#',
    myTeamId: '0001',
  },
};
