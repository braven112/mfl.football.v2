import PlayoffScenarioGenerator from '../../src/components/shared/playoff-odds/PlayoffScenarioGenerator.astro';
import { themeModes } from '../../.storybook/modes';
import { aflScenarios, scenarioTeamOf } from '../fixtures/playoff-scenarios';

/** The scenario generator: pick the winner of each game that matters and the field fills in. */
export default {
  title: 'Shared/Playoff Odds/Scenario Generator',
  component: PlayoffScenarioGenerator,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

export const AflFinalWeek = { args: { scenarios: aflScenarios, teamOf: scenarioTeamOf, leagueSlug: 'afl-fantasy' } };
