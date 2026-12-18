/**
 * Navigation Types
 *
 * TypeScript interfaces for the unified navigation drawer component.
 * These types define the structure for nav links, sections, and configuration.
 *
 * Used by:
 * - src/config/nav-config.json (link definitions)
 * - src/components/nav/*.astro (nav components)
 * - src/utils/nav-utils.ts (visibility and routing logic)
 */
import type { LEAGUES as REGISTRY_LEAGUES } from '../config/leagues-data.mjs';

/**
 * Supported league identifiers
 */
export type LeagueSlug =
  | (typeof REGISTRY_LEAGUES)[keyof typeof REGISTRY_LEAGUES]['navSlug']
  // The demo-only keeper slot is added to the registry at runtime on a demo
  // deployment, so its literal is not in the static entries above.
  | 'keeper';

/**
 * The custom-site demo's keeper league (`keeper`, registered only on a demo
 * deployment) is built from the AFL's pages, so AFL-tagged nav links, labels
 * and icons apply to it too. Use this, not `=== 'afl'`, where a branch means
 * "an AFL-shaped league" rather than "the AFL itself".
 */
export function isAflFamily(league: LeagueSlug | null | undefined): boolean {
  return league === 'afl' || league === 'keeper';
}

/**
 * Link visibility modes
 * - 'public': Visible to all users
 * - 'owner': Only visible when myteam cookie is set
 * - 'admin': Only visible to users whose franchise ID is in adminFranchiseIds
 */
export type NavLinkVisibility = 'public' | 'owner' | 'admin';

/**
 * Icon identifier - maps to icons in the SVG sprite
 * Example: 'banknote' -> /assets/icons/sprite.svg#icon-banknote
 */
export type NavIconId = string;

/**
 * Individual navigation link
 */
export interface NavLink {
  /** Unique identifier for this link */
  id: string;

  /** Display label (used for TheLeague unless labelAFL is provided) */
  label: string;

  /** Optional AFL-specific label override */
  labelAFL?: string;

  /** Icon identifier from SVG sprite */
  icon: NavIconId;

  /** Optional AFL-specific icon override */
  iconAFL?: NavIconId;

  /**
   * Internal path (relative to league root)
   * Example: '/rosters' -> /theleague/rosters or /afl-fantasy/rosters
   */
  path?: string;

  /**
   * External URL (full URL)
   * Use this OR path, not both
   */
  url?: string;

  /**
   * URL template with placeholders
   * Supports: {host}, {year}, {leagueId}
   * Example: 'https://{host}/{year}/home/{leagueId}'
   */
  urlTemplate?: string;

  /** Whether this link opens in a new tab */
  external?: boolean;

  /** Badge count (for notifications) - optional */
  badge?: number;

  /** Visibility restriction */
  visibility?: NavLinkVisibility;

  /**
   * Shown to the site's platform admins only (src/utils/league-admin.ts),
   * whatever `visibility` says. For pages private to them, such as Owner
   * Activity, whose own gate a commissioner's role does not pass.
   */
  platformAdminOnly?: boolean;

  /**
   * Shown to the league's own commissioner (a commissioner login in THIS
   * league) and to platform admins, whatever `visibility` says. For the
   * commissioner's tools in a league with no admin franchise list, such as
   * Archie's Team Branding page.
   */
  commissionerOnly?: boolean;

  /**
   * Shown to the site owner alone, on his own franchise session in this
   * league (`isSiteOwnerIn`, src/utils/site-owner.ts), whatever `visibility`
   * says. For his personal pages (Matchup Planner), whose own gate no
   * commissioner passes.
   */
  siteOwnerOnly?: boolean;

  /** Restrict to specific league only */
  leagueOnly?: LeagueSlug;

  /** Whether this link is currently active/selected */
  isActive?: boolean;

  /**
   * The day this link shipped, `YYYY-MM-DD`. Set it and the drawer marks the
   * link as new for a week (a soft pulse on its icon), then stops on its own —
   * see `src/utils/feature-spotlight.ts`. Leave the field in place afterwards
   * or delete it; an expired date renders exactly like no date at all.
   */
  newSince?: string;

  /** Optional description for tooltips in collapsed mode */
  description?: string;
}

/**
 * Calendar phase used to drive section ordering and default open state.
 * - 'in-season': Labor Day → Feb 14 cutoff (regular season + playoffs + comp picks)
 * - 'off-season': Feb 14 cutoff → Labor Day (auction, rookie draft, summer)
 */
export type LeaguePhase = 'in-season' | 'off-season';

/**
 * When a section should be open by default (before the user's stored preference).
 * - 'always': open in both phases
 * - 'in-season' | 'off-season': open only during that phase
 * - 'never': always start collapsed
 */
export type NavSectionDefaultOpen = 'always' | 'in-season' | 'off-season' | 'never';

/**
 * Per-phase ordering for a section. Lower number = nearer the top of the nav.
 */
export interface NavSectionPhaseOrder {
  inSeason: number;
  offSeason: number;
}

/**
 * Navigation section (group of links)
 */
export interface NavSection {
  /** Unique identifier for this section */
  id: string;

  /** Section heading label */
  label: string;

  /** AFL-specific section heading (falls back to label when absent) */
  labelAFL?: string;

  /** Links within this section */
  links: NavLink[];

  /** Visibility restriction for entire section */
  visibility?: NavLinkVisibility;

  /** Restrict section to specific league */
  leagueOnly?: LeagueSlug;

  /** Per-phase ordering. If absent, section keeps its config-file order. */
  phaseOrder?: NavSectionPhaseOrder;

  /** Default expanded state (overridden by user's persisted preference) */
  defaultOpen?: NavSectionDefaultOpen;
}

