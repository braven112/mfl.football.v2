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
 * - weeks: the regular season by default; `playoffs` counts playoff weeks
 *   only (Brandon, 2026-12-21: "playoffs only").
 * - rate: `total` ranks by points; `avg` by points per game (per start, or
 *   per rostered week with all points), with a minimum of games
 *   (MIN_GAMES_FOR_AVERAGE).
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
 * A range such as `1-9` (Archie's) is read at its top: a full lineup.
 * Returns `[{ key, label, positions, flex, max }]`: the fixed spots in MFL's order,
 * one `Flex` spot per starter the minimums leave over, then K and DEF. `max` is
 * the most starters each flex position may have in all. Null when the
 * setting is missing or unreadable.
 *
 * @param {any} starters
 * @returns {Array<{ key: string, label: string, positions: string[], flex: boolean, max?: Record<string, number> }> | null}
 */
export function lineupSlots(starters) {
  const raw = starters?.position;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  if (!list.length) return null;
  const fixed = [];
  const flexible = [];
  const max = {};
  let minimums = 0;
  for (const p of list) {
    const pos = normalizePos(p.name);
    const [lo, hi] = String(p.limit ?? '1')
      .split('-')
      .map((n) => Number.parseInt(n, 10));
    const min = Number.isFinite(lo) ? lo : 0;
    const most = Number.isFinite(hi) ? hi : min;
    minimums += min;
    for (let i = 0; i < min; i++) fixed.push({ key: `${pos}${min > 1 ? i + 1 : ''}`, label: positionLabel(pos), positions: [pos], flex: false });
    max[pos] = most;
    if (most > min) flexible.push(pos);
  }
  const count = Number.parseInt(String(starters?.count ?? '').split('-').at(-1), 10);
  const flex = Number.isFinite(count) ? Math.max(0, count - minimums) : 0;
  const flexSlots = [];
  for (let i = 0; i < flex && flexible.length; i++) {
    flexSlots.push({ key: `FLEX${flex > 1 ? i + 1 : ''}`, label: 'Flex', positions: [...flexible], flex: true, max });
  }
  // Listed the way a roster reads (Brandon, 2026-12-21): the skill spots, the
  // flex, then kicker and defense.
  const last = (s) => s.positions[0] === 'PK' || s.positions[0] === 'DEF';
  const slots = [...fixed.filter((s) => !last(s)), ...flexSlots, ...fixed.filter(last)];
  return slots.length ? slots : null;
}

/** The variant keys, in pill order: mode × points × weeks × rate. */
export const ALL_TIME_MODES = ['career', 'season'];
export const ALL_TIME_POINTS = ['starts', 'all'];
export const ALL_TIME_WEEKS = ['regular', 'playoffs'];
export const ALL_TIME_RATES = ['total', 'avg'];
export const variantKey = (mode, points, weeks, rate = 'total') => `${mode}-${points}-${weeks}-${rate}`;

/**
 * Per game needs a body of work, or one huge week tops the list: about a
 * season for a career, half a season for a single season (less in a run too
 * short to reach it). A spot nobody qualifies for goes to whoever played it
 * most, never to the best average: that let one 29.5-point start by a streamed
 * defense put a team first on the leaderboard (2026-12-25).
 */
export const MIN_GAMES_FOR_AVERAGE = { career: 16, season: 8 };

/**
 * Every variant of one franchise's all-time team.
 *
 * @param {{
 *   ix: any,
 *   players: { players?: Record<string, [string, string]>, nflTeams?: Record<string, Record<string, string>>, weeks?: Array<[number, number, string, string, number, number]> } | null,
 *   franchiseId: string,
 *   years: Iterable<number>,
 *   stints?: Array<[number, string]>,
 *   slots: Array<{ key: string, label: string, positions: string[], flex?: boolean, max?: Record<string, number> }>,
 *   positionOf?: (pid: string) => string | null | undefined,
 *   playoffWeeksOf?: (franchiseId: string, years: number[]) => Set<string>,
 * }} input
 *   years: the seasons the page's view covers (the current owner's run, or
 *   every season of the slot). stints: `[year, franchise id]` for each season
 *   that counts, when they are not all at `franchiseId`; a year can be there
 *   twice, at two ids. positionOf: a fallback position for a player
 *   whose name file carries none the lineup uses (MFL relabels some retired
 *   players `XX`; Adrian Peterson is one). playoffWeeksOf: `year|week` keys that
 *   were playoff weeks for a team though no game says so (a combined-score
 *   playoff has none; combined-playoff-core.mjs combinedPlayoffWeekKeys).
 * @returns {Record<string, Array<{ slot: { key: string, label: string }, player: null | {
 *   pid: string, name: string, position: string, points: number, avg: number, weeks: number, nflTeam: string | null,
 *   firstYear: number, lastYear: number, seasons: number, year: number | null,
 * } }>>} variant key → one entry per spot (player null when nobody qualifies).
 */
export function allTimeTeam({ ix, players, franchiseId, years, stints = [...years].map((y) => [y, franchiseId]), slots, positionOf = () => null, playoffWeeksOf = () => new Set() }) {
  const out = {};
  if (!players?.weeks || !slots?.length) return out;
  const inView = new Set(stints.map(([y, f]) => `${y}|${f}`));
  const eligible = new Set(slots.flatMap((s) => s.positions));

  // The kind of each week for each franchise id in view, from its games.
  const kinds = new Map();
  for (const g of ix.teamGames) {
    if (!inView.has(`${g.y}|${g.f}`)) continue;
    const k = `${g.f}|${g.y}|${g.wk}`;
    const prev = kinds.get(k);
    // A doubleheader week with any playoff game is a playoff week, then regular, then consolation.
    const rank = { playoffs: 3, regular: 2, consolation: 1 };
    if (!prev || rank[g.kind] > rank[prev]) kinds.set(k, g.kind);
  }
  for (const [y, f] of stints) for (const k of playoffWeeksOf(f, [y])) kinds.set(`${f}|${k}`, 'playoffs');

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

  // Raw rows in view, with their week kind. A player two counted teams both had
  // that week (a league with copies of a player) played one game, a start if
  // either started him.
  const rows = new Map();
  for (const [y, wk, f, pid, score, flags] of players.weeks) {
    if (!inView.has(`${y}|${f}`)) continue;
    const kind = kinds.get(`${f}|${y}|${wk}`);
    if (kind !== 'regular' && kind !== 'playoffs') continue;
    // MFL's empty-slot placeholder is not a player.
    if (!/^\d+$/.test(String(pid)) || /^0+$/.test(String(pid))) continue;
    const pos = posOf(pid);
    if (!pos) continue;
    const k = `${pid}|${y}|${wk}`;
    const started = (flags & 1) === 1;
    if (rows.has(k) && (rows.get(k).started || !started)) continue;
    rows.set(k, { y, pid, pos, score: Number(score) || 0, started, playoff: kind === 'playoffs' });
  }

  for (const mode of ALL_TIME_MODES) {
    for (const points of ALL_TIME_POINTS) {
      for (const weeks of ALL_TIME_WEEKS) {
        const agg = new Map();
        for (const r of rows.values()) {
          if (points === 'starts' && !r.started) continue;
          if (weeks === 'regular' ? r.playoff : !r.playoff) continue;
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
        const cands = [...agg.values()].map((a) => {
          const ys = [...a.years].sort((x, z) => x - z);
          return {
            pid: a.pid,
            name: nameOf(a.pid),
            position: a.pos,
            points: r2(a.points),
            avg: a.weeks ? r2(a.points / a.weeks) : 0,
            weeks: a.weeks,
            firstYear: ys[0],
            lastYear: ys.at(-1),
            seasons: ys.length,
            year: mode === 'season' ? ys[0] : null,
            nflTeam: nflTeamOf(a.pid, ys),
          };
        });
        for (const rate of ALL_TIME_RATES) {
          const key = rate === 'avg' ? 'avg' : 'points';
          // Highest first; a tie goes to the earlier season, then the name, so the pick is stable.
          const ranked = cands
            .filter((c) => c.points > 0)
            .sort((x, z) => z[key] - x[key] || x.firstYear - z.firstYear || x.name.localeCompare(z.name));
          // A short ownership run cannot reach the full minimum: then half the
          // most games anyone played here stands in for it.
          const most = Math.max(0, ...cands.map((c) => c.weeks));
          const min = rate === 'avg' ? Math.min(MIN_GAMES_FOR_AVERAGE[mode], Math.ceil(most / 2)) : 0;
          const mostUsed = rate === 'avg' ? [...ranked].sort((x, z) => z.weeks - x.weeks) : ranked;
          const used = new Set();
          const atPos = {};
          const pick = ({ positions, max }) => {
            // A flex never takes a position past the league's limit (Archie's: two QBs).
            const open = (c) =>
              !used.has(c.pid) && positions.includes(c.position) && (atPos[c.position] ?? 0) < (max?.[c.position] ?? Infinity);
            const hit = ranked.find((c) => open(c) && c.weeks >= min) ?? mostUsed.find(open) ?? null;
            if (hit) {
              used.add(hit.pid);
              atPos[hit.position] = (atPos[hit.position] ?? 0) + 1;
            }
            return hit;
          };
          // Fixed spots first, then flex, so the flex takes the best of what is left.
          const filled = new Map();
          for (const s of slots) if (!s.flex) filled.set(s.key, pick(s));
          for (const s of slots) if (s.flex) filled.set(s.key, pick(s));
          out[variantKey(mode, points, weeks, rate)] = slots.map((s) => ({
            slot: { key: s.key, label: s.label },
            player: filled.get(s.key) ?? null,
          }));
        }
      }
    }
  }
  return out;
}
