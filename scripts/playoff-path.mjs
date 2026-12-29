#!/usr/bin/env node
/**
 * How each team got to its current playoff game, from the bracket results.
 * Run it before writing or answering anything about a playoff team's route.
 *
 *   node scripts/playoff-path.mjs --league theleague
 *   node scripts/playoff-path.mjs --league theleague --team "Fire Ready Aim"
 *   node scripts/playoff-path.mjs --league afl-fantasy --year 2025 --week 16
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { LEAGUES } from '../src/config/leagues-data.mjs';
import { currentSeasonYear } from './lib/schefter-recurrence-ledger.mjs';
import { pathLines, playoffPath } from '../src/utils/playoff-path.mjs';
import { getCompletedWeek } from './article-utils/week-resolver.mjs';
import { loadTeamsConfig } from './generate-pecking-order.mjs';

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : null; };
const league = LEAGUES[arg('league')];
if (!league) { console.error(`--league must be one of: ${Object.keys(LEAGUES).join(', ')}`); process.exit(1); }
const year = Number(arg('year') ?? currentSeasonYear(new Date()));
const read = (f) => JSON.parse(readFileSync(path.join(league.dataPath, 'mfl-feeds', String(year), f), 'utf8'));
const { teams } = await loadTeamsConfig(league);
const feed = read('playoff-brackets.json');
const weeklyResults = read('weekly-results.json');
const week = Number(arg('week') ?? getCompletedWeek(weeklyResults, teams.size));
const want = arg('team')?.toLowerCase();
const nameOf = (fid) => teams.get(fid)?.name ?? fid ?? 'an opponent not set yet';

console.log(`${league.name} ${year}, through Week ${week}`);
for (const [fid, team] of teams) {
  if (want && fid !== want && !team.name.toLowerCase().includes(want)) continue;
  const p = playoffPath({ leagueSlug: league.slug, feed, weeklyResults, week, fid });
  console.log(`\n[${fid}] ${team.name}`);
  for (const line of p ? pathLines(p, nameOf) : ['In no playoff bracket, or the brackets are not filled in yet.']) console.log(`  ${line}`);
}
