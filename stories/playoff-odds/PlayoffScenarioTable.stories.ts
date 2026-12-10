import PlayoffScenarioTable from '../../src/components/shared/playoff-odds/PlayoffScenarioTable.astro';
import { themeModes } from '../../.storybook/modes';
import { aflScenarios, scenarioTeamOf } from '../fixtures/playoff-scenarios';

/** Final week of the regular season: each team's seed with a win and with a loss, every scenario behind a tap. */
export default {
  title: 'Shared/Playoff Odds/Scenario Table',
  component: PlayoffScenarioTable,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

export const AflFinalWeek = { args: { scenarios: aflScenarios, teamOf: scenarioTeamOf } };
