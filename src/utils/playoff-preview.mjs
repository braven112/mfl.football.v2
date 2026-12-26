/**
 * The Saturday Matchup Preview's PLAYOFF EDITION (Brandon, 2026-12-05; AFL
 * only, switched on by the registry's `playoffPreview` setting).
 *
 * In a playoff week the column stops being one slate sorted by playoff odds
 * and becomes two stories: the road to the title (the AL and NL brackets and
 * the AFL Championship, long write-ups) and the NIT (every game, the way the
 * regular season reads, with the NIT's own stakes). This file is the data
 * half, pure so the article runner (node) and the tests share it:
 *
 *   - `playoffWeekSlate` reads MFL's bracket feed and says, for every game of
 *     the week: which tournament, which round, both seeds, and one STAKES
 *     line ("Winner plays for the AL title").
 *   - `bracketStrip` is the bracket picture the masthead draws.
 *   - `playoffResume` / `playoffMeetings` / `buckNote` are the playoff
 *     history that replaces the regular-season rivalry on a title-path card.
 *
 * Rules that are easy to break, all from Brandon's brief:
 *   - A playoff game never touches a team's draft pick. Nothing here says it
 *     does, and the prompt is told never to.
 *   - The NIT's draft angle is SMALL: the top NIT finishers add a fraction of
 *     a point to their round-1 draft score, which can move a team up one spot
 *     at most, and is not a guarantee (constitution, DRAFT). The wording lives
 *     in `nitDraftNote` and nowhere else.
 *   - Every stakes line comes from the bracket feed's own wiring (who the
 *     winner and loser of a game play next), never from a guessed format.
 */
import { bracketKindFromName, isTitleBracket, placementFromName } from './afl-bracket-kind.mjs';
import { franchiseHistory } from './league-history/franchise.mjs';
import { headToHeadMeetings } from './league-history/rivalry.mjs';

const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);

export const ordinal = (n) => {
  const v = n % 100;
  const suffix = v >= 11 && v <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th');
  return `${n}${suffix}`;
};

/** The section a game belongs to on the page. */
export const SECTION = /** @type {const} */ ({ title: 'title', pride: 'pride', nit: 'nit' });

/**
 * Index a bracket feed (`playoff-brackets.json`'s shape: `playoffBrackets`
 * metas + `brackets[id].playoffBracket`). Every game knows its bracket,
 * round, week and two sides; a side not yet filled in (`winner_of_game` with
 * no `franchise_id`) is resolved from the earlier game's points when they
 * are in.
 */
export function indexBrackets(feed) {
  const metas = arr(feed?.playoffBrackets?.playoffBracket);
  const brackets = new Map();
  for (const meta of metas) {
    const id = String(meta.id);
    const detail = feed?.brackets?.[id]?.playoffBracket;
    if (!detail) continue;
    const rounds = arr(detail.playoffRound)
      .map((r) => ({ week: Number(r.week), games: arr(r.playoffGame) }))
      .sort((x, y) => x.week - y.week);
    brackets.set(id, {
      id,
      name: String(meta.name ?? ''),
      kind: bracketKindFromName(meta.name, id),
      placement: placementFromName(meta.name),
      title: isTitleBracket(meta.name),
      rounds,
    });
  }
  const gameOf = (bracketId, gameId) => {
    const b = brackets.get(String(bracketId));
    for (const r of b?.rounds ?? []) {
      const g = r.games.find((x) => String(x.game_id) === String(gameId));
      if (g) return { game: g, week: r.week };
    }
    return null;
  };
  /**
   * A side's franchise: stated, or the winner/loser of the game it points at.
   * Only a game played BEFORE `beforeWeek` can decide one: the game being
   * previewed may already carry Thursday's partial points, and reading a
   * winner off those would put a team in a final it has not reached.
   */
  const resolve = (side, bracketId, beforeWeek = Infinity, depth = 0) => {
    if (!side || depth > 8) return null;
    const stated = side.franchise_id ? String(side.franchise_id) : null;
    const ref = side.winner_of_game ?? side.loser_of_game;
    if (ref == null) return stated;
    const from = String(side.bracket ?? bracketId);
    const found = gameOf(from, ref);
    if (!found) return stated;
    // A slot fed by a game not yet played is undecided, whatever MFL has
    // written into it (a feed read after the fact carries the whole run).
    if (found.week >= beforeWeek) return null;
    const g = found.game;
    const h = resolve(g.home, from, beforeWeek, depth + 1);
    const a = resolve(g.away, from, beforeWeek, depth + 1);
    const hp = Number(g.home?.points);
    const ap = Number(g.away?.points);
    if (!h || !a || !Number.isFinite(hp) || !Number.isFinite(ap) || hp === ap) return stated;
    const winner = hp > ap ? h : a;
    const loser = hp > ap ? a : h;
    return side.winner_of_game != null ? winner : loser;
  };
  return { brackets, gameOf, resolve };
}

