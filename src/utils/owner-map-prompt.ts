/**
 * Who gets nudged to set their Owner Map city (Brandon, 2026-12-19).
 *
 * The map stays out of the league menus. Instead, a signed-in owner whose
 * team's city the OWNER has not chosen is shown a prompt: on the homepage
 * (OwnerMapCityPrompt) and at the foot of every league article
 * (OwnerMapArticleLink).
 *
 * "Not chosen by the owner" covers two cases, and they read differently:
 *   - 'pick'    — the team has no hometown at all.
 *   - 'confirm' — the commissioner placed the team (the paste-in import, or
 *                 the picker on someone else's team). The owner has never
 *                 said it is right, so we ask; "Looks right" re-saves the
 *                 same place as the owner's own choice, and the prompt ends.
 *
 * An owner who saved their own team's city — including a commissioner saving
 * their OWN team (see /api/owner-map/hometown) — is never prompted again.
 */
import type { StoredHometown } from './owner-hometowns';

export type OwnerMapPromptState = 'pick' | 'confirm' | null;

export function ownerMapPromptState(hometown: Pick<StoredHometown, 'setBy'> | null | undefined): OwnerMapPromptState {
  if (!hometown) return 'pick';
  return hometown.setBy === 'owner' ? null : 'confirm';
}

/** The Owner Map path that opens the picker on the viewer's own team. */
export const OWNER_MAP_PICK_QUERY = '?pick=mine';

/** localStorage key for the homepage prompt's "Not now", per league (both leagues have a franchise 0001). */
export const ownerMapPromptDismissKey = (leagueSlug: string) => `owner-map-prompt-dismissed:${leagueSlug}`;

/** How long "Not now" hides the homepage prompt. The article link is never hidden. */
export const OWNER_MAP_PROMPT_SNOOZE_DAYS = 14;
