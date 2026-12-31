/**
 * Hero Casting — picks the player who "models" a composite hero.
 *
 * Casting rules (see docs/claude/insights/features/player-composites.md):
 *   - What's New heroes show the FEATURE ITSELF (screenshot in a browser
 *     frame). A player is cast only when the entry names one (`heroPlayerId`)
 *     — players show up when they're being talked about, never as stand-ins.
 *   - Roster-action heroes (tags, cuts, contracts) cast a player from the
 *     signed-in owner's team; guests get a relevant player from someone's team.
 *   - Every hero casts a semantically relevant player — never decoration.
 *
 * Picks are deterministic per Pacific-Time calendar day so SSR renders are
 * stable across requests but the model rotates daily.
 */

import type { PlayerIdentity } from './player-map';
import { isEspnCdnUrl } from './espn-cdn';

/** The player a composite hero features. */
export interface HeroModel {
  mflId: string;
  name: string;
  position: string;
  nflTeam: string;
  headshot: string;
  /** Caption qualifier explaining why this player models the hero (e.g. 'Rookie', '3rd Year') */
  descriptor: string;
}

/** Composites need a transparent ESPN cutout — MFL JPGs have baked backgrounds.
 *  Exported so faceoff callers can pre-filter candidate pools to compositable
 *  players BEFORE `scoreFaceoffSides` elects a stat source — otherwise a side
 *  whose only projected player is a DEF (or MFL-JPG-only) could elect a source
 *  that `castBestScoredModel` then can't honor, casting a 0-score fallback. */
export function isCompositable(player: PlayerIdentity): boolean {
  return player.position !== 'DEF' && isEspnCdnUrl(player.headshot);
}

function toModel(player: PlayerIdentity, descriptor: string): HeroModel {
  const { mflId, name, position, nflTeam, headshot } = player;
  return { mflId, name, position, nflTeam, headshot, descriptor };
}

/** Newest draft class in the pool that isn't in the future (Feb-rollover safe). */
function currentClassYear(players: Map<string, PlayerIdentity>, referenceDate: Date): number {
  const ceilingYear = parseInt(ptDayKey(referenceDate).slice(0, 4), 10);
  let classYear = 0;
  for (const p of players.values()) {
    const year = parseInt(p.draftYear, 10);
    if (Number.isFinite(year) && year <= ceilingYear && year > classYear) classYear = year;
  }
  return classYear;
}

