# CLAUDE.md

Guidance for Claude Code sessions working in this repo.

**This file is a router, not an encyclopedia.** It carries only rules that
apply to work *anywhere* in the repo — the ones you can't know to go look up.
Everything domain-specific lives in `docs/claude/rules/<domain>.md`, indexed
below. Those docs are the authority; each rule in them is a bug that shipped.

**Read the matching rules doc BEFORE editing in that territory** — not after a
test fails. Adding a gotcha? Put it in the domain doc and, only if it's
cross-cutting, add a line here. Keep this file short.

## Project basics

- **Framework:** Astro (SSR + SSG). React for client-hydrated islands.
- **Package manager:** pnpm (not npm). Scripts: see `package.json`. This is
  not a preference: `npm ci|install` ignores `pnpm-lock.yaml`, re-resolves
  from the registry and enforces peers strictly, which is how an upstream
  publish killed five CI workflows for four days with no code change here.
  CI installs ONLY through `uses: ./.github/actions/setup`; the pnpm version
  lives ONLY in `packageManager` (package.json), read by CI, Vercel and
  corepack alike. A workflow may skip the install if its scripts are
  dependency-free — that is a claim about the whole import graph, and it is
  checked. See `docs/claude/rules/storage-and-build.md` § "CI installs with
  pnpm, never npm". Guard: `tests/workflow-install-guard.test.ts`.
- **Unit tests:** vitest. Run one file: `pnpm vitest run path/to/foo.test.ts`.
- **Type errors are ratcheted, not clean.** `pnpm test:unit` does NOT
  type-check. The repo carries a four-figure `astro check` error count (over
  half of it in the 12k-line `rosters.astro`); the current figure lives in
  `tests/fixtures/typecheck-baseline.json` and nowhere else, so a clean run is
  not the bar — `pnpm test:types`
  is, and it fails if the total moves in EITHER direction: up is a regression,
  down means retighten `tests/fixtures/typecheck-baseline.json`. It shells out
  to `astro check` (~2.5 min, needs `--max-old-space-size`), which is why it
  is not in the default suite — CI runs it as its own parallel `Type baseline`
  job so it never delays the unit-test signal. Treat `ts(2307) Cannot find
  module` as urgent: an `import type` from a missing module is erased at build,
  so it has no runtime symptom while voiding every type in the file. Before
  attacking the count, read
  `docs/claude/insights/features/type-error-remediation.md` — it records which
  phases are done and which two are deliberately NOT scheduled, with the
  reasoning.
- **Prebuild:** `scripts/prebuild.mjs` runs build steps + network fetches in
  parallel. Add new build-time fetches there.
