import AdminViewAsBar from '../../src/components/shared/package-league/AdminViewAsBar.astro';
import { themeModes } from '../../.storybook/modes';

/**
 * The platform admin's "View as owner" picker at the top of a package
 * league's homepage. Picking a team reloads the page with `?viewAs=`.
 */
export default {
  title: 'Shared/Package league/Admin View As Bar',
  component: AdminViewAsBar,
  parameters: { layout: 'padded', chromatic: { modes: themeModes } },
};

const teams = ['Freeze', 'Barracudas', 'KitKats', 'Jockeys', 'Hoosiers'].map((name, i) => ({
  franchiseId: String(i + 1).padStart(4, '0'),
  name,
}));

export const Myself = { args: { teams, viewingAs: null } };
export const ViewingAsOwner = { args: { teams, viewingAs: '0001' } };
