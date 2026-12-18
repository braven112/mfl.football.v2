import TeamInfoKit from '../../src/components/shared/branding/TeamInfoKit.astro';
import { themeModes } from '../../.storybook/modes';

/**
 * "Fill in every team at once" — the three-step card at the top of the
 * commissioner's Team Branding page: download the team file, have an AI
 * assistant fill it in, upload it back. The change review and error list
 * are drawn by the client script after an upload, so the story pins the
 * resting card: the step grid (three across, one column on phones) and the
 * copyable prompt, in both themes.
 */
export default {
  title: 'Shared/Branding/Team info kit',
  component: TeamInfoKit,
  parameters: { chromatic: { modes: themeModes } },
};

export const Archies = {
  args: { leagueSlug: 'archies' },
};
