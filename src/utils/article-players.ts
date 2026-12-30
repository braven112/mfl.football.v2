/**
 * Who each row of an article's player callout is, and which photo is his.
 *
 * A post is written once and read for months, and what it stored varies: the
 * oldest carry only a name, others an MFL id with no ESPN id. Trusting that
 * showed MFL's archive photos (players in the uniform of a team they left) and
 * blank silhouettes, while every other page showed the current ESPN photo. So
 * the photo comes from the player map, the same source as the roster pages,
 * and never from the post.
 */
import { normalizeName } from './rankings-parser';
import { normalizeTeamCode } from './nfl-logo';
import type { PlayerIdentity } from './player-map';

export interface ArticlePlayerRef {
  name: string;
  position?: string;
  nflTeam?: string;
  /** MFL player id. */
  id?: string;
}

const pos = (p?: string) => (p ?? '').toUpperCase();

/** One index per map: an article draws dozens of lists over the same maps. */
const indexes = new WeakMap<Map<string, PlayerIdentity>, Map<string, PlayerIdentity[]>>();
function nameIndex(map: Map<string, PlayerIdentity>): Map<string, PlayerIdentity[]> {
  const cached = indexes.get(map);
  if (cached) return cached;
  const index = new Map<string, PlayerIdentity[]>();
  for (const p of map.values()) {
    const key = `${normalizeName(p.name)}|${pos(p.position)}`;
    const same = index.get(key);
    if (same) same.push(p);
    else index.set(key, [p]);
  }
  indexes.set(map, index);
  return index;
}

/**
 * One lookup over the maps, first map wins. A row with an id resolves by it. A
 * row without one resolves by name and position, and by NFL team when two
 * players share both; still ambiguous means undefined, never a guess.
 */
export function articlePlayerFinder(maps: Array<Map<string, PlayerIdentity>>) {
  const byName = maps.map(nameIndex);

  return (row: ArticlePlayerRef): PlayerIdentity | undefined => {
    if (row.id) return maps.map((m) => m.get(row.id!)).find(Boolean);
    if (!row.position) return undefined;
    for (const index of byName) {
      const hits = index.get(`${normalizeName(row.name)}|${pos(row.position)}`) ?? [];
      if (hits.length === 1) return hits[0];
      if (hits.length > 1) {
        const team = row.nflTeam ? normalizeTeamCode(row.nflTeam) : '';
        const onTeam = hits.filter((p) => team && p.nflTeam === team);
        return onTeam.length === 1 ? onTeam[0] : undefined;
      }
    }
    return undefined;
  };
}