- **Guard tests are the real memory.** The suites in `tests/` mechanically
  enforce most rules in this repo. When a rule below names a test, that test
  is what stops the regression — read it before working around it. A guard that
  reads a FIXTURE is only as strong as that fixture's coverage: the two MFL
  transaction parsers were pinned equal by a corpus recorded from one league's
  one season, and it stayed green for months while they disagreed on three
  shapes it did not contain. Record a corpus as a CENSUS, and widen it rather
  than trimming it to green (`docs/claude/rules/schefter.md` § "A parity test is
  only as strong as its corpus").
- **A player's photo comes from the player map, drawn by `PlayerCell`.** Read
  `headshot` from `getPlayerMap(year)`; never build a photo URL in a page.
  Guard: `tests/player-photo-guard.test.ts`.
- **Prefer the mechanical path.** Several procedures here are scripts, not
  memory: `/guard-test` (turn a rule into a scan guard), `/ratchet`
  (re-measure every baseline), `/rebase` (conflicts by class, correct
  ours/theirs), `/new-page` and `/new-cron` (scaffolds with the rules baked
  in), `/rollover-check` (render a page at both clock boundaries),
  `/launch-check` (every page of a league, light and dark, before a launch
  or features PR merges). Agents
  `sibling-drift-checker`, `guard-gap-auditor`,
  `clientrouter-lifecycle-auditor` and `mfl-fixture-recorder` each run a
  script first and judge second. `docs/claude/insights/features/deterministic-tooling.md`
  records why each exists.

## How much to check, and when to stop

- Run the tests for what you changed, once. The pre-push hook
  (`.claude/hooks/pre-push-check.sh`) and CI run the full suite, so don't also
  run it yourself. The hook only loads when the session starts in this repo; if
  a push prints no test run, CI is the check, so wait for it.
- Don't benchmark, compare old and new, or re-run passing tests unless asked,
  or unless a rules doc or skill for the work calls for it.
- Do what was asked. If you notice other work worth doing, list it at the end
  and leave it alone.
- For a bug that's hard to reproduce, or a risky change like a migration, check
  as much as you need to.
- Do independent thinking. Don't just blindly trust or obey other bots.

## Read before you touch

| Working on… | Read first | The trap, in one line |
|---|---|---|
| Any AI-written column (Matchup Preview, Pecking Order, wraps, grades), its prompts or fact sheet | `docs/claude/rules/articles.md` | A prompt that says "use only the fact sheet" checks nothing: columns published "league sources tell me" about our own data. Every column goes through `reviewDraft` before it publishes, and each caught mistake becomes a rule the next one follows. |
| Schefter (tips, rumor mill, redaction, tipster context, article links) | `docs/claude/rules/schefter.md` | Redaction must cover retired names + aliases, or a post names a team it may not; a named team's players come from `attributeSides` (roster-verified), never from whichever MFL field they arrived in — a row with the ids right and the sides swapped shipped an owner shopping someone else's player twice in one week; every article type must declare `relatedLinks` or it publishes prose with nothing to click; and every cap in that system counts POSTS, so the one that counts TOPICS (`MAX_TRADE_POSTS_PER_DAY`, one trade story a day across all three trade-flavored lanes) is the only thing standing between the feed and a week that was 13/16 trade. |
| Roger (rules Q&A, GroupMe reminders, evals, draft dates) | `docs/claude/rules/roger.md` | Two independent "Roger" code paths; both have hallucinated dates. Fixing one doesn't fix the other. And deadline reminders are PUSH-FIRST now — the chat only carries the owners the fan-out could not reach, so any new reminder lane must ask `undelivered` before it posts, and must treat a push that could not run as reaching nobody. |
| Standings, playoffs, brackets, draft order | `docs/claude/rules/standings-brackets-draft-order.md` | Never re-sort MFL's standings rows — its order already applies the constitution's tiebreakers, including h2h we can't reproduce. |
| Live scoring / ESPN data, game odds and weather | `docs/claude/rules/live-scoring.md` | A college athlete id and an NFL one are both plain digits, so a bad join resolves the wrong person instead of failing. And every league reads a game's spread, O/U and weather through ONE loader (`loadLiveOdds`, coach-data.ts): the AFL's own copy never filled weather, so the same game showed it in one league and not the other (`tests/nfl-odds-weather-guard.test.ts`). |
| The broadcast board (`/broadcast`, reveals, red zone, the TV shell) | `docs/claude/insights/features/live-broadcast.md` | `toBroadcastPair` only DARKENS, so it cannot make a colour visible — seven TheLeague franchises are `#181818` and their full-screen reveal was a black rectangle on a black ground; and a projection belongs to a player IN A LEAGUE, so a cross-league board's shared player map cannot hold one (it held 0, which pinned every win-probability bar to a hard 100%). |
| Set Lineup pages, the pre-kickoff lineup warning | `docs/claude/rules/lineups.md` | `res.ok` is not "the call worked" — MFL returns errors as HTTP 200, and "no lineup" vs "couldn't read it" must never merge. And "in season" is Labor Day + 3, never `month >= 9`: the Sunday before the opener once named 17 of 24 AFL teams for not setting a lineup nobody could set yet. |
| Franchise history, owner attribution, `ownerHistory`, owner pages | `docs/claude/insights/features/franchise-history.md` + `docs/plans/owners-feature.md` | Owner-scoping drops a third of all franchise-seasons off franchise pages; `/owners` is now where they live, so every such season must land on exactly one HOLDING — one owner, or a declared set of co-owners — or it vanishes again. `tests/owner-tenures-data.test.ts` pins that over sets, plus a separate check that only declared co-owners share a season. The ownership boundary has ONE implementation — `buildAttributor` in `src/utils/owner-tenures.mjs` — and `tests/owner-boundary-parity.test.ts` fails on any file that re-grows its own walk-back; five copies once existed and two silently disagreed, so never inline one "just for this page". And the derived chain (history + ledger → owner tenures → division strength) is committed WHOLE, only through `scripts/recompute-derived-chain.mjs`: its data tests demand row-for-row agreement, and three lanes each committing a part left main one in-season run from red (`tests/derived-chain-lane.test.ts`). |
| Error pages, the 404/500 boundary, "the page is 404ing" triage | `docs/claude/rules/error-pages.md` | Astro finds its error page by the EXACT route `/500`, so without `src/pages/500.astro` the lookup falls through to `[...path].astro` and every SSR crash on the site renders as the styled 404 page — which is how a total outage got triaged as a deleted route for hours. |
| Brand Book — which cut a club or franchise draws in light, dark or on its own colour | `docs/plans/nfl-mark-assignments.md` (clubs) + `docs/plans/brand-book-franchise-half.md` (franchises) | There are THREE grounds, not two: white, a dark card, and the club's own colour. A club-colour band is a dark ground for almost every club, so it wants the DARK mark even while the page around it is in light theme — and its slot is DERIVED from the club colour's luminance, never stored. NFL.com publishes exactly ONE cut per club and for CHI/NYG/NYJ that cut is the dark one, which is a fact about grounds rather than a defect. A surface that is dark in BOTH themes (the broadcast boards, the Sunday Ticket grid) cannot use the `html.dark` swap at all — it asks `nflLogoUrl(code, 'dark')` for the cut directly, or a light-theme viewer gets the light mark on a near-black tile. And the Brand Book (`/<league>/brand`) is the one surface that opts OUT of that swap entirely (`content: normal !important`) — it shows the cuts side by side, so the swap would render the dark mark inside the LIGHT pane and print one mark twice; its FRANCHISE half covers the 40 league clubs on the same template, where an era wearing today's name is a retired cut of the same mark rather than a former identity, and the ring reset is scoped to LIGHT grounds only because `nfl-logo-dark-css.ts` emits `--nfl-logo-ring` UNGUARDED for stroked clubs' dark cuts. |
| Any UI, or any small formatting helper | `docs/claude/rules/ui-patterns.md` | It probably exists: `node scripts/ui-patterns.mjs` lists what does. A new copy fails `tests/ui-patterns.test.ts`, and a private "1st / 2nd / 3rd" had been written more than 30 times before that test. |
| Colors, tokens, logos, headshots, service worker, buttons/CTAs | `docs/claude/rules/theming-and-assets.md` | A `var(--x)` with no definition renders its fallback in *both* themes — light looks perfect, dark ships white-on-black. And every CTA is `cta cta--primary` / `cta--ghost` / `cta-link` (`src/styles/cta.css`), never a one-off class — the layouts' global `a:hover` turns a one-off button's text red and underlined (`tests/cta-pattern.test.ts`). |
| Site styles (Editorial / Primetime), `data-site-theme`, `--style-*` tokens | `docs/claude/rules/theming-and-assets.md` § Site styles + `docs/plans/site-styles.md` | A style is SITE-WIDE: it reaches a component only through `var(--style-x, <its own value>)`, and Editorial leaves every token null so TheLeague and the AFL stay pixel-identical. A section title's left stripe must go through `--style-section-rule` or Primetime ships an editorial border; and a new `=== 'primetime'` branch fails a shrink-only baseline (`tests/site-styles.test.ts`). |
| Feed writers, globs, `.git` size, Astro 7 compiler | `docs/claude/rules/storage-and-build.md` | MFL returns arrays in nondeterministic order — a plain `writeFileSync` + byte diff regrows a 7 GB `.git`. |
| Cron cadence, "the site is showing stale data", `vercel.json` crons | `docs/claude/rules/storage-and-build.md` § "GitHub's `schedule` is not a cadence" | GitHub DROPS this repo's scheduled events in bulk — a five-minute cron delivered 5-8 runs a day since 2026-08-27, not 288 — and a surface with no live overlay cannot move until a sync commit redeploys it. Check WHICH surface before blaming the cron: rosters and transactions read live MFL through `mfl-roster-cache` / `mfl-transactions-cache` (~60 s, Redis), so a stale roster page usually means Redis, not the sync; `activity` and standings are genuinely build-baked and are what the cadence protects; the Schefter feed is live from Redis since Oct 2026, with a daily git snapshot (`storage-and-build.md` § "The Schefter feed lives in Redis"), so read it through `getSchefterFeed`, never a `schefter-feed.json` import. The ONLY scheduled trigger is the Vercel cron in `vercel.json` — for every bridged workflow (roster sync, Schefter scan, GroupMe poll, pre-kickoff lineup check, Schefter's scheduled columns, pending contracts, rumor scan, May pick contracts, August cuts); a second one cannot be offset clear of it and collides with a job that pushes. Which ticks actually dispatch is decided in `src/utils/sync-cadence.ts`, from MFL's real waiver calendar and real kickoff times rather than a day-of-week cron, because that cadence is a BUILD SPEND decision — a sync commit that could not publish through the live league-data pointer is a production build, which is also why a run that found nothing must commit nothing (`writeJsonIfChanged`, run clock in `ignoreKeys`). |
| Absolute URLs, GroupMe message text | `docs/claude/rules/league-urls.md` | Never concatenate origin + path; and GroupMe autolinks the period after a URL, 404ing it for every owner. |
| Package leagues (Archie's, Launcher-built leagues), `templates/package-league`, `src/pages/archies/**` | `docs/claude/rules/package-leagues.md` | A package league's route files are OUTPUT of `templates/package-league` — edit the template and run `node scripts/sync-league-routes.mjs --all`, never the league's copy; each route exists iff its feature is ticked, and its search entries and nav links move with it (`tests/package-league-routes.test.ts`). |
| Best-ball leagues | `docs/claude/rules/best-ball.md` | Draft-only: nav is opt-in, ADP is redraft, no live MFL syncing. |
| AFL waiver order (`waiverSortOrder`, `import?TYPE=franchises`) | `docs/claude/afl-rules.md` § Setting the waiver order | MFL drops waiver priority at every league-year rollover and the AFL is rolling-priority, so the default reverse-franchise-id order IS a live wrong waiver order — but NO import type can set it back: the franchises import answers `<status>OK</status>` and ignores the field. |
| Anything that asks when an NFL week starts (kickoff, deadlines, playoff/championship windows, current week) | `docs/claude/rules/schedule-optimization.md` § The NFL kickoff is not a derivation | Kickoff is NOT "the Thursday after Labor Day" — 2026 opened on a Wednesday, moved week 12 to Thanksgiving Wednesday and ran week 18 on a Sunday, so read `src/utils/nfl-week-starts.mjs` and express dates as a WEEK, never as days counted from kickoff. |
| Schedules, doubleheaders, NFL byes, division-game placement | `docs/claude/rules/schedule-optimization.md` | The late doubleheader week is not a constant — it is whichever of Week 12/13 is bye-free that year, and copying last year's week numbers has shipped a doubleheader onto a bye twice. |
| Storybook, stories, component workbench | `docs/claude/rules/storybook.md` | An unguarded `document` in `preview.ts` makes the static build DROP every `.astro` story and still exit 0; and a component's own frontmatter CSS import never reaches the canvas, so stories render correct-but-unstyled. |
| League accounting, dues, prize payouts, year rollover | `docs/claude/rules/accounting.md` | MFL credits on POSITIVE and its import has no delete — a prize written negative doubles the owner's bill; and MFL's new league year starts with EMPTY books, so a rollover that flips the carried sign turns every debt in the league into a credit. |
| Draft pages (hub, results, order, broadcast, room, mock) | `docs/plans/draft-hub-and-results.md` | Draft rounds are NOT uniform — TheLeague's three rounds are 16/17/18 picks — so any overall pick number must sum each round's real size; and `draftUnit` is an object for TheLeague but an array for the AFL, whose 2003/2004 feeds carry an EMPTY second conference; and the AFL's two conferences draft DIFFERENTLY (AL live, NL email) in a way MFL's league-wide `draft_kind` cannot express, so anything conference-scoped must scope its POLL URL too or `/api/draft/status` serves everyone the AL's picks. | And the AFL's mock drafts from the pool its KEEPERS left: availability is per-CONFERENCE (60 of the AL's 84 keepers are kept in the NL too), its draft is a straight repeat rather than a snake, and it stays shut until the rosters — not the calendar — say the cuts have landed.
| `rosters.astro` — anything at all | `docs/plans/rosters-page-split.md` | Run `scripts/roster-parity-check.mjs` before AND after; it is the only test of a 12k-line page whose output 7k lines of imperative script produce after hydration. Never pre-resolve into the client config anything already keyed under `seasons`. |
| The Owners' Poll — RETIRED 2026-10-21 | `docs/claude/insights/features/owners-poll.md` (top entry) | Removed whole after five weeks drew ballots from the same two owners in both leagues. Its old routes 301 to `/pecking-order`, archived issue files still carry `ownersPoll` blocks (history, rendered nowhere), and an owner's stored `poll-*` push preference is an UNKNOWN category, which `isCategoryEnabled` refuses. Read the insight before rebuilding any owner-vote feature. |
| Homepage heroes — which hero shows (every league), which player models one (composite casting) | `docs/claude/insights/features/afl-hero.md` (top entry) + `docs/claude/insights/features/player-composites.md` | Every league's hero is ONE ladder (`src/utils/league-hero/`): a hero is a rung a league's PROFILE lists, so a new league or capability is a profile field, never a slug branch in the resolver or views (`tests/league-hero.test.ts`). The starter slots (kickoff, game day, live) cast the signed-in owner's OWN roster and never widen back to the league; "prefer your team, else the league" is the exact shape that put a rival's player on your own homepage. And ownership is a LIST — an AFL player is routinely rostered in both conferences, so `getOwnersByPlayer`/`castsFor`, never a `franchiseId ===` compare. |
| The viewer's preferred team (row highlighting, which roster/bracket opens, `resolveTeamSelection`, `resolveAFLTeamSelection`) | `docs/claude/rules/preferred-team.md` | "No preference" is a real answer and the resolver must be able to say it: both resolvers used to end in a literal `return '0001'`, so the three pages asking for "highlight nobody" showed a signed-out stranger Pacific Pigskins or Smokane FC as their own team — and the two that appended `|| undefined` to opt out could not, because `'0001'` is truthy. Pass a `defaultTeam` only where the surface cannot render without a team, and name it at the CALL SITE. The session belongs in `authUserFranchise`, never smuggled through `cookiePreference` (where it outranks a real cookie) or `defaultTeam` (where it loses to one), and always via `franchiseIdForLeague` — both leagues have a franchise 0001, so every one of these resolves to a real, wrong team instead of an obvious blank. |
| Viewer preferences (country, clocks, `/preferences`, anything printing a time or naming a TV channel) | `docs/claude/rules/viewer-preferences.md` | RESOLVING the preference writes a cookie, so it belongs to the ROUTE — `Astro.cookies.set()` from a component throws after the headers are committed and blanks the page (READING via `readViewerClock` is side-effect free and fine anywhere); the league's PT is APPENDED to the viewer's one chosen clock, never picked, so it must not print twice to someone already on Pacific; and there are TWO floors that must not be merged — Sunday Ticket defaults to the COUNTRY's clock, every league surface to the LEAGUE's own (`officialClock`, a registry setting) — which both answer PT today only because the US default was deliberately moved ET → PT in Sep 2026, the one place the "a viewer who has chosen nothing sees exactly what that surface showed before" rule was overridden on purpose. |
| My Watch List (watch toggles, `/api/watch-list`, Schefter Watching tab, `watch-list-news` push) | `docs/claude/insights/features/watch-list.md` | MFL's `myWatchList` is owner-cookie-only and INCREMENTAL, so a click writes straight through — never copy the draft list's pull/push buttons; and the Redis mirror is the ONLY server-side view of the list, keyed by registry slug because both leagues have a franchise 0001. |
| The Board (`/suggestions`), the GitHub handoff, `/faq` | `docs/claude/rules/suggestion-box.md` | The board's Redis keys were bare while it was TheLeague-only, and two of them key on `franchiseId` ALONE — both leagues have a franchise 0001, so unscoped, an AFL owner reading the board marks a TheLeague owner's unread badge as read. Every board call takes its scope from the SESSION (`boardScope(user)`), never a param; and filing an idea as a GitHub issue is idempotent, because a 500 on a partial success invites the duplicate filing it was trying to prevent. |
| Throwback Week, era art, era crests | `docs/claude/insights/features/throwback-week.md` | An era edit is never config-only: `franchise-history.json` copies every era `icon`/`banner` and the franchise + owner pages read THAT, so recompute it or half the site keeps the old art. And an era crest may be a live franchise's own icon — rewriting the file changes that club's present-day mark everywhere. |

Deeper history (dated journals, one file per feature/domain) lives in
`docs/claude/insights/`. Reference docs (auth, testing, build, league rules)
live in `docs/claude/`.

## League registry — never hardcode league constants

`src/config/leagues-data.mjs` (data) + `src/config/leagues.ts` (types/helpers)
are the single source of truth for per-league constants: MFL id, slug, name,
MFL host, data path, apex domains, official clock (`officialClock` — the zone
the league keeps its own time in, read with `leagueClock(slug)`), and feature
flags. Do not write `'13522'`,
`'19621'`, `'data/theleague'`, etc. inline — import from the registry.
App code imports `../config/leagues`; node scripts import
`src/config/leagues-data.mjs` directly. Gate league-specific UI with
`leagueHasFeature(slug, 'contracts' | 'keepers' | ...)`. The league-minimum
salary is a registry value too (`minimumSalary`, read with
`leagueMinimumSalary(slug)`) — never a bare `425000`
(`tests/minimum-salary-literal-guard.test.ts`). Adding a league or
domain is a one-entry change in `leagues-data.mjs`.
`tests/league-literal-guard.test.ts` enforces this — it scans src/, scripts/,
and .github/workflows/ for the forbidden literals and fails the build if one
creeps back in outside its small, documented allowlist.

**Building an absolute URL, or writing GroupMe text? Read
`docs/claude/rules/league-urls.md` first.** `leagueUrl(league, path)` is THE
builder and is total in both directions — never concatenate an origin with a
path. Chat clients autolink trailing punctuation, so
`stripLinkAdjacentPunctuation` guards the send path and
`resolvePunctuationRedirect` guards the inbound one; that sanitizer's call
sites are pinned by test and it must never touch JSON or config text.

## Year rollover — two independent clocks

Two dates drive year transitions and they are **not the same clock**:

| Date | Event | Function |
|------|-------|----------|
| Feb 14 @ 8:45 PT | New MFL league created | `getCurrentLeagueYear()` |
| Labor Day | NFL season starts | `getCurrentSeasonYear()` |

Use `getCurrentLeagueYear()` (from `src/utils/league-year.ts`) for anything
roster-management-shaped: rosters, contracts, salary cap, auctions, trade
analysis. Use `getCurrentSeasonYear()` for anything results-shaped: playoffs,
MVP tracking, draft order. **Standings are the exception**: a standings default
(page, homepage card, AFL competitions) is `getStandingsSeasonYear(slug)` — the
league's OWN start-of-season date from the registry (TheLeague after Feb 14,
the AFL June 1), so from that moment the new season shows at 0-0 (Brandon,
2026-11-24). Picking the wrong one for a new page
silently shows last/next year's data for ~6 months of the calendar. Test
date-dependent features with `?testDate=YYYY-MM-DD`, not the system clock.

- The auto-calculated base (pivot) year is ALWAYS `calendarYear - 1`; the
  Feb 14 / Labor Day cutoff checks are what advance it. A base year that
  itself advances at Labor Day gets +1'd twice (that bug shipped in five
  files). Copy the formula from `league-year.ts`, or don't re-port it.
