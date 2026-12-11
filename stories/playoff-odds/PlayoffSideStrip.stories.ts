import PlayoffSideStrip from '../../src/components/shared/playoffs/PlayoffSideStrip.astro';
import { themeModes } from '../../.storybook/modes';

const team = (id: string, name: string, score?: number) => ({ id, name, score });
const strip = {
  name: 'The NIT',
  week: 15,
  view: 'toilet',
  games: [
    { key: '6-1', status: 'live', home: team('0001', 'Drunk Indians', 64.2), away: team('0002', 'The Show', 51.8) },
    { key: '6-2', status: 'live', home: team('0003', 'Da Dangsters', 40.1), away: team('0004', 'Micks', 47.5) },
    { key: '6-3', status: 'scheduled', home: team('0005', 'Fullybaked'), away: team('0006', 'Avenging Amish') },
    { key: '6-4', status: 'scheduled', home: team('0007', 'Titsburgh'), away: team('0008', 'Computer Jocks') },
    { key: '6-5', status: 'scheduled', home: team('0009', 'No Soup For You'), away: team('0010', 'Badd Boys') },
  ],
};

/** A side event's games this week (the AFL's NIT), the slim card under the homepage hero. */
export default {
  title: 'Shared/Playoff Odds/Side Strip',
  component: PlayoffSideStrip,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

export const ThisWeek = { args: { strip, href: '/afl-fantasy/playoffs?view=toilet', myTeamId: '0004' } };
