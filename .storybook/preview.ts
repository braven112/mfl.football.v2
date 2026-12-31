import { definePreview } from '@storybook-astro/framework';
import { themeModes } from './modes';
import { buildTeamAccentCss } from '../src/utils/team-accent-css';
import { buildNflLogoDarkCss } from '../src/utils/nfl-logo-dark-css';
import { buildCollegeLogoDarkCss } from '../src/utils/college-logo-dark-css';
import { buildAllTeamIconDarkCss } from '../src/utils/team-icon-dark-styles';
import { STORYBOOK_NFL_DARK_BASE_PATH, STORYBOOK_NFL_DARK_CODES } from './nfl-dark-mirror';

// Global stylesheets the real app loads from TheLeagueLayout. Tokens first —
// everything else resolves var(--*) against them.
import '../src/styles/tokens.css';
import '../src/styles/tokens-dark.css';
import '../src/styles/league-themes.generated.css';
import '../src/styles/site-styles.generated.css';
import '../src/styles/utilities.css';
import '../src/styles/polish.css';
import '../src/styles/states.css';
import '../src/styles/cta.css';
import '../src/styles/badge.css';
import '../src/styles/card.css';
import '../src/styles/modal.css';
import '../src/styles/tabs.css';
import '../src/styles/table.css';
import '../src/styles/pill.css';
import '../src/styles/team-logo.css';

/**
 * The global rules TheLeagueLayout owns, which a story never gets: the fonts
 * plus everything that applies them (html/body font-family, the h1-h4
 * --font-display rule, code, links). Storybook loads neither astro.config.ts
 * (so `--font-vend-sans` never exists) nor the layout's <style> block (so
 * nothing applied --font-family-base or --font-display in the first place),
 * which left every story rendering in Times New Roman with zero web fonts
 * loaded and every anchor on the UA default blue. See the file header.
 */
import './preview-layout-globals.css';

/**
 * Component stylesheets MUST be imported here, not relied upon from the
 * component.
 *
 * Two separate reasons, and both bite silently:
 *
 *  1. Some components never import their own CSS — the page does. The playoff
 *     heroes say so in their own header comments ("loaded once by
 *     SeasonDailyHero").
 *  2. Components that DO import their CSS in frontmatter (the loading tier
 *     does: `import '../../../styles/loading.css'`) still don't get it. The
 *     story module bundled for the canvas carries only a component marker, not
 *     the component's real module graph, so the frontmatter CSS import never
 *     reaches the browser. The story renders unstyled — correct DOM, no rules
 *     — which looks like a broken component rather than a missing stylesheet.
 *
 * Rule of thumb: if a story looks unstyled, add its stylesheet here.
 */
import '../src/styles/playoff-round-hero.css';
import '../src/styles/loading.css';
import '../src/styles/player-cell.css';
import '../src/styles/player-modal-band.css';
import '../src/styles/player-news.css';
import '../src/styles/theme-image.css';
import '../src/styles/sunday-ticket.css';
import '../src/styles/network-badge.css';
import '../src/styles/composite-hero.css';
import '../src/styles/hero-franchise-backdrop.css';
import '../src/styles/whats-new-hero-shot.css';
import '../src/styles/products.css';
// The shared live-scoring kit's sheet. Its components never import it — the
// route does — so without this line every Live story renders correct DOM with
// no rules, which on a stylesheet REWRITE is the worst possible false negative.
import '../src/styles/live.css';
// The draft room's sheet. Like live.css, only the island that owns it
// (DraftRoom.tsx, which no story can render) imports it, so the draft-room
// stories would otherwise get correct DOM and no rules. Every selector in it
// is scoped to `.draft-room` / `.dr-*`, so it cannot restyle another story.
import '../src/styles/draft-room.css';
import '../src/styles/league-history.css';
// The Primetime Free Agents board (position leaders, market rail). Its page
// imports it; the board's blocks are `.fa-*`-scoped, so it restyles nothing else.
import '../src/styles/free-agents-primetime.css';
// The broadcast's handheld board. Every selector is under `.lbh`, so it
// restyles nothing else (tests/broadcast-handheld-isolation.test.ts).
import '../src/styles/live-broadcast-handheld.css';
// The Gauntlet's --gnt-* hooks (Schedule Swap story). Its components import it
// in frontmatter, which never reaches the canvas; every rule is under
// `.gauntlet-theme`, so it restyles nothing else.
import '../src/styles/schedule-strength.css';
// The Matchup Preview visuals (Game of the Week, tale of the tape). Every rule
// is under `.mpv-*`; schefter-feed.css supplies the --sf-* surface tokens those
// rules read, and every one of its own rules is under `.sf-*`.
import '../src/styles/schefter-feed.css';
import '../src/styles/matchup-preview.css';
import '../src/styles/playoff-edition.css';
import '../src/styles/championship-preview.css';
import '../src/styles/article-players.css';

