#!/usr/bin/env node
/**
 * Freeze a combined-score playoff's field (registry `combinedPlayoff`, Archie's).
 *
 *   node scripts/freeze-playoff-field.mjs --league=archies [--year=2026] [--force]
 *
 * Writes src/data/playoff-fields/<slug>-<year>.json: MFL's standings rows in
 * MFL's own order, each with its division, as they stood after the league's
 * `qualifiersAfterWeek`. The playoff page seeds from that file with
 * `madSeeds` (src/utils/mad-standings.ts), so the seeding rule lives in one
 * place and this script only records MFL's order.
 *
 * Why a frozen file and not the live standings: MFL keeps adding the playoff
 * weeks' games to the standings (Archie's `lastRegularSeasonWeek` is 18), so
 * from the first playoff kickoff the live order is no longer the order the
 * field was set by.
 *
 * Refuses to write unless every team's games played in the standings equal
 * its games in MFL's schedule through `qualifiersAfterWeek` exactly: run too
 * early (a week still open) or too late (a playoff game already counted) and
 * the order would be wrong. `--force` overrides, for a commissioner-confirmed
 * field only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getLeagueBySlug } from '../src/config/leagues-data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? true];
  }),
);

const league = getLeagueBySlug(String(args.league ?? ''));
if (!league?.combinedPlayoff) {
  console.error('Usage: --league=<slug> naming a registry league with combinedPlayoff');
  process.exit(1);
}
const year = Number(args.year ?? new Date().getFullYear());
const afterWeek = league.combinedPlayoff.qualifiersAfterWeek;

const asArray = (v) => (Array.isArray(v) ? v : v ? [v] : []);
async function exportJson(type, extra = '') {
  const url = `https://${league.mflHost}/${year}/export?TYPE=${type}&L=${league.id}${extra}&JSON=1`;
  const res = await fetch(url, { headers: { 'User-Agent': 'mfl.football playoff-field' } });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${type}: MFL did not answer with JSON (HTTP ${res.status})`);
  }
}

const [standingsFeed, leagueFeed, scheduleFeed] = await Promise.all([
  exportJson('leagueStandings'),
  exportJson('league'),
  exportJson('schedule'),
]);

const rows = asArray(standingsFeed?.leagueStandings?.franchise);
const divisionOf = new Map(asArray(leagueFeed?.league?.franchises?.franchise).map((f) => [f.id, f.division ?? '']));
if (rows.length === 0 || divisionOf.size === 0) throw new Error('MFL returned no standings or franchises');

// Games each team is scheduled through the qualifying week.
const scheduled = new Map();
for (const wk of asArray(scheduleFeed?.schedule?.weeklySchedule)) {
  if (Number(wk.week) > afterWeek) continue;
  for (const m of asArray(wk.matchup)) {
    for (const f of asArray(m.franchise)) scheduled.set(f.id, (scheduled.get(f.id) ?? 0) + 1);
  }
}
const played = (r) => Number(r.h2hw ?? 0) + Number(r.h2hl ?? 0) + Number(r.h2ht ?? 0);
const off = rows.filter((r) => played(r) !== (scheduled.get(r.id) ?? 0));
if (off.length && !args.force) {
  console.error(
    `Standings do not stand exactly after Week ${afterWeek}: ${off.length} team(s) differ, e.g. ` +
      off.slice(0, 3).map((r) => `${r.fname ?? r.id} played ${played(r)} vs ${scheduled.get(r.id) ?? 0} scheduled`).join('; '),
  );
  process.exit(2);
}

const out = {
  $comment: `Frozen by scripts/freeze-playoff-field.mjs. MFL's standings rows in MFL's order after Week ${afterWeek}; seeds come from madSeeds on the page.`,
  slug: league.slug,
  year,
  frozenAfterWeek: afterWeek,
  frozenAt: new Date().toISOString(),
  rows: rows.map((r) => ({
    id: r.id,
    division: divisionOf.get(r.id) ?? '',
    vp: Number(r.vp ?? 0),
    record: `${r.h2hw ?? 0}-${r.h2hl ?? 0}${Number(r.h2ht ?? 0) ? `-${r.h2ht}` : ''}`,
  })),
};
const file = path.join(ROOT, 'src/data/playoff-fields', `${league.slug}-${year}.json`);
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
console.log(`Wrote ${path.relative(ROOT, file)}: ${out.rows.length} teams after Week ${afterWeek}`);
