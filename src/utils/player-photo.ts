/**
 * What a surface does with a player's photo once it has the URL: walk the
 * fallbacks when it 404s, or show a transparent cutout and nothing else.
 *
 * The photo itself comes from the player map (`getPlayerMap(year)`); this is
 * the only other place that turns an id into a photo URL, for the few faces
 * the map cannot hold (a defense's star has an ESPN id and no MFL id).
 * Guard: tests/player-photo-guard.test.ts.
 */
import {
  buildHeadshotOnerror,
  getCollegeHeadshot,
  getPlayerHeadshot,
  getPlayerImageUrl,
  isPlaceholderHeadshot,
} from '../constants/roster-constants';
import { buildNoHeadshotPlaceholder } from './nfl-team-colors';
import { isEspnCdnUrl } from './espn-cdn';

export interface PhotoPlayer {
  mflId?: string | null;
  espnId?: string | null;
  headshot?: string | null;
  nflTeam?: string | null;
  position?: string | null;
}

/**
 * Every photo worth trying for a player, best first: his headshot, ESPN's
 * college photo, MFL's photo, then the team-colored silhouette.
 */
export function headshotChain(player?: PhotoPlayer | null, placeholder?: string): string[] {
  const mflId = player?.mflId ?? undefined;
  const espnId = player?.espnId ?? undefined;
  return [
    ...new Set([
      isPlaceholderHeadshot(player?.headshot) ? getPlayerHeadshot(mflId, espnId) : player!.headshot!,
      espnId ? getCollegeHeadshot(espnId) : '',
      mflId ? getPlayerImageUrl(mflId) : '',
      placeholder ?? buildNoHeadshotPlaceholder(player?.nflTeam ?? ''),
    ]),
  ].filter(Boolean);
}

/** `src` and `onerror` for a server-rendered `<img>`: spread them, `<img {...headshotAttrs(player)} />`. */
export function headshotAttrs(player: PhotoPlayer): { src: string; onerror: string } {
  return {
    src: headshotChain(player)[0],
    onerror: buildHeadshotOnerror(player.mflId ?? undefined, player.espnId ?? undefined, player.nflTeam ?? ''),
  };
}

/** `onError` for a React `<img>`: move to the next photo in the chain, stopping at the last. */
export function showNextHeadshot(img: HTMLImageElement, player?: PhotoPlayer | null, placeholder?: string): void {
  const chain = headshotChain(player, placeholder);
  const next = chain[chain.indexOf(img.getAttribute('src') ?? '') + 1];
  if (next) img.src = next;
}

/**
 * The transparent cutout for a player, or null when there is none: a team
 * defense is a crest, and MFL's JPG has a baked-in background.
 */
export function resolveCutoutUrl(player?: PhotoPlayer | null): string | null {
  if (!player || (player.position || '').toUpperCase() === 'DEF') return null;
  // A caller-resolved headshot is authoritative: when it isn't an ESPN URL
  // (the avatar already fell back to MFL's JPG), don't re-derive the bad one.
  const url = player.headshot || (player.espnId ? getPlayerHeadshot(undefined, player.espnId) : '');
  return isEspnCdnUrl(url) ? url : null;
}

/** The one fallback a cutout has: the same player's college cutout. Null when there is nothing left to try. */
export function collegeCutout(cutout?: string | null): string | null {
  const espnId = cutout?.match(/\/nfl\/players\/full\/(\d+)\.png$/)?.[1];
  return espnId ? getCollegeHeadshot(espnId) : null;
}

/** Inline `onerror` for a server-rendered cutout: the college cutout, then hidden. */
export function buildCutoutOnerror(cutout?: string | null): string {
  const hide = "this.onerror=null;this.style.visibility='hidden'";
  const college = collegeCutout(cutout);
  return college ? `this.onerror=function(){${hide}};this.src='${college}'` : hide;
}

/** Stand-ins for the ids in {@link clientPhotoTemplates}. Digits, because they pass through the same checks an id does. */
export const TEMPLATE_IDS = { mfl: '1111111111', espn: '2222222222' };

/** The strings `PlayerPhotoClient.astro` fills in for scripts that cannot import this file. */
export function clientPhotoTemplates(placeholder: string) {
  const build = (espnId?: string) => {
    const src = getPlayerHeadshot(TEMPLATE_IDS.mfl, espnId);
    return {
      src,
      onerror: buildHeadshotOnerror(TEMPLATE_IDS.mfl, espnId, undefined, placeholder),
      cutoutOnerror: buildCutoutOnerror(src),
    };
  };
  return { espn: build(TEMPLATE_IDS.espn), mfl: build() };
}