/** Seeds as MFL states them in each bracket's first round, by franchise. */
function seedMap(index) {
  const out = new Map();
  for (const b of index.brackets.values()) {
    if (!(b.kind === 'al' || b.kind === 'nl' || (b.kind === 'nit' && b.title))) continue;
    for (const g of b.rounds[0]?.games ?? []) {
      for (const side of [g.home, g.away]) {
        if (side?.franchise_id && side.seed != null) {
          out.set(String(side.franchise_id), { seed: Number(side.seed), pool: b.kind === 'nit' ? 'NIT' : b.kind.toUpperCase() });
        }
      }
    }
  }
  return out;
}

/** Where a game's winner and loser go next, read off the brackets that point at it. */
function nextFor(index, bracketId, gameId) {
  const out = { winner: null, loser: null };
  for (const b of index.brackets.values()) {
    for (const r of b.rounds) {
      for (const g of r.games) {
        for (const side of [g.home, g.away]) {
          if (!side) continue;
          const from = String(side.bracket ?? b.id);
          if (from !== String(bracketId)) continue;
          if (String(side.winner_of_game) === String(gameId)) out.winner = b;
          if (String(side.loser_of_game) === String(gameId)) out.loser = b;
        }
      }
    }
  }
  return out;
}

/**
 * Round name and stakes line for one game. `teamsLeft` is the bracket's field
 * this round (two per game), so a 16-team NIT reads First Round → Quarterfinal
 * → Semifinal → Championship whatever weeks MFL puts them in.
 */
export function describeGame({ bracket, teamsLeft, next, prizes = {} }) {
  const money = (key) => (prizes[key] ? ` ($${prizes[key]})` : '');
  const conf = bracket.kind === 'al' || bracket.kind === 'nl' ? bracket.kind.toUpperCase() : null;
  if (conf) {
    if (teamsLeft > 2) {
      return { section: SECTION.title, round: `${conf} Semifinal`, stakes: `Winner plays for the ${conf} title.` };
    }
    return {
      section: SECTION.title,
      round: `${conf} Championship`,
      stakes: `Winner is the ${conf} champion${money(`${conf.toLowerCase()}-champion`)} and plays for the AFL title.`,
    };
  }
  if (bracket.kind === 'championship') {
    if (bracket.title) {
      return { section: SECTION.title, round: 'AFL Championship', stakes: `Winner is the AFL champion${money('afl-championship')}.` };
    }
    const p = ordinal(bracket.placement ?? 0);
    return teamsLeft > 2
      ? { section: SECTION.pride, round: `AFL ${p}-place semifinal`, stakes: `Winner plays for ${p} place.` }
      : { section: SECTION.pride, round: `AFL ${p}-place game`, stakes: `Winner finishes ${p} in the AFL.` };
  }
  if (bracket.kind === 'nit') {
    if (bracket.title) {
      const round = teamsLeft >= 16 ? 'NIT First Round'
        : teamsLeft >= 8 ? 'NIT Quarterfinal'
          : teamsLeft >= 4 ? 'NIT Semifinal'
            : 'NIT Championship';
      if (teamsLeft <= 2) return { section: SECTION.nit, round, stakes: `Winner is the NIT champion${money('nit')}.` };
      const win = next.winner && next.winner.id === bracket.id
        ? (teamsLeft <= 4 ? `Winner plays for the NIT title${money('nit')}.` : 'Winner moves on in the NIT.')
        : 'Winner moves on in the NIT.';
      const loserGames = next.loser?.rounds?.[0]?.games?.length ?? 0;
      const lose = !next.loser?.placement ? ''
        : loserGames === 1
          ? ` Loser plays in the NIT ${ordinal(next.loser.placement)}-place game.`
          : ` Loser drops to the NIT ${ordinal(next.loser.placement)}-place bracket.`;
      return { section: SECTION.nit, round, stakes: `${win}${lose}` };
    }
    const p = ordinal(bracket.placement ?? 0);
    return teamsLeft > 2
      ? { section: SECTION.nit, round: `NIT ${p}-place bracket`, stakes: `Winner plays for ${p} place in the NIT.` }
      : { section: SECTION.nit, round: `NIT ${p}-place game`, stakes: `Winner finishes ${p} in the NIT.` };
  }
  return { section: SECTION.nit, round: bracket.name, stakes: '' };
}

