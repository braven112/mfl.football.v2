import HistoryAllTimeTeam from '../../src/components/shared/league-history/HistoryAllTimeTeam.astro';
import { themeModes } from '../../.storybook/modes';
import { variantKey } from '../../src/utils/league-history/all-time-team.mjs';

/**
 * A franchise's all-time team: the best player it ever had at each spot of
 * the league's MFL lineup, with pills for Career / Best season, Starts only /
 * All points, Regular season / With playoffs and Total points / Per game. The pills are radio inputs,
 * so every combination is in the markup and CSS shows one.
 */
export default {
  title: 'Shared/League History/HistoryAllTimeTeam',
  component: HistoryAllTimeTeam,
  parameters: { chromatic: { modes: themeModes } },
};

const pick = (pid: string, name: string, position: string, points: number, firstYear: number, lastYear: number, weeks: number) => ({
  pid,
  name,
  position,
  points,
  avg: Math.round((points / weeks) * 100) / 100,
  weeks,
  firstYear,
  lastYear,
  seasons: lastYear - firstYear + 1,
  year: null,
});

const career = [
  { slot: { key: 'QB', label: 'QB' }, player: pick('13116', 'Patrick Mahomes', 'QB', 2412.6, 2018, 2026, 140) },
  { slot: { key: 'RB', label: 'RB' }, player: pick('13604', 'Christian McCaffrey', 'RB', 1820.4, 2017, 2024, 98) },
  { slot: { key: 'WR', label: 'WR' }, player: pick('13589', 'Cooper Kupp', 'WR', 1350.2, 2017, 2023, 81) },
  { slot: { key: 'TE', label: 'TE' }, player: pick('12175', 'Travis Kelce', 'TE', 2666.3, 2014, 2025, 146) },
  { slot: { key: 'PK', label: 'K' }, player: pick('12956', 'Justin Tucker', 'PK', 980.4, 2013, 2023, 120) },
  { slot: { key: 'DEF', label: 'DEF' }, player: pick('0512', 'Baltimore Ravens', 'DEF', 812.0, 2015, 2025, 90) },
  { slot: { key: 'FLEX1', label: 'Flex' }, player: pick('13130', 'Davante Adams', 'WR', 1290.0, 2016, 2023, 88) },
  { slot: { key: 'FLEX2', label: 'Flex' }, player: pick('14836', 'Jonathan Taylor', 'RB', 1104.5, 2020, 2025, 70) },
  { slot: { key: 'FLEX3', label: 'Flex' }, player: null },
];

const teams = Object.fromEntries(
  ['career', 'season'].flatMap((m) =>
    ['starts', 'all'].flatMap((p) =>
      ['regular', 'playoffs'].flatMap((w) => ['total', 'avg'].map((r) => [variantKey(m, p, w, r), career])),
    ),
  ),
);

export const Default = {
  args: {
    teams,
    identities: { '0512': { nflTeam: 'BAL' }, '12175': { nflEspnId: '15847', nflTeam: 'KC' } },
  },
};
