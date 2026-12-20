import ChampionsEditor from '../../src/components/shared/league-history/ChampionsEditor.astro';
import { themeModes } from '../../.storybook/modes';

/**
 * League History's Champions screen: one card per season, newest first. A
 * season MFL's own playoffs decided is locked and shows its result; every
 * other season offers champion and runner-up pickers from that season's own
 * teams. The save bar and error list are driven by the client script.
 */
const teams = [
  { franchiseId: '0001', name: 'Rhinos' },
  { franchiseId: '0002', name: 'Pirates' },
  { franchiseId: '0017', name: 'Kings' },
];

export default {
  title: 'Shared/League History/Champions editor',
  component: ChampionsEditor,
  parameters: { chromatic: { modes: themeModes } },
};

export const Archies = {
  args: {
    leagueSlug: 'archies',
    seasons: [
      { year: 2026, teams, champion: null, runnerUp: null, locked: false },
      { year: 2025, teams, champion: '0017', runnerUp: '0002', locked: false },
      { year: 2024, teams, champion: '0001', runnerUp: '0002', locked: true },
    ],
  },
};
