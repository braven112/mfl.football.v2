import LeagueBooks from '../../src/components/shared/books/LeagueBooks';
import '../../src/styles/books.css';
import { themeModes } from '../../.storybook/modes';
import { commissioner, commissionerBeforeSetup } from '../fixtures/books';

/** The commissioner's books (/admin/accounting): who owes, who says they paid, and setup. */
export default {
  title: 'Shared/Books/LeagueBooks',
  component: LeagueBooks,
  parameters: { renderer: 'react', layout: 'padded', chromatic: { modes: themeModes } },
};

export const CollectingDues = { args: { leagueSlug: 'theleague', initial: commissioner } };
export const FirstSetup = { args: { leagueSlug: 'theleague', initial: commissionerBeforeSetup } };
