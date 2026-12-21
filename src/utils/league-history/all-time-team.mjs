/**
 * League History — a franchise's all-time team: the highest-scoring player
 * the franchise ever had at each spot of the league's own starting lineup
 * (Brandon, 2026-12-20: "the highest scoring players at each position using
 * the league's starting lineup"). Part of the history package, so it is built
 * only from the history files every History league has:
 *
 * - league-history-players.json — every rostered player-week, starter or
 *   bench (scripts/compute-league-history-players.mjs);
 * - the indexed League History dataset (records.mjs indexDataset), which says
 *   what kind of week each one was for the team: regular season, playoffs,
 *   consolation, or no game at all;
 * - the league's MFL `starters` setting (league.json), which IS the lineup:
 *   each position's minimum is its own slot, and what the count leaves over
 *   is flex, open to every position allowed more than one starter.
 *
 * Three switches, every combination computed (the page shows them as pills,
 * Brandon 2026-12-21):
 * - mode: `career` sums everything a player did for the franchise; `season`
 *   ranks single seasons.
 * - points: `starts` counts only the weeks he was in the lineup; `all` also
 *   counts the weeks he sat on the bench.
 * - playoffs: the regular season by default; `true` adds playoff weeks.
 *   Consolation games and weeks with no game never count (the franchise
 *   page's own rule, franchise.mjs).
 *
 * A player fills one spot only, so a season mode lineup never shows the same
 * tight end twice. The fixed spots are filled before the flex, which is what
 * makes the lineup the highest-scoring one the rules allow.
 *
 * Pure: no I/O. The page passes the files in.
 */

const r2 = (n) => Math.round(n * 100) / 100;

/** MFL spells the defense `Def` in settings and players alike; this is the one spelling compared. */
export const normalizePos = (pos) => {
  const p = String(pos ?? '').trim().toUpperCase();
  return p === 'DEF' || p === 'TMDL' ? 'DEF' : p === 'K' ? 'PK' : p;
};

/** How a position reads on the card. */
export const positionLabel = (pos) => ({ PK: 'K', DEF: 'DEF' })[pos] ?? pos;

/**
 * The lineup's spots from MFL's `starters` setting:
 * `{ count: '9', position: [{ name: 'QB', limit: '1' }, { name: 'RB', limit: '1-4' }, …] }`.
 * Returns `[{ key, label, positions, flex }]`, fixed spots first in MFL's order,
 * then one `Flex` spot per starter the minimums leave over. Null when the
 * setting is missing or unreadable.
 */
export function lineupSlots(starters) {
  const raw = starters?.position;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  if (!list.length) return null;
  const fixed = [];
  const flexible = [];
  let minimums = 0;
  for (const p of list) {
    const pos = normalizePos(p.name);
    const [lo, hi] = String(p.limit ?? '1')
      .split('-')
      .map((n) => Number.parseInt(n, 10));
    const min = Number.isFinite(lo) ? lo : 0;
    const max = Number.isFinite(hi) ? hi : min;
    minimums += min;
    for (let i = 0; i < min; i++) fixed.push({ key: `${pos}${min > 1 ? i + 1 : ''}`, label: positionLabel(pos), positions: [pos], flex: false });
    if (max > min) flexible.push(pos);
  }
  const count = Number.parseInt(starters?.count ?? '', 10);
  const flex = Number.isFinite(count) ? Math.max(0, count - minimums) : 0;
  const slots = [...fixed];
  for (let i = 0; i < flex && flexible.length; i++) {
    slots.push({ key: `FLEX${flex > 1 ? i + 1 : ''}`, label: 'Flex', positions: [...flexible], flex: true });
  }
  return slots.length ? slots : null;
}

/** The variant keys, in pill order: mode × points × weeks. */
export const ALL_TIME_MODES = ['career', 'season'];
export const ALL_TIME_POINTS = ['starts', 'all'];
export const ALL_TIME_WEEKS = ['regular', 'playoffs'];
export const variantKey = (mode, points, weeks) => `${mode}-${points}-${weeks}`;

/**
 * Every variant of one franchise's all-time team.
 *
 * @param {{
 *   ix: any,
 *   players: { players?: Record<string, [string, string]>, nflTeams?: Record<string, Record<string, string>>, weeks?: Array<[number, number, string, string, number, number]> } | null,
 *   franchiseId: string,
 *   years: Iterable<number>,
 *   slots: Array<{ key: string, label: string, positions: string[], flex?: boolean }>,
 *   positionOf?: (pid: string) => string | null | undefined,
 * }} input
 *   years: the seasons the page's view covers (the current owner's run, or
 *   every season of the slot). positionOf: a fallback position for a player
 *   whose name file carries none the lineup uses (MFL relabels some retired
 *   players `XX`; Adrian Peterson is one).
 * @returns {Record<string, Array<{ slot: { key: string, label: string }, player: null | {
 *   pid: string, name: string, position: string, points: number, weeks: number, nflTeam: string | null,
 *   firstYear: number, lastYear: number, seasons: number, year: number | null,
 * } }>>} variant key → one entry per spot (player null when nobody qualifies).
 */
