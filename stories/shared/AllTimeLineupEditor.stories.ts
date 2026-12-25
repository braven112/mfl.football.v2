import AllTimeLineupEditor from '../../src/components/shared/league-history/AllTimeLineupEditor.astro';
import { themeModes } from '../../.storybook/modes';

/**
 * The All-Time Tournament lineup editor: one row per lineup spot, each with
 * every real game its player could be drawn from, a cap meter and the
 * second-chance choice. Swapping players needs the page's script, so the
 * stories show the server's first paint.
 */
export default {
  title: 'Shared/League History/AllTimeLineupEditor',
  component: AllTimeLineupEditor,
  parameters: { chromatic: { modes: themeModes } },
};

const season = (pid: string, year: number, name: string, position: string, games: number[]) => {
  const mean = games.reduce((a, g) => a + g, 0) / games.length;
  return {
    key: `${pid}|${year}`,
    pid,
    year,
    name,
    position,
    games,
    avg: Math.round(mean * 10) / 10,
    spread: Math.round(Math.sqrt(games.reduce((a, g) => a + (g - mean) ** 2, 0) / games.length) * 10) / 10,
    low: Math.min(...games),
    high: Math.max(...games),
  };
};

const pool = [
  season('13116', 2018, 'Patrick Mahomes', 'QB', [28, 31, 24, 40, 22, 35, 29, 26]),
  season('13604', 2019, 'Christian McCaffrey', 'RB', [31, 8, 27, 24, 47, 9, 22, 30]),
  season('12175', 2020, 'Travis Kelce', 'TE', [15, 18, 17, 14, 19, 16, 18, 15]),
];
const spot = (key: string) => ({ key, label: key, positions: [key], flex: false });
const lineup = { picks: pool.map((p) => p.key), second: pool[1].key };
const args = {
  leagueSlug: 'theleague',
  spots: ['QB', 'RB', 'TE'].map(spot),
  pool,
  identities: { '12175': { nflEspnId: '15847', nflTeam: 'KC' } },
  lineup,
  best: lineup,
};

export const BestLineup = { args: { ...args, saved: false } };
export const Saved = { args: { ...args, saved: true } };
export const ReadOnly = { args: { ...args, saved: false, readOnly: 'This is a practice view, so saving is off.' } };