const SECTION_ORDER = { title: 0, pride: 1, nit: 2 };
const KIND_ORDER = { championship: 0, al: 1, nl: 2, nit: 3 };

/**
 * Every game of `week` across the league's brackets, in page order: the title
 * games first (AFL Championship, then AL, then NL, best seed first), the AFL
 * placement games, then the NIT (its title bracket by seed, then its
 * placement brackets). Each game's `a` side is the better seed.
 *
 * `complete` is false when a game's teams could not be resolved yet (MFL has
 * not filled the round in): the caller falls back to the regular preview
 * rather than publish half a playoff slate.
 *
 * @param {any} feed     playoff-brackets.json shape
 * @param {number} week
 * @param {{ prizes?: Record<string, number> }} [opts]  payout amounts by registry key
 */
export function playoffWeekSlate(feed, week, { prizes = {} } = {}) {
  const index = indexBrackets(feed);
  const seeds = seedMap(index);
  const games = [];
  let complete = true;
  for (const b of index.brackets.values()) {
    if (b.kind === 'cup') continue;
    const round = b.rounds.find((r) => r.week === Number(week));
    if (!round) continue;
    const teamsLeft = round.games.length * 2;
    for (const g of round.games) {
      const home = index.resolve(g.home, b.id, Number(week));
      const away = index.resolve(g.away, b.id, Number(week));
      if (!home || !away) {
        complete = false;
        continue;
      }
      const side = (fid, s) => ({ franchiseId: fid, seed: s?.seed != null ? Number(s.seed) : (seeds.get(fid)?.seed ?? null), pool: seeds.get(fid)?.pool ?? null });
      let a = side(home, g.home);
      let bSide = side(away, g.away);
      // The better seed leads the card. Seeds from different pools (the AFL
      // final: AL vs NL) keep MFL's home/away order.
      if (a.pool === bSide.pool && a.seed != null && bSide.seed != null && bSide.seed < a.seed) [a, bSide] = [bSide, a];
      const next = nextFor(index, b.id, g.game_id);
      const d = describeGame({ bracket: b, teamsLeft, next, prizes });
      games.push({
        bracketId: b.id,
        bracketName: b.name,
        kind: b.kind,
        gameId: String(g.game_id),
        ...d,
        a,
        b: bSide,
        _order: [SECTION_ORDER[d.section], KIND_ORDER[b.kind] ?? 9, b.title ? 0 : 1, b.placement ?? 0, Math.min(a.seed ?? 99, bSide.seed ?? 99)],
      });
    }
  }
  games.sort((x, y) => {
    for (let i = 0; i < x._order.length; i++) if (x._order[i] !== y._order[i]) return x._order[i] - y._order[i];
    return 0;
  });
  for (const g of games) delete g._order;
  return { week: Number(week), games, complete: complete && games.length > 0 };
}

