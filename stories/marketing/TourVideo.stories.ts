import TourVideo from '../../src/components/shared/marketing/TourVideo.astro';
import { OVERVIEW, PAGE_TOURS } from '../../src/data/what-you-get';
import { themeModes } from '../../.storybook/modes';
import '../../src/styles/soft-premium.css';

/**
 * The upright video card on /what-you-get, before it is played: the poster,
 * the play badge and the length. Nothing but the poster loads until a visitor
 * presses play, so the still state is the one worth pinning.
 */
export default {
  title: 'Marketing/TourVideo',
  component: TourVideo,
  parameters: { chromatic: { modes: themeModes } },
};

export const Overview = {
  args: { video: OVERVIEW, label: 'What your league gets, an overview', eager: true },
};

export const OnePage = {
  args: { video: PAGE_TOURS[0], label: PAGE_TOURS[0].eyebrow, eager: true },
};