- `PUBLIC_BASE_YEAR` / `PUBLIC_MFL_YEAR` pins are floor-only: the code clamps
  to `max(pin, calendarYear - 1)`, so a stale pin self-heals and no manual bump
  is needed at rollover — **never bump a pin at Labor Day** (a pin equal to the
  current calendar year during the season double-advances the math).
  `tests/league-year-rollover.test.ts` locks the timeline.
- **An MFL feed directory is keyed by the LEAGUE year, never the season year.**
  `data/<league>/mfl-feeds/<year>/` — calendar, transactions, the lot — is the
  year MFL created the league in, so it rolls Feb 14 (June 1 for the AFL) and
  NOT at Labor Day. Between the league rollover and Labor Day the two clocks
  disagree, and a `getCurrentSeasonYear` lookup reads a stale directory or
  misses it entirely: both homepages selected the waiver calendar that way and
  would have fallen through to "no day named" for half the offseason, while the
  `/players` pages reading the same feed had it right. Guard:
  `tests/waiver-window-callers.test.ts`.
- **The rollover date is the EARLIEST switch; MFL decides the real one.** The
  league year stays on the old season until `src/config/mfl-open-years.json` says
  MFL opened the new league (Roster Sync writes it, the commit is the switch),
  and contract changes pause in between. Take the year from the league-year
  helpers, never a hand-written Feb 14 check. Guard: `tests/mfl-open-years.test.ts`.
