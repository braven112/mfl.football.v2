import LeagueLogo from '../../src/components/shared/LeagueLogo.astro';
import { getLeagueBySlug } from '../../src/config/leagues';
import { themeModes } from '../../.storybook/modes';

/** A league's own mark, light cut or dark cut by theme. The args pick the league. */
export default {
  title: 'Theming/LeagueLogo',
  component: LeagueLogo,
  parameters: { chromatic: { modes: themeModes } },
};

const story = (slug: string) => ({ args: { logo: getLeagueBySlug(slug)!.logo } });

export const TheLeague = story('theleague');
export const Afl = story('afl-fantasy');
