import PrizesCard from '../../src/components/shared/playoffs/PrizesCard.astro';
import { themeModes } from '../../.storybook/modes';

const icon = '/assets/theleague/icons/pigskins.png';
const pigskins = { id: '0001', name: 'Pacific Pigskins', icon };
const noLogo = { id: '0002', name: 'Da Dangsters' };

export default {
  title: 'Shared/PrizesCard',
  component: PrizesCard,
  parameters: { chromatic: { modes: themeModes } },
};

export const Projected = {
  args: {
    subtitle: 'Projected prize money',
    stillPlaying: ['0002'],
    sections: [
      {
        title: 'Season Payouts',
        lines: [
          { label: 'Champion', amount: 300 },
          { label: 'Wild Card', amount: 100, team: pigskins, projected: true },
        ],
      },
      {
        title: 'Weekly High Scores',
        lines: [
          { label: 'Week 1 High Score', amount: 3, team: noLogo, detail: '164.35 pts' },
          { label: 'Week 2 High Score', amount: 3, team: pigskins, detail: '146.37 pts' },
        ],
      },
    ],
  },
};
