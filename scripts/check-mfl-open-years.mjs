#!/usr/bin/env node
/**
 * Record when MFL opens a league's new season (src/config/mfl-open-years.json).
 *
 * Runs in every Roster Sync and asks MFL only about a league whose rollover
 * date has passed while its new season is not recorded yet, so it is silent
 * for almost the whole year. The commit it causes is the switch to the new
 * season: see src/config/mfl-open-years.mjs.
 *
 * Only a real league payload counts as open. A 404, an error body or an
 * unreachable MFL leaves the site on the season that works.
 */
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALL_LEAGUES } from '../src/config/leagues-data.mjs';
import { writeJsonIfChanged } from './lib/canonical-json.mjs';

const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/config/mfl-open-years.json');

/**
 * Leagues whose current season is not recorded as open: past their rollover
 * date, or newly added to the registry and not recorded at all.
 *
 * @template {{ slug: string, leagueYearRollover?: { month: number, day: number } }} L
 * @param {L[]} leagues
 * @param {Record<string, number>} openYears
 * @returns {{ league: L, year: number }[]}
 */
export function leaguesToAsk(leagues, openYears, now = new Date()) {
  const pt = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  return leagues
    .map((l) => {
      const { month, day } = l.leagueYearRollover ?? { month: 2, day: 14 };
      const past = pt.getMonth() + 1 > month || (pt.getMonth() + 1 === month && pt.getDate() >= day);
      return { league: l, year: pt.getFullYear() - (past ? 0 : 1) };
    })
    .filter(({ league, year }) => !(openYears[league.slug] >= year));
}

/** Has MFL opened this league's `year`? */
export async function isOpenOnMfl(league, year, fetchImpl = fetch) {
  try {
    const url = `https://${league.mflHost}/${year}/export?TYPE=league&L=${league.id}&JSON=1`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return false;
    const body = await res.json();
    return Boolean(body?.league?.franchises?.franchise);
  } catch {
    return false;
  }
}

async function main() {
  const openYears = JSON.parse(readFileSync(FILE, 'utf8'));
  for (const { league, year } of leaguesToAsk(ALL_LEAGUES, openYears)) {
    const open = await isOpenOnMfl(league, year);
    console.log(`[mfl-open-years] ${league.slug} ${year}: ${open ? 'open, switching' : 'not open yet'}`);
    if (open) openYears[league.slug] = year;
  }
  writeJsonIfChanged(FILE, openYears);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