/**
 * Theme and league are BOTH pure CSS in this codebase:
 *
 *   - light/dark  -> `html.dark`                 (src/styles/tokens-dark.css)
 *   - league skin -> `html[data-league="..."]`   (src/styles/league-themes.generated.css)
 *   - site style  -> `html[data-site-theme="..."]` (src/styles/site-styles.generated.css)
 *
 * Nothing is decided in frontmatter, which is why a story pre-rendered once
 * still re-skins correctly across all four combinations — and why these map
 * cleanly onto Chromatic modes later.
 *
 * The SSR guard below is LOAD-BEARING, not defensive. `.astro` stories are
 * pre-rendered at build time in Node (the Container API), and decorators are
 * composed during that pass. An unguarded `document` reference throws there,
 * and storybook-astro's response is to DROP the story from the static build —
 * while the build still exits 0. That reaches Chromatic as "no snapshots"
 * rather than as an error. Skipping the DOM work during prerender is correct
 * anyway: theme and league are applied to <html> by CSS at view time, in the
 * browser, where this function actually runs.
 */
function applyGlobals(theme: string, league: string, style: string) {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  html.classList.toggle('dark', theme === 'dark');
  html.setAttribute('data-league', league);
  // The site STYLE (src/styles/site-styles.generated.css): the layout sets it
  // from the league's registry `siteTheme`; here it is its own toolbar so any
  // component can be checked in any style against any league skin.
  html.setAttribute('data-site-theme', style);
}

/**
 * Head-injected layout styles — the layout's job in production, ours here.
 *
 * `TheLeagueLayout` renders four style components into <head>, and a story gets
 * NONE of them. All four are plain builder functions with no Node
 * dependencies, so we call the SAME functions the layout does and there is one
 * source of truth per sheet.
 *
 * `TheLeagueLayout` renders `<TeamAccentStyles />`, which defines
 * `--team-accent-<franchiseId>` for every franchise in every league with an
 * `html.dark` override, each forced to clear 3:1 on its theme's card surface.
 * Storybook renders components WITHOUT that layout, so every one of those
 * tokens was undefined and anything tinting by franchise silently fell back to
 * one flat blue. Baselining that fallback would bake wrong colors into
 * Chromatic and make it blind to exactly the accent regressions it exists to
 * catch (see docs/claude/rules/theming-and-assets.md for the dark-mode case
 * that shipped invisible rank numbers).
 *
 * NOTE no story currently reads these tokens — the one that did
 * (Shared/PeckingOrderIssue) was removed, because it rendered live franchise
 * crests and so re-diffed every time an owner changed a logo. The injection
 * stays: it is layout parity, it costs nothing while nothing consumes it, and
 * the next franchise-tinted story would otherwise re-open the same hole.
 *
 * The logo sheets matter for a second, less obvious reason. They carry
 * `img.nfl-logo-failed { visibility: hidden; }`, the rule that hides a logo
 * whose src never resolved. Without it, every `src=""` placeholder the client
 * script fills on open renders as a BROKEN IMAGE ICON — which would have been
 * baselined into the PlayerDetailsModal snapshots as permanent noise.
 *
 * NO SNAPSHOT MAY TOUCH A CDN, and these two sheets are the one place that
 * rule is not obvious, because the network request is in CSS rather than in
 * any story's args. The dark-mode swap replaces every NFL/college logo <img>
 * with `content: url(...)`, and both builders fall back to `a.espncdn.com`
 * for anything their prebuild mirror did not produce. `storybook build` never
 * runs prebuild, so in CI that was ALL 32 NFL teams and ALL 258 colleges:
 * every dark snapshot of a component rendering a team mark fetched it live at
 * capture time. `content:` images have no error fallback and Chromatic's
 * 300ms settle does not cover a cross-origin round trip, so ESPN weather —
 * not a code change — failed builds (the Bengals mark in Roster/PlayerCell,
 * Sep 2026). `sameOriginOnly` makes each builder DROP such a rule instead of
 * emitting it, and Storybook's committed NFL mirror (nfl-dark-mirror.ts)
 * keeps all 32 swaps intact and same-origin. No college cut is mirrored, so
 * those 258 rules simply do not exist here — correct today (no story renders
 * a college logo) and safe tomorrow, since a story that starts to would get
 * the light mark in dark mode rather than a flaky fetch.
 *
 * `TeamIconDarkStyles` was the one gap here, and it is now closed the way the
 * gap note said it had to be. Its rules were not a zero-argument builder but a
 * COMPOSITION — four builder calls across both leagues' configs and two icon
 * directories — so reproducing it inline was the drift risk these shared
 * builders exist to avoid. The composition moved to
 * `src/utils/team-icon-dark-styles.ts`, which the layout component and this
 * file both call. Until then every franchise crest rendered its LIGHT artwork
 * in dark-mode stories: 51 rules and ~7.4 KB of swap-and-stroke CSS missing,
 * covering 11 of TheLeague's 16 franchises and 10 of the AFL's 24.
 *
 * Injected once, client-side only — the SSR prerender pass has no document.
 */
