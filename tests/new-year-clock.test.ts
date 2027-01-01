import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCurrentWeekForYear } from '../src/utils/current-week';
import { authenticateWithMFL } from '../src/utils/mfl-login';
import { loginToMFL } from '../scripts/lib/mfl-api.mjs';
import { newestOpenSeason } from '../scripts/lib/league-years.mjs';
import { isSeasonComplete as theLeagueComplete } from '../scripts/lib/theleague-season-complete.mjs';
import { isSeasonComplete as aflComplete } from '../scripts/lib/afl-season-complete.mjs';

/**
 * The fantasy title week is played across New Year's Day, and MFL has no
 * league, login page or export for the new calendar year until the leagues
 * roll (Feb 14, AFL June 1). On 2027-01-01 three things read the calendar
 * instead: Set Lineup opened on Week 18 during Week 17, sign-ins without a year
 * went to a 404, and contract writes went to a league that did not exist.
 */
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const at = (iso: string) => vi.setSystemTime(new Date(iso));

describe('the lineup week across New Year', () => {
  it.each([
    ['2026-12-31T23:59:00-08:00', 17],
    ['2027-01-01T00:01:00-08:00', 17],
    ['2027-01-03T10:00:00-08:00', 17],
    ['2027-01-20T12:00:00-08:00', 18], // NFL playoffs: capped
    ['2027-04-15T12:00:00-07:00', 18], // season over, AFL still on 2026
  ])('2026 season at %s is week %i', (iso, week) => {
    at(iso);
    expect(getCurrentWeekForYear(2026)).toBe(week);
  });

  it('a finished season is its last week, and one not yet started is week 1', () => {
    at('2027-01-01T12:00:00-08:00');
    expect(getCurrentWeekForYear(2025)).toBe(18);
    expect(getCurrentWeekForYear(2027)).toBe(1);
  });
});

describe('a season is not over because the calendar turned', () => {
  it('with no champion, 2026 stays open through the title week', () => {
    at('2027-01-01T00:01:00-08:00');
    expect(newestOpenSeason()).toBe(2026);
    expect(theLeagueComplete(2026, {})).toBe(false);
    expect(aflComplete(2026, {})).toBe(false);
    expect(theLeagueComplete(2026, { champion: '0001' })).toBe(true);
    expect(theLeagueComplete(2025, {})).toBe(true);
  });

  it.each(['scripts/compute-franchise-history.mjs', 'scripts/compute-afl-awards.mjs'])(
    '%s takes its year from newestOpenSeason',
    (file) => expect(readFileSync(file, 'utf8')).not.toMatch(/new Date\(\)\.getFullYear\(\)/),
  );
});

describe('MFL sign-in on New Year’s Day', () => {
  const recordUrls = () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(String(url));
      return new Response('<error>Invalid Password</error>', { status: 200 });
    });
    return urls;
  };

  it.each([['13522'], ['19621'], [['13522', '19621']], [undefined]])(
    'the site signs in against the league year for %s',
    async (league) => {
      at('2027-01-01T00:01:00-08:00');
      const urls = recordUrls();
      await authenticateWithMFL('u', 'p', league as string | string[] | undefined);
      expect(urls[0]).toBe('https://api.myfantasyleague.com/2026/login');
    },
  );

  it('the scripts do too', async () => {
    at('2027-01-01T00:01:00-08:00');
    const urls = recordUrls();
    await loginToMFL('u', 'p').catch(() => undefined);
    expect(urls[0]).toBe('https://api.myfantasyleague.com/2026/login');
  });
});

describe('files that address MFL never take the year from the calendar', () => {
  it.each([
    'src/utils/current-week.ts',
    'src/utils/mfl-login.ts',
    'src/utils/mfl-contract-writer.ts',
    'src/utils/mfl-matchup-api.ts',
    'src/pages/api/contracts/verify.ts',
    'scripts/apply-pending-contracts.mjs',
    'scripts/lib/mfl-api.mjs',
    'scripts/mint-mfl-session.mjs',
    'scripts/check-owner-cookie-replay.mjs',
    'scripts/schefter-scan.mjs',
    'scripts/fetch-mfl-feeds.mjs',
  ])('%s', (file) => {
    const code = readFileSync(file, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
    expect(code).not.toMatch(/=\s*[^;\n]*new Date\(\)\.getFullYear\(\)/);
  });
});
