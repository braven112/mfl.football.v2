/**
 * AFL historical division titles — MFL's official standings order is the
 * source of truth (commissioner ruling, 2026-08-11).
 *
 * MFL's leagueStandings export rows arrive in the league's OFFICIAL final
 * order: overall record first, ties broken by the constitution's chain
 * (h2h → div% → conf% → PWR → PF → all-play → VP → most PA → coin flip),
 * which MFL applies itself. The first row of each division IS the division
 * winner — the league's own MFL skin reads winners off exactly that row
 * (see data/afl-fantasy/mfl-feeds/2020/option07.json).
 *
 * History: the awards script originally sorted divisions by divpct (division
 * record) as the PRIMARY key — the constitution makes overall record primary
 * and division record only tiebreaker #2 — and at one point added a raw-PF
 * tiebreak on top. Together those miscredited 22 division titles between
 * 2004 and 2025. These tests exist so no local re-sort ever creeps back in.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import {
  rankDivisionStandingsBestFirst,
  buildHeadToHeadFromRaw,
} from '../src/utils/afl-draft-utils';
import { isSeasonComplete } from '../scripts/lib/afl-season-complete.mjs';
import { newestOpenSeason } from '../scripts/lib/league-years.mjs';
import awardsHistory from '../data/afl-fantasy/awards-history.json';
import aflConfig from '../data/afl-fantasy/afl.config.json';
import yearHostMap from '../data/afl-fantasy/year-host-map.json';
import { getLeagueBySlug } from '../src/config/leagues-data.mjs';

const AFL_LEAGUE_ID = getLeagueBySlug('afl-fantasy').id;
const ROOT = path.resolve(__dirname, '..');
const FEEDS_DIR = path.join(ROOT, 'data/afl-fantasy/mfl-feeds');

// Mirrors DIVISION_NAME_SLUG in scripts/compute-afl-awards.mjs — divisions are
// matched by NAME because ids were renumbered when the league dropped from six
// divisions (2004-2012) to four (2013+).
const DIVISION_NAME_SLUG: Record<string, string> = {
  north: 'al-north',
  central: 'al-central',
  south: 'al-south',
  east: 'nl-east',
  west: 'nl-west',
  pacific: 'nl-pacific',
};

// Mirrors OWNERSHIP_CHANGES in scripts/compute-afl-awards.mjs: a 2016+ slot
// that changed hands has pre-`since` titles de-attributed (franchiseId null).
const OWNERSHIP_CHANGES: Record<string, { since: number; priorName: string }> = {
  '0013': { since: 2020, priorName: 'Delirium Tremens' },
};

type FeedRow = Record<string, string>;
const toArray = (v: unknown): FeedRow[] => (Array.isArray(v) ? v : v == null ? [] : [v as FeedRow]);

// Historical team NAME (lowercased) → current franchiseId, via afl.config.json
// name + aliases — the same resolution the awards script uses for pre-2016
// seasons (franchise numbers were not owner-stable back then).
const NAME_TO_ID = new Map<string, string>();
for (const t of (aflConfig as { teams: Array<{ franchiseId: string; name: string; aliases?: string[] }> }).teams) {
  NAME_TO_ID.set(t.name.trim().toLowerCase(), t.franchiseId);
  for (const a of t.aliases ?? []) NAME_TO_ID.set(a.trim().toLowerCase(), t.franchiseId);
}

// Mirrors the awards script's empty-season guard: a "winner" with no division
// games and no points is an unplayed season, not a title.
function divisionPct(row: FeedRow): number {
  const direct = Number(row.divpct);
  if (Number.isFinite(direct) && row.divpct !== '' && row.divpct != null) return direct;
  const m = String(row.divwlt ?? '').match(/^(\d+)-(\d+)-(\d+)$/);
  if (!m) return 0;
  const [w, l, t] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const games = w + l + t;
  return games ? (w + 0.5 * t) / games : 0;
}

interface YearFeeds {
  year: number;
  byDivision: Map<string, FeedRow[]>; // slug → rows in MFL feed order
  nameOf: Map<string, string>;
  headToHead: ReturnType<typeof buildHeadToHeadFromRaw> | undefined;
}

// Load every year whose committed feeds are verifiably that year's AFL league
// (league.json id must match year-host-map — pre-2016 the AFL was a fresh MFL
// league every season, and some caches were once contaminated with TheLeague).
function loadYears(): YearFeeds[] {
  const hostYears = (yearHostMap as { years: Record<string, { leagueId: string }> }).years;
  const out: YearFeeds[] = [];
  for (let year = 2004; year <= newestOpenSeason(); year++) {
    const dir = path.join(FEEDS_DIR, String(year));
    const leaguePath = path.join(dir, 'league.json');
    const standingsPath = path.join(dir, 'standings.json');
    if (!existsSync(leaguePath) || !existsSync(standingsPath)) continue;
    const lg = JSON.parse(readFileSync(leaguePath, 'utf8'));
    // Same fallback as compute-afl-awards.mjs#hostFor: a year with no
    // year-host-map entry uses the registry's default AFL league id (2016+ all
    // live there). Falling back to '' instead would make every future year
    // silently drop out of this whole suite while the script happily credited
    // titles for it.
    const expectedLeagueId = String(hostYears[String(year)]?.leagueId ?? AFL_LEAGUE_ID);
    if (String(lg?.league?.id ?? '') !== expectedLeagueId) continue;
    const st = JSON.parse(readFileSync(standingsPath, 'utf8'));
    const rows = toArray(st?.leagueStandings?.franchise);
    if (!rows.length) continue;

    const divSlug = new Map<string, string>(
      toArray(lg.league?.divisions?.division).map((d) => [
        String(d.id),
        DIVISION_NAME_SLUG[String(d.name || '').trim().toLowerCase()],
      ])
    );
    const franchises = toArray(lg.league?.franchises?.franchise);
    const divOf = new Map(franchises.map((f) => [f.id, divSlug.get(String(f.division))]));
    const nameOf = new Map(franchises.map((f) => [f.id, f.name]));

    const byDivision = new Map<string, FeedRow[]>();
    for (const r of rows) {
      const slug = divOf.get(r.id);
      if (!slug) continue;
      if (!byDivision.has(slug)) byDivision.set(slug, []);
      byDivision.get(slug)!.push(r);
    }

    const rawPath = path.join(dir, 'weekly-results-raw.json');
    const headToHead = existsSync(rawPath)
      ? buildHeadToHeadFromRaw(JSON.parse(readFileSync(rawPath, 'utf8')))
      : undefined;

    out.push({ year, byDivision, nameOf, headToHead });
  }
  return out;
}

const YEARS = loadYears();
const SEASONS = new Map(
  (awardsHistory as {
    seasons: Array<{ year: number; awards: Record<string, { franchiseId: string | null; name: string; source: string }> }>;
  }).seasons.map((s) => [s.year, s.awards])
);

describe('division titles come from MFL official feed order', () => {
  it('covers the full backfilled range (sanity: the feeds are actually here)', () => {
    const years = YEARS.map((y) => y.year);
    expect(years).toContain(2004);
    expect(years).toContain(2025);
    expect(years.length).toBeGreaterThanOrEqual(22);
  });

  it('every credited division title is the FIRST row of its division in the feed', () => {
    for (const { year, byDivision, nameOf } of YEARS) {
      const awards = SEASONS.get(year);
      if (!awards) continue; // season not (yet) in awards history — e.g. in progress
      // Mirror the script's own gate. A season can be PARTLY in the record
      // book while still in progress: the AL/NL championship brackets resolve
      // in week 16 but the AFL Championship not until week 17, so for one
      // week each December the current year has an awards entry carrying
      // conference titles and — correctly — no division titles yet.
      if (!isSeasonComplete(year, awards, newestOpenSeason())) continue;
      for (const [slug, rows] of byDivision) {
        const winner = rows[0];
        const award = awards[slug];
        // Unplayed/in-progress seasons record no title (same guard as the script).
        if (!(divisionPct(winner) > 0 || Number(winner.pf) > 0)) {
          expect(award, `${year} ${slug}: unplayed season must not credit a title`).toBeUndefined();
          continue;
        }
        expect(award, `${year} ${slug}: missing division title entry`).toBeDefined();
        expect(award.source).toBe('standings:mfl-order');

        if (year < 2016) {
          // Pre-2016 credit travels with the historical team NAME.
          const histName = nameOf.get(winner.id) || winner.id;
          const mapped = NAME_TO_ID.get(histName.trim().toLowerCase()) ?? null;
          expect(
            award.franchiseId,
            `${year} ${slug}: winner should be ${histName} (feed row 1)`
          ).toBe(mapped);
          if (!mapped) expect(award.name).toBe(histName);
        } else {
          const change = OWNERSHIP_CHANGES[winner.id];
          if (change && year < change.since) {
            expect(award.franchiseId, `${year} ${slug}: prior-owner title must be de-attributed`).toBeNull();
            expect(award.name).toBe(change.priorName);
          } else {
            expect(
              award.franchiseId,
              `${year} ${slug}: winner should be feed row 1 (${nameOf.get(winner.id)})`
            ).toBe(winner.id);
          }
        }
      }
    }
  });

  it('no division title claims any other source', () => {
    const DIVISION_SLUGS = new Set(Object.values(DIVISION_NAME_SLUG));
    for (const [year, awards] of SEASONS) {
      for (const [slug, award] of Object.entries(awards)) {
        if (!DIVISION_SLUGS.has(slug)) continue;
        expect(award.source, `${year} ${slug}`).toBe('standings:mfl-order');
      }
    }
  });
});

describe('corrected titles — pinned (commissioner-approved 2026-08-11)', () => {
  // The divpct-primary sort (and the earlier raw-PF tiebreak) had credited
  // each of these to a team MFL's official order does not have on top. If one
  // of these fails, a local re-sort crept back in — fix the code, not the pin.
  const PINS: Array<[number, string, string | null, string]> = [
    [2025, 'al-south', '0008', 'Dicks out for Harambe'],
    [2024, 'al-north', '0010', 'Fullybaked'],
    [2023, 'nl-west', '0014', 'Thundering Herd'],
    [2023, 'al-north', '0002', 'Drunk Indians'],
    [2021, 'nl-west', '0018', 'Jewpacabra'],
    [2021, 'nl-east', '0024', 'No Soup For You'],
    [2020, 'nl-east', '0024', 'No Soup For You'],
    [2020, 'nl-west', '0020', 'The Boondock Saints'],
    [2019, 'al-south', '0005', 'Computer Jocks'],
    [2017, 'nl-west', '0021', 'Chatmaster'],
    [2015, 'nl-east', '0017', 'Titsburgh Feelers'],
    [2014, 'nl-east', null, 'Cliffside Killer Clowns'],
    [2011, 'al-north', '0002', 'Drunk Indians'],
    [2011, 'nl-pacific', null, 'Way More Funner'],
    [2009, 'al-north', '0001', 'Smokane FC'],
    [2009, 'al-central', null, 'More Cowbell'],
    [2007, 'nl-west', null, 'Sharpest Blade'],
    [2007, 'al-south', null, '420 All-Stars'],
    [2005, 'nl-west', null, 'Way More Funner'],
    [2005, 'nl-east', null, 'Cougs'],
    // 2006's NL third division was named "Atlantic" for that one season; it
    // was unmapped, so the season credited five titles instead of six.
    [2006, 'nl-pacific', null, 'The Bandwagon'],
    [2004, 'al-north', '0002', 'Drunk Indians'],
    [2004, 'nl-pacific', null, 'The Blunt Bros.'],
  ];

  it.each(PINS)('%i %s → %s (%s)', (year, slug, franchiseId, name) => {
    const award = SEASONS.get(year)?.[slug];
    expect(award, `${year} ${slug} missing`).toBeDefined();
    expect(award!.franchiseId).toBe(franchiseId);
    expect(award!.name).toBe(name);
  });
});

describe('constitution cross-check — the rulebook chain agrees with MFL', () => {
  // Independent verification: re-rank every division with the constitution's
  // own tiebreaker chain (src/utils/afl-draft-utils.ts, true head-to-head from
  // weekly-results-raw.json) and compare the top team against MFL's feed
  // order. MFL applies the same rules, so they should agree everywhere — and
  // as of 2026-08-11 they do, in all 100+ division-seasons on disk.
  //
  // If a future refetch makes a division diverge: MFL's order stays
  // authoritative for the credited title, but a divergence on a NON-tied
  // overall record means the feed's row order is suspect (a refetch may have
  // reordered rows) — investigate the feed before adding an allowlist entry.
  const ALLOWLIST = new Set<string>([
    // '2011 nl-pacific', // example: coin-flip step, unresolvable locally
  ]);

  it('the constitution chain crowns the same winner as MFL feed order, every division, every year', () => {
    let checked = 0;
    for (const { year, byDivision, headToHead } of YEARS) {
      // Finished seasons only, same gate as the script. The feed sync commits
      // the current year's standings weekly from September on; cross-checking
      // those would grade a half-played table, where rivals who haven't met
      // yet fall back to a neutral .500 head-to-head and can legitimately
      // disagree with MFL's order.
      if (!isSeasonComplete(year, SEASONS.get(year), newestOpenSeason())) continue;
      for (const [slug, rows] of byDivision) {
        if (!(divisionPct(rows[0]) > 0 || Number(rows[0].pf) > 0)) continue;
        if (ALLOWLIST.has(`${year} ${slug}`)) continue;
        const computed = rankDivisionStandingsBestFirst(rows as never[], headToHead);
        expect(
          computed[0].id,
          `${year} ${slug}: constitution chain disagrees with MFL feed order`
        ).toBe(rows[0].id);
        checked++;
      }
    }
    // Guard against a vacuous pass if the feed loader ever comes back empty.
    expect(checked).toBeGreaterThan(100);
  });
});

describe('overallPct feed-shape fallbacks (via rankDivisionStandingsBestFirst)', () => {
  // Guards the partial-split case: 2003-shaped feeds carry divw/divl/divt as
  // "0" with no nondiv* at all, so a presence-only check would read every team
  // as 0-0-0 and collapse the ranking to the deterministic coin flip.
  const row = (id: string, extra: Record<string, string>) =>
    ({ id, fname: id, pf: '0', pa: '0', pwr: '0', vp: '0', all_play_pct: '0', ...extra }) as never;

  it('uses the combined record when the split is present but empty (2003 shape)', () => {
    const teams = [
      row('0001', { divw: '0', divl: '0', divt: '0', h2hw: '4', h2hl: '13', h2ht: '0' }),
      row('0002', { divw: '0', divl: '0', divt: '0', h2hw: '13', h2hl: '4', h2ht: '0' }),
    ];
    // 13-4 must outrank 4-13; a coin-flip collapse would order by id instead.
    expect(rankDivisionStandingsBestFirst(teams).map((t) => t.id)).toEqual(['0002', '0001']);
  });

  it('uses the combined record when the split is absent entirely', () => {
    const teams = [
      row('0001', { h2hw: '5', h2hl: '12', h2ht: '0' }),
      row('0002', { h2hw: '12', h2hl: '5', h2ht: '0' }),
    ];
    expect(rankDivisionStandingsBestFirst(teams).map((t) => t.id)).toEqual(['0002', '0001']);
  });

  it('prefers the split when it actually accounts for games', () => {
    // Split says 0001 is better; the combined field disagrees. The split wins.
    const teams = [
      row('0001', { divw: '9', divl: '1', divt: '0', nondivw: '5', nondivl: '2', nondivt: '0', h2hw: '1', h2hl: '16', h2ht: '0' }),
      row('0002', { divw: '2', divl: '8', divt: '0', nondivw: '1', nondivl: '6', nondivt: '0', h2hw: '16', h2hl: '1', h2ht: '0' }),
    ];
    expect(rankDivisionStandingsBestFirst(teams).map((t) => t.id)).toEqual(['0001', '0002']);
  });
});

// A trophy records the name its winner wore THAT SEASON. The AFL rebrands its
// last-place finisher every year, so a ledger that stamps today's name rewrites
// somebody's history annually — in Aug 2026 franchise 0014 became "A Bruin Pegs
// Me" and the next offline re-run of compute-afl-awards.mjs restamped its 2008,
// 2016, 2018 and 2023 titles with the punishment name.
//
// The two eras resolve the name from DIFFERENT sources, and that split is the
// whole point of these cases:
//   2016+     slot ids are owner-stable, so the current config's history[]
//             (getTeamIdentityForYear's year window) is authoritative.
//   pre-2016  the AFL was recreated as a fresh MFL league every season, so a
//             slot id is NOT owner-stable — the ledger's franchiseId is an
//             OWNER pointer and that slot's history[] describes whoever else
//             held the number. Only the season's own feed name is trustworthy.
// Resolving pre-2016 through the slot is a real bug that looks like a fix: it
// renamed the 2007 champion (the team called Chatmaster, slot 0007 then, 0021
// today) to "Da Dangsters", because a different owner held 0021 in 2007.
// Resolved from the committed config here rather than imported from
// compute-afl-awards.mjs on purpose: a test that reuses the implementation's
// own resolver agrees with it by construction, including when both are wrong.
// This mirrors getTeamIdentityForYear's window matching (src/utils/team-names.ts),
// which is what the SITE renders — so a drift between ledger and page fails here.
function nameForSeason(franchiseId: string, year: number): string | null {
  const team = ((aflConfig as any).teams ?? []).find(
    (t: any) => t.franchiseId === franchiseId
  );
  if (!team) return null;
  for (const entry of team.history ?? []) {
    if (year >= entry.yearStart && year <= entry.yearEnd) return entry.name;
  }
  return team.name ?? null;
}

describe('award names use the winner’s name for that season', () => {
  it('2016+: honors a later rename (0014 was Thundering Herd until 2025)', () => {
    for (const [year, slug] of [
      [2023, 'nl-west'],
      [2023, 'dleague-champion'],
      [2018, 'nl-west'],
      [2016, 'nl-west'],
    ] as Array<[number, string]>) {
      const award = SEASONS.get(year)?.[slug];
      expect(award, `${year} ${slug} missing`).toBeDefined();
      expect(award!.franchiseId).toBe('0014');
      expect(award!.name, `${year} ${slug} must not carry the 2026 rename`).toBe(
        'Thundering Herd'
      );
    }
  });

  it('pre-2016: uses the season’s own feed name, not the slot’s history', () => {
    // 0001 was "Smokane" through 2008 and "Smokane FC" after — both eras pinned
    // so a fix to one cannot quietly swallow the other.
    for (const [year, expected] of [
      [2008, 'Smokane'],
      [2005, 'Smokane'],
      [2010, 'Smokane FC'],
    ] as Array<[number, string]>) {
      const award = SEASONS.get(year)?.['al-north'];
      expect(award, `${year} al-north missing`).toBeDefined();
      expect(award!.franchiseId).toBe('0001');
      expect(award!.name).toBe(expected);
    }
  });

  // The pins above are hand-picked, so they only catch a rename that happens to
  // land on a row somebody listed. This asserts the RULE across the whole
  // ledger, and it is the case that bites: a rename half-lands, because the
  // per-run enrichment can only reach slugs that run derived. An --offline run
  // rewrites the division rows (local standings) and cannot touch the bracket
  // rows (needs MFL), so 2018's nl-west and its NIT ended up naming the same
  // franchise two different things.
  it('2016+: every credited row matches that season’s identity, file-wide', () => {
    const offenders: string[] = [];
    for (const [year, awards] of SEASONS) {
      if (year < 2016) continue; // slot ids are not owner-stable before this
      for (const [slug, award] of Object.entries(awards)) {
        if (!award?.franchiseId) continue; // defunct owner — name is the only record
        const expected = nameForSeason(award.franchiseId, year);
        if (expected && award.name !== expected) {
          offenders.push(`${year} ${slug} (${award.franchiseId}): "${award.name}" should be "${expected}"`);
        }
      }
    }
    expect(offenders, `awards naming a franchise by an identity it did not hold:\n${offenders.join('\n')}`)
      .toEqual([]);
  });
});
