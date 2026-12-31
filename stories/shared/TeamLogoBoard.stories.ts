import TeamLogoBoard from '../../src/components/shared/team-logos/TeamLogoBoard.astro';
import { themeModes } from '../../.storybook/modes';

/**
 * The commissioner's side of a team-logo drive, on Team Branding: the look,
 * the invite, how many teams have sent a logo, and one row per team. The list
 * opens on whatever needs the commissioner most, so each story pins a stage.
 */
export default {
  title: 'Shared/Branding/Team logo board',
  component: TeamLogoBoard,
  parameters: { chromatic: { modes: themeModes } },
};

const teams = ['Rhinos', 'Lions', 'Walruses', 'Hydras'].map((name, i) => ({
  franchiseId: `000${i + 1}`,
  name,
  icon: `/assets/archies/icons/000${i + 1}.webp`,
}));
const sent = (art: string, status: string, extra = {}) => ({
  icon: `/assets/logo-maker/${art}.webp`,
  master: `/assets/logo-maker/${art}.webp`,
  status,
  from: 'owner',
  at: '2027-01-04T18:00:00Z',
  ...extra,
});
const look = { style: 'crest', ground: 'cutout', direction: 'Thick black outlines', due: '2027-01-20' };
const args = { leagueSlug: 'archies', teams };

export const BeforeItStarts = {
  args: { ...args, drive: { look: { style: '', ground: 'cutout', direction: '', due: '' }, started: false, submissions: {}, onMfl: {} } },
};

export const ToReview = {
  args: {
    ...args,
    drive: { look, started: true, submissions: { '0001': sent('maryville', 'submitted'), '0003': sent('walruses', 'approved') }, onMfl: {} },
  },
};

export const SentBack = {
  args: { ...args, drive: { look, started: true, submissions: { '0003': sent('walruses', 'returned', { note: 'Bigger tusks, please' }) }, onMfl: {} } },
};

export const ChangedSince = {
  args: {
    ...args,
    teams: teams.slice(2, 3),
    drive: { look, started: true, submissions: { '0003': sent('walruses', 'approved', { publishedAt: '2027-01-05T18:00:00Z', replaced: 'old' }) }, onMfl: {} },
  },
};

export const OnMfl = {
  args: {
    ...args,
    teams: teams.map((t) => (t.name === 'Walruses' ? { ...t, icon: '/assets/logo-maker/walruses.webp' } : t)),
    drive: {
      look, started: true, submissions: { '0003': sent('walruses', 'approved') },
      onMfl: { '0001': { art: 'x', was: { icon: 'y', logo: 'y' }, landed: true } },
    },
  },
};

export const StorageDown = { args: { ...args, drive: null } };
