import PlayoffRoundHero from '../../src/components/shared/playoff-heroes/PlayoffRoundHero.astro';
import { AFL_ROUND_BRAND } from '../../src/components/shared/playoff-heroes/round-hero-brand';
import { wildCardView, resolvePath } from '../fixtures/playoff-round';

/**
 * The playoff round hero both leagues show (Brandon, 2026-12-11: "the same
 * hero type"): it picks Wild Card, Semifinals or the Title Game from the
 * resolved round, and wears the league's own mark and Playoffs link.
 */
export default {
  title: 'Playoff Heroes/PlayoffRoundHero',
  component: PlayoffRoundHero,
  parameters: { layout: 'fullscreen' },
};

export const TheLeague = { args: { view: wildCardView, r: resolvePath } };

export const Afl = {
  args: { view: { ...wildCardView, label: 'Conference Playoffs' }, r: resolvePath, brand: AFL_ROUND_BRAND },
};