function injectLayoutStyles() {
  if (typeof document === 'undefined') return;
  if (document.getElementById('sb-layout-styles')) return;
  const el = document.createElement('style');
  el.id = 'sb-layout-styles';
  el.textContent = [
    buildTeamAccentCss(),
    // `sameOriginOnly` is the load-bearing argument on both of these, not a
    // tidiness flag — see the block comment above.
    buildNflLogoDarkCss({
      manifestCodes: STORYBOOK_NFL_DARK_CODES,
      darkBasePath: STORYBOOK_NFL_DARK_BASE_PATH,
      sameOriginOnly: true,
    }),
    // `manifestIds: []` is not redundant with `sameOriginOnly`. The tracked
    // college manifest is `{"ids": []}` today, but prebuild REWRITES it, so a
    // developer who runs a local build and commits the result would have
    // Storybook emit ~250 same-origin swaps at `/assets/college-logos/dark/*`
    // — a gitignored directory `storybook build` does not serve. sameOriginOnly
    // proves origin, not existence; pinning the manifest is what proves
    // existence, and the NFL call above pins its own for the same reason.
    buildCollegeLogoDarkCss({ manifestIds: [], sameOriginOnly: true }),
    buildAllTeamIconDarkCss(),
  ].join('\n');
  document.head.appendChild(el);
}

const preview = definePreview({
  globalTypes: {
    theme: {
      description: 'Color theme (html.dark)',
      defaultValue: 'light',
      toolbar: {
        title: 'Theme',
        icon: 'circlehollow',
        items: [
          { value: 'light', title: 'Light' },
          { value: 'dark', title: 'Dark' },
        ],
        dynamicTitle: true,
      },
    },
    league: {
      description: 'League skin (html[data-league])',
      defaultValue: 'theleague',
      toolbar: {
        title: 'League',
        icon: 'globe',
        items: [
          { value: 'theleague', title: 'TheLeague' },
          { value: 'afl', title: 'AFL' },
          { value: 'bb1', title: 'Best Ball' },
          // MFL Live's surface. Not a registry league — it is a theme key for
          // the shared host, and the one surface whose card ground differs
          // from both TheLeague's and the AFL's.
          { value: 'mfl', title: 'MFL Football' },
        ],
        dynamicTitle: true,
      },
    },
    style: {
      description: 'Site style (html[data-site-theme])',
      defaultValue: 'editorial',
      toolbar: {
        title: 'Style',
        icon: 'paintbrush',
        items: [
          { value: 'editorial', title: 'Editorial' },
          { value: 'primetime', title: 'Primetime' },
        ],
        dynamicTitle: true,
      },
    },
  },

  decorators: [
    (story, context) => {
      injectLayoutStyles();
      applyGlobals(
        String(context.globals.theme ?? 'light'),
        String(context.globals.league ?? 'theleague'),
        String(context.globals.style ?? 'editorial'),
      );
      return story();
    },
  ],

  parameters: {
    controls: { matchers: { color: /(background|color)$/i, date: /Date$/ } },
    backgrounds: { disable: true },

    // Overview is the landing page and is pinned first; everything else keeps
    // its natural (alphabetical) order.
    options: {
      storySort: { order: ['Overview', '*'] },
    },

    chromatic: {
      // Every story is snapshotted light + dark. Cross-league components opt
      // into the AFL modes at the component level — see .storybook/modes.ts
      // for the snapshot-budget reasoning.
      modes: themeModes,

      // A short settle beat before capture. The fixtures are fully offline —
      // headshots are inline data URIs, crests come from staticDirs, and the
      // dark-mode logo swap is pinned to Storybook's committed mirror by
      // `sameOriginOnly` above — so this is only covering font application and
      // layout settle, not a network round trip.
      delay: 300,
    },
  },
});

export default preview;