export function allTimeTeam({ ix, players, franchiseId, years, slots, positionOf = () => null }) {
  const out = {};
  if (!players?.weeks || !slots?.length) return out;
  const inView = new Set(years);
  const eligible = new Set(slots.flatMap((s) => s.positions));

  // The kind of each week for this franchise, from its games.
  const kinds = new Map();
  for (const g of ix.teamGames) {
    if (g.f !== franchiseId || !inView.has(g.y)) continue;
    const k = `${g.y}|${g.wk}`;
    const prev = kinds.get(k);
    // A doubleheader week with any playoff game is a playoff week, then regular, then consolation.
    const rank = { playoffs: 3, regular: 2, consolation: 1 };
    if (!prev || rank[g.kind] > rank[prev]) kinds.set(k, g.kind);
  }

  const posCache = new Map();
  const posOf = (pid) => {
    if (posCache.has(pid)) return posCache.get(pid);
    let pos = normalizePos(players.players?.[pid]?.[1]);
    if (!eligible.has(pos)) pos = normalizePos(positionOf(pid));
    const found = eligible.has(pos) ? pos : null;
    posCache.set(pid, found);
    return found;
  };
  const nameOf = (pid) => players.players?.[pid]?.[0] ?? pid;
  // The NFL club he played for in his latest season here (the season itself
  // in season mode), walking back a year when a season's file lacks him.
  const nflTeamOf = (pid, years) => {
    for (let i = years.length - 1; i >= 0; i--) {
      const code = players.nflTeams?.[years[i]]?.[pid];
      if (code) return code;
    }
    return null;
  };

  // Raw rows for this franchise in view, with their week kind.
  const rows = [];
  for (const [y, wk, f, pid, score, flags] of players.weeks) {
    if (f !== franchiseId || !inView.has(y)) continue;
    const kind = kinds.get(`${y}|${wk}`);
    if (kind !== 'regular' && kind !== 'playoffs') continue;
    // MFL's empty-slot placeholder is not a player.
    if (!/^\d+$/.test(String(pid)) || /^0+$/.test(String(pid))) continue;
    const pos = posOf(pid);
    if (!pos) continue;
    rows.push({ y, pid, pos, score: Number(score) || 0, started: (flags & 1) === 1, playoff: kind === 'playoffs' });
  }

  for (const mode of ALL_TIME_MODES) {
    for (const points of ALL_TIME_POINTS) {
      for (const weeks of ALL_TIME_WEEKS) {
        const agg = new Map();
        for (const r of rows) {
          if (points === 'starts' && !r.started) continue;
          if (weeks === 'regular' && r.playoff) continue;
          const k = mode === 'career' ? r.pid : `${r.pid}|${r.y}`;
          let a = agg.get(k);
          if (!a) {
            a = { pid: r.pid, pos: r.pos, points: 0, weeks: 0, years: new Set() };
            agg.set(k, a);
          }
          a.points += r.score;
          a.weeks++;
          a.years.add(r.y);
        }
        const ranked = [...agg.values()]
          .map((a) => {
            const ys = [...a.years].sort((x, z) => x - z);
            return {
              pid: a.pid,
              name: nameOf(a.pid),
              position: a.pos,
              points: r2(a.points),
              weeks: a.weeks,
              firstYear: ys[0],
              lastYear: ys.at(-1),
              seasons: ys.length,
              year: mode === 'season' ? ys[0] : null,
              nflTeam: nflTeamOf(a.pid, ys),
            };
          })
          // Highest first; a tie goes to the earlier season, then the name, so the pick is stable.
          .sort((x, z) => z.points - x.points || x.firstYear - z.firstYear || x.name.localeCompare(z.name));

        const used = new Set();
        const pick = (positions) => {
          const hit = ranked.find((c) => !used.has(c.pid) && positions.includes(c.position) && c.points > 0);
          if (hit) used.add(hit.pid);
          return hit ?? null;
        };
        // Fixed spots first, then flex, so the flex takes the best of what is left.
        const filled = new Map();
        for (const s of slots) if (!s.flex) filled.set(s.key, pick(s.positions));
        for (const s of slots) if (s.flex) filled.set(s.key, pick(s.positions));
        out[variantKey(mode, points, weeks)] = slots.map((s) => ({
          slot: { key: s.key, label: s.label },
          player: filled.get(s.key) ?? null,
        }));
      }
    }
  }
  return out;
}
