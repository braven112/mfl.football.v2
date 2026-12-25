import AllTimeLineupPanel from '../../src/components/shared/league-history/AllTimeLineupPanel.astro';
import { themeModes } from '../../.storybook/modes';

/**
 * The All-Time Tournament's cap meter and second-chance choice on the Set
 * Lineup page. The page's controller keeps them current, so the stories show
 * the server's first paint.
 */
export default {
  title: 'Shared/League History/AllTimeLineupPanel',
  component: AllTimeLineupPanel,
  parameters: { chromatic: { modes: themeModes } },
};

const starter = (id: string, name: string, projection: number, games: number[]) => ({
  id,
  name,
  projection,
  season: { pid: id, year: 2020, games, spread: 8, low: Math.min(...games), high: Math.max(...games) },
});
const starters = [
  starter('1', 'Patrick Mahomes', 29.4, [28, 31, 24, 40, 22]),
  starter('2', 'Christian McCaffrey', 27.1, [31, 8, 27, 24, 47]),
  starter('3', 'Travis Kelce', 16.5, [15, 18, 17, 14, 19]),
];
const args = { starters, second: '2', rulesHref: '#' };

export const UnderTheCap = { args };
export const OverTheCap = { args: { ...args, starters: [...starters, starter('4', 'Everyone Else', 95, [90, 100])] } };
