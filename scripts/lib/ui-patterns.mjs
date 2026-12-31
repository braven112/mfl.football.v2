/**
 * The catalog of patterns this repo has already built.
 *
 * Look here before building anything visual, or any small formatting helper.
 * Adding an entry IS adding its rule: the guards read this file, so there is
 * no second test to write.
 *
 *   KITS          a shared class; a look-alike without it fails
 *                 tests/component-kit.test.ts
 *   ONE_COPY      one shared implementation; a file that builds its own fails
 *                 tests/ui-patterns.test.ts. Files that did so before the rule
 *                 are counted in tests/fixtures/ui-pattern-baseline.json, and
 *                 those counts only go down.
 *   GUARDED       patterns with a test of their own, listed so the catalog is
 *                 complete.
 *
 *   node scripts/ui-patterns.mjs           print the catalog
 *   node scripts/ui-patterns.mjs --scan    find repeats that deserve an entry
 *
 * Rule: docs/claude/rules/ui-patterns.md.
 */

/**
 * @typedef {object} Kit
 * @property {'badge' | 'card' | 'modal' | 'tabs' | 'tab' | 'table' | 'pill'} name key in component-kit-forks.json
 * @property {string} use when to reach for it
 * @property {string} stylesheet
 * @property {string} cls
 * @property {string[]} [extra] kit classes besides `cls` the stylesheet may define (the modal's scrim, the tab bar's tab)
 * @property {RegExp} pattern a class name that IS this component (block, or block__element)
 * @property {(name: string, tag: string) => boolean} [isInstance] found by what the element IS as well as what it is
 *   named: a <dialog>, a role="tab". Its own first class names it in the fork registry.
 * @property {Set<string>} tags elements that can be this component. A <button> or <a> named `…-pill` is a control (a
 *   filter chip), an <img> named `…__badge` is a crest, a table cell named `…__badge` is a column.
 */

