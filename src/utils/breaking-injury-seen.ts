/**
 * "This owner has already seen this injury in the hero" — so an injury to one
 * of their own players leads their homepage hero ONCE, then gives the spot
 * back (Brandon, Dec 2026). It is still eligible for up to 48 hours; the
 * first homepage render that shows it is the one view it gets.
 *
 * Per ACCOUNT, not per device: seeing it on the phone retires it on the
 * laptop too. One small hash per league + franchise:
 *
 *   key:    hero:injury-seen:{mflLeagueId}:{franchiseId}
 *   fields: Schefter post id → ISO time first shown
 *
 * League + franchise always come from the signed session (both leagues have a
 * franchise 0001, so an unscoped key would let one league's owner retire the
 * other's story). The key expires a few days after its last write, well past
 * the 48-hour window any story can lead the hero for.
 *
 * Degrades to "nothing seen" when Redis is unavailable: the story then shows
 * as it did before this existed, rather than vanishing unseen.
 */

import { getRedis } from './redis-client';

const SEEN_TTL_SECONDS = 4 * 24 * 3600;

export function injurySeenKey(leagueId: string, franchiseId: string): string {
  return `hero:injury-seen:${leagueId}:${franchiseId}`;
}

export interface InjurySeenStore {
  /** Post ids this owner has already been shown. */
  read(): Promise<Set<string>>;
  /** Record that this owner has now been shown `postId`. */
  mark(postId: string): Promise<void>;
}

export function redisInjurySeenStore(leagueId: string, franchiseId: string): InjurySeenStore {
  const key = injurySeenKey(leagueId, franchiseId);
  return {
    async read() {
      const redis = await getRedis();
      if (!redis) return new Set();
      try {
        return new Set(Object.keys((await redis.hgetall(key)) ?? {}));
      } catch (err) {
        console.error('[breaking-injury-seen] read failed:', err);
        return new Set();
      }
    },
    async mark(postId) {
      const redis = await getRedis();
      if (!redis) return;
      try {
        await redis.hset(key, { [postId]: new Date().toISOString() });
        await redis.expire(key, SEEN_TTL_SECONDS);
      } catch (err) {
        console.error('[breaking-injury-seen] write failed:', err);
      }
    },
  };
}
