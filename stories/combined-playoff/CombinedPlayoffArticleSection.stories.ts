import CombinedPlayoffArticleSection from '../../src/components/shared/combined-playoff/CombinedPlayoffArticleSection.astro';
import { themeModes } from '../../.storybook/modes';
import { playoffRace, playoffRaceFinal, playoffRaceTeams } from '../fixtures/combined-playoff';

/**
 * The combined-playoff Saturday preview (Archie's): `Top` is the race board
 * with the money line (the hometown map needs live hometowns, so it draws
 * nothing here); `Cards` is the contenders' cards and the Skins box; `Final`
 * is the Skins-finale edition after the playoffs end.
 */
export default {
  title: 'Shared/Combined Playoff/Article Visuals',
  component: CombinedPlayoffArticleSection,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

const base = { race: playoffRace, teams: playoffRaceTeams, leagueSlug: 'archies', standingsHref: '/archies/playoff-standings', live: false };

export const Top = { args: { ...base, part: 'top' } };
export const Cards = { args: { ...base, part: 'cards' } };
export const Final = { args: { ...base, race: playoffRaceFinal, part: 'top' } };
