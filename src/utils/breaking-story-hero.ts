/**
 * The breaking-story hero's story, for ONE viewer of ONE league.
 *
 * Shared by every league whose hero profile climbs the `breaking-story` rung
 * (TheLeague, the AFL). The page asks this BEFORE resolving the hero, so the
 * resolver stays feed-free and takes a boolean (`hasBreakingStory`); the story
 * and its cast player then ride to `BreakingStoryHero`.
 *
 * Injury posts are filtered per viewer first (breaking-injury-relevance.ts):
 * an injury leads only the hero of a signed-in owner who rosters the player,
 * and only ONCE: the hero that actually renders it calls `markSeen()`, which
 * records it for that owner (breaking-injury-seen.ts), and later loads skip it.
 */
import type { CanonicalLeagueSlug } from '../config/leagues';
import { getLeagueBySlug } from '../config/leagues';
import { getOwnersByPlayer, preloadOffseasonHeroData, OWNERSHIP_FEEDS, selectBreakingStory, type BreakingStory } from './offseason-hero-data';
import { castStoryModel, type HeroModel } from './hero-casting';
import type { PlayerIdentity } from './player-map';
import { isBreakingPostForViewer } from './breaking-injury-relevance';
import { redisInjurySeenStore, type InjurySeenStore } from './breaking-injury-seen';

export interface ViewerBreakingStory {
  story: BreakingStory;
  model: HeroModel;
  /** The page's reference date (honors `?testDate=`), for the "N hrs ago" eyebrow. */
  referenceDate: Date;
  /**
   * Retire this story for the viewer. Present only for an injury (trades stay
   * up for their whole window). Call it where the hero ACTUALLY renders the
   * story — a higher rung (live games, the deadline) can outrank it, and a
   * story the owner never saw must not be spent.
   */
  markSeen?: () => Promise<void>;
}

export interface ViewerBreakingStoryInput {
  league: CanonicalLeagueSlug;
  posts: unknown[] | null | undefined;
  now: Date;
  /** The SIGNED-IN owner's franchise in this league (`franchiseIdForLeague`), or null. */
  viewerFranchiseId: string | null | undefined;
  /** The league year — MFL feed directories and ranking sources are keyed by it. */
  leagueYear: number;
  players: Map<string, PlayerIdentity>;
  windowHours?: number;
  /** Which injury stories this owner has already been shown. Defaults to Redis; tests inject one. */
  seenStore?: InjurySeenStore;
}

export async function resolveViewerBreakingStory(input: ViewerBreakingStoryInput): Promise<ViewerBreakingStory | null> {
  const { league, now, viewerFranchiseId, leagueYear, players, windowHours = 48 } = input;
  const posts = Array.isArray(input.posts) ? input.posts : [];
  if (posts.length === 0) return null;

  // Current ownership, as a LIST: an AFL player is routinely rostered in both
  // conferences, so the post's own franchiseIds can name only one. Only a
  // signed-in owner can see an injury here, so nobody else pays for the read.
  // Every roster status counts: the injured player is often on the owner's IR
  // or taxi squad by the time the post is read, and is still his.
  let ownersOf: ((playerId: string) => readonly string[]) | undefined;
  if (viewerFranchiseId) {
    await preloadOffseasonHeroData(league, [leagueYear], OWNERSHIP_FEEDS).catch(() => undefined);
    const owners = getOwnersByPlayer(leagueYear, league, { activeOnly: false });
    // No ownership data at all → fall back to the post's own franchiseIds.
    if (owners.size > 0) ownersOf = (playerId) => owners.get(playerId) ?? [];
  }

  let relevant = posts.filter((post) =>
    isBreakingPostForViewer(post, { franchiseId: viewerFranchiseId, ownersOf }),
  );

  // An injury leads the owner's hero ONCE. Only a signed-in owner can reach
  // an injury here, so the store is only read when one is in play.
  const isInjury = (post: any) => post?.type === 'injury';
  let seenStore: InjurySeenStore | undefined;
  if (viewerFranchiseId && relevant.some(isInjury)) {
    const leagueId = getLeagueBySlug(league)?.id;
    seenStore = input.seenStore ?? (leagueId ? redisInjurySeenStore(leagueId, String(viewerFranchiseId)) : undefined);
    const seen = seenStore ? await seenStore.read() : new Set<string>();
    if (seen.size > 0) relevant = relevant.filter((post: any) => !(isInjury(post) && seen.has(String(post?.id ?? ''))));
  }

  const story = selectBreakingStory(relevant, now, windowHours, (ids) => !!castStoryModel(ids, players));
  const model = story ? castStoryModel(story.playerIds, players) : null;
  if (!story || !model) return null;

  const chosen: any = relevant.find((post: any) => post?.id && String(post.id) === story.id);
  const store = seenStore;
  const markSeen = store && story.id && isInjury(chosen) ? () => store.mark(story.id) : undefined;
  return { story, model, referenceDate: now, markSeen };
}