/** PT calendar day string (YYYY-MM-DD) — the daily rotation seed. */
function ptDayKey(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Small deterministic string hash (FNV-1a) for seeded picks. */
function hashSeed(seed: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic daily pick from a candidate pool (stable order first).
 *  Exported for resolvers that need SSR-stable daily rotation outside the
 *  casters (e.g. the AFL fresh-feature hero pick). */
export function dailyPick<T>(pool: T[], referenceDate: Date, seedKey: string, keyOf: (item: T) => string): T | null {
  if (pool.length === 0) return null;
  const sorted = [...pool].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
  const index = hashSeed(`${ptDayKey(referenceDate)}:${seedKey}`) % sorted.length;
  return sorted[index];
}

/**
 * Cast the player at the center of a breaking story.
 *
 * Feed posts carry `playerIds` received-side-first, so the first compositable
 * id is the headline player. Falls through DEF "players" and MFL-only photos
 * (a gradient with no face reads as broken) to the next id in the list.
 */
export function castStoryModel(
  playerIds: string[],
  players: Map<string, PlayerIdentity>,
  descriptor: string = 'Breaking',
): HeroModel | null {
  for (const id of playerIds) {
    const p = players.get(id);
    if (p && isCompositable(p)) return toModel(p, descriptor);
  }
  return null;
}

/**
 * Cast a rookie model — for season-reset heroes (e.g. the AFL new-season
 * event), where the newest class embodies the fresh start.
 *
 * NOT used for What's New feature heroes anymore — those show the feature's
 * own screenshot, with `castFeaturedModel` taking over only when the entry
 * names a specific player.
 *
 * Rookie = most recent draft class present in the player pool that is not in
 * the future (covers the Feb-rollover gap before the next NFL Draft, when the
 * new class doesn't exist in the feed yet).
 *
 * @param players - Player identity map (getPlayerMap)
 * @param referenceDate - Drives the daily rotation and the class-year ceiling
 * @param rosteredIds - Optional: restrict to players rostered in the league
 */
export function castRookieModel(
  players: Map<string, PlayerIdentity>,
  referenceDate: Date = new Date(),
  rosteredIds?: Set<string>,
): HeroModel | null {
  const classYear = currentClassYear(players, referenceDate);
  if (classYear === 0) return null;

  const allRookies = [...players.values()].filter(
    (p) => p.draftYear === String(classYear) && isCompositable(p),
  );
  const rostered = rosteredIds ? allRookies.filter((p) => rosteredIds.has(p.mflId)) : [];
  const pool = rostered.length > 0 ? rostered : allRookies;

  const pick = dailyPick(pool, referenceDate, 'rookie', (p) => p.mflId);
  return pick ? toModel(pick, 'Rookie') : null;
}

/**
 * Cast the player a What's New entry features — for feature composite heroes.
 *
 * DETERMINISTIC by design (same contract as `castArticleModel`): the entry
 * author names the player the announcement is about via `heroPlayerId`; we
 * resolve that id to a model. Most entries are about pages, not players —
 * they leave the id unset and the hero shows the feature's own screenshot.
 *
 * Unlike `castArticleModel`, this DOES gate on compositability: the feature
 * hero composites a transparent cutout over the gradient, and when the named
 * player has no usable cutout the screenshot is the better art — returning
 * null hands the hero back to it.
 */
export function castFeaturedModel(
  heroPlayerId: string | undefined,
  players: Map<string, PlayerIdentity>,
  descriptor: string = 'Featured',
): HeroModel | null {
  if (!heroPlayerId) return null;
  const player = players.get(heroPlayerId);
  if (!player || !isCompositable(player)) return null;
  return toModel(player, descriptor);
}

/**
 * Cast the best available free agent — for the auction hero.
 *
 * Walks a ranked player-id list (dynasty ADP order), keeps the top
 * `poolSize` who are unrostered and compositable, and rotates the pick
 * daily so one face doesn't own the 30-day auction window.
 */
export function castTopFreeAgentModel(
  players: Map<string, PlayerIdentity>,
  referenceDate: Date,
  rosteredIds: Set<string>,
  rankedIds: string[],
  poolSize: number = 5,
): HeroModel | null {
  const pool: PlayerIdentity[] = [];
  for (const id of rankedIds) {
    if (rosteredIds.has(id)) continue;
    const p = players.get(id);
    if (!p || !isCompositable(p)) continue;
    pool.push(p);
    if (pool.length >= poolSize) break;
  }

  const pick = dailyPick(pool, referenceDate, 'free-agent', (p) => p.mflId);
  return pick ? toModel(pick, 'Best Available') : null;
}

/**
 * Cast one of the league's BEST players — the marquee face for a hero that is
 * about the league itself rather than about a transaction.
 *
 * The mirror image of `castTopFreeAgentModel`: that one walks dynasty-ADP
 * order and keeps the players nobody rosters, this one keeps the players
 * somebody does. A schedule release is showcased by a star, not by whoever
 * happens to be unclaimed.
 *
 * Rotates daily through the top `poolSize` for the same reason the auction's
 * pick does — one face should not own an entire phase — and `dailyPick` keeps
 * that stable for a full Pacific day rather than changing on every refresh.
 */
export function castTopRosteredModel(
  players: Map<string, PlayerIdentity>,
  referenceDate: Date,
  rosteredIds: Set<string>,
  rankedIds: string[],
  descriptor: string,
  poolSize: number = 5,
): HeroModel | null {
  // An empty roster set means the rosters feed is missing, not that the league
  // rosters nobody — casting "the league's best" off that would silently pick
  // from free agents. Callers fall back rather than lie.
  if (rosteredIds.size === 0) return null;

  const pool: PlayerIdentity[] = [];
  for (const id of rankedIds) {
    if (!rosteredIds.has(id)) continue;
    const p = players.get(id);
    if (!p || !isCompositable(p)) continue;
    pool.push(p);
    if (pool.length >= poolSize) break;
  }

  const pick = dailyPick(pool, referenceDate, 'top-rostered', (p) => p.mflId);
  return pick ? toModel(pick, descriptor) : null;
}

/**
 * Cast the best rookies still on the board — for the UDFA window hero.
 *
 * Walks the ranked list (dynasty ADP order) and returns the top `count`
 * players of the current draft class who are NOT league-rostered (they went
 * undrafted — that's the whole point) and have usable cutouts. Deterministic:
 * the board is the board.
 */
export function castRookiesOnBoard(
  players: Map<string, PlayerIdentity>,
  rosteredIds: Set<string>,
  rankedIds: string[],
  count: number = 4,
  referenceDate: Date = new Date(),
): HeroModel[] {
  const classYear = currentClassYear(players, referenceDate);
  if (classYear === 0) return [];

  const models: HeroModel[] = [];
  for (const id of rankedIds) {
    if (rosteredIds.has(id)) continue;
    const p = players.get(id);
    if (!p || p.draftYear !== String(classYear) || !isCompositable(p)) continue;
    models.push(toModel(p, 'UDFA'));
    if (models.length >= count) break;
  }
  return models;
}

/**
 * Cast the player whose live auction closes soonest.
 *
 * MFL auctions settle 36 hours after the last bid, so the auction with the
 * OLDEST anchor timestamp (last meaningful bid) ends first. Falls through
 * to the next-soonest auction when a player has no usable cutout.
 */
export function castClosingAuctionModel(
  auctions: Array<{ playerId: string; anchorTimestamp: number }>,
  players: Map<string, PlayerIdentity>,
  descriptor: string = 'Closing Soon',
): HeroModel | null {
  const bySoonest = [...auctions].sort(
    (a, b) => a.anchorTimestamp - b.anchorTimestamp || a.playerId.localeCompare(b.playerId),
  );
  for (const auction of bySoonest) {
    const p = players.get(auction.playerId);
    if (p && isCompositable(p)) return toModel(p, descriptor);
  }
  return null;
}

/** A scored candidate (e.g. projected points) for best-of-pool casting. */
export interface ScoredCastCandidate {
  playerId: string;
  /** League franchise that rosters the player; '' = free agent */
  franchiseId: string;
  /**
   * EVERY franchise rostering the player, when the pool's source can say.
   * The AFL's two conferences run independent pools inside one MFL league, so
   * a player is routinely rostered twice and the single `franchiseId` above is
   * an arbitrary one of them — ownership questions must consult this when it
   * is present (`castsFor` below).
   */
  franchiseIds?: string[];
  score: number;
  /**
   * Unix-seconds kickoff of this player's NFL game, when the pool spans a
   * slate rather than a single game. `castRandomStarterModel` casts from the
   * FIRST game the pool plays in; pools without it (single-game callers) are
   * treated as one game.
   */
  kickoff?: number;
}

/**
 * Cast the BEST player from a scored candidate pool — no daily rotation.
 *
 * Kickoff-headliner rule: "the best player starting in the earliest game of
 * the week" — and when signed in, "the best player on YOUR team" in that
 * game. Candidates from the user's franchise win when any exist; otherwise
 * the whole pool competes. Highest score wins; ties break by player id so
 * SSR output is stable.
 */
export function castBestScoredModel(
  candidates: ScoredCastCandidate[],
  players: Map<string, PlayerIdentity>,
  userFranchiseId: string | undefined,
  descriptor: string,
): HeroModel | null {
  const resolvable = candidates.filter((c) => {
    const p = players.get(c.playerId);
    return !!p && isCompositable(p);
  });
  if (resolvable.length === 0) return null;

  const own = userFranchiseId ? resolvable.filter((c) => castsFor(c, userFranchiseId)) : [];
  const pool = own.length > 0 ? own : resolvable;

  const best = pool.reduce((a, b) =>
    b.score > a.score || (b.score === a.score && b.playerId < a.playerId) ? b : a,
  );
  return toModel(players.get(best.playerId)!, descriptor);
}

/**
 * Cast a RANDOM likely starter from a scored candidate pool — daily rotation.
 *
 * Starter rule (Brandon, 2026-09): the hero shows a player from the SIGNED-IN
 * OWNER'S OWN ROSTER. The pool never widens back to the league — not when the
 * owner's players are all outside the starter tier, and not when they have
 * nobody in the remaining slate at all (that returns null, so the caller's
 * own-roster fallback runs). "Some other team's guy" is exactly what this rule
 * exists to stop, and a half-applied version of it is still that bug.
 *
 * Which of their players: whoever PLAYS FIRST. The pool is narrowed to the
 * earliest kickoff it contains, so an owner with a player in the Thursday
 * opener sees him, and an owner with nobody in it sees a likely starter from
 * their earliest game instead (rather than a stranger from the opener).
 * "Likely starters" = the top `perTeam` fantasy players per NFL team by
 * projection (the real starters, not the deep bench); a projection of 0 is
 * never a starter. The pick rotates by PT day so the same face doesn't hold
 * the hero all window.
 *
 * Guests have no roster, so their pool is the whole league and the earliest
 * kickoff is always the opener — the pre-2026-09 behavior, unchanged.
 *
 * @param laterGameDescriptor - Caption used when the pick is NOT in the week's
 *   earliest game (only reachable for a signed-in owner) — "Kickoff Starter"
 *   would be a lie for someone playing Sunday. Defaults to `descriptor`.
 * @param offTierDescriptor - Caption used when the pick is outside the starter
 *   tier, which happens when the owner's only players in that game are bench
 *   guys. He is genuinely theirs and genuinely playing, so he keeps the hero —
 *   but calling a 1.2-projected WR5 a "Starter" is the same kind of small lie.
 *   Takes precedence over `laterGameDescriptor` — so keep it game-agnostic
 *   ("On Your Roster", not "In the Opener"): an off-tier pick can also be in a
 *   later game, and then both captions have to hold at once. Only ever
 *   reachable for a signed-in owner; a guest's pool always contains its own
 *   game's starter tier. Defaults to `descriptor`.
 */
export function castRandomStarterModel(
  candidates: ScoredCastCandidate[],
  players: Map<string, PlayerIdentity>,
  userFranchiseId: string | undefined,
  referenceDate: Date,
  descriptor: string,
  perTeam: number = 8,
  laterGameDescriptor?: string,
  offTierDescriptor?: string,
): HeroModel | null {
  const eligible = candidates.filter((c) => {
    const p = players.get(c.playerId);
    // A non-finite projection (malformed feed → NaN) is never a likely starter.
    return !!p && isCompositable(p) && Number.isFinite(c.score) && c.score > 0;
  });
  if (eligible.length === 0) return null;

  // The starter tier: each NFL team's top `perTeam` by projection, taken over
  // the WHOLE pool — a player's starter status is a fact about his NFL team,
  // not about which fantasy roster is being cast from.
  const byTeam = new Map<string, ScoredCastCandidate[]>();
  for (const c of eligible) {
    const team = players.get(c.playerId)!.nflTeam;
    const arr = byTeam.get(team) ?? [];
    arr.push(c);
    byTeam.set(team, arr);
  }
  const starterTier = new Set<string>();
  for (const arr of byTeam.values()) {
    arr.sort((a, b) => b.score - a.score || a.playerId.localeCompare(b.playerId));
    for (const c of arr.slice(0, perTeam)) starterTier.add(c.playerId);
  }

  // The owner's own players are the pool — and when they have NONE, the answer
  // is "nobody", never a stranger. The remaining slate shrinks as games finish
  // (see getWeekGameCandidates), so by Sunday night an owner can have nobody
  // left playing; widening there is what put another franchise's player in the
  // hero captioned "In Action". Returning null hands the caller its own-roster
  // fallback ladder instead.
  const own = userFranchiseId ? eligible.filter((c) => castsFor(c, userFranchiseId)) : [];
  if (userFranchiseId && own.length === 0) return null;
  const base = own.length > 0 ? own : eligible;

  // Then the first game that pool plays in. Ordering matters: "your player in
  // the opener" beats "your best player, on Sunday". Candidates carrying no
  // kickoff (single-game callers) are one undifferentiated game.
  const firstKickoff = earliestKickoff(base);
  const slate = firstKickoff === null ? base : base.filter((c) => c.kickoff === firstKickoff);

  // Prefer the starter tier inside that game, but never at the cost of the
  // rule above: an owner whose only player in it is a backup still sees HIM,
  // not a stranger and not one of their own players who doesn't play till Sunday.
  const tiered = slate.filter((c) => starterTier.has(c.playerId));
  const pool = tiered.length > 0 ? tiered : slate;
  if (pool.length === 0) return null;

  const pick = dailyPick(pool, referenceDate, 'starter', (c) => c.playerId);
  if (!pick) return null;

  const openerKickoff = earliestKickoff(eligible);
  const isLaterGame =
    firstKickoff !== null && openerKickoff !== null && firstKickoff > openerKickoff;
  const caption = !starterTier.has(pick.playerId)
    ? offTierDescriptor ?? descriptor
    : isLaterGame
      ? laterGameDescriptor ?? descriptor
      : descriptor;
  return toModel(players.get(pick.playerId)!, caption);
}

/**
 * Whether a franchise rosters this candidate — every owner, not just the first.
 * Exported because the ownership question gets asked outside the casters too
 * (TheLeague's homepage decides its "Your Kickoff Starter" caption with it),
 * and a second hand-rolled `franchiseId ===` compare is how the AFL's
 * dual-rostered half quietly falls out of its own pool again.
 */
export function castsFor(
  candidate: Pick<ScoredCastCandidate, 'franchiseId' | 'franchiseIds'>,
  franchiseId: string,
): boolean {
  return candidate.franchiseIds
    ? candidate.franchiseIds.includes(franchiseId)
    : candidate.franchiseId === franchiseId;
}

/** Earliest kickoff carried by a candidate pool; null when none carry one. */
function earliestKickoff(candidates: ScoredCastCandidate[]): number | null {
  let earliest: number | null = null;
  for (const c of candidates) {
    if (!Number.isFinite(c.kickoff)) continue;
    if (earliest === null || c.kickoff! < earliest) earliest = c.kickoff!;
  }
  return earliest;
}

/**
 * Cast the exact player an article features — for the article/weekend-preview
 * hero.
 *
 * Unlike the rotating casters, this is DETERMINISTIC by design: the article
 * body already names a specific hero (top scorer, biggest waiver bid, marquee
 * projection), captured as `heroPlayerId` on the post. We simply resolve that
 * id to a model.
 *
 * Deliberately does NOT gate on compositability: the generator always names
 * the genuinely-featured player even when he has no ESPN cutout (or is a
 * DEF), and the article hero renders his TEAM LOGO as the art in that case —
 * swapping in a different player's face would betray the story. Callers check
 * `heroModelHasCutout` to pick cutout vs logo art. Returns null — so the
 * caller falls back to the post's static image card — only when the id is
 * absent (old posts) or unknown to the player map.
 *
 * @param heroPlayerId - The post's `heroPlayerId` (may be undefined on old posts)
 * @param players - Player identity map (getPlayerMap)
 * @param descriptor - Caption qualifier (e.g. 'Top Pickup', 'One to Watch')
 */
export function castArticleModel(
  heroPlayerId: string | undefined,
  players: Map<string, PlayerIdentity>,
  descriptor: string = '',
): HeroModel | null {
  if (!heroPlayerId) return null;
  const player = players.get(heroPlayerId);
  if (!player) return null;
  return toModel(player, descriptor);
}

/** Whether a cast model has a transparent ESPN cutout to composite (vs
 *  rendering the team logo as the hero art). Same rule as `isCompositable`. */
export function heroModelHasCutout(model: HeroModel): boolean {
  return model.position !== 'DEF' && isEspnCdnUrl(model.headshot);
}

/** Raw stat lines for a faceoff candidate — the cascade elects ONE source. */
export interface FaceoffStatCandidate {
  playerId: string;
  /** League franchise that rosters the player; '' = free agent */
  franchiseId: string;
  projected?: number | null;
  actual?: number | null;
  salary?: number | null;
}

export type FaceoffScoreSource = 'projected' | 'actual' | 'salary';

function finiteOrZero(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Score the two sides of a "player of the game" faceoff from ONE stat source.
 *
 * Walks `order` (default projected → actual → salary) and elects the first
 * source with signal (a value > 0) on BOTH sides — a faceoff where one panel
 * ranks by projection and the other by salary isn't a comparison, and a side
 * with no signal in a source would "win" its panel by id tie-break. Returns
 * `source: null` (caller degrades to its non-composite treatment) when no
 * source qualifies. Candidates missing the elected stat score 0.
 */
export function scoreFaceoffSides(
  away: FaceoffStatCandidate[],
  home: FaceoffStatCandidate[],
  order: FaceoffScoreSource[] = ['projected', 'actual', 'salary'],
): { away: ScoredCastCandidate[]; home: ScoredCastCandidate[]; source: FaceoffScoreSource | null } {
  for (const source of order) {
    const hasSignal = (side: FaceoffStatCandidate[]) =>
      side.some((c) => finiteOrZero(c[source]) > 0);
    if (!hasSignal(away) || !hasSignal(home)) continue;
    const score = (side: FaceoffStatCandidate[]): ScoredCastCandidate[] =>
      side.map((c) => ({
        playerId: c.playerId,
        franchiseId: c.franchiseId,
        score: finiteOrZero(c[source]),
      }));
    return { away: score(away), home: score(home), source };
  }
  return { away: [], home: [], source: null };
}

/** A candidate for a roster-action hero (cut watch, tag window, contracts…). */
export interface RosterCastCandidate {
  playerId: string;
  franchiseId: string;
  /**
   * EVERY franchise rostering the player, when the source can say — same
   * contract as `ScoredCastCandidate.franchiseIds`, and needed for the same
   * reason: an AFL player is routinely rostered in both conferences, so a bare
   * `franchiseId` is an arbitrary one of his owners and the owner asking for
   * "my player" loses him about half the time.
   */
  franchiseIds?: string[];
}

/**
 * Cast a roster-relevant model — for roster-action heroes.
 *
 * Prefers a candidate on the signed-in owner's franchise ("a player from YOUR
 * team that was suggested"); guests and owners with no candidates get a
 * deterministic daily pick from the league-wide candidate list.
 */
export function castRosterModel(
  candidates: RosterCastCandidate[],
  players: Map<string, PlayerIdentity>,
  userFranchiseId: string | undefined,
  referenceDate: Date = new Date(),
  descriptor: string = '',
): HeroModel | null {
  const resolvable = candidates.filter((c) => {
    const p = players.get(c.playerId);
    return !!p && isCompositable(p);
  });
  if (resolvable.length === 0) return null;

  const own = userFranchiseId ? resolvable.filter((c) => castsFor(c, userFranchiseId)) : [];
  const pool = own.length > 0 ? own : resolvable;

  const pick = dailyPick(pool, referenceDate, 'roster', (c) => `${c.franchiseId}:${c.playerId}`);
  return pick ? toModel(players.get(pick.playerId)!, descriptor) : null;
}

/**
 * Two players on the trade block whose teams can trade with each other, for
 * trade deadline day: the best-ranked one, then the best-ranked one from
 * another franchise in the same player pool. A signed-in owner's own player on
 * the block goes first. Null when the block has no such pair.
 */
export function castTradeBlockPair(
  candidates: RosterCastCandidate[],
  players: Map<string, PlayerIdentity>,
  rankedIds: string[],
  { viewerFranchiseId, poolOf = () => '' }: { viewerFranchiseId?: string; poolOf?: (franchiseId: string) => string } = {},
): [{ model: HeroModel; franchiseId: string }, { model: HeroModel; franchiseId: string }] | null {
  const rankOf = new Map(rankedIds.map((id, i) => [id, i]));
  const rank = (id: string) => rankOf.get(id) ?? Infinity;
  const block = candidates
    .filter((c) => {
      const p = players.get(c.playerId);
      return !!p && isCompositable(p);
    })
    .flatMap((c) => (c.franchiseIds?.length ? c.franchiseIds : [c.franchiseId]).map((franchiseId) => ({ playerId: c.playerId, franchiseId })))
    .sort((a, b) => {
      const byRank = rank(a.playerId) - rank(b.playerId);
      return byRank || a.playerId.localeCompare(b.playerId) || a.franchiseId.localeCompare(b.franchiseId);
    });
  const own = block.filter((c) => c.franchiseId === viewerFranchiseId);
  const viewerPool = viewerFranchiseId ? poolOf(viewerFranchiseId) : '';
  const inPool = viewerPool ? block.filter((c) => poolOf(c.franchiseId) === viewerPool) : block;
  for (const first of [...own, ...inPool]) {
    const second = block.find(
      (c) => c.franchiseId !== first.franchiseId && c.playerId !== first.playerId && poolOf(c.franchiseId) === poolOf(first.franchiseId),
    );
    if (second) {
      const cast = (c: typeof first) => ({ model: toModel(players.get(c.playerId)!, 'On the Block'), franchiseId: c.franchiseId });
      return [cast(first), cast(second)];
    }
  }
  return null;
}

/** A composite panel model that remembers which franchise tagged the player. */
export interface PanelModel extends HeroModel {
  /** League franchise that filed the tag — resolved to a crest + chip by the hero. */
  franchiseId: string;
}

/**
 * Cast the panels for a multi-team showcase hero (franchise-tagged players).
 *
 * Walks the candidate list in filed order, keeps the ones with a usable ESPN
 * cutout (DEF "players" and MFL-JPG-only photos are dropped — a gradient with
 * no face reads as broken), and remembers each player's franchise so the panel
 * can chip the tagging team and watermark its crest. Cast MORE than you show
 * (default 8) — the component keeps the first four panels whose headshot
 * actually loads and swaps in the rest when a deep player's photo 404s, exactly
 * like the UDFA board.
 *
 * DETERMINISTIC by design: the tag list is the tag list, rendered in filed
 * order — no daily rotation (every tagged player is the story, not a rotating
 * pick).
 */
export function castShowcasePanels(
  candidates: RosterCastCandidate[],
  players: Map<string, PlayerIdentity>,
  count: number = 8,
  descriptor: string = 'Tagged',
): PanelModel[] {
  const panels: PanelModel[] = [];
  for (const c of candidates) {
    const p = players.get(c.playerId);
    if (!p || !isCompositable(p)) continue;
    panels.push({ ...toModel(p, descriptor), franchiseId: c.franchiseId });
    if (panels.length >= count) break;
  }
  return panels;
}

/** Positions eligible to model a "player of the game" faceoff.
 *  DEF is already excluded by `isCompositable` (no cutout); PK is excluded
 *  here because a kicker's face is not the story of a matchup. */
export const CASTABLE_POSITIONS = ['QB', 'RB', 'WR', 'TE'] as const;

/**
 * League-wide STARTER DEMAND per position — how many of them the league has
 * to start each week (a position's starting slots × the number of teams).
 *
 * This is the denominator that makes ranks comparable ACROSS positions. A raw
 * rank can't be: the league starts one quarterback per team and three-plus
 * receivers, so QB12 is a replacement-level starter while WR12 is a stud, and
 * comparing the two numbers head-to-head hands the panel back to the
 * quarterbacks — the thing ranking by position was meant to fix.
 *
 * Multi-eligible slots (FLEX) split evenly across the positions that can fill
 * them. That's a modeling choice, not a measurement: in practice a flex is a
 * receiver more often than a tight end. It's deliberately neutral, and it
 * only matters BETWEEN the flex-eligible positions — an even split gives them
 * equal demand, so among RB/WR/TE the comparison falls back to raw rank,
 * which is the right answer when we have no evidence to weight them apart.
 *
 * Derived from the league's own starting requirements rather than written
 * down: change a league's lineup slots or add a team and the demand follows.
 * Returns `{}` for a league with no teams, which leaves every player unranked
 * and lets callers fall back to a raw-score cast.
 */
export function buildPositionDemand(
  slotPositions: readonly string[],
  slotEligibility: Record<string, readonly string[]>,
  teamCount: number,
  castablePositions: readonly string[] = CASTABLE_POSITIONS,
): Record<string, number> {
  if (!Number.isFinite(teamCount) || teamCount <= 0) return {};
  const castable = new Set(castablePositions);
  const slotsPerTeam: Record<string, number> = {};

  for (const slot of slotPositions) {
    const eligible = (slotEligibility[slot] ?? [slot]).filter((pos) => castable.has(pos));
    if (eligible.length === 0) continue;
    const share = 1 / eligible.length;
    for (const pos of eligible) slotsPerTeam[pos] = (slotsPerTeam[pos] ?? 0) + share;
  }

  // Rounded because the shares are floats: three FLEX slots split three ways
  // sum to 0.9999999999999999, and a demand of 31.999999999999996 would make
  // the denominator — and every tier computed from it — noise at the last
  // digit. Roster spots are whole-ish things; 1e-6 is far finer than any real
  // half- or third-slot share.
  const demand: Record<string, number> = {};
  for (const [pos, perTeam] of Object.entries(slotsPerTeam)) {
    demand[pos] = Math.round(perTeam * teamCount * 1e6) / 1e6;
  }
  return demand;
}

/** A player's standing within his own position for the scored week. */
export interface PositionRank {
  /** 1 = best at the position this week. */
  rank: number;
  /** Display form — 'QB1', 'WR12'. The rank owners actually read. */
  label: string;
  position: string;
  /** League-wide starters needed at the position (the demand denominator). */
  demand: number;
  /** `rank / demand` — the cross-position yardstick. 1.0 = exactly the last
   *  startable player at the position; below 1 is a starter, above 1 is a
   *  bench body. Lower wins. */
  tier: number;
}

/**
 * Rank every scored player against the others at HIS position, and score that
 * rank against the league's demand for the position.
 *
 * The input should be the widest score pool available for the week (MFL's
 * league-wide `projectedScores` feed, ~600 players), not just one roster —
 * "WR3 this week" only means something measured against every WR.
 *
 * `demand` (from `buildPositionDemand`) doubles as the position filter: a
 * position with no demand entry is not ranked at all, which is how PK and DEF
 * stay out. Scores of 0 or non-finite (missing / malformed feed rows) are
 * unranked too — an unplayed bye-week WR is not "the worst WR in football",
 * he simply has no standing this week, and callers treat a missing rank as
 * "can't cast". Ties break by player id so SSR output is stable.
 */
export function buildPositionRankIndex(
  scores: Map<string, number>,
  players: Map<string, PlayerIdentity>,
  demand: Record<string, number>,
): Map<string, PositionRank> {
  const byPosition = new Map<string, Array<{ playerId: string; score: number }>>();

  for (const [playerId, score] of scores) {
    const p = players.get(playerId);
    if (!p || !(demand[p.position] > 0)) continue;
    if (!Number.isFinite(score) || score <= 0) continue;
    const arr = byPosition.get(p.position) ?? [];
    arr.push({ playerId, score });
    byPosition.set(p.position, arr);
  }

  const index = new Map<string, PositionRank>();
  for (const [position, arr] of byPosition) {
    const positionDemand = demand[position];
    arr.sort((a, b) => b.score - a.score || a.playerId.localeCompare(b.playerId));
    arr.forEach((entry, i) => {
      const rank = i + 1;
      index.set(entry.playerId, {
        rank,
        label: `${position}${rank}`,
        position,
        demand: positionDemand,
        tier: rank / positionDemand,
      });
    });
  }
  return index;
}

/**
 * Cast the best-RANKED player from a scored candidate pool.
 *
 * Same contract as `castBestScoredModel` — deterministic, own-franchise
 * candidates win when any exist — except the yardstick is the player's rank
 * within his position measured against the league's demand for it, not his
 * raw score. Raw points always cast the quarterback (a QB projects 25 where a
 * WR projects 15), so the faceoff showed the same two faces every week;
 * demand-relative rank lets a league-best tight end or the week's WR1
 * headline instead, and — unlike a bare rank — doesn't hand the panel back to
 * the QBs on the strength of a shallow position.
 *
 * Unranked candidates (no score this week, or a position outside the demand
 * map) can't be cast — a rank is the whole basis of the pick. Returns null
 * when nothing in the pool is ranked, so callers can fall back to
 * `castBestScoredModel`.
 *
 * Ties on tier (a side holding both the QB2 and the WR4 in a 1QB/2WR league)
 * break toward the higher raw score, then player id.
 */
export function castTopRankedModel(
  candidates: ScoredCastCandidate[],
  players: Map<string, PlayerIdentity>,
  ranks: Map<string, PositionRank>,
  userFranchiseId: string | undefined,
  descriptor: string,
): { model: HeroModel; rank: PositionRank } | null {
  const resolvable = candidates.filter((c) => {
    const p = players.get(c.playerId);
    return !!p && isCompositable(p) && ranks.has(c.playerId);
  });
  if (resolvable.length === 0) return null;

  const own = userFranchiseId ? resolvable.filter((c) => castsFor(c, userFranchiseId)) : [];
  const pool = own.length > 0 ? own : resolvable;

  const best = pool.reduce((a, b) => {
    const ta = ranks.get(a.playerId)!.tier;
    const tb = ranks.get(b.playerId)!.tier;
    if (tb !== ta) return tb < ta ? b : a;
    if (b.score !== a.score) return b.score > a.score ? b : a;
    return b.playerId < a.playerId ? b : a;
  });

  return { model: toModel(players.get(best.playerId)!, descriptor), rank: ranks.get(best.playerId)! };
}