/** @type {Kit[]} */
export const KITS = [
  {
    name: 'badge',
    use: 'a small label that is not tappable',
    stylesheet: 'src/styles/badge.css',
    cls: 'ui-badge',
    pattern: /^[a-z0-9-]+(?:__[a-z0-9-]+)?(?:__|-)(?:badge|pill)$/,
    tags: new Set(['span', 'div', 'p', 'li', 'strong', 'small', 'em', 'b', 'i', 'abbr', 'time', 'mark']),
  },
  {
    name: 'card',
    use: 'a raised surface around content',
    stylesheet: 'src/styles/card.css',
    cls: 'ui-card',
    pattern: /^(?:[a-z0-9-]+(?:__[a-z0-9-]+)?(?:__|-))?card$/,
    tags: new Set(['div', 'article', 'section', 'aside', 'li', 'a', 'figure', 'details']),
  },
  {
    name: 'modal',
    use: 'any dialog or sheet; ui-scrim on a hand-built overlay',
    stylesheet: 'src/styles/modal.css',
    cls: 'ui-modal',
    extra: ['ui-scrim'],
    pattern: /(?!)/,
    tags: new Set(['dialog', 'div', 'section', 'aside', 'form']),
    isInstance: (name, tag) =>
      name === 'dialog' || /\brole=["'{]+(?:alert)?dialog\b/.test(tag) || /\baria-modal=["'{]+true\b/.test(tag),
  },
  {
    name: 'tabs',
    use: 'the bar around tabs',
    stylesheet: 'src/styles/tabs.css',
    cls: 'ui-tabs',
    extra: ['ui-tab'],
    pattern: /^[a-z0-9-]+(?:__[a-z0-9-]+)?(?:__|-)(?:tabs|tab-bar|tabbar)$/,
    tags: new Set(['div', 'nav', 'ul', 'section', 'header']),
    isInstance: (_name, tag) => /\brole=["'{]+tablist\b/.test(tag),
  },
  {
    name: 'tab',
    use: 'switches to an unrelated view',
    stylesheet: 'src/styles/tabs.css',
    cls: 'ui-tab',
    extra: ['ui-tabs'],
    pattern: /^[a-z0-9-]+(?:__[a-z0-9-]+)?(?:__|-)(?:tab|tab-btn)$/,
    tags: new Set(['button', 'a', 'li', 'div', 'span']),
    isInstance: (_name, tag) => /\brole=["'{]+tab["'}\s]/.test(tag),
  },
  {
    name: 'table',
    use: 'any data table',
    stylesheet: 'src/styles/table.css',
    cls: 'ui-table',
    pattern: /(?!)/,
    tags: new Set(['table']),
    isInstance: () => true,
  },
  {
    name: 'pill',
    use: 'filters or sorts the same view; ui-pills on the row',
    stylesheet: 'src/styles/pill.css',
    cls: 'ui-pill',
    extra: ['ui-pills'],
    pattern: /^[a-z0-9-]+(?:__[a-z0-9-]+)?(?:__|-)(?:chip|pill)$/,
    tags: new Set(['button', 'a']),
  },
];

/**
 * @typedef {object} OneCopy
 * @property {string} id key in ui-pattern-baseline.json
 * @property {string} use what it is for
 * @property {string} reach the shared thing to use, named in the failure message
 * @property {string[]} owners files that ARE the shared implementation
 * @property {RegExp} copy what a private copy looks like. Match its SHAPE, not its name: a name scan missed the
 *   private ordinals that were called something else.
 */

/** @type {OneCopy[]} */
export const ONE_COPY = [
  {
    id: 'ordinal',
    use: '"1st", "2nd", "11th"',
    reach: 'ordinal() in src/utils/ordinal.mjs',
    owners: ['src/utils/ordinal.mjs'],
    copy: /(?<![a-z])st['"`][\s\S]{0,90}?(?<![a-z])nd['"`][\s\S]{0,90}?(?<![a-z])rd['"`]/g,
  },
  {
    id: 'escape-html',
    use: 'putting a value into an HTML string',
    reach: 'escapeHtml() in src/utils/escape-html.mjs',
    owners: ['src/utils/escape-html.mjs'],
    copy: /['"/]&['"/]g?\s*[,:]\s*['"]&amp;['"]/g,
  },
  {
    id: 'dollars',
    use: '"$1,234,567"',
    reach: 'formatCurrency() or currencyFormatter in src/utils/formatters.ts',
    owners: ['src/utils/formatters.ts'],
    copy: /style:\s*['"]currency['"]/g,
  },
  {
    id: 'empty-state',
    use: 'nothing to show, or it failed to load',
    reach: 'EmptyState / ErrorState in src/components/shared/states/, or buildEmptyStateHTML in src/utils/state-html.ts',
    owners: ['src/components/shared/states/UiState.astro', 'src/components/shared/states/states-react.tsx', 'src/utils/state-html.ts'],
    copy: /\bclass(?:Name)?=["'][^"']*?(?:__|-)empty(?:-state)?(?=[\s"'])/g,
  },
  {
    id: 'player-row',
    use: 'a player: photo on his team color, name, NFL logo and position; a defense shows its logo. Stats go in the meta slot',
    reach: 'PlayerCell.astro / .tsx (src/components/shared/), or buildPlayerCellHTML in src/utils/player-cell-html.ts',
    owners: ['src/components/shared/PlayerCell.astro', 'src/components/shared/PlayerCell.tsx', 'src/utils/player-cell-html.ts'],
    // A photo, then a name before the next picture.
    copy: /<img\b(?:[^>]|=>)*?(?:headshot|photo)(?:[^>]|=>)*>(?:(?!<img\b|<\/article>)[\s\S]){0,400}?(?:\bclass(?:Name)?=["'{`][^"'`>]*name\b|>\s*\{\w+\??\.name\b)/gi,
  },
  {
    id: 'team-logo',
    use: "a team's logo beside its name; in a list, use TeamRow, which draws both",
    reach: 'TeamLogo.astro or TeamRow.astro in src/components/shared/ (TeamIconCell where the logo is the only name); teamLogoHtml() in src/utils/team-logo-html.ts for rows built in the browser',
    owners: ['src/components/shared/TeamLogo.astro', 'src/utils/team-logo-html.ts', 'src/components/shared/TeamIconCell.astro', 'src/components/shared/PlayerCell.astro'],
    // Astro only (`class=`, not `className=`): there is no React TeamLogo yet.
    copy: /<img\b[^>]*\b(?:logo|crest|icon)\b[^>]*>(?:(?!<img\b)[\s\S]){0,260}?<(?:span|strong|a|b|div|p)\b[^>]*\bclass=["'][^"']*(?:name|team)[^>]*>/gi,
  },
  {
    id: 'team-initials',
    use: 'the initials of a team that has no logo',
    reach: 'TeamLogo.astro draws them; teamInitials() in src/utils/team-initials.ts for text',
    owners: ['src/utils/team-initials.ts'],
    copy: /\.slice\(0, 2\)\s*\.map\(\(?(\w+)\)? => \1(?:\[0\]|\.charAt\(0\))/g,
  },
];

/** Patterns whose rule already has a test of its own. */
export const GUARDED = [
  { use: 'a call to action', reach: 'cta cta--primary / cta--ghost / cta-link (src/styles/cta.css)', test: 'tests/cta-pattern.test.ts' },
  { use: "a page's icon", reach: 'pageIcon() (src/utils/page-icon.ts)', test: 'tests/page-icons.test.ts' },
  { use: 'a page two leagues have', reach: 'one component in src/components/shared/, a thin route per league', test: 'tests/page-fork-ratchet.test.ts' },
];