/** The round name for the masthead: what this week IS for the title chase. */
export function editionLabel(slate) {
  const title = slate.games.filter((g) => g.section === SECTION.title);
  if (title.some((g) => g.round === 'AFL Championship')) return 'AFL Championship Week';
  if (title.some((g) => /Championship$/.test(g.round))) return 'Conference Championships';
  if (title.length) return 'Conference Semifinals';
  if (slate.games.some((g) => g.round === 'NIT Championship')) return 'NIT Championship Week';
  return 'NIT Week';
}

/**
 * The bracket the masthead draws: each conference's semifinals and final, and
 * the AFL Championship. A side not decided yet is `null` (drawn as "TBD"); a
 * finished game marks its winner so the strip shows who is still alive.
 */
export function bracketStrip(feed, week) {
  const index = indexBrackets(feed);
  const conf = (kind) => [...index.brackets.values()].find((b) => b.kind === kind);
  const title = [...index.brackets.values()].find((b) => b.kind === 'championship' && b.title);
  const sideOf = (s, bracketId, seeds) => {
    const fid = index.resolve(s, bracketId, Number(week));
    const pts = Number(s?.points);
    return { franchiseId: fid, seed: s?.seed != null ? Number(s.seed) : (fid ? seeds.get(fid)?.seed ?? null : null), points: Number.isFinite(pts) ? pts : null };
  };
  const seeds = seedMap(index);
  const gameView = (g, bracketId, gWeek, { bySeed = true } = {}) => {
    let a = sideOf(g.home, bracketId, seeds);
    let b = sideOf(g.away, bracketId, seeds);
    if (bySeed && a.seed != null && b.seed != null && b.seed < a.seed) [a, b] = [b, a];
    // A game is decided once its week is behind the previewed one and both scores are in.
    const final = gWeek < Number(week) && a.points != null && b.points != null && a.points !== b.points;
    const winner = final ? (a.points > b.points ? a.franchiseId : b.franchiseId) : null;
    return { week: gWeek, current: gWeek === Number(week), a, b, winner };
  };
  const confView = (b) => b && {
    label: b.kind.toUpperCase(),
    rounds: b.rounds.map((r) => ({ week: r.week, games: r.games.map((g) => gameView(g, b.id, r.week)) })),
  };
  const conferences = [confView(conf('al')), confView(conf('nl'))].filter(Boolean);
  // The AFL Championship: AL champion first. Each side says which bracket
  // it comes from; seeds from two conferences are not comparable.
  let final = null;
  const tg = title?.rounds?.[0]?.games?.[0];
  if (tg) {
    final = gameView(tg, title.id, title.rounds[0].week, { bySeed: false });
    const from = (side) => index.brackets.get(String(side?.bracket ?? ''))?.kind ?? null;
    final.a.from = from(tg.home);
    final.b.from = from(tg.away);
    if (final.a.from === 'nl' && final.b.from === 'al') [final.a, final.b] = [final.b, final.a];
  }
  if (!conferences.length) return null;
  return { conferences, final };
}

// ── Playoff history (ideas 3 and 5) ─────────────────────────────────────────

/**
 * One team's playoff résumé under its CURRENT owner (the same scope as the
 * head-to-head series the cards already print), from the League History
 * dataset. Seasons still being played are left out.
 *
 * `finals` counts trips to the AFL title game; in the conference era that is
 * a conference title.
 */
export function playoffResume(ix, franchiseId) {
  const h = ix ? franchiseHistory(ix, franchiseId, { ownerOnly: true }) : null;
  if (!h) return null;
  const done = h.seasons.filter((s) => !s.live);
  const trips = done.filter((s) => s.r && s.r !== 'M');
  const slotOf = new Map(h.seasons.map((s) => [s.y, s.franchiseId]));
  const games = ix.teamGames.filter((g) => g.kind === 'playoffs' && g.f === slotOf.get(g.y));
  const w = games.filter((g) => g.won).length;
  const l = games.filter((g) => g.lost).length;
  return {
    franchiseId,
    since: h.seasons[0]?.y ?? null,
    seasons: done.length,
    trips: trips.length,
    lastTrip: trips.at(-1)?.y ?? null,
    wins: w,
    losses: l,
    finals: done.filter((s) => s.r === 'C' || s.r === 'R').length,
    titles: done.filter((s) => s.r === 'C').map((s) => s.y),
  };
}

