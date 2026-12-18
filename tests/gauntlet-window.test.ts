import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  gauntletApplies,
  lastRegularSeasonWeekOf,
  regularSeasonWeeksLeft,
  MIN_GAUNTLET_WEEKS,
  isOffWindowGauntletPost,
} from '../src/utils/gauntlet-window.mjs';
import { addPreviewExtras } from '../src/utils/matchup-preview-visuals.mjs';
import { buildFactSheet, config as gauntletConfig } from '../scripts/article-types/schedule-strength.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';

/**
 * Brandon (2026-12-11): with one regular-season game left The Gauntlet only
 * spotlights that one game, so it is off in the final regular-season week and
 * the postseason, in every league — the Wednesday column AND the Saturday
 * preview's strips (plus the race board's Sked rank, the same number).
 */

describe('gauntletApplies', () => {
  it('needs at least two regular-season weeks left, counting this one', () => {
    expect(MIN_GAUNTLET_WEEKS).toBe(2);
    expect(gauntletApplies(13, 14)).toBe(true); // weeks 13 + 14
    expect(gauntletApplies(14, 14)).toBe(false); // final week
    expect(gauntletApplies(15, 14)).toBe(false); // playoffs
    expect(gauntletApplies(17, 18)).toBe(true);
    expect(gauntletApplies(18, 18)).toBe(false);
    expect(regularSeasonWeeksLeft(16, 14)).toBe(0);
  });

  it('stays on when the last regular week is unknown', () => {
    expect(gauntletApplies(14, null)).toBe(true);
    expect(gauntletApplies(14, undefined)).toBe(true);
  });

  it('reads lastRegularSeasonWeek from an MFL league export', () => {
    expect(lastRegularSeasonWeekOf({ league: { lastRegularSeasonWeek: '14' } })).toBe(14);
    expect(lastRegularSeasonWeekOf({ lastRegularSeasonWeek: '18' })).toBe(18);
    expect(lastRegularSeasonWeekOf(undefined)).toBeNull();
    expect(lastRegularSeasonWeekOf({ league: {} })).toBeNull();
  });
});

describe('Saturday preview drops The Gauntlet in the final week', () => {
  const gauntletFile = {
    runIn: [{ franchiseId: '01', rank: 1 }, { franchiseId: '02', rank: 2 }],
    heatMap: {
      franchises: ['01', '02'].map((id) => ({
        franchiseId: id,
        cells: [13, 14, 15].map((week) => ({ week, opps: [{ oppAbbrev: 'X' }], step: 2 })),
      })),
    },
  };
  const visuals = (week: number) => ({
    week,
    gameOfWeek: null,
    matchups: [{ a: { franchiseId: '01' }, b: { franchiseId: '02' } }],
  });
  const run = (week: number, lastRegularWeek: number | null) =>
    addPreviewExtras(visuals(week), { weeklyResultsRaw: [], history: undefined, odds: null, gauntlet: gauntletFile, lastRegularWeek }) as any;

  it('keeps the strips with two or more weeks left', () => {
    const out = run(13, 14);
    expect(out.matchups[0].gauntlet.a).not.toBeNull();
    expect(out.matchups[0].gauntlet.a.rank).toBe(1);
  });

  it('drops the strips in the final regular-season week and after', () => {
    for (const week of [14, 15]) {
      const out = run(week, 14);
      expect(out.matchups[0].gauntlet).toEqual({ a: null, b: null });
    }
  });
});

describe('Wednesday Gauntlet column skips the final week', () => {
  // The derived file the column reads, under a throwaway project root.
  const root = mkdtempSync(path.join(tmpdir(), 'gauntlet-'));
  const league = 'theleague';
  const derivedDir = path.join(root, LEAGUES[league].dataPath, 'derived');
  mkdirSync(derivedDir, { recursive: true });
  const write = (gWeek: number) => writeFileSync(
    path.join(derivedDir, `schedule-strength-2026-w${String(gWeek).padStart(2, '0')}.json`),
    JSON.stringify({
      year: 2026,
      week: gWeek,
      runIn: [{ franchiseId: '01', name: 'A', rank: 1, difficulty: 70 }, { franchiseId: '02', name: 'B', rank: 2, difficulty: 30 }],
      scheduleLuck: [],
    }),
  );
  write(13);
  write(14);
  const data = { league: { league: { lastRegularSeasonWeek: '14' } } };

  it('loads league.json for the last regular week', () => {
    expect(gauntletConfig.requiredData).toContain('league');
  });

  it('writes the column with two weeks left', async () => {
    // runner week = last COMPLETED week; the column is for the week after.
    expect(await buildFactSheet(data, 12, 2026, root, { league })).not.toBeNull();
  });

  it('skips the column for the final regular-season week', async () => {
    expect(await buildFactSheet(data, 13, 2026, root, { league })).toBeNull();
  });
});

describe('the homepage never promotes an off-window Gauntlet issue', () => {
  it('drops the final-week and postseason issues, keeps the rest', () => {
    expect(isOffWindowGauntletPost({ scheduleStrength: { year: 2026, week: 14 } }, 14)).toBe(true);
    expect(isOffWindowGauntletPost({ scheduleStrength: { year: 2026, week: 15 } }, 14)).toBe(true);
    expect(isOffWindowGauntletPost({ scheduleStrength: { year: 2026, week: 13 } }, 14)).toBe(false);
  });

  it('leaves every other post alone', () => {
    expect(isOffWindowGauntletPost({ headline: 'Week 14 Preview' }, 14)).toBe(false);
    expect(isOffWindowGauntletPost(undefined, 14)).toBe(false);
  });
});

describe('a league that turned The Gauntlet off (Brandon, 2026-12-18)', () => {
  it('Archie\'s no longer runs it; leagues without a list, and the sandbox, still do', async () => {
    const { leagueRunsGauntlet } = await import('../src/utils/gauntlet-window.mjs');
    expect(leagueRunsGauntlet(LEAGUES.archies)).toBe(false);
    expect(leagueRunsGauntlet(LEAGUES.theleague)).toBe(true);
    expect(leagueRunsGauntlet(LEAGUES.sandbox)).toBe(true);
  });

  it('the served feed drops every Gauntlet issue already published', async () => {
    const { getSchefterFeed } = await import('../src/utils/schefter-league-data.ts');
    const feed = await getSchefterFeed(LEAGUES.archies as never);
    expect(feed.posts.length).toBeGreaterThan(0);
    expect(feed.posts.filter((p) => (p as { scheduleStrength?: unknown }).scheduleStrength)).toEqual([]);
  });
});
