/**
 * The commissioner's team-info file (src/utils/team-info-kit.mjs) and the
 * one-commit batch publish it rides on (scripts/apply-branding-edit.mjs).
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { TEAM_INFO_FORMAT, buildTeamInfoKit, readTeamInfoUpload } from '../src/utils/team-info-kit.mjs';
import { runBrandingBatch } from '../scripts/apply-branding-edit.mjs';
import { placeFromText } from '../src/utils/owner-hometowns';
import { getLeagueBySlug } from '../src/config/leagues-data.mjs';

const teams = [
  {
    franchiseId: '0001',
    name: 'Rhinos',
    division: 'North',
    nameMedium: 'Rhinos',
    nameShort: 'Rhinos',
    abbrev: 'RHINO',
    aliases: [],
    color: '#b80324',
    colorPrimary: '#b80324',
    colorSecondary: '#192637',
    icon: '/assets/archies/icons/0001.webp',
  },
  {
    franchiseId: '0002',
    name: 'Fighting Armadillos',
    division: 'South',
    nameMedium: 'Fighting Armadi',
    nameShort: 'Fighting A',
    abbrev: 'FA',
    aliases: ['Dillos'],
    colorPrimary: '#0a4879',
    colorSecondary: '#24a7e7',
    icon: '/assets/archies/icons/0002.webp',
  },
];

const kit = () => buildTeamInfoKit({ leagueSlug: 'archies', leagueName: "Archie's", teams, generatedAt: 'now' });
const read = (file: unknown, extra: Record<string, unknown> = {}) =>
  readTeamInfoUpload(file, { leagueSlug: 'archies', teams, resolvePlace: placeFromText, currentYear: 2026, ...extra });

describe('buildTeamInfoKit', () => {
  it('prefills every team and carries its own instructions', () => {
    const k = kit();
    expect(k.format).toBe(TEAM_INFO_FORMAT);
    expect(k.howToFill.length).toBeGreaterThan(3);
    expect(Object.keys(k.fieldGuide)).toEqual(expect.arrayContaining(['nameShort', 'hometown', 'pastNames']));
    expect(k.teams.map((t) => t.franchiseId)).toEqual(['0001', '0002']);
    expect(k.teams[1]).toMatchObject({ nicknames: ['Dillos'], hometown: '', ownerSince: null, pastNames: [], colorTertiary: '' });
  });

  it('an untouched file changes nothing', () => {
    const r = read(JSON.parse(JSON.stringify(kit())));
    expect(r).toEqual({ ok: true, errors: [], teams: [] });
  });
});

describe('readTeamInfoUpload', () => {
  it('splits a filled-in team into what publishes, what is saved and what is sent to us', () => {
    const k = kit();
    Object.assign(k.teams[1], {
      nameShort: 'Dillos',
      nicknames: ['The Dills'],
      colorTertiary: '#FFFFFF',
      hometown: 'Austin, TX',
      ownerSince: 2011,
      pastNames: [{ name: 'Austin Armadillos', fromYear: 2005, toYear: 2010, logoUrl: '' }],
    });
    const r = read(k);
    expect(r.ok).toBe(true);
    expect(r.teams).toHaveLength(1);
    const t = r.teams[0];
    expect(t.patch).toEqual({ nameShort: 'Dillos', aliases: ['Dillos', 'The Dills'], colorTertiary: '#ffffff' });
    expect(t.hometown?.text).toMatch(/^Austin, /);
    expect(t.note).toEqual({ ownerSince: 2011, pastNames: [{ name: 'Austin Armadillos', fromYear: 2005, toYear: 2010, logoUrl: '' }] });
    expect(t.changes.map((c: { field: string }) => c.field)).toEqual(
      expect.arrayContaining(['nameShort', 'nicknames', 'colorTertiary', 'hometown', 'ownerSince', 'pastNames']),
    );
  });

  it('never drops a nickname the team already answers to', () => {
    const k = kit();
    k.teams[1].nicknames = [];
    expect(read(k).teams).toEqual([]);
  });

  it('is all or nothing, and names every problem', () => {
    const k = kit();
    k.teams[0].nameShort = 'Far Too Long A Name';
    k.teams[1].hometown = 'Nowhereville, ZZ';
    k.teams[1].ownerSince = 'last year' as unknown as null;
    const r = read(k);
    expect(r.ok).toBe(false);
    expect(r.teams).toEqual([]);
    expect(r.errors.map((e) => e.team)).toEqual(['Rhinos', 'Fighting Armadillos', 'Fighting Armadillos']);
  });

  it('refuses a renamed team, an unknown id, a duplicate and markup', () => {
    const k = kit();
    k.teams[0].name = 'Renamed';
    k.teams.push({ ...k.teams[1] });
    k.teams.push({ ...k.teams[1], franchiseId: '0099' });
    k.teams[1].notes = '<script>';
    const messages = read(k).errors.map((e) => e.message).join(' | ');
    expect(messages).toMatch(/changed on MFL/);
    expect(messages).toMatch(/listed twice/);
    expect(messages).toMatch(/not in this league/);
    expect(messages).toMatch(/cannot contain/);
  });

  it('refuses a file for another league or in another format', () => {
    expect(read({ ...kit(), league: { slug: 'afl-fantasy' } }).ok).toBe(false);
    expect(read({ teams: [] }).ok).toBe(false);
    expect(read([]).ok).toBe(false);
  });
});

describe('runBrandingBatch', () => {
  const league = getLeagueBySlug('archies')!;
  const setup = () => {
    const root = mkdtempSync(path.join(tmpdir(), 'team-info-'));
    const file = path.join(root, league.configPath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ teams }));
    return { root, file };
  };

  it('writes every team in one pass', () => {
    const { root, file } = setup();
    const out = runBrandingBatch({
      leagueSlug: 'archies',
      batchJson: JSON.stringify({ '0001': { nameShort: 'Rhino' }, '0002': { colorTertiary: '#ffffff' } }),
      root,
      log: { log: () => undefined },
    });
    expect(out.teams).toEqual(['0001', '0002']);
    const written = JSON.parse(readFileSync(file, 'utf8'));
    expect(written.teams[0].nameShort).toBe('Rhino');
    expect(written.teams[1].colorTertiary).toBe('#ffffff');
  });

  it('writes nothing when any team is invalid', () => {
    const { root, file } = setup();
    const before = readFileSync(file, 'utf8');
    expect(() =>
      runBrandingBatch({
        leagueSlug: 'archies',
        batchJson: JSON.stringify({ '0001': { nameShort: 'Rhino' }, '0002': { nameShort: 'Much Too Long Here' } }),
        root,
        log: { log: () => undefined },
      }),
    ).toThrow(/nothing written/);
    expect(readFileSync(file, 'utf8')).toBe(before);
  });
});
