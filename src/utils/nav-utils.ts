/**
 * Navigation Utilities
 *
 * Provides visibility checks, smart routing, URL building, and cookie handling
 * for the unified navigation drawer component.
 *
 * Usage:
 * ```typescript
 * import {
 *   isLinkVisible,
 *   isSectionVisible,
 *   getEquivalentRoute,
 *   buildUrlFromTemplate,
 *   getLinkHref,
 * } from '../utils/nav-utils';
 * ```
 */

import type { NavLink, NavSection, LeagueSlug, NavTeamInfo } from '../types/nav';
import { NAV_COOKIES, isAflFamily } from '../types/nav';
import { isDemoEnv } from './demo-isolation-core.mjs';
import { navConfig, getRouteEquivalence, getAdminFranchiseIds } from '../config/nav-config';
import LEAGUE_ROUTES from '../data/league-routes.json';
import {
  ALL_LEAGUES,
  getLeagueByNavSlug,
  leagueOrigin,
  SHARED_APP_ORIGIN,
  crossHostLeagueHref,
  type CanonicalLeagueSlug,
} from '../config/leagues';
import type { LeagueDefinition } from '../config/leagues';
import { isPackageLeague, packageLeagueHasPath, packageRouteForPath } from '../config/package-league-routes.mjs';

/**
 * navSlugs whose nav is OPT-IN: only links explicitly tagged
 * `leagueOnly: <navSlug>` render, because the untagged default link set
 * (rosters, lineups, trades, …) is UI those leagues don't have — every
 * untagged link would be a 404. Draft-only best-ball leagues, and package
 * leagues (`optInNav` in the registry) that launch with a chosen page set.
 */
const BEST_BALL_NAV_SLUGS = new Set<LeagueSlug>(
  ALL_LEAGUES.filter((l) => l.bestBall || l.optInNav).map((l) => l.navSlug),
);

/**
 * Whether a link belongs in the given league's nav. Untagged links are
 * implicitly "every full-format league"; best-ball leagues only get links
 * tagged for them.
 */
function linkMatchesLeague(link: NavLink, league: LeagueSlug): boolean {
  const entry = ALL_LEAGUES.find((l) => l.navSlug === league);
  // An allowlist (the demo slots; a package league's paid-for pages) still
  // never links a package page its features do not entitle.
  if (entry?.navLinks) return entry.navLinks.includes(link.id) && packageLinkEntitled(link, entry);
  const tagged = link.leagueOnly ? leagueOnlyMatches(link.leagueOnly, league) : !BEST_BALL_NAV_SLUGS.has(league);
  return tagged && packageLinkEntitled(link, entry);
}

/**
 * A package league's link to a package route shows only while the feature
 * that entitles the route is ticked — the route and its link come and go
 * together, so unticking a box can never leave a nav link to a page that was
 * removed with it. Links to anything else (a league's own competition page,
 * an external link) are unaffected.
 */
function packageLinkEntitled(link: NavLink, entry: LeagueDefinition | undefined): boolean {
  if (!entry || !isPackageLeague(entry) || link.external || !link.path) return true;
  return !packageRouteForPath(link.path) || packageLeagueHasPath(entry, link.path);
}

/**
 * Whether a league's nav allowlist (`navLinks`, the pages a client league has
 * paid for) lets other surfaces link `path`. A league without an allowlist
 * allows everything; with one, only a path some allowlisted nav link points
 * at. The homepage asks this so it never promotes a page the nav hides.
 */
export function leagueNavAllows(entry: Pick<LeagueDefinition, 'navLinks'> | undefined, path: string): boolean {
  if (!entry?.navLinks) return true;
  const allowed = new Set(entry.navLinks);
  return navConfig.sections.some((section) =>
    section.links.some((link) => allowed.has(link.id) && link.path === path),
  );
}

/** An AFL-tagged link or section also belongs to an AFL-family league. */
function leagueOnlyMatches(leagueOnly: LeagueSlug, league: LeagueSlug): boolean {
  return leagueOnly === league || (leagueOnly === 'afl' && isAflFamily(league));
}

