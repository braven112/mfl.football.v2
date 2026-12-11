/**
 * What a playoff round hero needs from its league: the league mark (light and
 * dark cuts) and its Playoffs page. TheLeague and the AFL render the same
 * round heroes (Brandon, 2026-12-11: "the same hero type").
 */
export interface RoundHeroBrand {
  logo: string;
  logoDark: string;
  /** League-relative path of the Playoffs page, resolved by the hero's `r`. */
  playoffsPath: string;
}

export const THELEAGUE_ROUND_BRAND: RoundHeroBrand = {
  logo: '/assets/logos/theleague-logo.svg',
  logoDark: '/assets/logos/theleague-logo-dark.svg',
  playoffsPath: '/theleague/playoffs',
};

export const AFL_ROUND_BRAND: RoundHeroBrand = {
  logo: '/assets/logos/afl-logo.svg',
  logoDark: '/assets/logos/afl-logo-dark.svg',
  playoffsPath: '/afl-fantasy/playoffs',
};