- **Never address MFL with `new Date().getFullYear()`.** From Jan 1 to the
  league rollover MFL has no league, export or login page for that year, and
  Week 17 is still being played. Guard: `tests/new-year-clock.test.ts`.
- **"The feeds have a completed week" is NOT an offseason guard.** Because
  `getCurrentSeasonYear()` / `currentSeasonYear()` roll at Labor Day, Feb →
  Labor Day resolves to LAST season, whose feeds are complete by definition,
  so a year-round weekly job fires all preseason. Gate on the season actually
  being played: `isSeasonWindowOpen`
  (`src/utils/pecking-order-season-window.mjs`). Dedup-on-output-file is not a
  schedule guard.

## Auth — session JWT only

`getAuthUser()` (`src/utils/auth.ts`) trusts only the signed session cookie.
The old `X-User-Context` / `X-Auth-User` header fallbacks were removed in
June 2026 — they allowed full auth bypass. Never re-add unsigned identity
sources. A session exists only for a REGISTRY league: login refuses any other
`leagueId` and `getAuthUser` voids a token naming one, because a stranger's
league has a franchise 0001 too. The only exception is MFL Live's invited
pilot leagues (`MFL_LIVE_PILOT_LEAGUE_IDS`), reachable solely through the
`mfl-live` sign-in scope and never a commissioner here. `MFL_LIVE_OPEN_SIGN_IN` (off
until launch) widens that to any MFL league, but such a session is
MFL-Live-ONLY: `getAuthUser` still refuses it, and only the /live surfaces
call `getMflLiveUser`, which accepts it as a plain owner
(`tests/mfl-live-open-sign-in.test.ts` pins the allowlist). The MFL Live mobile app sends the SAME signed
JWT as `Authorization: Bearer`; only `getMflLiveUser` reads that header, so it
never becomes a site session (`tests/mfl-live-app-auth.test.ts`). `isCommissionerOrAdmin` trusts a role that
carries no league, so an endpoint acting on a FIXED league (contracts,
autocut, TheLeague's GroupMe) gates with `isCommissionerOrAdminForLeague`, and
MFL writes use the caller's own cookie, never the server's env credentials
(`tests/auth-league-scope.test.ts`). The one exception is an owner's veteran
extension, which MFL accepts only from a commissioner login: it writes through
`leagueCommissionerCredentials` after the server re-derives every term, and
`tests/veteran-extension-filing.test.ts` keeps that helper one caller wide. Rate-limit any new LLM-backed endpoint with
`src/utils/rate-limit.ts`, and run any server-side fetch of a user-supplied
URL through `src/utils/url-guard.ts#validatePublicUrl`.

## Releasing to production — `/live`, every time

`main` IS production: staging stopped being a release step 2026-12-22, PRs merge
straight into `main`, and a merge is a release. **Every release runs `/live`'s
steps, whether or not anyone typed `/live`** (Brandon, 2026-12-22): "ship it",
"release", "merge it", "push to prod" all mean `/live`. The only other way in is
`/hotfix`, for production broken right now (and `/publish-assets`, for a diff
its gate proves is artwork only). This is enforced by GitHub, not by
memory: each command writes a marker into the PR body when its steps are done,
and `main` requires the **Release steps** check that reads it, with only the
bots' deploy key allowed past — not admins, so not a Claude session acting as
Brandon either. Never write the marker without running the steps. When
Brandon must be signed in to test a PR, put it on the staging addresses;
otherwise send the ordinary preview link (`docs/claude/staging-sites.md` § Which deployment they show).

## Preview builds require an open PR

`vercel.json`'s `ignoreCommand` runs `scripts/vercel-ignore-build.mjs`, which
**cancels a preview build for any branch with no open PR**. Build CPU Minutes
were 91% of the Vercel bill ($22.36 of $24.70, +291%) while bandwidth was $0.46,
and preview builds from work-in-progress pushes were the bulk of the count — one
branch built four times in 19 minutes. Production is gated in exactly one
case: a roster-sync commit marked `[league-data: <overlay>]` whose every
changed file the live league-data pointer carries is already serving, so it
skips (`liveDataOnly`, phase 2 of the data-sync plan). Anything else in range
builds. Two branches are exempt: `demo`, and `staging`, the display slot that
holds a copy of the PR being tested (`docs/claude/staging-sites.md`).

- A skipped build shows as **`CANCELED`**, not as its own status. The build log
  is the only place it says why (`[ignore-build] SKIP — no open PR for …`).
- Need a preview without a PR? Open the PR, or set `FORCE_PREVIEW_BUILD=1`.
- The script **fails open** — any network error, non-200 or missing env proceeds
  with the build. Keep it that way; a cost optimization that can block a deploy
  is worse than the cost. `tests/vercel-ignore-build.test.ts` pins that, and
  pins Vercel's inverted exit codes (**0 ignores, 1 proceeds**) as literals,
  because inverting them silently stops every deployment.

Preview builds also run a **slim `prebuild`** (`VERCEL_ENV=preview`): 19 of 21
steps are skipped and the committed data artifacts are read instead, which is
what `pnpm dev` does locally. A diff touching the pipeline — the step scripts,
`scripts/lib/`, or any `.mjs` under `src/` — forces the full run automatically,
as does `PREBUILD_FULL=1`. If you add a prebuild step, its script is picked up
from the step list with no extra wiring; `tests/prebuild-slim.test.ts` fails if
that derivation breaks.

## Feature flags — code, not GitHub Actions variables

Do not introduce new `vars.*` references in workflows as feature gates.
Editing a GitHub variable is never easier than editing code here, and the
indirection splits the source of truth across two places. To disable a
scheduled job, comment out its `cron:` line. To gate behavior, use a `const`
in the script itself. A few legacy vars predate this rule
(`SCHEFTER_RUMOR_MILL_ENABLED`, `SCHEFTER_TRADE_OFFER_RUMORS_ENABLED`,
`SCHEFTER_TRADE_OFFER_RUMORS_DETECTION_ONLY`) — don't add more, and prefer
moving them into code if you're already in the file.
Guard: `tests/workflow-feature-flag-guard.test.ts` pins those three to the
two workflow files that carry them.

## Local env — `vercel env pull`, and worktrees don't inherit it

Server code reads `process.env` (auth JWT, every Upstash storage util), but
Vite only exposes `.env` files to `import.meta.env` — `astro.config.ts`
bridges the gap by hydrating `process.env` from `.env` / `.env.local` at
startup (real env always wins). Without a valid `.env.local`, local dev gets
a random JWT secret per restart and KV-backed writes fail (drafts POST →
503/500). Refresh with `pnpm dlx vercel env pull` in the repo root, and
**copy `.env` + `.env.local` into each worktree** — they're untracked, so
worktrees start without them. If a Redis error names a host that's NXDOMAIN,
re-pull the env (a stale pre-migration `.env.local` pointed at a deleted KV
host in July 2026).

## Bulk-context questions — offload to `gemini-ask`

`scripts/gemini-ask.mjs` answers questions that require reading a lot to say a
little: reading a corpus in-session costs context proportional to the CORPUS,
asking through this costs context proportional to the ANSWER. `docs/claude/`
is ~1 MB and `data/` is ~161 MB, so the difference is not marginal.

Reach for it when the question is "across all of X, which/where/how many".
Do NOT reach for it when you already know the file — a single Read is cheaper
and exact.

```bash
# EXPLORE (preferred) — Gemini greps the repo itself; no glob guessing
node scripts/gemini-ask.mjs -p "every caller of stripLinkAdjacentPunctuation?"
# CORPUS — pin an exact file set
node scripts/gemini-ask.mjs -p "which mention leagueUrl?" 'docs/claude/**/*.md'
# STDIN — content not on disk
git diff | node scripts/gemini-ask.mjs -p "summarize the risk here"
# --list previews what CORPUS mode would send, without spending quota
```

- **It is a different model with no CLAUDE.md priors.** Treat answers as
  leads, not facts; it cites `path:line` so you can verify the one thing
  you're about to act on. Do that before editing anything.
- **Explore mode is agentic** — the file set you pass is a floor, not a
  ceiling, so `--max-bytes` does not bound what it reads.
- **Quota is shared with CI** (`.github/workflows/pr-external-review.yml`). A
  heavy sweep can 429 a PR review — it degrades to "did not run". That reviewer
  is opt-in as of Aug 2026 precisely because the free tier could not carry it
  per-push (three straight PRs came back `503 high demand`), so when one IS
  requested it is because someone judged the diff needed it. Don't spend the
  day's quota on a sweep you could answer with a Read.
- **Two CLIs are installed** (node 20's is broken). Always go through the
  script, never `gemini` directly.

## Rankings are per-league — one "My Rank" column, two sources

Since 2026-11-22 every rankings surface (Free Agents, Rosters, Set Lineup,
Trade Builder, contract pages, Keeper Planner, Projected FAs) shows ONE
column, "My Rank", from `buildRankingLookup({ kind })` →
`src/utils/my-ranks-client.ts`:

- **Every owner, every league, every page: FantasySharks** — the `sharks`
  built-in source in `data/ranking-sources/<league year>.json`, served by
  `/api/default-ranks` (public, cacheable). No per-page lists, no blends, no
  editor. Import Rankings, the My Rank editor and `/cr` were retired (their
  routes 301 to Free Agents) and their Redis keys deleted.
- **The site owner only: his private board by kind** (`src/utils/my-ranks.ts`
  — week on Set Lineup, season on Rosters, a This season / This week /
  Dynasty switch on Free Agents, Players and the Trade Builder, contract blend
  on contract pages, dynasty on Projected FAs, his Blend slider on the AFL
  keeper pages). Served by `/api/my-ranks`, which 404s for anyone else and is
  `private, no-store`; the ranks never ride in page HTML.
  `tests/private-rankings.test.ts` allowlists the files that may read the
  board. The repo is public — no private ranking data is ever committed.

`<MyRanksMarker />` (in the league layout) names the league; the client reads
it PER CALL, never at module load, because with the ClientRouter one module
instance survives a navigation between leagues.

`src/utils/rankings-scope.ts` still decides which league a page belongs to
for other per-owner stores (watch list, claims, the trade scenario bar):
`activeRankingsScope`, `scopedLocalKey` / `scopedKvKey`, TheLeague keeping
the bare legacy strings. **Both leagues have
a franchise 0001**, so a Redis key without the scope is ambiguous, and the
client's `?league=` is a CHECK against the session, never an input.
`tests/rankings-scope.test.ts` pins it.

### `Astro.redirect()` only redirects from a PAGE

Returning it from a **component's** frontmatter just stops rendering that
component — the response is still a 200, now with a blank body. Extracting
TheLeague's `/cr` page into a shared component moved its auth gate into a
component and shipped exactly that: unauthorized visitors got an empty page
instead of a bounce. The fix put the gate in each thin route wrapper,
with the shared decision in a util and the redirect in the page. Any auth gate being moved into
a shared `.astro` component needs the same split.

The same boundary holds for **`Astro.cookies.set()`**: called from an imported
component it runs after the response headers are committed and throws
`ResponseSentError`, blanking the page (the Sunday Ticket board's country and
league-toggle cookies shipped this way on the first click). Read cookies
anywhere; WRITE them only in the route's frontmatter — the shared component
takes a helper the route calls (`rememberSundayTicketChoices`).

Related: an admin link into a league-scoped page must be gated on
`isAuthorizedForLeague` too, not just `isCommissionerOrAdmin` — a TheLeague
admin browsing the AFL's Import Rankings page was otherwise shown a Custom
Rankings link that dead-ends on the redirect.

## Page directory registry — required for every new page

Adding a page without adding it to `src/data/page-directory.json` makes it
invisible to site search. Each entry needs `id`, `title`, `description`,
`path`, `icon`, `category` (`popular | my-team | reports | tools | info`),
`visibility` (`all | admin`), `popularity` (0-100), and **10+ tags** — write
tags generously (synonyms, data types, actions, slang a user might type).
`tests/page-directory-data.test.ts` enforces the tag minimum, but nothing
tells you to add the entry in the first place — you have to remember.

**A page's icon is chosen once, in `src/config/page-icons.json`.** Every link to
the page — menu, search, related cards, sub-navs, homepage tiles — reads it via
`pageIcon(path, league)`; never hand-type a glyph next to a page link (24 pages
had drifted to two or three icons each). `scaffold-page.mjs --icon` writes it;
`tests/page-icons.test.ts` fails on any copy that disagrees. See
`docs/claude/rules/theming-and-assets.md` § "A page wears ONE icon".

## Second league's copy of a page — build a component, not a second page

**Custom (standard-package) leagues get the REAL page, never a lite version.**
The owner's rule (Sep 2026): a package league such as `archies` renders the
same shared component TheLeague and the AFL render — extract the full-league
page into a shared component (generalising conferences to N player pools,
gating contract/salary features on `leagueHasFeature`) and move the existing
league onto it too. A slimmer look-alike built just for the new league is the
"cheap knock-off" to avoid; the first Archie's pages were exactly that and are
being replaced (docs/plans/league-chat-and-persona.md, Phase 7).

**Share the standard views; a league's own competition stays its own.** The
owner's model (Sep 2026), standings first: a league shows THREE standings
tabs, by default Division / Playoffs / All-Play, and may replace any one with
something of its own (the AFL's Premier League / D-League competition; one day Archie's skins game). The
standard views are shared and configured per league as data (columns,
seeding, labels). A league's own competition — promotion and relegation, skins —
is one-of-one: build it as that league's component in a slot the shared page
renders, and never generalise its rules into the shared profile "in case"
another league wants it. Another client may be SHOWN it for ideas; theirs is
built to their own rules. Details: `docs/claude/rules/standings-brackets-draft-order.md` rule 1c.

**Where a component lives: `src/components/shared/` if more than one league
renders it; a league folder (`theleague/`, `afl/`, …) only for a component
that league alone uses.** A component that started in one league's folder and
gained a second caller moves to `shared/` in the change that adds the caller
(the lineup page and `PlayerCell` moved that way in Oct 2026, then a sweep
moved every other multi-league component — the whole `afl-family/` folder
included, since the AFL and the keeper slot both render it). Nothing lives
loose at the root of `src/components/`. Guard:
`tests/components-root-guard.test.ts` — it walks the import graph and fails on
a league folder's component imported from outside that league.

A route that exists under two league directories in `src/pages/` is a
**sibling**. Copying one league's page file into the next league and editing it
is how this repo accumulated ~57,800 lines across 24 forked siblings —
`rosters.astro` is 12,521 + 2,465 + 245, `lineup.astro` is 2,574 next to an
almost line-identical 2,580.

`tests/page-fork-ratchet.test.ts` now stops the next one. It classifies every
sibling route by the size of its largest copy (>80 lines = forked) and pins the
forked set in `tests/fixtures/page-fork-baseline.json`. That list may only
SHRINK: a new forked sibling fails the build, and so does a route that got
unified (retighten the baseline rather than leave slack — same idiom as
`typecheck-baseline.json`).

The shape to copy is `src/pages/theleague/division-strength.astro`: a thin route
wrapper holding the auth gate, the league's data import, and one shared page
component. Note **why** the redirect and the data import stay in the route — a
static import specifier can't be a runtime variable, and `Astro.redirect()` only
redirects from a page (see the `/cr` note above).

### A forked page's `astro:page-load` init must NAME ITS LEAGUE in its gate

While a pair stays forked, each copy ships its own client script — and an init
registered on `document` survives every ClientRouter swap, because `document` is
one of the two nodes the router does not replace. Its "am I on my page?" gate
must therefore ask a node the swap REPLACED (never a `window` global — that was
the Sept 2026 lineup outage), **and that node must identify the league**: the
siblings render the same element ids, and a cross-league navigation is
same-origin, so it is a swap, not a fresh document. It is also one click away —
on the shared host (`mfl.football`) the nav's own league switcher emits a
relative href (`buildSwitchUrl`, `nav-utils.ts`).

Gated on a bare id, the DEPARTING league's listener runs on the ARRIVING
league's DOM. Both pairs that had this were genuinely broken, differently:
`lineup.astro`'s two controllers bound the same nodes while posting to
different endpoints (`/api/lineup` vs `/api/afl-fantasy/lineup` — a lineup
submitted into the wrong league), and `players.astro`'s two shared one
`dataset.init` flag, so the wrong league's init wired the table and then
locked the right one out entirely.

The shape: `data-league={<registryEntry>.slug}` on the gated element, and
`document.querySelector('<sel>[data-league="<slug>"]')` in the gate.
`tests/cross-league-init-gate.test.ts` pins it for every pair it lists and runs
on every `src/pages/**` edit via path-guard — add new forked pairs to it.
Unforking the pair removes the hazard outright, which is the better fix when
it is available.

## Changelog — one article a week, everything else stages

**Every user-facing change stages; the Monday rollup publishes.** Append to the
`changes` array of `src/data/weekly-changelog-staging.json` and
`scripts/weekly-changelog-rollup.mjs` compiles ONE What's New article per
league on Mondays at 8pm PT: a screenshot, a lede, then one line per change
under **New this week** and **Fixes & polish**. `/update-whats-new` (and
therefore `/live`) writes it. Skip only refactors, data syncs, tests and
docs-only work.

This replaced writing an article per change: 40 landed in 12 days, none of them
read. Depth now lives behind a link, not in a longer announcement.

- **A staged `summary` is ONE LINE — 200 visible characters**, enforced by
  `tests/whats-new-data.test.ts`. Needing more than a line is the signal the
  feature needs a `/guides` page, not a longer bullet. `league` is mandatory
  (`theleague | afl | both`, or a single league by name); the rollup exits 1 on
  an untagged change, and `changes` is the only array it reads — an entry under
  any other key is silently dropped when staging resets.
- **`both` means the FULL-MANAGEMENT leagues, not every league in the
  registry.** It expands via `BOTH_LEAGUES`
  (`scripts/lib/weekly-changelog-format.mjs`), derived from the registry's own
  `bestBall` flag, so a draft-only league is excluded automatically. It used to
  fan out to every league, which gave Best Ball an article whose only line was
  a Schefter fix — for a league with no Schefter — and a line linking
  `/notifications`, a route it does not have. A best-ball-specific fix is still
  taggable by naming that league. The rollup and the PR-time data test both
  import `leaguesForStagedChange()`; an inline `=== 'both'` is a second copy of
  the rule and `tests/weekly-changelog-format.test.ts` fails on one.
- **Exactly one staged change per league carries `featured: true`**, supplying
  the article's `headline`, `lede` and screenshot (`image`/`imageAlt`, webp in
  `public/assets/whats-new/`). Required whenever the week ships a `new-page`,
  `new-feature` or `enhancement`; a fixes-only week gets a templated title. Two
  featured changes for one league fails the Monday job.
- **Hero eligibility is a per-change human call**: `"heroWorthy": true` on a
  staged change clears `excludeFromHero` on that week's article. ASK the user
  for any `new-page` / `new-feature` — never decide silently. Enhancements and
  fixes are never hero-worthy, and P0/P1 league events still outrank the
  article in `resolveHeroState`.
- **`/guides` is where the how-to lives.** One page per feature in
  `src/data/guides.json`, screenshots in `public/assets/guides/` (NOT the
  changelog's directory), links league-neutral and resolving in every tagged
  league — `tests/guides-data.test.ts` blocks the build otherwise. Propose one
  when a bullet cannot carry the feature; point the staged change at it with
  `"guide": "/guides/<slug>"`. The page must exist before the change references
  it.
- **The marquee exception**: a new page or top-level feature worth announcing
  the day it ships — roughly one a month, never an enhancement — still gets its
  own `whats-new.json` entry, with the user's yes. Those entries keep every old
  rule: editorial voice, mandatory screenshot, and mandatory league-neutral
  INLINE links in the prose, not just the CTA button
  (`tests/whats-new-links.test.ts`; `rewriteDescriptionLinks` prefixes each
  href per reader, so a prefixed href in the data sends half the audience to
  the other league's site, and only link a page every tagged league HAS).
  Also stage a one-line change carrying `"entryId"` so Monday's article names
  and links it.
- **Inline links are read out of list items too.** `DescriptionBlock` now has a
  `list` variant, and `whats-new-links.ts#htmlFragments` returns every list
  item alongside the text blocks. Anything that renders through `set:html` must
  be reachable from there — a fragment the guards cannot see is a link that
  ships unprefixed into the wrong league.
- The rollup has **no dry-run mode**: it always publishes and empties the
  queue. It pushes the `site-update` notification (opt-in, one a week) via
  `scripts/push-weekly-changelog.mjs` after the commit.

## Merge conflicts — always rebase, resolve autonomously

Only Brandon and Claude commit here. **Rebase onto `origin/main` (never
merge)** — every PR targets `main`. Do not stop and ask — fix it, run the
relevant tests, push, and report what you did.

1. **`package.json`** — union both sides. `.gitattributes` declares
   `merge=union`; if union duplicates a key, keep the newer version spec.
2. **`pnpm-lock.yaml`** — never hand-resolve. After `package.json` settles,
   run `pnpm install` and commit the regenerated lock.
3. **Auto-generated data files** — `src/data/theleague/schefter-feed.json`,
   `data/<league>/mfl-feeds/**`, `src/data/theleague/post-history.json`, any
   `*-feed.json` or `*.lock` — take MAIN's copy whole. Under a rebase that is
   `git checkout --ours` (HEAD is main's tip; `--theirs` is YOUR commit being
   replayed — the reverse of a merge). Cron writes these; the branch's
   snapshot is stale by definition. Never merge row-by-row.
   `node scripts/resolve-rebase-conflicts.mjs` does classes 2, 3 and 6 with
   the right side; `/rebase` is the full procedure.
4. **Source code (`scripts/`, `src/`, `tests/`)** — integrate the intent. New imports/helpers stack
   additively. If the same function body changed on both sides, keep main's
   structural change and re-apply the branch's behavioral change on top.
5. **CLAUDE.md / docs** — additive. Both sides' new sections survive. Never
   drop a section.
6. **`tests/fixtures/typecheck-baseline.json`** — **neither side is right.**
   Both numbers were measured against a tree that no longer exists: main's
   counts main's code without your changes, yours counts a base main has since
   moved past. Picking either fails the ratchet on the very next run. Resolve
   the markers with anything, then **re-run `pnpm test:types`** — it reports the
   real post-rebase figure — and commit that. Same for a rebase that touches no
   types at all: main's number still moved, so it is still a re-measure, not a
   `--theirs`.

Before pushing: `node --check` every `.mjs` you touched, then
`git push --force-with-lease` — never plain `--force`. The pre-push hook
and CI run the full unit suite: new failures block; pre-existing are OK. `git rerere` is
enabled (see `.git/config`); identical conflicts on re-rebase replay
automatically. Do not turn it off.

## Edit-time safety net — `path-guard`

`.claude/settings.json` runs `.claude/hooks/path-guard.mjs` on every
Write/Edit/MultiEdit. It maps the edited path through
`.claude/hooks/path-guard.json` (domain → file globs → guard suites → rules
doc), runs that domain's guard suites, and fails the tool call with the vitest
output if one breaks. The first edit in a domain per session also injects the
governing rules doc and its trap line from the table above, so the router
fires mechanically instead of from memory.

- **Adding a rule?** Add its guard test to the domain's `tests` list (or a
  new domain) — `tests/path-guard-map.test.ts` fails on a test or doc path
  that does not exist, on a glob that matches nothing, and on any
  `docs/claude/rules/*.md` no domain routes to. `/guard-test` writes the
  test AND the map entry.
- Keep a domain's suites fast (each set runs in 1–4 s today); a slow suite
  belongs in CI, not on every edit.
- The hook needs Node >= 22.5 on PATH (`path.matchesGlob`). If it cannot
  run — wrong Node, a malformed map — it fails the edit with one line rather
  than skipping silently; a missing `node_modules` is the one silent case
  (run `pnpm install`).