// ============================================================================
// URL Template Building
// ============================================================================

/**
 * Parameters for building URLs from templates
 */
export interface UrlTemplateParams {
  host: string;
  year: string | number;
  leagueId: string;
  franchiseId?: string;
}

/**
 * Build a URL from a template string
 *
 * Supported placeholders:
 * - {host} - MFL host (e.g., "www49.myfantasyleague.com")
 * - {year} - League year (e.g., "2025")
 * - {leagueId} - MFL league ID (e.g., "13522")
 * - {franchiseId} - User's franchise ID (e.g., "0001")
 *
 * @param template - URL template with placeholders
 * @param params - Values to substitute into template
 * @returns Fully resolved URL
 *
 * @example
 * buildUrlFromTemplate(
 *   'https://{host}/{year}/lineup?L={leagueId}',
 *   { host: 'www49.myfantasyleague.com', year: '2025', leagueId: '13522' }
 * );
 * // Returns: 'https://www49.myfantasyleague.com/2025/lineup?L=13522'
 */
export function buildUrlFromTemplate(
  template: string,
  params: UrlTemplateParams
): string {
  let url = template;

  // Replace all supported placeholders
  url = url.replace(/\{host\}/g, params.host);
  url = url.replace(/\{year\}/g, String(params.year));
  url = url.replace(/\{leagueId\}/g, params.leagueId);

  if (params.franchiseId) {
    url = url.replace(/\{franchiseId\}/g, params.franchiseId);
  }

  return url;
}

// ============================================================================
// Link URL Resolution
// ============================================================================

/**
 * League path prefixes for URL construction, derived from the registry so a
 * new league scales the nav routing (prefix stripping, equivalent routes,
 * switch URLs) without touching this file.
 */
const LEAGUE_PREFIXES: Record<LeagueSlug, string> = Object.fromEntries(
  ALL_LEAGUES.map((l) => [l.navSlug, `/${l.slug}`])
) as Record<LeagueSlug, string>;

/**
 * Path prefix for a league's pages. THE shared source for navSlug → path
 * mapping — NavLinks once had a private copy of this that never learned new
 * leagues, which 404'd every drawer link on best-ball pages. Don't fork it.
 */
export function getLeaguePrefix(league: LeagueSlug): string {
  return LEAGUE_PREFIXES[league] ?? '/theleague';
}

/**
 * Strip the active league prefix from a path when serving on the league's
 * apex domain (theleague.us, afl-fantasy.com).
 *
 * The middleware sets `Astro.locals.hideLeaguePrefix` to true for any
 * recognized league host (see src/utils/league-host-map.ts) and rewrites
 * incoming clean URLs (e.g. /rosters) to internal Astro routes
 * (/theleague/rosters or /afl-fantasy/rosters). This function is the
 * outbound complement: it strips whichever league prefix is present so
 * generated <a href> targets match the clean URL the user sees.
 *
 * @param path - Internal path (e.g. '/theleague/rosters' or '/afl-fantasy/rosters')
 * @param hidePrefix - Whether to strip the prefix (true on a league apex host)
 * @returns Clean path (e.g. '/rosters') or original path if hidePrefix is false
 */
export function resolveLeaguePath(path: string, hidePrefix: boolean): string {
  if (!hidePrefix) return path;
  for (const prefix of Object.values(LEAGUE_PREFIXES)) {
    if (path === prefix) return '/';
    if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length);
  }
  return path;
}

/**
 * Whether a path is already league-PREFIXED — i.e. we are not on an apex host.
 *
 * The inverse question to `resolveLeaguePath`'s, and here for the same reason
 * that function is: `LEAGUE_PREFIXES` is the one list, and a caller that spells
 * the slugs out itself stops learning about new leagues (and trips the league
 * literal guard). Client scripts need this because `hideLeaguePrefix` is a
 * server local — it reaches the layout, never the browser — so the only thing a
 * script can read is the path it is standing on.
 */
