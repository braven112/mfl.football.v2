/**
 * Measurements over the pattern catalog, shared by the guard
 * (tests/ui-patterns.test.ts), the retightening tool (scripts/ratchet.mjs) and
 * the finder (scripts/ui-patterns.mjs), so they can never disagree.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_LEAGUES } from '../../src/config/leagues-data.mjs';
import { ONE_COPY } from './ui-patterns.mjs';
import { walkFiles } from './walk.mjs';

const CODE = ['.astro', '.tsx', '.ts', '.mjs', '.js'];

/** Block comments and whole-line `//` comments blanked, newlines kept so line numbers hold. */
export function withoutComments(src) {
  return src
    .replace(/\/\*(?!\*?\/)[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*\/\/.*$/gm, '');
}

/** Every private copy of one catalogued pattern: `[{ file, line, text }]`. */
export function copiesOf(pattern, root = process.cwd()) {
  const owners = new Set([...pattern.owners, 'scripts/lib/ui-patterns.mjs']);
  const hits = [];
  for (const dir of ['src', 'scripts']) {
    for (const file of walkFiles(join(root, dir), { extensions: CODE, relativeTo: root })) {
      if (!owners.has(file)) hits.push(...copiesIn(pattern, file, readFileSync(join(root, file), 'utf8')));
    }
  }
  return hits;
}

/** The same check over one file's text. */
export function copiesIn(pattern, file, text) {
  const src = withoutComments(text);
  return [...src.matchAll(pattern.copy)].map((m) => ({
    file,
    line: src.slice(0, m.index).split('\n').length,
    text: m[0].replace(/\s+/g, ' ').slice(0, 100),
  }));
}

/** pattern id → file → number of private copies. */
export function measureCopies(root = process.cwd()) {
  return Object.fromEntries(
    ONE_COPY.map((p) => {
      const byFile = {};
      for (const { file } of copiesOf(p, root)) byFile[file] = (byFile[file] ?? 0) + 1;
      return [p.id, byFile];
    }),
  );
}

/** Consecutive meaningful lines that must match before a passage counts as repeated. */
export const REPEAT_WINDOW = 12;

/**
 * How far the count may sit above its baseline: room to make the same small
 * fix in two pages that already match, and never enough for a new passage.
 */
export const REPEAT_ALLOWANCE = REPEAT_WINDOW - 1;

/** A line that says something: not blank, not lone punctuation, not a comment or an import. */
function meaningful(line) {
  const t = line.trim();
  return /[a-z0-9]{2}/i.test(t) && !/^(?:\/\/|\*|\/\*|import\b|<!--)/.test(t) ? t : null;
}

/**
 * Passages of REPEAT_WINDOW or more meaningful lines that appear word for word
 * more than once under src/. Two kinds of route are left out because they match
 * on purpose: thin league routes (tests/page-fork-ratchet.test.ts keeps them
 * thin) and package-league routes, which are output of templates/package-league.
 *
 * @returns {{ lines: number, repeats: { file: string, line: number, lines: number, first: string }[] }}
 *   `lines` counts every copy after the first.
 */
export function measureRepeats(root = process.cwd()) {
  const routesOf = (leagues) => new RegExp(`^src/pages/(?:${leagues.map((l) => l.slug).join('|')})/`);
  const leagueRoute = routesOf(ALL_LEAGUES);
  const templateRoute = routesOf(ALL_LEAGUES.filter((l) => l.pageKit === 'package'));
  const files = [];
  for (const file of walkFiles(join(root, 'src'), { extensions: [...CODE, '.css'], relativeTo: root })) {
    if (/^src\/(?:data|assets)\//.test(file) || /generated/.test(file) || templateRoute.test(file)) continue;
    const raw = readFileSync(join(root, file), 'utf8').split('\n');
    if (leagueRoute.test(file) && raw.length <= 80) continue;
    const at = [];
    raw.forEach((l, i) => meaningful(l) && at.push(i));
    files.push({ file, at, text: at.map((i) => raw[i].trim()) });
  }

  // Each run of N lines gets one number, built from two shorter runs' numbers,
  // so equal numbers mean equal text exactly (no hash, no collision).
  const ids = new Map();
  let runs = files.map((f) => f.text.map((t) => ids.get(t) ?? (ids.set(t, ids.size), ids.size - 1)));
  const byLength = { 1: runs };
  const join2 = (a, b, offset) => {
    const seen = new Map();
    return a.map((row, f) =>
      row.slice(0, Math.max(0, Math.min(row.length, b[f].length - offset))).map((x, i) => {
        const key = x * 2 ** 26 + b[f][i + offset];
        if (!seen.has(key)) seen.set(key, seen.size);
        return seen.get(key);
      }),
    );
  };
  byLength[2] = join2(byLength[1], byLength[1], 1);
  byLength[4] = join2(byLength[2], byLength[2], 2);
  byLength[8] = join2(byLength[4], byLength[4], 4);
  const windows = join2(byLength[8], byLength[4], 8); // 8 + 4 = REPEAT_WINDOW

  const firstSeen = new Map();
  const repeats = [];
  let lines = 0;
  windows.forEach((row, f) => {
    let open = null;
    let coveredTo = -1;
    row.forEach((id, i) => {
      const first = firstSeen.get(id);
      // A window overlapping its own first sighting is a run of identical lines, not a copy.
      if (first === undefined || (first.f === f && i - first.i < REPEAT_WINDOW)) {
        if (first === undefined) firstSeen.set(id, { f, i });
        return;
      }
      const added = i + REPEAT_WINDOW - Math.max(i, coveredTo);
      if (i > coveredTo || !open) {
        open = { file: files[f].file, line: files[f].at[i] + 1, lines: 0, first: `${files[first.f].file}:${files[first.f].at[first.i] + 1}` };
        repeats.push(open);
      }
      open.lines += added;
      lines += added;
      coveredTo = i + REPEAT_WINDOW;
    });
  });
  return { lines, repeats: repeats.sort((a, b) => b.lines - a.lines) };
}

/**
 * Exceptions to a kit that may not grow: anything not yet moved, anything
 * excused as "Not a …", and a look of its own inside a component every league
 * shares. A league's or a page's own version (`Fork:` in a league folder, a
 * route, or a …Page component) is allowed and not counted.
 *
 * @param {Record<string, unknown>} forks tests/fixtures/component-kit-forks.json
 */
export function frozenExceptions(forks) {
  const own = new RegExp(
    `^src/(?:pages/|components/(?!shared/)[^/]+/|components/shared/(?:.*/)?[A-Za-z]+Page\\.(?:astro|tsx)::)`,
  );
  return Object.entries(forks)
    .filter(([kit]) => !kit.startsWith('$'))
    .flatMap(([kit, entries]) =>
      Object.entries(/** @type {Record<string, string>} */ (entries))
        .filter(([key, why]) => !(why.startsWith('Fork:') && own.test(key)))
        .map(([key]) => `${kit} ${key}`),
    )
    .sort();
}
