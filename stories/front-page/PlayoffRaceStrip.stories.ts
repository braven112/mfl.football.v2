import PlayoffRaceStrip from '../../src/components/shared/front-page/PlayoffRaceStrip.astro';
import { themeModes } from '../../.storybook/modes';

/**
 * The header strip during a combined-score playoff (Archie's Weeks 15-17):
 * the playoff race in place of MFL's filler head-to-head games.
 */
export default {
  title: 'Shared/Front page/Playoff Race Strip',
  component: PlayoffRaceStrip,
  parameters: { layout: 'fullscreen', chromatic: { modes: themeModes } },
};

const names = ['Jockeys', 'Tigers', 'Spiders', 'Phantoms', 'Freeze', 'Chargers', 'Crushers', 'Monsters', 'Goats', 'Chickens', 'Nemesis', 'Tombstones', 'Deadly', 'Hoosiers'];
const teams = Object.fromEntries(names.map((name, i) => [String(i + 1).padStart(4, '0'), { name, href: '#' }]));

const view = (started: boolean) => ({
  rows: names.map((_, i) => ({
    id: String(i + 1).padStart(4, '0'),
    seed: i + 1,
    tier: 'wildCard' as const,
    weekPoints: [started ? 34 - i * 2.1 : null, null, null],
    total: started ? Math.round((34 - i * 2.1) * 10) / 10 : 0,
    rank: i + 1,
    move: null,
    playersLeft: 8,
    projectedTotal: 0,
    projectedRank: i + 1,
    prize: 0,
  })),
  currentWeek: started ? 15 : null,
  started,
  complete: false,
  moneyLine: 0,
  moneyLineProjected: 0,
  paidPlaces: 4,
});

/** Week 15 live: totals, gold for the paid places, a rule at the money line. */
export const WeekLive = {
  args: { view: view(true), teams, weekLabel: 'Week 15', stateLabel: 'Live', href: '#playoff-standings', mine: '0013' },
};

/** The field is set; Week 15 has not kicked off, so places show seeds. */
export const BeforeKickoff = {
  args: { view: view(false), teams, weekLabel: 'Week 15', stateLabel: 'Up next', href: '#playoff-standings' },
};
