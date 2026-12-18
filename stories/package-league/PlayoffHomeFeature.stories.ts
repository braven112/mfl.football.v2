import PlayoffHomeFeature from '../../src/components/shared/package-league/PlayoffHomeFeature.astro';
import { themeModes } from '../../.storybook/modes';

/**
 * The top of a pay-per-page league's homepage (Archie's): the combined-score
 * playoff race beside the Boss Bowl. Before kickoff the race lists the field
 * by seed; once a week starts it shows totals and the money places.
 */
export default {
  title: 'Shared/Package league/Playoff Home Feature',
  component: PlayoffHomeFeature,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

const names = ['Tombstones', 'Hoosiers', 'Chickens', 'Monsters', 'Crushers', 'Deadly', 'Monkeys', 'KitKats', 'Yetis', 'Goats'];
const teams = Object.fromEntries(names.map((name, i) => [String(i + 1).padStart(4, '0'), { name }]));
const prizes = [2000, 1500, 1000, 500];
const weeks = [15, 16, 17];

const rows = (started: boolean) =>
  names.map((_, i) => ({
    id: String(i + 1).padStart(4, '0'),
    seed: i + 1,
    tier: i < 3 ? ('leader' as const) : ('wildCard' as const),
    weekPoints: started ? [180 - i * 6.3, null, null] : [null, null, null],
    total: started ? Math.round((180 - i * 6.3) * 10) / 10 : 0,
    rank: i + 1,
    move: null,
    playersLeft: started ? 3 : 9,
    projectedTotal: 0,
    projectedRank: i + 1,
    prize: started ? (prizes[i] ?? 0) : 0,
  }));

const view = (started: boolean) => ({
  rows: rows(started),
  currentWeek: started ? 15 : null,
  started,
  complete: false,
  moneyLine: 0,
  moneyLineProjected: 0,
  paidPlaces: 4,
});

const base = {
  teams,
  weeks,
  prizes,
  kickoffText: 'Thursday, Dec 17',
  qualifiersAfterWeek: 14,
  playoffHref: '#playoff-standings',
  contest: { name: 'Matt MacGillivray Boss Bowl', shortName: 'Boss Bowl', prizes: [500, 250, 250] },
  bossBowlHref: '#boss-bowl',
};

/** The field is set; Week 15 has not kicked off. */
export const BeforeKickoff = {
  args: { ...base, view: view(false), weekState: { 15: 'upcoming', 16: 'upcoming', 17: 'upcoming' } },
};

/** Week 15 live: totals, the paid places and the money line. */
export const WeekLive = {
  args: { ...base, view: view(true), weekState: { 15: 'live', 16: 'upcoming', 17: 'upcoming' } },
};

/** Before the qualifying week ends: no field yet. */
export const FieldNotSet = {
  args: { ...base, view: null, weekState: { 15: 'upcoming', 16: 'upcoming', 17: 'upcoming' } },
};
