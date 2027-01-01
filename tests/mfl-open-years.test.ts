import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * MFL picks the day each new season opens. Until it does, the new year is a 404
 * for every read, write and sign-in, so the league year must wait for it.
 */
const openYears = vi.hoisted(() => ({}) as Record<string, number>);
vi.mock('../src/config/mfl-open-years.json', () => ({ default: openYears }));

import { getCurrentLeagueYear, getCurrentSeasonYear, getLeagueYearForSlug } from '../src/utils/league-year';
import { isWaitingForNewSeason } from '../src/utils/franchise-tag-window.mjs';
import { getCurrentYears } from '../scripts/lib/league-years.mjs';
import { leagueYearFor } from '../scripts/lib/schefter-league-year.mjs';
import { isOpenOnMfl, leaguesToAsk } from '../scripts/check-mfl-open-years.mjs';
import { isSyncPublishedStoreFile } from '../scripts/lib/sync-published.mjs';
import { ALL_LEAGUES, LEAGUES } from '../src/config/leagues-data.mjs';

const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  for (const l of ALL_LEAGUES) openYears[l.slug] = 2026;
});
afterEach(() => {
  vi.useRealTimers();
});

describe('TheLeague after its Feb 14 rollover', () => {
  it('stays on last season until MFL opens the new one, site and scripts alike', () => {
    at('2027-02-16T12:00:00-08:00');
    expect(getCurrentLeagueYear()).toBe(2026);
    expect(getCurrentYears().currentLeagueYear).toBe(2026);
    expect(leagueYearFor(LEAGUES.theleague)).toBe(2026);

    openYears.theleague = 2027;
    expect(getCurrentLeagueYear()).toBe(2027);
    expect(getCurrentYears().currentLeagueYear).toBe(2027);
    expect(leagueYearFor(LEAGUES.theleague)).toBe(2027);
  });

  it('never switches before the date, even when MFL opens early', () => {
    openYears.theleague = 2027;
    at('2027-02-14T20:44:00-08:00');
    expect(getCurrentLeagueYear()).toBe(2026);
  });

  it('pauses contract changes only in the gap', () => {
    at('2027-02-14T20:44:00-08:00');
    expect(isWaitingForNewSeason(getCurrentLeagueYear())).toBe(false);
    at('2027-02-14T20:46:00-08:00');
    expect(isWaitingForNewSeason(getCurrentLeagueYear())).toBe(true);
    openYears.theleague = 2027;
    expect(isWaitingForNewSeason(getCurrentLeagueYear())).toBe(false);
  });

  it('a preview of a future date shows that date, and the season clock is untouched', () => {
    at('2027-01-05T12:00:00-08:00');
    expect(getCurrentLeagueYear(new Date('2027-03-01T12:00:00-08:00'))).toBe(2027);
    expect(getCurrentSeasonYear()).toBe(2026);
  });
});

it('each league waits for its own season', () => {
  at('2027-06-02T12:00:00-07:00');
  openYears.theleague = 2027;
  expect(getLeagueYearForSlug('theleague')).toBe(2027);
  expect(getLeagueYearForSlug('afl-fantasy')).toBe(2026);
  // A Schefter league's own slug is the nav slug.
  expect(leagueYearFor({ ...LEAGUES['afl-fantasy'], slug: 'afl', registrySlug: 'afl-fantasy' })).toBe(2026);
  openYears['afl-fantasy'] = 2027;
  expect(getLeagueYearForSlug('afl-fantasy')).toBe(2027);
});

describe('the Roster Sync check', () => {
  const ask = (iso: string) => leaguesToAsk(ALL_LEAGUES, openYears, new Date(iso)).map((a) => a.league.slug);

  it('asks MFL only about leagues past their date and not yet open', () => {
    expect(ask('2027-01-15T12:00:00-08:00')).toEqual([]);
    expect(ask('2027-02-15T12:00:00-08:00')).toContain('theleague');
    expect(ask('2027-02-15T12:00:00-08:00')).not.toContain('afl-fantasy');
    openYears.theleague = 2027;
    expect(ask('2027-02-15T12:00:00-08:00')).not.toContain('theleague');
  });

  it('records a league the launcher just added', () => {
    delete openYears.sandbox;
    expect(ask('2027-01-15T12:00:00-08:00')).toEqual(['sandbox']);
  });

  it('counts only a real league payload as open', async () => {
    const answer = (body: string, status = 200) => async () => new Response(body, { status });
    const open = (f: unknown) => isOpenOnMfl(LEAGUES.theleague, 2027, f as typeof fetch);
    expect(await open(answer('<H1>Not Found</H1>', 404))).toBe(false);
    expect(await open(answer('{"error":{"$t":"Invalid league"}}'))).toBe(false);
    expect(await open(async () => { throw new Error('down'); })).toBe(false);
    expect(await open(answer('{"league":{"franchises":{"franchise":[{"id":"0001"}]}}}'))).toBe(true);
  });
});

it('TheLeague and the AFL are recorded, and the file names only real leagues', () => {
  const file = JSON.parse(readFileSync('src/config/mfl-open-years.json', 'utf8'));
  expect(Object.keys(file)).toEqual(expect.arrayContaining(['theleague', 'afl-fantasy']));
  expect(ALL_LEAGUES.map((l) => l.slug)).toEqual(expect.arrayContaining(Object.keys(file)));
});

it('the commit that records a new season builds the site, since the file is bundled', () => {
  expect(isSyncPublishedStoreFile('src/config/mfl-open-years.json')).toBe(false);
});

it('the Schefter scanners never switch on Feb 1, before any league has rolled over', () => {
  for (const file of ['schefter-scan', 'schefter-rumor-scan']) {
    expect(readFileSync(`scripts/${file}.mjs`, 'utf8'), file).not.toMatch(/getMonth\(\) >= 1/);
  }
});
