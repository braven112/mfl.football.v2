/**
 * A package league's pages, site-search entries and nav come from ONE place:
 * the page kit (templates/package-league, scripts/lib/package-kit.mjs) and the
 * league's ticked features (src/config/package-league-routes.mjs).
 *
 * Fails when:
 *   - a route file drifted from its template (someone edited
 *     src/pages/<league>/x.astro instead of the template), or a route exists
 *     without its feature / is missing with it;
 *   - a league's search entries or nav links disagree with its features;
 *   - the kit lost a template, or carries one league's name;
 *   - the nav shows a link to a page the league's features do not entitle.
 *
 * Fix for the first two: `node scripts/sync-league-routes.mjs --all`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_LEAGUES, LEAGUES } from '../src/config/leagues-data.mjs';
import { PACKAGE_ROUTES, isPackageLeague, packageLeagueHasPath } from '../src/config/package-league-routes.mjs';
import { KIT_DIR, syncDirectory, syncNav, syncPlan } from '../scripts/lib/package-kit.mjs';
import { getVisibleLinks, getVisibleSections, leagueNavAllows } from '../src/utils/nav-utils';

const ROOT = path.resolve(__dirname, '..');
const PACKAGE_LEAGUES = ALL_LEAGUES.filter(isPackageLeague);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe('the page kit', () => {
  it('has exactly one template per manifest route', () => {
    const templates = walk(path.join(ROOT, KIT_DIR))
      .filter((f) => f.endsWith('.tmpl'))
      .map((f) => path.relative(path.join(ROOT, KIT_DIR), f).replace(/\.tmpl$/, ''))
      .sort();
    expect(templates).toEqual(Object.keys(PACKAGE_ROUTES).sort());
  });

  it('names no package league — its slug and names are placeholders', () => {
    // (A reference to a hand-built league — "mirrors /afl-fantasy/login" — is
    // fine: that text is true for every league the kit renders.)
    for (const f of walk(path.join(ROOT, KIT_DIR))) {
      const text = readFileSync(f, 'utf8');
      for (const l of PACKAGE_LEAGUES) {
        expect(text, path.relative(ROOT, f)).not.toMatch(new RegExp(`\\b${l.slug}\\b`));
      }
      expect(text, path.relative(ROOT, f)).not.toMatch(/Archie/);
    }
  });
});

describe('every package league matches its features and the kit', () => {
  it('there is at least one (Archie’s)', () => {
    expect(PACKAGE_LEAGUES.map((l) => l.slug)).toContain('archies');
  });

  for (const league of PACKAGE_LEAGUES) {
    it(league.slug, () => {
      const pending = syncPlan(league).map((c) => `${c.content === null ? 'delete' : 'write'} ${c.path}`);
      expect(
        pending,
        `${league.slug} is out of line with its features or the page kit. Edit the template in ${KIT_DIR}, ` +
          'not the route file, then run `node scripts/sync-league-routes.mjs --all`.',
      ).toEqual([]);
    });
  }
});

describe('unticking a feature', () => {
  const off = { ...LEAGUES.archies, features: { ...LEAGUES.archies.features, powerRankings: false } };

  it('removes its pages, search entries and nav links, and nothing else', () => {
    const plan = syncPlan(off);
    expect(plan.filter((c) => c.content === null).map((c) => c.path).sort()).toEqual([
      'src/pages/archies/pecking-order/[year]/[week].astro',
      'src/pages/archies/pecking-order/index.astro',
    ]);
    const dir = JSON.parse(readFileSync(path.join(ROOT, 'src/data/page-directory.json'), 'utf8'));
    const after = syncDirectory(dir, off);
    expect(dir.length - after.length).toBe(1);
    expect(after.some((e: { path: string }) => e.path === '/archies/pecking-order')).toBe(false);

    const nav = JSON.parse(readFileSync(path.join(ROOT, 'src/config/nav-config.json'), 'utf8'));
    const links = syncNav(nav, off).sections.find((s: { id: string }) => s.id === 'archies').links;
    expect(links.map((l: { path: string }) => l.path)).not.toContain('/pecking-order');
    // Archie's own page (The Gauntlet) is not a kit route and stays.
    expect(links.map((l: { path: string }) => l.path)).toContain('/schedule-strength');
  });

  it('and re-ticking it puts the nav link back where it was', () => {
    const nav = JSON.parse(readFileSync(path.join(ROOT, 'src/config/nav-config.json'), 'utf8'));
    const before = nav.sections.find((s: { id: string }) => s.id === 'archies').links.map((l: { path: string }) => l.path);
    const back = syncNav(syncNav(nav, off), LEAGUES.archies)
      .sections.find((s: { id: string }) => s.id === 'archies')
      .links.map((l: { path: string }) => l.path);
    expect(back).toEqual(before);
  });
});

describe('the nav hides a package league link its features do not entitle', () => {
  const saved = { ...LEAGUES.archies.features };
  // Archie's paid-pages allowlist, set aside to test entitlement on its own.
  const archies: { navLinks?: string[] } = LEAGUES.archies;
  const savedNavLinks = archies.navLinks;
  afterEach(() => {
    Object.assign(LEAGUES.archies.features, saved);
    archies.navLinks = savedNavLinks;
  });
  const visible = () => {
    const nav = JSON.parse(readFileSync(path.join(ROOT, 'src/config/nav-config.json'), 'utf8'));
    const section = nav.sections.find((s: { id: string }) => s.id === 'archies');
    return getVisibleLinks(section, 'archies', null, []).map((l) => l.path);
  };

  it('even before the sync has run', () => {
    // Without the paid-pages allowlist, every entitled link shows.
    delete archies.navLinks;
    expect(visible()).toContain('/pecking-order');
    LEAGUES.archies.features.powerRankings = false;
    expect(visible()).not.toContain('/pecking-order');
    expect(visible()).toContain('/schedule-strength');
  });

  it("keeps Archie's Top Players page off the menu, footer and search, but built, for the homepage card", async () => {
    // Brandon, 2026-12-22: "make the card the only way".
    expect(packageLeagueHasPath(LEAGUES.archies, '/top-players')).toBe(true);
    expect(visible()).not.toContain('/top-players');
    const directory = JSON.parse(readFileSync('src/data/page-directory.json', 'utf8')) as { path: string; tags: string[] }[];
    expect(directory.find((e) => e.path === '/archies/top-players')?.tags).toContain('hidden');
  });

  it("and an allowlist (Archie's paid-for pages) narrows the nav without unlinking entitlement", () => {
    // Brandon, 2026-12-16: Archie's nav carries only the pages the league paid
    // for, plus Live Scoring, free this season (Playoff Standings bought 2026-12-17),
    // and League News, the reporter's playoff articles, free this season (2026-12-18),
    // and the Guides how-tos (2026-12-18), and League History, free for the
    // rest of the season (2026-12-20), and the Pecking Order (2026-12-22).
    // Top Players is NOT here: the homepage card is its only way in (2026-12-22).
    expect(visible()).toEqual(['/standings', '/playoff-standings', '/live-scoring', '/news', '/history', '/pecking-order', '/guides']);
    LEAGUES.archies.features.liveScoring = false;
    expect(visible()).not.toContain('/live-scoring');
  });

  it("shows the commissioner's Team Branding link to him alone", () => {
    // Brandon, 2026-12-17: the team-info page must be reachable by Archie's
    // commissioner when he is signed in. `commissionerOnly` needs the role,
    // so the role-less checks (signed out, owners) never show it.
    const paths = (commissioner: boolean, platformAdmin = false) =>
      getVisibleSections('archies', '0042', [], platformAdmin, commissioner)
        .find((s) => s.id === 'archies')!
        .links.map((l) => l.path);
    expect(paths(true)).toContain('/admin/branding');
    expect(paths(false, true)).toContain('/admin/branding');
    expect(paths(false)).not.toContain('/admin/branding');
    expect(visible()).not.toContain('/admin/branding');
  });

  it('and the homepage promotes only the allowlisted pages', () => {
    // PackageLeagueHome's hasPage asks this, so Archie's front page drops the
    // Gauntlet and transaction stories (Brandon, 2026-12-16); news is back,
    // free this season (2026-12-18), and so is the Pecking Order (2026-12-22).
    for (const p of ['/standings', '/playoff-standings', '/live-scoring', '/news', '/pecking-order']) {
      expect(leagueNavAllows(LEAGUES.archies, p), p).toBe(true);
    }
    for (const p of ['/transactions', '/rosters', '/brand', '/schedule-strength', '/boss-bowl']) {
      expect(leagueNavAllows(LEAGUES.archies, p), p).toBe(false);
    }
    // A league with no allowlist (every other league) allows everything.
    expect(leagueNavAllows({}, '/news')).toBe(true);
  });
});

it('no package league route file exists outside a package league', () => {
  // A non-package league's pages are hand-built; the kit must never have
  // written into one.
  for (const l of ALL_LEAGUES.filter((x) => !isPackageLeague(x))) {
    const dir = path.join(ROOT, 'src/pages', l.slug);
    if (!existsSync(dir)) continue;
    for (const f of walk(dir)) expect(readFileSync(f, 'utf8'), path.relative(ROOT, f)).not.toMatch(/__LEAGUE_/);
  }
});
