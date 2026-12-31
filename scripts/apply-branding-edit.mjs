#!/usr/bin/env node
/**
 * Publish one commissioner branding edit: validate it again, apply it to the
 * league's config file, write the file. Run by .github/workflows/branding-edit.yml,
 * which commits the result so the next deploy carries it everywhere the site
 * reads branding (it is read at build time in hundreds of places, so the
 * committed file stays the single source of truth).
 *
 * Input comes from the environment, never argv, so nothing the commissioner
 * typed is ever interpolated into a shell command:
 *   BRANDING_LEAGUE     registry slug, e.g. archies
 *   BRANDING_FRANCHISE  four-digit MFL franchise id
 *   BRANDING_PATCH      JSON object of changed fields
 *   BRANDING_BATCH      instead of FRANCHISE + PATCH: JSON { "<id>": {patch} }
 *                       for many teams in one commit (runBrandingBatch)
 *   BRANDING_DRY_RUN    "true" prints the result and writes nothing
 *
 * Validation repeats what /api/admin/branding did (src/utils/branding-edit.mjs),
 * because this workflow can also be dispatched by hand from the Actions tab.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getLeagueBySlug } from '../src/config/leagues-data.mjs';
import { applyBrandingEdit, validateBrandingEdit } from '../src/utils/branding-edit.mjs';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

/**
 * A replaced icon leaves the dark-mode outline list. That list was measured
 * from the old file, its CSS matches on the old src, and
 * tests/crest-dark-stroke.test.ts fails while the two disagree, so without
 * this every published logo would turn main red. An uploaded logo that needs
 * help on a dark page carries its own dark version instead.
 */
function dropOldOutlines(root, league, before, after) {
  const file = path.join(root, 'src/data/crest-dark-stroke-manifest.json');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return;
    throw err;
  }
  const was = new Map(before.teams.map((t) => [t.franchiseId, t]));
  const changed = new Set(
    after.teams
      .filter((t) => t.icon !== was.get(t.franchiseId)?.icon || t.iconDark !== was.get(t.franchiseId)?.iconDark)
      .map((t) => t.franchiseId),
  );
  const manifest = JSON.parse(text);
  const needsStroke = manifest.needsStroke.filter((e) => e.league !== league.navSlug || !changed.has(e.franchiseId));
  if (needsStroke.length === manifest.needsStroke.length) return;
  fs.writeFileSync(file, `${JSON.stringify({ ...manifest, needsStroke }, null, 2)}\n`);
}

/**
 * @param {{ leagueSlug: string, franchiseId: string, patchJson: string, dryRun?: boolean, root?: string,
 *   log?: { log: (...args: unknown[]) => void } }} opts
 */
export function runBrandingEdit({ leagueSlug, franchiseId, patchJson, dryRun = false, root = ROOT, log = console }) {
  const league = getLeagueBySlug(leagueSlug);
  if (!league) throw new Error(`Unknown league: ${leagueSlug}`);
  if (!league.features?.brandingEditor) throw new Error(`${leagueSlug} does not have the branding editor turned on.`);
  if (!/^\d{4}$/.test(String(franchiseId))) throw new Error(`Bad franchise id: ${franchiseId}`);

  let input;
  try {
    input = JSON.parse(patchJson);
  } catch {
    throw new Error('BRANDING_PATCH is not valid JSON.');
  }

  const file = path.join(root, league.configPath);
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  const current = (config.teams ?? []).find((t) => t.franchiseId === franchiseId);
  if (!current) throw new Error(`No franchise ${franchiseId} in ${league.configPath}.`);

  const checked = validateBrandingEdit(input, { leagueSlug, current });
  if (!checked.ok) throw new Error(`Rejected: ${checked.errors.join(' ')}`);

  const next = applyBrandingEdit(config, franchiseId, checked.patch);
  const text = `${JSON.stringify(next, null, 2)}\n`;
  if (dryRun) {
    log.log(JSON.stringify(next.teams.find((t) => t.franchiseId === franchiseId), null, 2));
    return { written: false };
  }
  fs.writeFileSync(file, text);
  dropOldOutlines(root, league, config, next);
  log.log(`Updated ${current.name} (${franchiseId}) in ${league.configPath}: ${Object.keys(checked.patch).join(', ')}`);
  return { written: true, file: league.configPath };
}

/**
 * Publish many teams' edits as ONE commit — the commissioner's team-info file
 * (src/utils/team-info-kit.mjs) can touch every team in a 99-team league, and
 * 99 queued workflow runs would be 99 commits and 99 deploys. All or nothing:
 * every team is validated against the file as it stands before any is written.
 *
 * @param {{ leagueSlug: string, batchJson: string, dryRun?: boolean, root?: string,
 *   log?: { log: (...args: unknown[]) => void } }} opts
 */
export function runBrandingBatch({ leagueSlug, batchJson, dryRun = false, root = ROOT, log = console }) {
  const league = getLeagueBySlug(leagueSlug);
  if (!league) throw new Error(`Unknown league: ${leagueSlug}`);
  if (!league.features?.brandingEditor) throw new Error(`${leagueSlug} does not have the branding editor turned on.`);

  let batch;
  try {
    batch = JSON.parse(batchJson);
  } catch {
    throw new Error('BRANDING_BATCH is not valid JSON.');
  }
  if (!batch || typeof batch !== 'object' || Array.isArray(batch)) throw new Error('BRANDING_BATCH must map franchise ids to edits.');

  const file = path.join(root, league.configPath);
  const before = JSON.parse(fs.readFileSync(file, 'utf8'));
  let config = before;
  const problems = [];
  const applied = [];
  for (const [franchiseId, input] of Object.entries(batch)) {
    if (!/^\d{4}$/.test(franchiseId)) {
      problems.push(`Bad franchise id: ${franchiseId}`);
      continue;
    }
    const current = (config.teams ?? []).find((t) => t.franchiseId === franchiseId);
    if (!current) {
      problems.push(`No franchise ${franchiseId} in ${league.configPath}.`);
      continue;
    }
    const checked = validateBrandingEdit(input, { leagueSlug, current });
    if (!checked.ok) {
      problems.push(`${franchiseId}: ${checked.errors.join(' ')}`);
      continue;
    }
    config = applyBrandingEdit(config, franchiseId, checked.patch);
    applied.push(franchiseId);
  }
  if (problems.length) throw new Error(`Rejected, nothing written: ${problems.join(' | ')}`);
  if (dryRun) {
    log.log(`Would update ${applied.length} team(s): ${applied.join(', ')}`);
    return { written: false, teams: applied };
  }
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  dropOldOutlines(root, league, before, config);
  log.log(`Updated ${applied.length} team(s) in ${league.configPath}: ${applied.join(', ')}`);
  return { written: true, file: league.configPath, teams: applied };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    if (process.env.BRANDING_BATCH) {
      runBrandingBatch({
        leagueSlug: process.env.BRANDING_LEAGUE ?? '',
        batchJson: process.env.BRANDING_BATCH,
        dryRun: process.env.BRANDING_DRY_RUN === 'true',
      });
      process.exit(0);
    }
    runBrandingEdit({
      leagueSlug: process.env.BRANDING_LEAGUE ?? '',
      franchiseId: process.env.BRANDING_FRANCHISE ?? '',
      patchJson: process.env.BRANDING_PATCH ?? '',
      dryRun: process.env.BRANDING_DRY_RUN === 'true',
    });
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
