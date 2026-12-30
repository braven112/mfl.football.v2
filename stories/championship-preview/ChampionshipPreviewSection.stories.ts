import ChampionshipPreviewSection from '../../src/components/shared/championship-preview/ChampionshipPreviewSection.astro';
import { themeModes } from '../../.storybook/modes';
import { championshipPreview, championshipTeams } from '../fixtures/championship-preview';

/** The finalists' deep dive: `Top` leads the copy, `Sections` sits under it. */
export default {
  title: 'Shared/Championship Preview/Article Visuals',
  component: ChampionshipPreviewSection,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

const base = { preview: championshipPreview, teams: championshipTeams, leagueName: 'AFL', rivalriesBase: '/afl-fantasy/rivalries' };

export const Top = { args: { ...base, part: 'top' } };
export const Sections = { args: { ...base, part: 'sections' } };