/** The two teams' playoff meetings (current owners), A's score first, oldest first. */
export function playoffMeetings(ix, a, b) {
  const games = ix ? headToHeadMeetings(ix, a, b) : null;
  return (games ?? [])
    .filter((m) => m.kind === 'playoffs')
    .map((m) => ({ year: m.y, week: m.wk, score: Math.round(m.sA * 100) / 100, opp: Math.round(m.sB * 100) / 100 }));
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Buck's one-line playoff note for a card (idea 5): code-written from the
 * history above, so it can never misstate a year or a record. The meeting
 * fact leads when they have met in the playoffs; otherwise the sharpest fact
 * about either team's own playoff past.
 *
 * @param {{ a: string, b: string, meetings: ReturnType<typeof playoffMeetings>, resumeA: any, resumeB: any, year: number, titleLabel?: string }} input
 * @param {(id: string) => string} nameOf
 */
export function buckNote({ a, b, meetings, resumeA, resumeB, year, titleLabel = 'AFL title' }, nameOf) {
  if (meetings.length) {
    const aw = meetings.filter((m) => m.score > m.opp).length;
    const bw = meetings.filter((m) => m.score < m.opp).length;
    const last = meetings.at(-1);
    const lastWinner = last.score > last.opp ? a : b;
    const [hi, lo] = [Math.max(last.score, last.opp), Math.min(last.score, last.opp)];
    if (meetings.length === 1) {
      return `A playoff rematch: ${nameOf(lastWinner)} won their only postseason meeting, ${fmtPts(hi)}-${fmtPts(lo)} in ${last.year}.`;
    }
    const lead = aw === bw ? `the series is even at ${aw}-${bw}` : `${nameOf(aw > bw ? a : b)} lead ${Math.max(aw, bw)}-${Math.min(aw, bw)}`;
    return `Playoff meeting number ${meetings.length + 1}: ${lead}, and ${nameOf(lastWinner)} won the last one in ${last.year}.`;
  }
  const facts = [];
  for (const [id, r] of [[a, resumeA], [b, resumeB]]) {
    if (!r) continue;
    if (r.trips === 0) facts.push({ w: 5, text: `It is ${nameOf(id)}'s first playoff trip since ${r.since === year ? 'taking over this season' : `taking over in ${r.since}`}.` });
    else if (r.lastTrip && year - r.lastTrip >= 4) facts.push({ w: 4, text: `${nameOf(id)} are back in the playoffs for the first time since ${r.lastTrip}.` });
    if (r.trips > 0 && r.wins === 0) facts.push({ w: 3, text: `${nameOf(id)} are still looking for a first playoff win: 0-${r.losses} so far.` });
  }
  const ta = resumeA?.titles.length ?? 0;
  const tb = resumeB?.titles.length ?? 0;
  if (ta !== tb && (ta === 0 || tb === 0)) {
    const [has, n] = ta > tb ? [a, ta] : [b, tb];
    const other = has === a ? b : a;
    facts.push({ w: 4, text: `${nameOf(has)} own ${plural(n, titleLabel)}; ${nameOf(other)} are chasing their first.` });
  }
  const best = facts.sort((x, y) => y.w - x.w)[0];
  return best ? `First playoff meeting between these two. ${best.text}` : 'First playoff meeting between these two.';
}

const fmtPts = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

/**
 * The NIT's stakes in one place (constitution, DRAFT + PAYOUTS). Brandon's
 * rule: never overstate the draft angle. The top NIT finishers add a bonus
 * to their ROUND 1 draft score only; it can move a team up one spot at most,
 * and may not move it at all.
 *
 * @param {{ topFinishers: number, draftBonusPoints: number, prize?: number }} cfg
 */
export function nitDraftNote({ topFinishers, draftBonusPoints, prize }) {
  const money = prize ? `The NIT champion wins $${prize}. ` : '';
  return `${money}The top ${topFinishers} NIT finishers each add ${draftBonusPoints} points to their round-1 draft score, which can move a team up one spot in round 1 at most, and only if the math works out. It never changes rounds 2-9.`;
}
