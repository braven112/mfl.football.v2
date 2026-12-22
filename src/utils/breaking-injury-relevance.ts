/**
 * Which injury posts may take the homepage hero as BREAKING news.
 *
 * Doc Rivers tags every rostered player's move to Out / IR / Suspended as
 * `tier: 'breaking'`, and the breaking-story hero takes any breaking post from
 * the last 48 hours — so every designation change in the league led the
 * homepage. Brandon's rule (Dec 2026, replacing the Nov 2026 "own team or
 * top-5 star" rule): an injury leads the hero ONLY for a signed-in owner whose
 * own roster has the player. Signed-out visitors and other owners never see an
 * injury there; it stays in the Schefter feed. Non-injury breaking posts
 * (trades, auction wins) are untouched.
 */

export interface BreakingViewer {
  /** The SIGNED-IN viewer's franchise in THIS league (session-scoped), or null. */
  franchiseId: string | null | undefined;
  /**
   * Who rosters a player NOW, as a list (an AFL player is routinely rostered
   * in both conferences). When given, it alone decides, so a player the owner
   * has since dropped no longer leads his hero. Without it, the post's own
   * `franchiseIds` — the owner when Doc filed it — decide.
   */
  ownersOf?: (playerId: string) => readonly string[];
}

/**
 * May this breaking post lead the hero for this viewer? Non-injury posts
 * always may; an injury post only when the signed-in viewer rosters the player.
 */
export function isBreakingPostForViewer(post: any, viewer: BreakingViewer): boolean {
  if (post?.type !== 'injury') return true;
  const fid = viewer.franchiseId ? String(viewer.franchiseId) : '';
  if (!fid) return false;
  const playerIds: string[] = Array.isArray(post.playerIds) ? post.playerIds.map(String) : [];
  if (viewer.ownersOf) {
    return playerIds.some((id) => viewer.ownersOf!(id).map(String).includes(fid));
  }
  const franchiseIds: string[] = Array.isArray(post.franchiseIds) ? post.franchiseIds.map(String) : [];
  return franchiseIds.includes(fid);
}
