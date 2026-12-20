/**
 * League champions entered by the commissioner — part of League History.
 *
 * Most leagues crown a champion in an MFL playoff bracket, and the history
 * chain reads it from there (scripts/compute-franchise-history.mjs). A league
 * whose title race runs outside MFL (Archie's: MAD POWER 99, no MFL bracket)
 * has nothing to read, so every season looks unfinished and every History
 * surface — owner pages, franchise titles, the Owner Map's Champions view —
 * shows no titles. The commissioner fills that gap here, once a year.
 *
 * The entries land in `<dataPath>/championship-history.json`, the same
 * hand-curated file the chain already falls back to when a season's MFL
 * bracket names nobody. MFL still wins where it HAS a result: the chain only
 * reads this file for a season MFL left blank, and the editor locks those
 * seasons rather than offer an edit that would be ignored.
 *
 * Shared by the API (/api/admin/champions, which validates and dispatches)
 * and scripts/apply-champions-edit.mjs (which validates AGAIN, because the
 * workflow can be dispatched by hand, and writes the file).
 *
 * A franchise id means the SLOT that season (both leagues' 0001s are
 * different teams; Archie's slots changed hands), so ids are only accepted
 * from the season's own team list in league-history.json.
 */

const FRANCHISE_ID = /^\d{4}$/;
const MAX_ENTRIES = 60;

/**
 * Each season of a league-history dataset as the editor needs it.
 * `locked`: MFL's own bracket decided it (the season has a postseason in
 * MFL and a champion), so a commissioner entry would never be read.
 *
 * @param {{ seasons?: Array<{ y: number, pw?: number|null, teams?: Record<string, { n?: string, r?: string }> }> } | null} history
 */
export function championSeasons(history) {
  const seasons = Array.isArray(history?.seasons) ? history.seasons : [];
  return seasons
    .map((s) => {
      const entries = Object.entries(s.teams ?? {});
      const teams = entries
        .map(([franchiseId, t]) => ({ franchiseId, name: String(t?.n ?? franchiseId) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const champion = entries.find(([, t]) => t?.r === 'C')?.[0] ?? null;
      const runnerUp = entries.find(([, t]) => t?.r === 'R')?.[0] ?? null;
      return {
        year: Number(s.y),
        teams,
        champion,
        runnerUp,
        locked: Boolean(champion) && s.pw != null,
      };
    })
    .filter((s) => Number.isInteger(s.year) && s.teams.length > 0)
    .sort((a, b) => b.year - a.year);
}

/**
 * Validate a batch of edits against the league's seasons.
 * Each edit: `{ year, champion, runnerUp? }`, or `{ year, champion: '' }` to
 * clear that season's entry.
 *
 * @param {unknown} input
 * @param {ReturnType<typeof championSeasons>} seasons
 * @returns {{ ok: true, entries: Array<{ year: number, champion: string|null, runnerUp: string|null }> } | { ok: false, errors: string[] }}
 */
export function validateChampionEdits(input, seasons) {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, errors: ['Nothing to save.'] };
  if (input.length > MAX_ENTRIES) return { ok: false, errors: ['Too many seasons in one save.'] };
  const byYear = new Map(seasons.map((s) => [s.year, s]));
  const errors = [];
  const entries = [];
  const seen = new Set();
  for (const raw of input) {
    const year = Number(raw?.year);
    const season = byYear.get(year);
    if (!season) {
      errors.push(`${raw?.year ?? '?'} isn't a season of this league.`);
      continue;
    }
    if (seen.has(year)) {
      errors.push(`${year} is listed twice.`);
      continue;
    }
    seen.add(year);
    if (season.locked) {
      errors.push(`${year}'s champion comes from MFL's playoffs and can't be changed here.`);
      continue;
    }
    const champion = typeof raw?.champion === 'string' ? raw.champion.trim() : '';
    const runnerUp = typeof raw?.runnerUp === 'string' ? raw.runnerUp.trim() : '';
    const inSeason = (id) => FRANCHISE_ID.test(id) && season.teams.some((t) => t.franchiseId === id);
    if (!champion) {
      if (runnerUp) errors.push(`${year}: pick a champion before a runner-up.`);
      else entries.push({ year, champion: null, runnerUp: null });
      continue;
    }
    if (!inSeason(champion)) {
      errors.push(`${year}: that champion wasn't a team that season.`);
      continue;
    }
    if (runnerUp && !inSeason(runnerUp)) {
      errors.push(`${year}: that runner-up wasn't a team that season.`);
      continue;
    }
    if (runnerUp && runnerUp === champion) {
      errors.push(`${year}: the champion and runner-up must be different teams.`);
      continue;
    }
    entries.push({ year, champion, runnerUp: runnerUp || null });
  }
  return errors.length ? { ok: false, errors } : { ok: true, entries };
}

/**
 * Apply validated edits to a championship-history.json object. Returns a new
 * object; every other season's entry (and the file's `$comment`) is kept.
 *
 * @param {{ championships?: Array<Record<string, unknown>> } | null} file
 * @param {Array<{ year: number, champion: string|null, runnerUp: string|null }>} entries
 * @param {ReturnType<typeof championSeasons>} seasons
 */
export function applyChampionEdits(file, entries, seasons) {
  const base = file && typeof file === 'object' ? file : {};
  const byYear = new Map((Array.isArray(base.championships) ? base.championships : []).map((e) => [Number(e.year), e]));
  const nameOf = (year, id) => seasons.find((s) => s.year === year)?.teams.find((t) => t.franchiseId === id)?.name ?? id;
  for (const e of entries) {
    if (!e.champion) {
      byYear.delete(e.year);
      continue;
    }
    byYear.set(e.year, {
      year: e.year,
      champion: e.champion,
      championName: nameOf(e.year, e.champion),
      ...(e.runnerUp ? { runnerUp: e.runnerUp, runnerUpName: nameOf(e.year, e.runnerUp) } : {}),
      source: 'commissioner',
    });
  }
  return {
    ...base,
    championships: [...byYear.values()].sort((a, b) => Number(a.year) - Number(b.year)),
  };
}
