/**
 * League History champions editor (Brandon, 2026-12-19): a league whose title
 * race runs outside MFL's playoff brackets (Archie's) names each season's
 * champion on our site, and the History chain reads it from
 * championship-history.json.
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyChampionEdits, championSeasons, validateChampionEdits } from '../src/utils/champions-edit.mjs';
import { runChampionsEdit } from '../scripts/apply-champions-edit.mjs';
import { packageLeagueHasPath } from '../src/config/package-league-routes.mjs';
import { getLeagueBySlug } from '../src/config/leagues-data.mjs';

const history = {
  seasons: [
    { y: 2024, pw: null, teams: { '0001': { n: 'Rhinos', r: 'M' }, '0002': { n: 'Pirates', r: 'M' } } },
    { y: 2025, pw: 15, teams: { '0001': { n: 'Rhinos', r: 'C' }, '0002': { n: 'Pirates', r: 'R' } } },
    { y: 2026, pw: null, teams: { '0001': { n: 'Rhinos', r: 'M' }, '0003': { n: 'Kings', r: 'M' } } },
  ],
};
const seasons = championSeasons(history as unknown as Parameters<typeof championSeasons>[0]);

describe('championSeasons', () => {
  it('lists every season newest first, locking the ones MFL playoffs decided', () => {
    expect(seasons.map((s) => [s.year, s.locked])).toEqual([[2026, false], [2025, true], [2024, false]]);
    expect(seasons.find((s) => s.year === 2025)).toMatchObject({ champion: '0001', runnerUp: '0002' });
  });
});

describe('validateChampionEdits', () => {
  it('accepts a champion and runner-up from that season', () => {
    expect(validateChampionEdits([{ year: 2024, champion: '0002', runnerUp: '0001' }], seasons)).toEqual({
      ok: true,
      entries: [{ year: 2024, champion: '0002', runnerUp: '0001' }],
    });
  });
  it('accepts a clear', () => {
    expect(validateChampionEdits([{ year: 2024, champion: '' }], seasons)).toMatchObject({ ok: true });
  });
  it.each([
    [[{ year: 2025, champion: '0002' }], /MFL's playoffs/],
    [[{ year: 2026, champion: '0002' }], /wasn't a team that season/],
    [[{ year: 2024, champion: '0001', runnerUp: '0001' }], /different teams/],
    [[{ year: 2024, champion: '', runnerUp: '0001' }], /champion before a runner-up/],
    [[{ year: 1999, champion: '0001' }], /isn't a season/],
    [[], /Nothing to save/],
  ])('refuses %j', (input, message) => {
    const r = validateChampionEdits(input, seasons);
    expect(r.ok).toBe(false);
    expect((r as { errors: string[] }).errors.join(' ')).toMatch(message);
  });
});

describe('applyChampionEdits', () => {
  it('upserts by year with that season names, keeps other entries and the comment, removes a clear', () => {
    const file = { $comment: 'hi', championships: [{ year: 2020, champion: '0009' }, { year: 2024, champion: '0001' }] };
    const out = applyChampionEdits(
      file,
      [
        { year: 2026, champion: '0003', runnerUp: '0001' },
        { year: 2024, champion: null, runnerUp: null },
      ],
      seasons,
    );
    expect((out as Record<string, unknown>).$comment).toBe('hi');
    expect(out.championships).toEqual([
      { year: 2020, champion: '0009' },
      { year: 2026, champion: '0003', championName: 'Kings', runnerUp: '0001', runnerUpName: 'Rhinos', source: 'commissioner' },
    ]);
  });
});

describe('apply-champions-edit.mjs', () => {
  it('re-validates and writes the league file', () => {
    const league = getLeagueBySlug('archies')!;
    const root = mkdtempSync(join(tmpdir(), 'champs-'));
    mkdirSync(join(root, league.dataPath, 'derived'), { recursive: true });
    writeFileSync(join(root, league.dataPath, 'derived', 'league-history.json'), JSON.stringify(history));
    const quiet = { log: () => {} };
    expect(() =>
      runChampionsEdit({ leagueSlug: 'archies', entriesJson: '[{"year":2025,"champion":"0002"}]', root, log: quiet }),
    ).toThrow(/MFL's playoffs/);
    runChampionsEdit({ leagueSlug: 'archies', entriesJson: '[{"year":2024,"champion":"0002"}]', root, log: quiet });
    const written = JSON.parse(readFileSync(join(root, league.dataPath, 'championship-history.json'), 'utf8'));
    expect(written.championships).toEqual([{ year: 2024, champion: '0002', championName: 'Pirates', source: 'commissioner' }]);
  });
});

describe('wiring', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');
  it('the route exists for Archie\'s (Team Branding) and History-tier leagues', () => {
    expect(packageLeagueHasPath(getLeagueBySlug('archies'), '/admin/champions')).toBe(true);
    expect(packageLeagueHasPath(getLeagueBySlug('gumbas'), '/admin/champions')).toBe(true);
  });
  it('the API is commissioner/platform-admin only and dispatches the champions workflow', () => {
    const api = read('src/pages/api/admin/champions.ts');
    expect(api).toMatch(/resolveAdministeredLeague\(/);
    expect(api).toMatch(/dispatchWorkflow\('history-champions\.yml'/);
    expect(read('.github/workflows/history-champions.yml')).toMatch(/gh workflow run derived-history-chain\.yml/);
  });
  it('the Owner Map hides Champions and Playoff teams until a league has them', () => {
    const page = read('src/components/shared/owner-map/OwnerMapPage.astro');
    expect(page).toMatch(/pins\.some\(\(pin\) => pin\.titles\.length\)/);
    expect(page).toMatch(/pins\.some\(\(pin\) => pin\.playoffs\.length\)/);
  });
});
