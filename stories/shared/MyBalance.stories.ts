import MyBalance from '../../src/components/shared/books/MyBalance';
import '../../src/styles/books.css';
import { themeModes } from '../../.storybook/modes';
import { owner } from '../fixtures/books';

/** An owner's own balance (/my-balance), with the pay buttons or the wait for the commissioner. */
export default {
  title: 'Shared/Books/MyBalance',
  component: MyBalance,
  parameters: { renderer: 'react', layout: 'padded', chromatic: { modes: themeModes } },
};

export const Owes = { args: { leagueSlug: 'theleague', initial: owner('0001') } };
export const WaitingToConfirm = { args: { leagueSlug: 'theleague', initial: owner('0002') } };
export const PaidWithAPrize = { args: { leagueSlug: 'theleague', initial: owner('0003') } };