export function pathHasLeaguePrefix(pathname: string): boolean {
  return Object.values(LEAGUE_PREFIXES).some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * The site-search directory path for a league, or null when it has none.
 *
 * ONE place decides this, because two surfaces link to search on every page —
 * the header magnifying glass and the footer utility bar — and they disagreed
 * once already: the footer's link was gated while the header's was hardcoded
 * to /theleague/search, so the AFL had no way in at all. The paths differ in
 * shape too (TheLeague's directory entry is the bare `/search`, the AFL's is
 * prefixed), which is exactly the asymmetry a second copy gets wrong.
 *
 * Best Ball has none: it is draft-only, so its handful of pages all sit in the
 * nav and a search page would list nine cards.
 *
 * Returns a page-directory path — run it through resolveDirectoryHref() (and
 * resolveLeaguePath() on an apex host) before using it as an href.
 */
export function getSearchPath(league: CanonicalLeagueSlug): string | null {
  if (league === 'theleague') return '/search';
  if (league === 'afl-fantasy') return '/afl-fantasy/search';
  return null;
}

/**
 * Turn a `page-directory.json` path into an href for a given league.
 *
 * Directory paths are inconsistent about prefixes by design: shared pages are
 * stored unprefixed (`/rosters`), while league-specific ones carry their own
 * (`/afl-fantasy/rosters`, `/theleague/lineup`). Anything reading the
 * directory therefore has to normalise before prefixing, or it emits
 * `/theleague/theleague/lineup`.
 *
 * Strips whichever known league prefix is present, then re-prefixes with the
 * target league. Query strings and hashes survive, so directory entries like
 * `/rosters?view=planner` keep working.
 */
export function resolveDirectoryHref(path: string, league: LeagueSlug): string {
  let bare = path;
  for (const prefix of Object.values(LEAGUE_PREFIXES)) {
    if (bare === prefix) {
      bare = '/';
      break;
    }
    if (bare.startsWith(`${prefix}/`)) {
      bare = bare.slice(prefix.length);
      break;
    }
  }
  const prefix = getLeaguePrefix(league);
  return bare === '/' ? prefix : `${prefix}${bare}`;
}

/**
 * Build the nav footer's "logged-in" team chip info from a franchise id and a
 * league's team roster.
 *
 * Extracted from TheLeagueLayout, where the AFL and TheLeague branches built
 * this identically apart from their config source and league label. Returns
 * null when there is no signed-in franchise. When the id isn't found in the
 * roster it falls back to a generic "Team {id}" label with no icon.
 *
 * @param navTeamId - Signed-in franchise id (from the JWT session), or null
 * @param teams - The league's teams array (from its config JSON)
 * @param league - League slug to stamp on the returned info
 */
export function buildNavTeamInfo(
  navTeamId: string | null,
  teams: ReadonlyArray<{ franchiseId: string; name?: string; icon?: string }>,
  league: LeagueSlug
): NavTeamInfo | null {
  if (!navTeamId) return null;
  const teamData = teams.find((t) => t.franchiseId === navTeamId);
  if (teamData) {
    return {
      franchiseId: navTeamId,
      teamName: teamData.name ?? `Team ${navTeamId}`,
      iconUrl: teamData.icon || null,
      ownerName: null,
      league,
    };
  }
  return {
    franchiseId: navTeamId,
    teamName: `Team ${navTeamId}`,
    iconUrl: null,
    ownerName: null,
    league,
  };
}

/**
 * Get the full href for a navigation link
 *
 * Handles three types of links:
 * 1. Static external URLs (link.url)
 * 2. Template URLs (link.urlTemplate) - resolved with params
 * 3. Internal paths (link.path) - prefixed with league path
 *
 * @param link - Navigation link configuration
 * @param league - Current league context
 * @param params - URL template parameters (for external MFL links)
 * @returns Fully resolved href
 */
export function getLinkHref(
  link: NavLink,
  league: LeagueSlug,
  params: UrlTemplateParams
): string {
  // Static external URL takes precedence
  if (link.url) {
    return link.url;
  }

  // URL template needs parameter substitution
  if (link.urlTemplate) {
    return buildUrlFromTemplate(link.urlTemplate, params);
  }

  // Internal path gets league prefix
  if (link.path) {
    const prefix = LEAGUE_PREFIXES[league];
    return `${prefix}${link.path}`;
  }

  // Fallback
  return '#';
}

/**
 * Get the display label for a link based on league
 *
 * @param link - Navigation link
 * @param league - Current league
 * @returns Appropriate label for the league
 */
export function getLinkLabel(link: NavLink, league: LeagueSlug): string {
  if (isAflFamily(league) && link.labelAFL) {
    return link.labelAFL;
  }
  return link.label;
}

/**
 * Get the icon ID for a link based on league
 *
 * @param link - Navigation link
 * @param league - Current league
 * @returns Appropriate icon ID for the league
 */
export function getLinkIcon(link: NavLink, league: LeagueSlug): string {
  if (isAflFamily(league) && link.iconAFL) {
    return link.iconAFL;
  }
  return link.icon;
}

// ============================================================================
// Visibility Logic
// ============================================================================

/**
 * Check if a navigation link should be visible
 *
 * Visibility rules:
 * - 'public' or undefined: Always visible
 * - 'owner': Visible only when franchiseId is set (user is authenticated)
 * - 'admin': Visible only when franchiseId is in adminFranchiseIds
 *
 * @param link - Navigation link to check
 * @param franchiseId - User's franchise ID (null if not authenticated)
 * @param adminFranchiseIds - List of admin franchise IDs
 * @returns true if link should be visible
 */
export function isLinkVisible(
  link: NavLink,
  franchiseId: string | null,
  // adminFranchiseIds is a per-league map now — with no league in scope the
  // default fails CLOSED (no admin links) rather than passing the raw map.
  adminFranchiseIds: string[] = []
): boolean {
  // A commissioner's tool needs the viewer's ROLE, which this check does not
  // have: callers that know it test `commissionerOnly` first. Everyone else
  // is refused, so the link can never leak into a signed-out or owner view.
  if (link.commissionerOnly) return false;

  // No visibility restriction means public
  if (!link.visibility || link.visibility === 'public') {
    return true;
  }

  // Owner visibility - must have a franchise ID
  if (link.visibility === 'owner') {
    return franchiseId !== null && franchiseId !== '';
  }

  // Admin visibility - must be in admin list
  if (link.visibility === 'admin') {
    return franchiseId !== null && adminFranchiseIds.includes(franchiseId);
  }

  return false;
}

/**
 * Check if a navigation section should be visible
 *
 * A section is visible if:
 * 1. It matches the current league (or has no league restriction)
 * 2. It passes visibility checks (admin/owner)
 * 3. It has at least one visible link
 *
 * @param section - Navigation section to check
 * @param league - Current league context
 * @param franchiseId - User's franchise ID (null if not authenticated)
 * @param adminFranchiseIds - List of admin franchise IDs
 * @returns true if section should be visible
 */
export function isSectionVisible(
  section: NavSection,
  league: LeagueSlug,
  franchiseId: string | null,
  adminFranchiseIds: string[] = getAdminFranchiseIds(league)
): boolean {
  // Check league restriction
  if (section.leagueOnly && !leagueOnlyMatches(section.leagueOnly, league)) {
    return false;
  }

  // Check section-level visibility
  if (section.visibility === 'admin') {
    if (!franchiseId || !adminFranchiseIds.includes(franchiseId)) {
      return false;
    }
  } else if (section.visibility === 'owner') {
    if (!franchiseId) {
      return false;
    }
  }

  // Check if at least one link is visible
  const hasVisibleLinks = section.links.some(link => {
    if (!linkMatchesLeague(link, league)) {
      return false;
    }
    return isLinkVisible(link, franchiseId, adminFranchiseIds);
  });

  return hasVisibleLinks;
}

/**
 * Get visible links for a section
 *
 * Filters out links that don't match league or visibility requirements.
 *
 * @param section - Navigation section
 * @param league - Current league context
 * @param franchiseId - User's franchise ID (null if not authenticated)
 * @param adminFranchiseIds - List of admin franchise IDs
 * @returns Array of visible links
 */
export function getVisibleLinks(
  section: NavSection,
  league: LeagueSlug,
  franchiseId: string | null,
  adminFranchiseIds: string[] = getAdminFranchiseIds(league)
): NavLink[] {
  return section.links.filter(link => {
    if (!linkMatchesLeague(link, league)) {
      return false;
    }
    return isLinkVisible(link, franchiseId, adminFranchiseIds);
  });
}

/**
 * Get the pinned links visible for a league.
 *
 * Pinned links render flat above every section (see NavLinks), so they never
 * move when the phase reorders the sections. They go through the same league
 * + visibility filters as section links — an untagged pinned link is still
 * excluded from best-ball navs, which do not have most of these pages.
 *
 * @param league - Current league context
 * @param franchiseId - User's franchise ID (null if not authenticated)
 * @param adminFranchiseIds - List of admin franchise IDs
 * @returns Array of visible pinned links (empty when none are configured)
 */
export function getVisiblePinnedLinks(
  league: LeagueSlug,
  franchiseId: string | null,
  adminFranchiseIds: string[] = getAdminFranchiseIds(league)
): NavLink[] {
  return (navConfig.pinnedLinks ?? []).filter(link => {
    if (!linkMatchesLeague(link, league)) {
      return false;
    }
    return isLinkVisible(link, franchiseId, adminFranchiseIds);
  });
}

/**
 * Get all visible sections with their visible links
 *
 * @param league - Current league context
 * @param franchiseId - User's franchise ID (null if not authenticated)
 * @param adminFranchiseIds - List of admin franchise IDs
 * @returns Array of visible sections with filtered links
 */
export function getVisibleSections(
  league: LeagueSlug,
  franchiseId: string | null,
  adminFranchiseIds: string[] = getAdminFranchiseIds(league),
  /**
   * The viewer is a platform admin (league-admin.ts). `platformAdminOnly`
   * links show to them alone, in every league — including one where they hold
   * no franchise, so no admin-franchise list could have let them through.
   */
  platformAdmin = false,
  /** The viewer is this league's commissioner: `commissionerOnly` links show to them (and platform admins). */
  commissioner = false,
): NavSection[] {
  return navConfig.sections
    .filter(section => isSectionVisible(section, league, franchiseId, adminFranchiseIds))
    .map(section => ({
      ...section,
      links: section.links.filter(link => {
        if (!linkMatchesLeague(link, league)) return false;
        if (link.platformAdminOnly) return platformAdmin;
        if (link.commissionerOnly) return commissioner || platformAdmin;
        // Members' links reach a site admin with no team here (Brandon, 2026-12-17).
        if (link.visibility === 'owner' && platformAdmin) return true;
        return isLinkVisible(link, franchiseId, adminFranchiseIds);
      }),
    }));
}

// ============================================================================
// Smart Routing (League Switching)
// ============================================================================

/**
 * Get the equivalent route when switching leagues
 *
 * Uses the routeEquivalence map from nav-config.json to determine
 * if the current page exists in the target league.
 *
 * @param currentPath - Current page path (e.g., '/theleague/rosters')
 * @param targetLeague - League to switch to
 * @returns Equivalent path in target league, or league home if no equivalent
 *
 * @example
 * getEquivalentRoute('/theleague/rosters', 'afl');
 * // Returns: '/afl-fantasy/rosters'
 *
 * getEquivalentRoute('/theleague/some-page', 'afl');
 * // Returns: '/afl-fantasy' (fallback to home)
 */
/**
 * Whether the league at `prefix` serves `pagePath`. The equivalence map names a
 * page once for every league, but not every league has every page: Best Ball is
 * draft-only, so the AFL's standings switched to a /best-ball-1/standings that
 * 404s. A league missing from the generated list keeps the old behavior.
 */
function targetHasRoute(prefix: string, pagePath: string): boolean {
  const routes = (LEAGUE_ROUTES as Record<string, string[]>)[prefix.slice(1)];
  if (!routes) return true;
  return routes.includes(pagePath.split('?')[0]);
}

export function getEquivalentRoute(
  currentPath: string,
  targetLeague: LeagueSlug
): string {
  const targetPrefix = LEAGUE_PREFIXES[targetLeague];
  const routeMap = getRouteEquivalence();

  // Strip the current league prefix to get the page path
  let pagePath = currentPath;

  // Remove league prefix if present. Boundary-checked like resolveLeaguePath:
  // with registry-derived prefixes, a bare startsWith would let a slug that
  // prefixes another slug (or a path like '/theleague-foo') strip mid-segment.
  for (const prefix of Object.values(LEAGUE_PREFIXES)) {
    if (pagePath === prefix) {
      pagePath = '';
      break;
    }
    if (pagePath.startsWith(`${prefix}/`) || pagePath.startsWith(`${prefix}?`)) {
      pagePath = pagePath.slice(prefix.length);
      break;
    }
  }

  // Handle root path
  if (!pagePath || pagePath === '/') {
    return targetPrefix;
  }

  // Split path and query string
  const [pathname, queryString] = pagePath.split('?');
  const fullPath = queryString ? `${pathname}?${queryString}` : pathname;

  // Check if this exact path (with query) exists in equivalence map
  if (routeMap[fullPath] && targetHasRoute(targetPrefix, routeMap[fullPath])) {
    return `${targetPrefix}${routeMap[fullPath]}`;
  }

  // Check if the base path (without query) exists
  if (routeMap[pathname] && targetHasRoute(targetPrefix, routeMap[pathname])) {
    const basePath = routeMap[pathname];
    return queryString ? `${targetPrefix}${basePath}?${queryString}` : `${targetPrefix}${basePath}`;
  }

  // No equivalent found, return target league home
  return targetPrefix;
}

/**
 * Build the URL for switching to the other league.
 *
 * On the shared host (mfl.football, localhost, previews) the leagues live
 * side by side under their path prefixes, so a relative prefixed path works.
 *
 * On a league apex host (theleague.us / afl-fantasy.com) it must be an
 * ABSOLUTE URL to the other league's own apex domain. A relative
 * `/afl-fantasy/*` path half-works there (the middleware serves the page),
 * but every link that page generates strips league prefixes again — because
 * `hideLeaguePrefix` is host-wide — so the first click lands the user back
 * in the origin league. Worse, passing the cross-league path through
 * `resolveLeaguePath` (the pre-fix behavior) stripped the TARGET prefix too,
 * so the switch button reloaded the same league and never switched at all.
 *
 * @param currentPath - Current page path (internal, league-prefixed form)
 * @param targetLeague - League to switch to
 * @param hideLeaguePrefix - True when serving on a league apex host
 * @returns Relative prefixed path (shared host) or absolute URL (apex host)
 */
export function getLeagueSwitchUrl(
  currentPath: string,
  targetLeague: LeagueSlug,
  hideLeaguePrefix: boolean,
  hostname: string
): string {
  return buildSwitchUrl(currentPath, getLeagueByNavSlug(targetLeague), hideLeaguePrefix, hostname);
}

/** Shared body for getLeagueSwitchUrl/getLeagueSwitchTargets — takes the
 * already-resolved registry entry so target enumeration doesn't re-look-up
 * each league. */
function buildSwitchUrl(
  currentPath: string,
  target: LeagueDefinition,
  hideLeaguePrefix: boolean,
  hostname: string
): string {
  const equivalent = getEquivalentRoute(currentPath, target.navSlug);

  // `hideLeaguePrefix` answers "am I on a league apex?", which used to be the
  // same question as "can I link to the other league relatively?". It is not
  // any more: the shared app host serves neither TheLeague nor the AFL, so a
  // relative switch link from the one league it DOES still serve there (Best
  // Ball, which has no apex of its own) is a 404. `hostname` is required
  // rather than optional precisely so a future caller cannot reintroduce that
  // by omission — the honest answer needs to know where you are standing.
  //
  // Shared with the splash rather than re-decided here: "is this league hidden
  // at this host, and if so where does it live" has one right answer.
  const fromHere = crossHostLeagueHref(hostname, equivalent);
  if (fromHere !== equivalent) return fromHere;

  if (!hideLeaguePrefix) return equivalent;

  const origin = leagueOrigin(target);
  if (origin) return `${origin}${resolveLeaguePath(equivalent, true)}`;

  // A league with no apex domain of its own: link to its prefixed path on
  // the shared host. NOT a same-host relative path — on an apex host the
  // landed page's link generation strips prefixes host-wide and would bounce
  // the visitor straight back (the bug this helper exists to prevent).
  return `${SHARED_APP_ORIGIN}${equivalent}`;
}

/** One selectable league in the nav header's switcher. */
export interface LeagueSwitchTarget {
  navSlug: LeagueSlug;
  name: string;
  href: string;
}

/**
 * Every league a visitor can switch to from the current one, with resolved
 * switch URLs, in registry order. Drives the nav header switcher: a single
 * entry (two-league registry) renders as a direct switch link; two or more
 * entries (3+ leagues) render as a dropdown menu.
 */
export function getLeagueSwitchTargets(
  currentLeague: LeagueSlug,
  currentPath: string,
  hideLeaguePrefix: boolean,
  hostname: string
): LeagueSwitchTarget[] {
  // A custom-site demo deployment serves only the slots with a demo path —
  // switching to any other league would land on a refused route.
  const demo = isDemoEnv();
  // A package league (a client's private site, `advertiseOnSharedHost: false`)
  // is never offered from another league's switcher.
  return ALL_LEAGUES.filter((l) => l.navSlug !== currentLeague && (!demo || !!l.demoPath) && l.advertiseOnSharedHost !== false).map((l) => ({
    navSlug: l.navSlug,
    name: l.name,
    href: buildSwitchUrl(currentPath, l, hideLeaguePrefix, hostname),
  }));
}

/**
 * Check if a link is currently active
 *
 * @param linkHref - The href of the link
 * @param currentPath - Current page path
 * @param external - Whether the link is external
 * @returns true if the link should be marked as active
 */
export function isLinkActive(
  linkHref: string,
  currentPath: string,
  external?: boolean
): boolean {
  // External links are never "active" in the traditional sense
  if (external) {
    return false;
  }

  // Normalize paths for comparison
  const normalizedLink = linkHref.split('?')[0].replace(/\/$/, '') || '/';
  const normalizedCurrent = currentPath.split('?')[0].replace(/\/$/, '') || '/';

  if (normalizedLink === normalizedCurrent) return true;

  // Sub-page matching: /whats-new/some-id should highlight /whats-new
  if (normalizedLink !== '/' && normalizedCurrent.startsWith(normalizedLink + '/')) {
    return true;
  }

  return false;
}

// ============================================================================
// Cookie Utilities
// ============================================================================

/**
 * Get a cookie value by name (client-side)
 *
 * @param name - Cookie name
 * @returns Cookie value or null if not found
 */
export function getCookie(name: string): string | null {
  if (typeof document === 'undefined') {
    return null;
  }

  const cookies = document.cookie.split(';');
  for (const cookie of cookies) {
    const [cookieName, cookieValue] = cookie.trim().split('=');
    if (cookieName === name) {
      return decodeURIComponent(cookieValue);
    }
  }
  return null;
}

/**
 * Set a cookie (client-side)
 *
 * @param name - Cookie name
 * @param value - Cookie value
 * @param days - Number of days until expiration (default: 365)
 */
export function setCookie(name: string, value: string, days: number = 365): void {
  if (typeof document === 'undefined') {
    return;
  }

  const expires = new Date();
  expires.setTime(expires.getTime() + days * 24 * 60 * 60 * 1000);

  document.cookie = `${name}=${encodeURIComponent(value)};expires=${expires.toUTCString()};path=/;SameSite=Lax`;
}

/**
 * Delete a cookie (client-side)
 *
 * @param name - Cookie name to delete
 */
export function deleteCookie(name: string): void {
  if (typeof document === 'undefined') {
    return;
  }

  document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
}

/**
 * Get the nav collapsed preference from cookie
 *
 * @returns true if nav should be collapsed, false otherwise
 */
export function getNavCollapsedPreference(): boolean {
  const value = getCookie(NAV_COOKIES.NAV_COLLAPSED);
  return value === 'true';
}

/**
 * Set the nav collapsed preference cookie
 *
 * @param collapsed - Whether nav should be collapsed
 */
export function setNavCollapsedPreference(collapsed: boolean): void {
  setCookie(NAV_COOKIES.NAV_COLLAPSED, String(collapsed));
}

/**
 * Get the myteam cookie value (franchise ID)
 *
 * @returns Franchise ID or null if not set
 */
export function getMyTeamCookie(): string | null {
  return getCookie(NAV_COOKIES.MY_TEAM);
}

/**
 * Set the myteam cookie with franchise ID and league
 *
 * @param franchiseId - User's franchise ID
 * @param league - League the team belongs to
 */
export function setMyTeamCookie(franchiseId: string, league: LeagueSlug): void {
  setCookie(NAV_COOKIES.MY_TEAM, franchiseId);
  setCookie(NAV_COOKIES.MY_TEAM_LEAGUE, league);
}

/**
 * Clear the myteam cookies
 */
export function clearMyTeamCookie(): void {
  deleteCookie(NAV_COOKIES.MY_TEAM);
  deleteCookie(NAV_COOKIES.MY_TEAM_LEAGUE);
}

/**
 * True for a nav slug the registry knows — every league's cookie value is
 * valid, not a hand-kept list (which had already lost Archie's).
 */
function isRegisteredNavSlug(value: string | null | undefined): value is LeagueSlug {
  return !!value && ALL_LEAGUES.some((l) => l.navSlug === value);
}

/**
 * Get the myteam league cookie value
 *
 * @returns League slug or null if not set
 */
export function getMyTeamLeagueCookie(): LeagueSlug | null {
  const value = getCookie(NAV_COOKIES.MY_TEAM_LEAGUE);
  return isRegisteredNavSlug(value) ? value : null;
}

/**
 * Parse myteam parameter from URL
 *
 * Checks for ?myteam=XXXX in the URL and returns the value if present.
 * This is used to capture the franchise ID when redirecting back from MFL.
 *
 * @param url - URL object to parse
 * @returns Franchise ID or null if not present
 *
 * @example
 * const url = new URL('https://mfl.football/theleague/rosters?myteam=0003');
 * parseMyTeamFromUrl(url); // Returns: '0003'
 */
export function parseMyTeamFromUrl(url: URL): string | null {
  const myteam = url.searchParams.get('myteam');
  if (!myteam) {
    return null;
  }

  // Normalize to 4-digit format
  const normalized = myteam.padStart(4, '0');

  // Validate it looks like a franchise ID (4 digits)
  if (!/^\d{4}$/.test(normalized)) {
    return null;
  }

  return normalized;
}

/**
 * Get the last viewed league from cookie
 *
 * @returns League slug or null if not set
 */
export function getLastViewedLeague(): LeagueSlug | null {
  const value = getCookie(NAV_COOKIES.NAV_LEAGUE);
  return isRegisteredNavSlug(value) ? value : null;
}

/**
 * Set the last viewed league cookie
 *
 * @param league - League that was last viewed
 */
export function setLastViewedLeague(league: LeagueSlug): void {
  setCookie(NAV_COOKIES.NAV_LEAGUE, league);
}
