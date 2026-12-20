#!/usr/bin/env node
/**
 * Publish a commissioner's champions edit: validate it again, write the
 * league's championship-history.json. Run by
 * .github/workflows/history-champions.yml, which commits the file and then
 * starts the Derived History Chain so every History surface picks it up.
 *
 * Input comes from the environment, never argv, so nothing a commissioner
 * typed is ever interpolated into a shell command:
 *   CHAMPIONS_LEAGUE    registry slug, e.g. archies
 *   CHAMPIONS_ENTRIES   JSON array of { year, champion, runnerUp? }
 *   CHAMPIONS_DRY_RUN   "true" prints the result and writes nothing
 *
 * Validation repeats what /api/admin/champions did (src/utils/champions-edit.mjs),
 * because this workflow can also be dispatched by hand from the Actions tab.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getLeagueBySlug } from '../src/config/leagues-data.mjs';
import { applyChampionEdits, championSeasons, validateChampionEdits } from '../src/utils/champions-edit.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const readJson = (p) => {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * @param {{ leagueSlug: string, entriesJson: string, dryRun?: boolean, root?: string,
 *   log?: { log: (...args: unknown[]) => void } }} opts
 */
export function runChampionsEdit({ leagueSlug, entriesJson, dryRun = false, root = ROOT, log = console }) {
  const league = getLeagueBySlug(leagueSlug);
  if (!league) throw new Error(`Unknown league: ${leagueSlug}`);

  let input;
  try {
    input = JSON.parse(entriesJson);
  } catch {
    throw new Error('CHAMPIONS_ENTRIES is not valid JSON.');
  }

  const history = readJson(path.join(root, league.dataPath, 'derived', 'league-history.json'));
  const seasons = championSeasons(history);
  if (!seasons.length) throw new Error(`${leagueSlug} has no league-history.json seasons to check against.`);

  const checked = validateChampionEdits(input, seasons);
  if (!checked.ok) throw new Error(`Rejected, nothing written: ${checked.errors.join(' | ')}`);

  const file = path.join(root, league.dataPath, 'championship-history.json');
  const next = applyChampionEdits(readJson(file), checked.entries, seasons);
  const years = checked.entries.map((e) => `${e.year}${e.champion ? '' : ' (cleared)'}`).join(', ');
  if (dryRun) {
    log.log(`Would update ${years}:\n${JSON.stringify(next, null, 2)}`);
    return { written: false, years: checked.entries.map((e) => e.year) };
  }
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
  log.log(`Updated ${path.relative(root, file)}: ${years}`);
  return { written: true, years: checked.entries.map((e) => e.year) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    runChampionsEdit({
      leagueSlug: process.env.CHAMPIONS_LEAGUE ?? '',
      entriesJson: process.env.CHAMPIONS_ENTRIES ?? '',
      dryRun: process.env.CHAMPIONS_DRY_RUN === 'true',
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