/**
 * Footer link configuration
 * Typically for external links like "Back to MFL"
 */
export interface NavFooterLink {
  /** Unique identifier */
  id: string;

  /** Display label */
  label: string;

  /** Icon identifier */
  icon: NavIconId;

  /** URL template with placeholders */
  urlTemplate?: string;

  /** Static URL */
  url?: string;

  /** Whether this link opens in a new tab */
  external?: boolean;
}

/**
 * Team information for authenticated users
 * Displayed in the nav footer when myteam cookie is set
 */
export interface NavTeamInfo {
  /** Franchise ID (e.g., '0001') */
  franchiseId: string;

  /** Team display name */
  teamName: string;

  /** Owner display name (null when the signed-in session carries no owner) */
  ownerName: string | null;

  /** URL to team icon/logo (null when the team has no icon) */
  iconUrl?: string | null;

  /** Which league this team belongs to */
  league: LeagueSlug;
}

/**
 * Navigation drawer state
 */
export interface NavDrawerState {
  /** Whether the drawer is currently open */
  isOpen: boolean;

  /** Whether the drawer is in collapsed mode (icons only) */
  isCollapsed: boolean;

  /** Current league context */
  currentLeague: LeagueSlug;

  /** Currently authenticated team (if any) */
  team?: NavTeamInfo;
}

/**
 * Main navigation configuration
 * This is the shape of nav-config.json
 */
export interface NavConfig {
  /**
   * Links pinned above every section, rendered flat (no section header) at
   * the very top of the drawer. Section order flips between phases, so a
   * link that must always be first cannot live inside a section.
   */
  pinnedLinks?: NavLink[];

  /** All navigation sections */
  sections: NavSection[];

  /** Footer links (like "Back to MFL") */
  footerLinks: NavFooterLink[];

  /**
   * Route equivalence mapping for league switching
   * Maps paths from one league to another
   * Example: { '/rosters': '/rosters', '/front-office': '/front-office' }
   */
  routeEquivalence?: Record<string, string>;
}

/**
 * Props for the main NavDrawer component
 */
export interface NavDrawerProps {
  /** Current league context */
  league: LeagueSlug;

  /** MFL host for external links */
  host: string;

  /** Current year for MFL links */
  year: string | number;

  /** MFL league ID */
  leagueId: string;

  /** Current page path for active state */
  currentPath?: string;

  /** Initial collapsed state (from cookie) */
  initialCollapsed?: boolean;

  /** Team info if authenticated */
  team?: NavTeamInfo;
}

/**
 * Props for NavHeader component
 */
export interface NavHeaderProps {
  /** Current league */
  league: LeagueSlug;

  /** URL to league logo */
  logoUrl: string;
}

/**
 * Props for NavLinks component
 */
export interface NavLinksProps {
  /** Links rendered flat above the first section (already league-filtered) */
  pinnedLinks?: NavLink[];

  /** Sections to render */
  sections: NavSection[];

  /** Current league for path construction */
  league: LeagueSlug;

  /** Current path for active state */
  currentPath?: string;

  /** Whether drawer is collapsed (icons only mode) */
  isCollapsed?: boolean;

  /** Franchise ID for visibility checks */
  franchiseId?: string;
}

/**
 * Props for NavFooter component
 */
export interface NavFooterProps {
  /** Team info (if authenticated) */
  team?: NavTeamInfo;

  /** Footer links to display */
  footerLinks: NavFooterLink[];

  /** MFL host for URL templates */
  host: string;

  /** Year for URL templates */
  year: string | number;

  /** League ID for URL templates */
  leagueId: string;

  /** Whether drawer is collapsed */
  isCollapsed?: boolean;

  /** Verify team URL (when not authenticated) */
  verifyTeamUrl?: string;

  /** Whether the user is a commissioner (can toggle commish mode) */
  isCommissioner?: boolean;

  /** Whether commish mode is currently active (from cookie) */
  isCommishMode?: boolean;

  /** Strip the league prefix from account-menu links (apex domains) */
  hideLeaguePrefix?: boolean;
}

/**
 * Props for NavToggleButton component
 */
export interface NavToggleButtonProps {
  /** Whether menu is currently open */
  isOpen?: boolean;

  /** Accessible label for the button */
  ariaLabel?: string;
}

/**
 * Utility type for resolved nav link
 * After URL templates are processed and league-specific values applied
 */
export interface ResolvedNavLink extends Omit<NavLink, 'path' | 'url' | 'urlTemplate'> {
  /** Final resolved URL (internal or external) */
  href: string;

  /** Resolved label (after AFL override applied) */
  label: string;

  /** Resolved icon (after AFL override applied) */
  icon: NavIconId;
}

/**
 * Cookie names used by the navigation system
 */
export const NAV_COOKIES = {
  /** Stores the user's franchise ID */
  MY_TEAM: 'myteam',

  /** Stores which league the team belongs to */
  MY_TEAM_LEAGUE: 'myteam-league',

  /** Stores user's preferred collapsed state */
  NAV_COLLAPSED: 'nav-collapsed',

  /** Stores last viewed league */
  NAV_LEAGUE: 'nav-league',

  /** Stores drawer open state (desktop only) */
  NAV_OPEN: 'nav-open',

  /** Stores commissioner mode toggle state */
  COMMISH_MODE: 'commish-mode',

  /** Stores per-section open/closed state as JSON: { [sectionId]: 'open' | 'closed' } */
  NAV_SECTIONS: 'nav-sections-v1',
} as const;

/**
 * Type for cookie names
 */
export type NavCookieName = (typeof NAV_COOKIES)[keyof typeof NAV_COOKIES];
