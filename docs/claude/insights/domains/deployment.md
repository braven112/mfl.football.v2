# Deployment Insights

<!-- CURATED-HEAD -->
> **Read this head, then stop.** Everything below `/CURATED-HEAD` is a dated
> archive (~64 KB, 32 entries) — do NOT read it start-to-finish. Grep it for
> your topic: `grep -n "404" docs/claude/insights/domains/deployment.md`.
>
> Not repeated here because they live in CLAUDE.md or a rules doc: the preview
> build gate (`scripts/vercel-ignore-build.mjs` — no open PR, no preview), the
> slim preview prebuild, `docs/claude/rules/storage-and-build.md` (cron cadence,
> canonical JSON writes), `docs/plans/staging-release-process.md` (the release
> train), `docs/claude/rules/error-pages.md` (why a 500 renders as a 404).

## The edge lies to you in four specific ways

- **A Vercel HTML 502 with no runtime error is a hung `await`, not a crash.**
  Nothing is logged because nothing threw. Look for an un-timed-out fetch.
  (2026-07-07)
- **The edge eats origin 5xx.** Return a handled error as `200` +
  `{ok: false}`; a real 500 reaches the browser as Vercel's own page and your
  message is gone. `handledFailure` (`src/utils/api-response.ts`) does this
  for you; the claim routes use it (guard:
  `tests/claim-route-handled-failure-guard.test.ts`) after a locked-player
  refusal shipped as a bare "HTTP 502". ~66 other API routes still return a
  5xx somewhere. (2026-07-07, 2026-09-24)
- **A skipped build reports as `CANCELED`, not as its own status**, and Vercel's
  ignore step INVERTS exit codes — `0` ignores, `1` proceeds. The build log is
  the only place the reason appears. (2026-09-06)
- **Cloudflare fronts the apex domains and browser-caches 404s**, which is the
  root of every "I fixed it but it didn't take". Bot Fight Mode also challenges
  real browsers on a NEW hostname and no WAF rule can skip it — the hostname has
  to age or be excepted. (2026-08-10, 2026-09-10)

## Config that is read somewhere other than where you wrote it

- **`vercel.json`'s `images` block is DEAD on this project.** `@astrojs/vercel`
  writes `.vercel/output/config.json` and that is what `/_vercel/image` reads;
  the config belongs in the adapter's `imagesConfig`. It deploys clean and every
  optimize request 400s. `imagesConfig` REPLACES the default rather than
  extending it (default `sizes` start at 640 and double as Astro's
  `breakpoints`), so restate the list in full when adding a width. Verify with
  `npx astro build && jq .images .vercel/output/config.json`, not a deploy.
  (2026-09-21)
- **The adapter's fallback route forces `status: 404` onto every clean apex
  URL**, and a middleware `context.redirect()` is in the same blast radius as a
  page redirect. The apex-prefix strip is a PRODUCER problem, not just a router
  one. (2026-07-21, 2026-08-14, 2026-08-16)
- **`cond && '' || secrets.X` does not withhold a secret** — the empty string is
  falsy, so the `||` hands the secret over anyway. (2026-09-15)

## The function bundle is bigger than you think

- **An SSR page that `import.meta.glob(..., {eager: true})` bloats the 250 MB
  function**, and the Vercel function ships `data/` TWICE — one copy being the
  whole tree. `excludeFiles` is what keeps archived feeds out. (2026-07-07,
  2026-08-16)
- **The fallback also copies files no `fs` reader names, even in kept
  seasons.** `roster-history/` (glob-only) and all of `derived/` but two
  `player-map.ts` files were ~42 MB of a 225 MB staging function; they are now
  excluded by ALLOWLIST, so a new `fs` reader of an excluded file ENOENTs on
  Vercel only — `tests/archived-feed-files.test.ts` scans src/ for exactly
  that. The third 250 MB breach (2026-10-07, the Archies) came from a
  hardcoded league list in the same module. (2026-10-07)
- **Build CPU was 91% of the bill; bandwidth was 1.9%.** Optimize builds, not
  transfer. Whether a build step is skippable is an EMPIRICAL question, and
  `generatedAt` is the only honest diff. (2026-09-06)

## CI and workflows

- **An invalid workflow file presents as "0 jobs / event=push /
  conclusion=failure"** — not as a syntax error anywhere you would look.
  (2026-07-07)
- **Composite actions cannot contain `actions/checkout`**, and some workflows
  skip `pnpm install` deliberately — that skip is a claim about the whole import
  graph, and `tests/workflow-install-guard.test.ts` is what checks it.
  (2026-07-13, 2026-09-15)
- **A drift audit that rewrites a timestamp can never pass**, and a
  permanently-red alarm hides the drift it watches for. Same shape: a
  `generatedAt`-only diff still COMMITS, so a 1:1 run-to-commit ratio is not
  evidence that every run had news. (2026-08-20, 2026-09-18)
- **A committed derived payload goes stale the moment its SOURCE is synced** —
  regenerate it in the same job that syncs the source. (2026-09-18)
- **The pre-push hook hides its own absence.** A cloud session runs the whole
  suite in ~64s, so there is no excuse to skip it; `SKIP_PRE_PUSH_TESTS=1` is
  the deliberate escape hatch and should be said out loud when used.
  (2026-08-24)

## The sandbox is not your laptop

- **Node's `fetch` ignores `HTTPS_PROXY` in the cloud sandbox**, so the dev
  server renders with every external feed empty — that is the environment, not
  a bug in the page. (2026-08-22)
- **`public/assets/nfl-logos/dark/` is prebuild OUTPUT and is empty in a fresh
  clone.** (2026-08-22)
- **A dead Upstash host escapes every `try/catch` through auto-pipelining**, and
  a worktree cannot `vercel env pull` without `.vercel/`. (2026-09-05)
- **Preview protection no longer blocks automated checking** — the Vercel MCP
  reads protected deployments directly. (2026-08-24)
- **A top-level `.mjs` script body runs before its `const` helpers exist, and
  `node --check` passes anyway.** (2026-08-24)
- **Git history was squashed on 2026-08-08**; archaeology bottoms out at
  `d4f32d9`. (2026-08-10)
<!-- /CURATED-HEAD -->

---

## 2026-03-08 - Vercel Preview Hostnames Can Be Recovered From GitHub Check Metadata

**Context:** Pushing `codex/roster-performance-refactor` and trying to benchmark the branch's Vercel preview deployment against the live site.

**Insight:** When Vercel's commit status only exposes a dashboard URL, the actual preview hostname can still be recovered from GitHub check metadata. In this repo, the `Vercel Preview Comments` check output included a `vercel.live/open-feedback/...` link whose hostname matched the preview deployment. That let us derive the preview URL even without local Vercel CLI auth.

**Evidence:** For commit `1b8f59cd12ac464da46321045e83be6977b25382`, `GET /repos/braven112/mfl.football.v2/commits/{sha}/check-runs` returned a check whose summary linked to `https://vercel.live/open-feedback/mflfootballv2-git-codex-roste-cd5785-brandons-projects-90cd4041.vercel.app?...`. Hitting that hostname directly returned `401`, confirming the deployment existed but was preview-protected.

**Recommendation:** If future work needs a branch preview URL and only the GitHub-side integrations are available:
1. Query the commit status for the Vercel dashboard link.
2. Query the commit check runs and inspect `Vercel Preview Comments` output for the preview hostname.
3. Expect preview protection to block automated benchmarking unless preview auth/bypass is available.

## 2026-03-08 - Custom Domain Routing May Not Be A Reliable Performance Benchmark Target

**Context:** Attempting a branch-preview-versus-live Lighthouse comparison for the roster page.

**Insight:** The public custom domain can be healthy at `/` while still failing on the route you want to benchmark. During this comparison attempt, `https://www.theleague.us/` returned `200`, but `https://www.theleague.us/rosters` and related variants returned `404`, even though the homepage HTML linked to `/rosters`.

**Evidence:** `curl -I https://www.theleague.us/` returned `200`, while `curl -I https://www.theleague.us/rosters` and `curl -I https://www.theleague.us/rosters?view=planner` returned `404`. The homepage HTML still contained multiple `href="/rosters"` links.

**Recommendation:** For future remote perf comparisons, prefer:
1. The actual Vercel deployment URL for `main`, or
2. A verified public route known to resolve directly,
instead of assuming the custom domain route is a valid benchmark target.

> **CORRECTED 2026-09-08 — this was not a routing quirk. It was a crash.**
> `/rosters` was 404ing because its SSR frontmatter *threw*, and Astro served
> the styled 404 page with a 404 status because the site had no
> `src/pages/500.astro` for the error lookup to find (see
> `docs/claude/rules/error-pages.md`). The custom domain was healthy; the page
> was broken. The same failure took TheLeague's roster page down for every
> owner on 2026-09-08 and was misread the same way a second time, costing hours
> on three wrong theories.
>
> The conclusion above — "prefer a route known to resolve" — is exactly the
> wrong lesson, because it routes *around* a live outage instead of at it. The
> right move on a 404 you did not expect is `get_runtime_logs` filtered to the
> route: a `404 [error/serverless]` line, a 404 **with an error payload**, means
> a throw rather than a missing route. Keep the preview-URL recovery half of
> this entry; discard the benchmark-target advice.

## 2026-07-07 - An Invalid Workflow File Presents As "0 Jobs / event=push / conclusion=failure"

**Context:** Debugging why Schefter went silent. The `schefter-scan.yml` scan step's `env:` map had defined `GROUPME_AFL_ROGER_BOT_ID` twice.

**Insight:** A duplicate key in a workflow-file mapping (or any YAML that fails GitHub's workflow validation) is a **startup failure**, not a runtime failure. The tells in the Actions API, when the *scheduled* workflow you're debugging never actually ran:
- `list_workflow_jobs` returns `total_count: 0` and `get_job_logs(failed_only)` finds no failed jobs — there are no logs because no job ever started.
- The run's `conclusion` is `failure` but its `event` is **`push`, not `schedule`** — when the file is invalid GitHub can't evaluate its `on:` triggers, so the cron never fires; failed startup runs only surface when a commit lands. A healthy scheduled workflow (compare `groupme-sync.yml`) shows `event: schedule`. So `event=push` on a workflow that only declares `schedule`/`workflow_dispatch` is a reliable signature that the file itself is broken.

**Evidence:** All 30 recent `schefter-scan.yml` runs: `conclusion=failure`, `event=push`, `jobs.total_count=0`. The sibling `groupme-sync.yml` (valid file) showed `event=schedule` with a real failed job whose logs carried the actual runtime error.

**Recommendation:** When a scheduled job "stopped running," first check whether it's a startup failure vs a runtime failure. If runs show 0 jobs and `event=push`, validate the YAML with a **duplicate-key-detecting** parser (Python `yaml.safe_load` silently keeps last-wins and will NOT catch this — add a custom constructor that throws on repeat keys) rather than reading job logs that don't exist.

## 2026-07-07 - A Vercel HTML 502 With No Runtime Error = A Hung `await`, Not A Crash

**Context:** The admin `POST /api/admin/schefter-announce` "send" path returned
`502 Bad Gateway` with `Content-Type: text/html` (a Cloudflare/Vercel platform
page, via `Cf-Ray`), while the sibling "preview" action on the same route
returned `200` fine. The endpoint handler was already fully wrapped in
`try/catch` returning JSON, so a JS throw was ruled out.

**Insight:** A **platform** 502 (HTML body, not your JSON) with **nothing in the
Vercel runtime logs** — `get_runtime_logs level=[error,fatal]` empty AND
`get_runtime_errors` empty — is the signature of a **hung `await` that runs into
the function `maxDuration`**, not an exception. `try/catch` cannot rescue it
because nothing ever throws; the platform kills the process and substitutes its
own error page. The tell is differential: the request variant that hangs is the
one doing an unbounded network `await` the working variant doesn't.
- Here, `preview` did pure computation; `send` added `checkRateLimit` (an
  Upstash Redis call with **no timeout**) and a GitHub `fetch` guarded only by
  `AbortSignal.timeout`. `AbortSignal` aborts the *request* but does not always
  interrupt a socket stuck in connect/TLS, so a hang can still outlive it.

**Recommendation:** For any serverless handler that makes outbound calls, bound
**every** `await` with a hard external race (`Promise.race([p, timeout])`), not
just `AbortSignal` — cap each well under `maxDuration` (astro.config's Vercel
adapter sets it to 30s globally) so the handler always returns a JSON error
instead of a platform 502. Make non-critical calls (rate-limit) fail open on
timeout. Add breadcrumb `console.log`s around each step and `console.error` in
the catch — a hang leaves no error otherwise, so the breadcrumbs are how you
learn which `await` stalled. To diagnose live, use the Vercel MCP
(`get_runtime_logs` / `get_runtime_errors`) filtered to the route; "no logs
found" is itself the diagnosis (timeout, not throw).

## 2026-07-07 - Return Handled Errors As 200+`{ok:false}` — The Edge Eats Origin 5xx

**Context:** Same admin `POST /api/admin/schefter-announce` send path. After
bounding the awaits (previous insight), the breadcrumb logs showed the real
failure: `dispatch response 401` — the GitHub `workflow_dispatch` was rejected
because `GH_PAT` had expired. The endpoint returned that as HTTP **502** with a
JSON body + actionable `hint`. But the browser STILL saw a bare `text/html`
`502 Bad Gateway` (via `Cf-Ray`) — the JSON never arrived.

**Insight:** When the origin sits behind Cloudflare (and/or Vercel), a **5xx**
status returned by your function can be **replaced by the platform's own HTML
error page**, discarding your JSON body. So a carefully-crafted `return json({
error, hint }, 502)` is useless — the client sees the platform's page, not your
message. This is why a "resilient, always-returns-JSON" handler can still
present as an opaque 502 in the browser: the status code, not the body, decides
whether the edge intercepts it.

**Recommendation:** For **operational** failures you want the client to read
(upstream API rejected you, dependency misconfigured, unhandled catch), return
**HTTP 200 with `{ ok: false, error, hint, ... }`** instead of a 5xx, and have
the client branch on `data.ok === false` (not just `res.ok`). Reserve real 4xx
for client-fixable input (`400` validation, `403` forbidden, `429` rate-limit —
these pass through the edge fine). Distinguish upstream auth failures in the
hint: GitHub **401** = the token itself is bad (expired/revoked); **403/404** =
valid token, missing permission/scope. (Here: `GH_PAT` expired ~2026-03-21 —
the last successful Vercel-cron→`roster-sync.yml` dispatch — so every
Vercel→Actions bridge using it had been silently dead for months.)

## 2026-07-08 - SSR Pages That `import.meta.glob(..., {eager:true})` Bloat The 250MB Function

**Context:** New `/afl-fantasy/players.astro` shipped as SSR
(`prerender = false`, mirroring the other AFL pages) and eager-globbed every
year of AFL feeds — `data/afl-fantasy/mfl-feeds/*/players.json` (~24MB across
24 years) plus `weekly-results-raw.json` (~38MB). The build **succeeded** but
the Vercel deploy **errored** with: *The Vercel Function "_render" is 256.09mb
uncompressed which exceeds the maximum uncompressed size limit of 250mb.* This
is easy to miss — the build log says `Complete!`; only the post-build "Deploying
outputs" step fails, and the deployment sits in state `ERROR` while the branch's
old server keeps serving (looks like a stale/caching issue, but it's a failed
deploy).

**Insight:** With `output: 'server'`, a page is on-demand (SSR) unless it exports
`prerender = true`. Everything an SSR page imports — including all files matched
by an eager `import.meta.glob` — is bundled into the single shared `_render`
serverless function. Historical data feeds multiply fast (per-year JSON × 24
years) and the whole repo already runs near the 250MB ceiling, so one new SSR
page that globs multi-year feeds can tip it over. `du -sh
.vercel/output/functions/_render.func` after `pnpm build:apps` reproduces the
size locally (local measured ~7MB higher than Vercel's number, so leave margin).
Note dynamic `fs`/`readFileSync` paths (e.g. draft-predictor reading
`weekly-results-raw.json` by year) get traced in for **all** years too, since
nft can't resolve the dynamic segment.

**Recommendation:** Do NOT reflexively reach for `prerender = true` on a
league-prefixed page — it trades a size problem for a routing outage. Prerendered
pages run their globs at build time (data never enters the function), BUT a
prerendered page under a league prefix is emitted as a static CDN file with no
SSR route, so the apex-domain middleware rewrite (`context.rewrite`,
`www.afl-fantasy.com/players` → `/afl-fantasy/players`) can't resolve to it and
404s to the default (TheLeague) 404 page. That is exactly what happened: the AFL
Free Agents page was prerendered to dodge the 256MB deploy, which silently broke
`afl-fantasy.com/players` on the apex domain (2026-07-08).

The durable fix for a browse page that globs multi-year feeds is **keep it SSR
and move the multi-year read into a build-time compute script** that emits ONE
small derived JSON, which the page imports. Node `fs` reads inside a
`scripts/compute-*.mjs` run at build are NOT traced into the serverless function,
so 24 years of feeds stay out of `_render` while the page stays server-rendered
(apex routing works). Pattern: `scripts/compute-afl-free-agents.mjs` →
`data/afl-fantasy/derived/free-agents.json`, imported by
`src/pages/afl-fantasy/players.astro`; wired into `scripts/prebuild.mjs` +
`package.json` `compute:afl-free-agents`, regenerated every deploy. Measured
impact: the page contributes ~0.4MB (the derived file) to `_render` instead of
~15MB of eager globs — so the SSR fix is deploy-neutral (315MB vs the 314MB
prerendered baseline) rather than the +15MB a naive SSR revert would add.

**Addendum (2026-08-09, keeper-report-card):** hit the same wall again
(260.74MB) with bare `*/` globs on `keeper-analysis.astro`. When a page only
ever needs a bounded year range, a **year-filtered glob pattern** is a lighter
fix than a compute script: `import.meta.glob('.../mfl-feeds/20{2[4-9],[3-9][0-9]}/rosters.json')`
matches 2024–2099 (Vite globs are micromatch — brace + character-class syntax
works), cutting ~55MB of pre-era JSON to ~7MB with zero build steps. Use the
compute-script pattern when the page genuinely folds ALL years; use the
year-range glob when old years are unrenderable by design. Diagnosis shortcut:
deployment state `ERROR` with a green build → check the Vercel build log's
"Deploying outputs..." tail (`mcp__Vercel__get_deployment_build_logs`).

Note the shared `_render` function is already ~314MB locally (near the ceiling)
before this page, driven by OTHER pages' dynamic `fs.readFileSync(join(cwd, …,
year, …))` reads that nft can't resolve and so traces for all 24 years (e.g.
`afl-fantasy/draft-predictor.astro` reading `weekly-results-raw.json`). Local
`du` runs a touch higher than Vercel's measured number, but if you need real
headroom, the highest-leverage cut is converting those dynamic per-year `fs`
reads to build-time derived snapshots too. `/theleague/players` stays SSR anyway
because it gates admin columns on `getAuthUser`.

## 2026-07-13 - `actionlint` Binary Downloads Are Blocked By The Session Proxy For Unregistered Repos

**Context:** Phase 5 workflow refactor (extracting composite actions under
`.github/actions/`) needed to validate 20 edited workflow YAML files. The task
called for `actionlint` first, falling back to YAML-parse + manual diff review
if unavailable.

**Insight:** `pnpm dlx actionlint` fails (`ERR_PNPM_DLX_NO_BIN` — there's no
npm package, only the Go module/binary). The official
`download-actionlint.bash` script and a direct `curl` of the GitHub Releases
asset (`github.com/rhysd/actionlint/releases/download/...`) both fail too —
not a network error, but a `403` JSON body: `"GitHub access to this repository
is not enabled for this session. Use add_repo to request access."` The agent
proxy's GitHub allowlist is scoped to repos explicitly added to the session
(`add_repo`), and applies even to anonymous public-release-asset downloads,
not just git clones/API calls against private repos.

**Recommendation:** Don't burn time retrying `curl`/`wget` variants against
`github.com` for a tool that isn't part of the working repo's own remotes —
it's a session-scope block, not a transient network issue. Either
`add_repo(owner, repo)` for the tool's repo first (if it's worth the session
overhead) or go straight to the documented fallback: `python3 -c
"import yaml; yaml.safe_load(open(f))"` (or `js-yaml` in Node) over every
changed workflow/action file, **plus** a manual line-by-line diff read —
`yaml.safe_load` won't catch GitHub Actions-specific mistakes (e.g. a step
missing a required composite-action input, `uses:` typos, duplicate keys
under `permissive` PyYAML defaults) so pair it with an explicit check that
every `uses: ./.github/actions/foo` call supplies that action's `required:
true` inputs (cross-reference against the action's own `action.yml`).

## 2026-07-13 - Composite Actions Can't Contain `actions/checkout`; Some Workflows Skip `pnpm install` On Purpose

**Context:** Same Phase 5 refactor — consolidating the pnpm/Node/install
preamble duplicated across ~20 workflow files into one composite action.

**Insight:** Two things worth knowing before doing this refactor again:
1. `actions/checkout` cannot run from inside a `uses: composite` action (it
   needs to operate on the runner's checkout of the *calling* workflow before
   the composite's steps execute) — so checkout has to stay a normal step in
   every caller, immediately before `uses: ./.github/actions/setup`. This
   isn't a soft convention, it's a hard limitation of composite actions.
2. Not every workflow that runs `node scripts/*.mjs` actually installs
   dependencies first. `apply-pending-contracts.yml`, `schefter-announce.yml`,
   `schefter-articles.yml`, and `schefter-scan.yml` call `actions/setup-node`
   with **no** `pnpm/action-setup` and **no** install step at all — those
   scripts apparently only touch built-in Node modules. Separately,
   `schefter-rumor-scan.yml` and `schefter-trade-speculation.yml` install via
   `npm ci --omit=dev --ignore-scripts || npm install --omit=dev
   --ignore-scripts` instead of pnpm. Both are genuine, deliberate deviations
   from the "standard" preamble, not copy-paste drift — folding them into a
   pnpm-flavored composite action would add an install step (or swap package
   managers) that wasn't there before and could change behavior/CI minutes
   for reasons unrelated to the refactor.

**Recommendation:** Before consolidating a CI preamble across many workflows,
diff the *exact* step sequence per file rather than assuming they're all the
same because the job names match — grep for `actions/setup-node` across
`.github/workflows/*.yml` and check what precedes/follows each hit. Files
missing `pnpm/action-setup` or using `npm` instead are signals of intentional
divergence; leave them out of the composite and note why, rather than
"fixing" them to match the majority pattern.

> **PARTLY OVERTURNED 2026-09-15 — the npm half was not a deliberate
> deviation, it was a time bomb.** "Leave them out and note why" is right for
> the *no-install* workflows and wrong for the npm ones: on 2026-09-11 an
> upstream vite publish made `npm ci` answer ERESOLVE, and all five
> npm-installing workflows died at the install step for four days. They are
> now on the shared action. The other claim here — "those scripts apparently
> only touch built-in Node modules" — was true but unverified, and five of
> those workflows were in fact one function call away from needing
> `@upstash/redis`. It is now checked mechanically, not assumed. See
> 2026-09-15 below.

## 2026-07-21 - The Vercel Adapter's Fallback Route Forces `status: 404` Onto Every Clean Apex URL

**Context:** Schefter's GroupMe tip link (`afl-fantasy.com/schefter/tip?target=0014`)
dead-ended for every logged-out owner. Runtime logs showed the smoking gun:
`GET /rosters 404` entries whose attached render logs proved the full rosters
page had rendered (roster cache fills, trade-bait fetches) — correct body,
wrong status. Clean apex URLs match no explicit route in
`.vercel/output/config.json`, so they fall through to the adapter-generated
fallback `{"src": "^/.*$", "dest": "_render", "status": 404}`, and that
route-level `status` **overrides whatever the function returns**. Astro's
`context.rewrite()` sets `this.status = 200` internally, so the middleware
host-rewrite was blameless — Vercel's edge stamped 404 on the way out.

**Insight:** A route-level `status` in the Build Output config wins over the
lambda's response status. Pages "worked" for browsing because browsers render
404 bodies, so the whole site ran on 404s invisibly (and un-SEO-ably) for
weeks. The failure only became user-visible where the response had no body to
fall back on: `Astro.redirect()` (302 + Location + empty body) clobbered to
404 = dead page. If a redirect-on-load page 404s on the apex domain but works
league-prefixed, check which Vercel route the path actually matches before
debugging the middleware.

**Recommendation:** Keep `src/pages/[...path].astro` (root catch-all,
`prerender = false`). Its presence puts a real `^(?:/(.*?))?/?$` route with no
forced status into the manifest ahead of the fallback, so middleware-rewritten
pages keep their true 200/302, and genuinely unknown paths render the styled
404 page with an explicit `Astro.response.status = 404`. `tests/root-catch-all.test.ts`
locks this contract — don't delete the page or flip it to prerender (a
prerendered catch-all leaves the SSR manifest and resurrects the bug). To
verify after routing changes: `pnpm build`, then confirm the spread route
precedes the `status: 404` fallback in `.vercel/output/config.json`.

## 2026-08-10 - Cloudflare Fronts the Apex Domains and Browser-Caches 404s (Root of "Fixes That Don't Take")

**Context:** The recurring "missing team images" bug — broken NFL logo icons on roster/player pages that kept coming back despite repeated fixes.

**Insight:** `www.afl-fantasy.com` / `www.theleague.us` are Cloudflare-proxied in front of Vercel. Cloudflare's Browser Cache TTL setting was overriding Vercel's `cache-control: max-age=0, must-revalidate` with `max-age=14400` — on ALL responses, including 404s. So one broken deploy window poisoned every visitor's browser cache for up to 4 hours *after* the origin was fixed, making each fix look like it failed. A missing static asset also doesn't get a plain 404: the SSR catch-all returns a ~100KB HTML page (which renders as the broken-image icon inside an `<img>`). Fixed 2026-08-10 by Brandon setting Browser Cache TTL → "Respect Existing Headers"; verified 200s and 404s now pass through `max-age=0`.

**Evidence:** Same asset fetched two ways minutes apart: via `*.vercel.app` → `cache-control: public, max-age=0, must-revalidate`; via the apex → `server: cloudflare`, `cache-control: public, max-age=14400, must-revalidate`. A probe of a nonexistent logo path returned a 404 HTML page with the same 4h header.

**Recommendation:** When a "fixed" asset bug keeps reappearing on phones, suspect client-side 404 caching before suspecting the fix. Diagnose with `mcp__Vercel__web_fetch_vercel_url` — the sandbox egress proxy blocks both the apex domains and `*.vercel.app` for curl/WebFetch, but the Vercel MCP fetch tool reaches both and returns full headers (`cf-cache-status`, `x-vercel-cache`, `age`). Compare apex vs `mflfootballv2-git-main-...vercel.app` responses to isolate Cloudflare's contribution. Page HTML fetches through Cloudflare hit a bot challenge; asset fetches don't.

## 2026-08-10 - Git History Was Squashed on 2026-08-08; Archaeology Bottoms Out at d4f32d9

**Context:** Tracing when `public/assets/nfl-logos/*.svg` entered the repo to explain why production 404'd them.

**Insight:** The repo's history begins at `d4f32d9` (2026-08-08, authored "Schefter Bot") — a root commit that adds every file at once. `git log --follow`, `--diff-filter=A`, and `-S` searches all bottom out there and will misattribute long-existing code to that commit. Anything that "first appears" in d4f32d9 may be years old. Corollary discovered the same day: assets referenced by code but living only in local working trees (never committed) shipped as production 404s for weeks — `tests/nfl-logo-assets.test.ts` now guards the logo case by scanning every committed players feed for team codes and requiring a committed SVG for each.

**Recommendation:** Don't date features by first-commit in this repo; treat d4f32d9 as an event horizon. For "does production have file X" questions, check `git ls-files` (tracked ≠ exists locally) and probe the deployed URL — not the working tree.

## 2026-08-14 - The Apex-Prefix Strip Is a Producer Problem, Not Just a Router One

**Context:** Every owner-facing link Roger and Schefter posted to GroupMe read
`theleague.us/theleague/calendar` / `afl-fantasy.com/afl-fantasy/news`. Six
independent producers had each hand-rolled the same concatenation —
`` `${leagueOrigin(reg)}${post.link}` ``, `` `${league.baseUrl}${link}` ``,
`` `${PUBLIC_BASE_URL}${path}` ``, plus two hardcoded strings in the
August-cut touches and a prefixed `newsPath` in the announce targets.

**Insight:** The prefix duplication is invisible to every test that checks
"does the link work," because vercel.json 301s `/theleague/:path*` → `/:path*`
on the apex hosts. It only shows up by *reading* the posted message. That is
why it survived: the routing layer (middleware rewrite + 301) was built and
tested to make both forms resolve, which quietly removed the pressure on
producers to emit the right one. Two forms of the same URL are both correct to
the router and only one is correct to a human.

The asymmetry that makes this subtle: internal routes MUST stay prefixed in
stored data (`post.link`) — the Schefter cards render `post.link` raw, and an
unprefixed path 404s on the shared host (verified locally: `/schefter/tip` →
404, `/theleague/schefter/tip` → 302). Only the *absolute* form gets stripped.
So "just store the clean path" is the wrong fix and creates the inverse bug —
which the feed's tip link already has today.

Same class of bug as the `domains[0]` vs `leagueOrigin` cookie-safety rule, and
they travel together: a file that hand-built one usually hand-built the other.
`scripts/lib/schefter-leagues.mjs` had both (bare-apex `baseUrl` AND prefixed
concatenation).

**Recommendation:** `leagueUrl(league, path)` in `leagues-data.mjs` is the only
sanctioned builder — it strips the league's OWN slug (never a cross-league one:
`/afl-fantasy/*` inside a TheLeague post must keep its prefix to resolve) and
pins the canonical www host. Path-only leagues (no apex domain) fall back to
`SHARED_APP_ORIGIN` and KEEP their prefix. Where a base URL is env-overridable
(`SCHEFTER_PUBLIC_BASE_URL` for preview deploys), strip ONLY when the base is
this league's apex — a preview host needs the prefix. `tests/league-url-prefix.test.ts`
guards it by running the real builders and asserting no `<domain>/<slug>` pair
appears; a source-grep-only guard would have missed the hardcoded strings.
When auditing this class, grep for the *shape* (`}${post.link}`, `}${path}`,
`}${link}`) rather than for any one domain literal — five of the six sites had
no domain literal in them at all.

## 2026-08-16 - A Middleware `context.redirect()` Is In The Same 404-Fallback Blast Radius As A Page Redirect

**Context:** Adding a middleware 302 that trims a trailing `.` off a request
path (`/theleague/rosters.` → `/theleague/rosters`), to rescue chat links whose
autolinker swallowed the sentence's period.

**Insight:** The 2026-07-21 entry above is written around page-level
`Astro.redirect()`, which reads as a page concern — but the failure mode is
about the *response shape*, not where it came from. A middleware redirect
returned before `next()` is also a 3xx with an empty body, so it is exactly as
vulnerable to a route-level `status: 404` overriding it, and exactly as
invisible when it happens (dead page, no body to fall back on). Any unmatched
path — which is precisely what a punctuation-suffixed URL is — depends on
`src/pages/[...path].astro` putting a no-forced-status spread route ahead of
the adapter fallback.

**Evidence:** After `pnpm build`, `.vercel/output/config.json` has 208 routes:
206 is `{"src":"^(?:/(.*?))?/?$","dest":"_render"}` (no status) and 207 is
`{"src":"^/.*$","dest":"_render","status":404}`. 206 matching first is the only
reason the 302 survives.

**Recommendation:** Treat "does my 3xx keep its status" as a build-output
question, not a middleware question. After any routing or middleware change
that can emit a redirect on an unmatched path, re-run `pnpm build` and confirm
the spread route still precedes the `status: 404` fallback.

## 2026-08-16 - Localhost Dev Silently Rewrites The Requests You Need To Test Middleware With

**Context:** Trying to verify an open-redirect guard and apex-host behavior for
a new middleware path-normalization redirect.

**Insight:** Three layers rewrite the request before your middleware sees it,
and all three fail open — you get a plausible-looking pass that proves nothing.
(1) Vite's dev stack collapses `//` in the path, so `//evil.com.` arrives as
`/evil.com.` and a protocol-relative guard never fires; the `Location` you
observe is an already-safe `/evil.com`. (2) `curl` also normalizes `//` unless
given `--path-as-is`. (3) `curl -H 'Host: www.theleague.us'` is rejected with
403 by Vite's `allowedHosts`, so apex-host middleware behavior is not
reachable on localhost dev at all. Related parsing trap: `new URL('//x.', base)
.pathname` is `'/'` — the `//` is read as an authority — so a unit test that
round-trips through `new URL` loses the very input it meant to assert on.

**Recommendation:** Unit-test path helpers on raw strings, not on `new URL`
output. Use `--path-as-is` for any curl that carries an unusual path. Treat a
clean localhost run as evidence about the happy path only, and verify
host-dependent or normalization-dependent behavior on a Vercel preview.

## 2026-08-16 - The Vercel Function Ships `data/` Twice, And One Copy Is The Whole Tree

**Context:** Every deploy on a branch failed with "The Vercel Function
`_render` is 254.49mb uncompressed which exceeds the maximum uncompressed size
limit of 250mb". The branch added ~3.9 MB of recovered AFL schedules, so the
obvious read was "this PR is too big" — and the obvious fixes (minify the
committed JSON, trim the new data) were both wrong.

**Insight:** A local `pnpm exec astro build` and `du -sh
.vercel/output/functions/_render.func` is the only way to see this, and it told
a different story: 262 MB, of which **165 MB was a raw copy of `data/`** sitting
on top of the 78 MB `dist/` bundle that already contained the same JSON
compiled into chunks. The data shipped twice, and `main` was itself at ~250 MB
— one cron feed sync from breaking production deploys on its own.

The raw copy exists because Vercel traces files with `@vercel/nft`, and several
utils read feeds through paths it cannot resolve statically —
`join(process.cwd(), dataPath, 'mfl-feeds', String(year))`, and a `readdirSync`
of a `process.cwd()` directory. nft's fallback for an unresolvable path is to
include the whole directory, so twenty years of archived feeds rode along on
every request. Two things follow that are easy to get backwards:

- **Removing one unresolvable read does not help.** There were a dozen. The
  function stayed at 263 MB after the `readdirSync` was gone.
- **`import.meta.glob` feeds are NOT what needs the raw copy.** A glob compiles
  the JSON into `dist/server/chunks/` at build time, so excluding the raw file
  cannot affect a globbed page. Only the `fs` readers need `data/` on disk —
  and every one of them reads the current or prior season
  (`rosters.astro`'s `feedYears` is `[leagueYear, seasonYear]`, `schefter-og`
  tries `[year, year - 1]`, live-scoring scans newest-first and stops at the
  first complete season). Historical seasons were being shipped for nobody.

Grepping for "is this filename referenced in `src/`" is the wrong test — it
cannot tell a glob reference from an `fs` reference, and it only found 13 MB.
The right question is which *`fs` readers* need which *years*.

**Recommendation:** The adapter's `excludeFiles` (`@astrojs/vercel` v11) takes
explicit paths — no globs — so generate the list at config time from what's on
disk rather than pinning years, and it needs no maintenance at either league's
rollover. `scripts/lib/archived-feed-files.mjs` keeps the newest three seasons
per league and drops the rest: 263 MB → **152 MB**. Keep *three*, not two — a
new year's directory is created at rollover before it holds real data, and with
a two-season window that stub would evict a season `schefter-og` still reads.

Two related lessons. **Check the right check**: this branch was reported green
for several rounds because "Vercel Preview Comments" (a different check that
does pass) was being read instead of the "Vercel" commit status. And **treat
immutable history as a build artifact**: `getGlobalPlayerMap()` was unioning 32
seasons of `players.json` — 23.5 MB of I/O per cold start — to produce a 3,794
row table that cannot change, now precomputed to 0.37 MB by
`scripts/compute-player-identity-union.mjs`.

## 2026-08-20 - A Drift Audit That Rewrites a Timestamp Can Never Pass — And a Permanently-Red Alarm Hides the Drift It Watches For

**Context:** `.github/workflows/roger-date-audit.yml` runs daily to catch the
NFL Draft date drifting away from what's committed. Its detection method is:
re-run `scripts/fetch-nfl-draft-date.mjs`, then fail if
`git status --porcelain src/data/theleague/nfl-draft-dates-fetched.json`
is non-empty.

**Insight:** The script wrote `_fetchedAt: new Date().toISOString()`
unconditionally on every run — including the "nothing changed" path, which
re-bumped it deliberately with the comment *"Still bump the timestamp so CI
logs show the run happened."* That makes the output file different on every
single run, so the porcelain check is **always** dirty and the audit's pass
condition is unsatisfiable. It had been failing daily regardless of drift.

The second-order damage is the real lesson. The audit existed specifically to
catch a missing/incorrect draft year, and a genuinely missing 2027 date sat
behind it unnoticed for months — because a real signal was indistinguishable
from the daily false alarm. An alarm that always fires is worse than no alarm:
no alarm at least leaves you knowing you are unmonitored.

**Evidence:** Two consecutive runs with no upstream change produced a diff of
exactly one line (`_fetchedAt`). `dates` was `{}` in the committed file while
ESPN had been answering `2027-04-29` the whole time.

**Recommendation:** Any check of the form "regenerate the artifact and fail if
git says it changed" requires the generator to be **byte-deterministic** for
unchanged inputs. Keep timestamps, run IDs, and ordering out of the artifact,
or exclude them from the comparison. `_fetchedAt` now means "when a date last
changed" and is preserved when nothing did; the run is still evidenced by
stdout in the Actions log, which is where that belongs.

Corollary worth applying beyond this workflow: when a monitor has been red for
a long time, treat "why is it red" as a real question before adding another
monitor. A check nobody can act on is a check nobody reads.

## 2026-08-22 - In The Cloud Sandbox, Node's `fetch` Ignores `HTTPS_PROXY` — The Dev Server Renders With Every External Feed Empty

**Context:** Verifying a Set Lineup styling change by driving the local dev server with Playwright. The page rendered, but not one player row showed a matchup line — no `vs`/`@`, no opponent crest, on any week.

**Insight:** The failure looked like "there's no schedule data for the offseason," and that reading is wrong. Claude Code's remote sandbox routes outbound HTTPS through a proxy at `HTTPS_PROXY`, and **Node's built-in `fetch` (undici) does not read that variable** — so every server-side `fetch` in an SSR page silently fails and every `.catch(() => null)` fallback quietly returns nothing. `curl` works fine from the same shell (it honors the proxy), which makes the endpoint look reachable while the app can't reach it. Nothing errors: `lineup.astro`'s `loadLiveOdds()` swallows the failure, `schedule` comes back `[]`, and every matchup line just isn't rendered.

**Evidence:** `curl "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?week=10&seasontype=2"` → `200`, 14 events. The same URL fetched by the dev server → nothing; the rendered page contained 0 `lineup-slot__opp-logo` elements (the 2 matches in the HTML were the CSS rule text, not markup). Restarting the server as `NODE_USE_ENV_PROXY=1 pnpm dev` → 9 slots and 9 bench rows with real week-10 opponents.

**Recommendation:** Start the dev server with `NODE_USE_ENV_PROXY=1` (requires Node ≥ 22.21; this repo runs 22.22) whenever a page you're verifying does server-side fetches — MFL, ESPN odds, weather. Before concluding "there's no data for this week," grep the rendered HTML for the markup class and confirm you're counting elements rather than CSS. `/root/.ccr/README.md` lists the same accommodation for other clients that skip the proxy (aiohttp, Ruby bundler, hand-rolled Go dialers).

## 2026-08-22 - `public/assets/nfl-logos/dark/` Is Prebuild Output And Is Empty In A Fresh Clone

**Context:** Screenshotting a dark-mode change to the lineup rows. Every NFL crest rendered as a flat colored block instead of a logo.

**Insight:** The dark-mode logo swap is a CSS `content: url(...)` keyed on the light `src` (`nfl-logo-dark-css.ts`), and it points at `/assets/nfl-logos/dark/{CODE}.png` for any team listed in `src/data/nfl-dark-logos-manifest.json`. Both the directory and the manifest are generated by `scripts/fetch-nfl-dark-logos.mjs` at prebuild — **a fresh clone has an empty directory and `{"codes": []}`**, so every team falls through to the ESPN CDN URL, which a sandboxed Chromium (no proxy) cannot reach. `content: url()` has no error fallback, so the result is a broken-image block, not the light logo. This is indistinguishable from "the change I just made broke the logos."

**Evidence:** Fresh clone: `ls public/assets/nfl-logos/dark/ | wc -l` → `0`, manifest `{"codes": []}`. After `NODE_USE_ENV_PROXY=1 node scripts/fetch-nfl-dark-logos.mjs` → `32 fetched, 0 failed`, and the same screenshot rendered real Raiders/Jets/Commanders crests.

**Recommendation:** Run `scripts/fetch-nfl-dark-logos.mjs` before any dark-mode screenshot that includes NFL logos, then **revert the generated directory and manifest before committing** — they're prebuild artifacts and the manifest is tracked, so leaving them staged puts 32 binaries and a churned JSON file in the diff.

## 2026-08-24 - A Top-Level `.mjs` Script Body Runs Before Its `const` Helpers Exist — `node --check` Passes Anyway

**Context:** Adding `refuseAvoidableFailures()` to `scripts/lock-schedule-release.mjs`, to stop Schedule Release Day locking a plan that missed a goal it could have hit. Written as `const refuseAvoidableFailures = async (…) => {…}` near the other helpers, around line 176. The script's main loop is not inside a `main()` — it is **top-level code at line 112**, above the declaration.

**Insight:** Module-level `const`/`let` are in the temporal dead zone until their line executes, and a top-level script body executes in source order. So a call at line 112 to a `const` arrow declared at line 176 throws `ReferenceError: Cannot access 'X' before initialization` — at runtime, on the real path, only. `function` declarations hoist; `const` arrows do not. The distinction is invisible in a file where every other helper happens to sit above its first use.

Two things that normally catch a broken script did not:
- `node --check` is a **parse**, not an execution. TDZ is a runtime error, so it reports clean.
- A dry run passed — because the dry run's league loop skipped every league before reaching the call site. A guard that only fires on the path you did not exercise is not covered by "the script ran".

**Evidence:** `scripts/lock-schedule-release.mjs` — `refuseAvoidableFailures` is now a hoisted `function` declaration with a comment saying it must stay one. Both call sites (the fresh-draw path and the re-lock path) sit above it.

**Recommendation:** In any `scripts/*.mjs` with a top-level body rather than a `main()`, declare helpers as `function`, not `const` arrows. When you add a guard to a script, exercise the path the guard is on — a run that short-circuits before it proves nothing, and `node --check` proves less than it looks like it does.

## 2026-08-24 - `weekly-changelog-rollup.mjs` Ignored Unknown Flags, So `--dry-run` Published And Emptied The Queue

**Context:** Verifying a fix to `weekly-changelog-staging.json` before committing it. Ran `node scripts/weekly-changelog-rollup.mjs --dry-run`, expecting a preview.

**Insight:** The script had no argument parser — only `process.argv.includes('--cap-only')`. Anything else fell straight through to the real rollup, which **publishes every staged change into `whats-new.json`, archives the overflow, and resets staging to empty**. One command consumed 28 staged changes, most of them belonging to other work, generated three weekly entries, and left no in-band trace that it was meant to be a preview. Recovery was `git checkout --` on the three written files, which only worked because nothing else was uncommitted in them.

The general shape: a flag that *sounds* standard is more dangerous than a flag that sounds made-up, because you will not check whether it exists before running a destructive command with it.

**Evidence:** `scripts/weekly-changelog-rollup.mjs` now rejects any argument outside `KNOWN_FLAGS` with exit 1 and states plainly that there is no dry-run mode. `.github/workflows/weekly-changelog-rollup.yml` passes no arguments, so the cron path is unaffected.

**Recommendation:** Any script that writes tracked files should reject unknown arguments rather than ignore them. And before running one to "check" something, read its argv handling — for a script whose whole job is to consume a queue, the safe preview is `cat` on its input, not a flag you are hoping exists.

## 2026-08-24 - A Cloud Session Can Run The Whole Suite In ~64s, And The Pre-Push Hook Hides Its Own Absence

**Context:** Building the `/hotfix` and `/followup` workflows in a Claude Code cloud session, and reporting to the user that the unit suite "couldn't be run here."

**Insight:** That was wrong, and the shape of the error is worth recording because it is silent in both directions. A fresh cloud container has no `node_modules`, but `pnpm install --prefer-offline` finishes in **~17s** against a warm registry and `pnpm test:unit` then runs the full suite in **~47s** — there is no environment limitation, only an un-run command. Meanwhile `.claude/hooks/pre-push-check.sh` **exits 0** when `node_modules/.bin/vitest` is missing, deliberately, so a push from that container skips the full-suite gate and emits nothing that reads as a failure. Together they produce a session that believes it cannot test, pushes anyway, and loses the pre-push net without ever seeing a red signal.

**Evidence:** `pnpm install --prefer-offline` → `Done in 17.2s using pnpm v10.33.0`. `pnpm test:unit` → `Test Files 257 passed (257) / Tests 6563 passed | 1 skipped / Duration 47.33s`. The hook's guard is `if [ ! -x node_modules/.bin/vitest ]; then ... exit 0; fi`.

**Recommendation:** Treat a missing `node_modules` as a one-line preflight (`[ -x node_modules/.bin/vitest ] || pnpm install`), never as grounds to defer validation to CI — deferring costs a build plus a CI cycle per iteration, which on a hotfix is measured in outage minutes. And when a session claims it could not run tests, check whether it ever installed before believing it.

## 2026-08-24 - Preview Protection No Longer Blocks Automated Checking — The Vercel MCP Reads Protected Deployments

**Context:** Deciding whether a hotfix could be validated on its PR's preview deployment from a session with no browser and no Vercel CLI auth.

**Insight:** The 2026-03-08 entry above concluded that preview protection blocks automated checking "unless preview auth/bypass is available." It now is. `mcp__Vercel__web_fetch_vercel_url` fetches a protected deployment directly, and `mcp__Vercel__get_access_to_vercel_url` mints a `_vercel_share` link valid for 23 hours for fetchers that handle their own cookies. Raw `curl` still gets 401, so the hostname-recovery procedure in that entry is still how you find the URL — only its "you can't read it" half is superseded.

**Recommendation:** Validate a fix on its PR preview *before* merging rather than after deploying — the preview builds in parallel with CI, so it costs no extra wall-clock, and it carries the real env vars, Redis and MFL access that a fresh clone or worktree has no `.env.local` for. Keep production verification as its own step regardless: a working preview proves the fix, not the deploy.

## 2026-09-05 - A Dead Upstash Host Escapes Every `try/catch` Through Auto-Pipelining, And A Worktree Cannot `vercel env pull` Without `.vercel/`

**Context:** Building the Sunday Ticket page in a worktree, the dev server
intermittently rendered Astro's "TypeError: fetch failed … redis/chunk-*.mjs"
overlay on a page whose every Redis call was wrapped in `try/catch`. The
copied `.env.local` pointed `KV_REST_API_URL` at `equipped-tick-80399.upstash.io`,
which no longer resolves (ENOTFOUND).

**Insights:**

- **@upstash/redis batches same-tick commands (auto-pipelining), and a failed
  batch rejects through the pipeline, not only through the awaited command.**
  The awaited `get` lands in its `catch` and logs; the batch's own rejection is
  unhandled, and Astro dev shows it as the page's error. Caught code, blank
  page. It looks like a bug in the page; it is the env.
- **The main checkout's `.env.local` can be stale too.** Copying it into a
  worktree copies the dead host. `vercel env pull` in the worktree fails with
  `not_linked`: the project link is `.vercel/` (gitignored) in the main
  checkout. `cp -R <main>/.vercel .` then pull; the fresh file carries
  `UPSTASH_REDIS_REST_URL` (which `getRedis()` prefers) on a live host. Verify
  with `grep -o '[a-z-]*-[0-9]*\.upstash\.io' .env.local`.
- **Do not copy `.vercel/output/` along with it.** `tests/root-catch-all.test.ts`
  reads `.vercel/output/config.json` when present, and main's stale build
  config fails it locally — a failure that exists nowhere but that worktree.


## 2026-09-06 - "Running Out Of Bandwidth" Was 1.9% Of The Bill; Build CPU Was 91%

**Context:** Asked to plan bandwidth cost reduction going into the season. Three
parallel audits had already produced a ranked list of egress contributors — 65 MB
of `public/assets`, 32.6 MB of unoptimized PNG, What's New rendering ~150
full-resolution screenshots unpaginated, `rosters.astro` inlining ~1.5-2 MB of
JSON per uncached request — and work was about to start on them.

**Insight:** The usage breakdown named a completely different line. For the cycle
ending 2026-09-07, of a $24.70 total:

| Line | Cost | Share | Change |
|---|---|---|---|
| Build CPU Minutes | $22.36 | **91%** | +291% |
| Fluid Active CPU | $1.01 | 4% | +181% |
| **Fast Origin Transfer** (bandwidth) | **$0.46** | **1.9%** | +203% |
| Function Invocations | $0.22 | <1% | +443% |

Every item on the egress list was real and every one of them was working on 1.9%
of the bill. A 10x traffic increase on Fast Origin Transfer adds ~$4; halving the
build count saves ~$11.

Worse, the percentages invite the wrong read: Function Invocations was the
fastest-growing line at +443% and costs $0.22. Percentage change ranks
*attention*, absolute dollars rank *work*.

**Evidence:** `mcp__Vercel__get_web_analytics` 404s (Web Analytics is not enabled
on this project), so route-level traffic is not available — but the billing
breakdown alone was decisive. `mcp__Vercel__list_deployments` then located the
cause: in one 7.9-hour window, 20 deployments, 14 of them preview builds from
`claude/*` branches, one branch building four times in 19 minutes. A second
1.9-hour window showed 19 deployments, 6 of them from a single branch with no PR
open.

Build *duration* was never the problem. A production build measured from
`get_deployment_build_logs`: clone 8s, install 5s, prebuild 21s, astro build 55s,
bundle/cache/deploy 37s — ~128s total. Build **count** was.

**Recommendation:** Before optimizing anything for cost, read the actual usage
breakdown and sort by **absolute dollars**, not by percentage change and not by
the symptom's name. On Vercel the specific trap is that "bandwidth" is the
intuitive symptom for a fantasy-football site in September, while Build CPU
Minutes is the line that a repo with bot commits and agent branches actually
runs up. `mcp__Vercel__list_deployments` over a few hours is the fastest way to
tell count from duration.

## 2026-09-06 - Vercel's Ignored Build Step Inverts Exit Codes, And A Skipped Build Reports As CANCELED

**Context:** Adding `ignoreCommand` to `vercel.json` to skip preview builds for
branches with no open PR.

**Insight:** Three things that are easy to get backwards:

1. **The exit codes are inverted.** `exit 0` **ignores** the build; `exit 1`
   **proceeds** with it. This is the opposite of shell convention, and inverting
   it does not fail loudly — it silently stops every deployment in the project.
   Pin the numbers themselves in a test, not just the decisions.
2. **A skipped build shows as `state: "CANCELED"`**, not as a distinct status.
   The build log is the only place it says why:
   `The deployment was canceled because the Ignored Build Step command returned exit code 0.`
   Do not read CANCELED in the deployments list as a failure.
3. **It runs before `pnpm install`**, so the script gets Node builtins only — no
   `node_modules`, no dependencies.

The script must **fail open**: any network error, non-200, malformed body or
missing env has to proceed with the build. GitHub's unauthenticated API allows
60 req/hr against a shared Vercel egress IP, so being rate limited there is a
question of when, not if — and a cost optimization that can block a deploy is
worse than the cost it saves.

**Evidence:** `scripts/vercel-ignore-build.mjs`, pinned by
`tests/vercel-ignore-build.test.ts` (16 cases, including the whole fail-open
matrix and the literal values of `BUILD`/`SKIP`). Confirmed live on
`dpl_9bX9KAaDP7ZdU2WoEZaqTNpiJvMX`: skipped in 9s against a ~128s build.

**Recommendation:** Export the decision as a pure function taking `(env, fetchImpl)`
so the real decision paths are testable without a network or a Vercel
environment — the sandbox cannot reach `api.github.com`, so a stub is the only
way to cover "PR open → build" and "no PR → skip" at all.

## 2026-09-06 - Whether A Build Step Is Skippable Is An Empirical Question, And `generatedAt` Is The Only Honest Diff

**Context:** Teaching `scripts/prebuild.mjs` a slim mode for preview builds —
skipping the 8 network fetches and 10 recomputes whose outputs are already
committed.

**Insight:** "Its output is git-tracked" is necessary but not sufficient. The
real test is whether re-running the step against a clean tree reproduces the
committed bytes. Run the step, then `git status`:

- **Clean** → the committed copy is what the step produces; skipping is a no-op.
- **Only `generatedAt` moved** → same conclusion. Strip the stamp and `cmp`
  before believing a diff, or every deterministic step looks like it changed.
- **Real data moved** → the step's input is live, and skipping trades freshness.

Of the 6 derived files touched here, 5 were byte-identical apart from
`generatedAt`. The sixth, `data/afl-fantasy/derived/free-agents.json`, genuinely
differed — its input is live MFL data. That is a fine trade for a *preview* and
would not be for production.

**A prefix list is the wrong way to detect "the PR changes the pipeline".** The
first version matched `scripts/(lib/|compute-|fetch-|update-)` and therefore did
not match `scripts/prebuild.mjs` — the orchestrator itself. Derive the watched
set from the step commands instead: parse `pnpm run <task>` out of each step's
`cmd`, resolve each through `package.json` to its `scripts/*.mjs` path, and add
`scripts/lib/` plus the orchestrator. It came to 21 files and, unlike a prefix
list, it follows automatically when a step is added.

**Evidence:** Caught by an escape-hatch matrix that asserted "a diff touching the
pipeline forces FULL" — the assertion failed, which is the only reason the gap
was visible. Measured effect: prebuild 21s → 10s on a preview.

**Recommendation:** Any "skip this on preview" optimization needs the clean-tree
reproduction run *before* the step is marked skippable, and an escape hatch for
the case where the PR is about the pipeline itself (otherwise it previews
against the old derived file and looks like a no-op). Resolve every failure of
the detector — unresolvable base ref, shallow clone, not a repo — to FULL.

## 2026-09-10 - Cloudflare Bot Fight Mode Challenges Real Browsers On A New Hostname, And No WAF Rule Can Skip It

**Context:** three new staging hostnames (`staging.theleague.us`,
`staging.afl-fantasy.com`, `staging.mfl.football`) came up answering with a
`403` + `cf-mitigated: challenge` — the "Verify you are human" interstitial —
while the production hosts in the same zones served normally.

**The finding:** it was **Bot Fight Mode**. Two things made that take far
longer to establish than it should have:

- **The symptom looked path-scoped, and wasn't.** Only `/` was challenged;
  `/rosters`, `/favicon.ico`, `/manifest.json` and `/api/*` all returned 200.
  That reads exactly like a rule keyed on hostname + path, and it is not one —
  BFM scores each request independently, hits datacenter IPs hardest (every
  challenged IP in the event log was an AWS/cloud range), and challenges real
  browsers on a hostname where they hold no `cf_clearance` cookie yet. The
  owner's own phone on residential 5G was challenged.
- **Bot Fight Mode cannot be skipped by a WAF custom rule.** It runs outside
  the custom-rules pipeline, so the obvious fix — a `Skip` rule naming the
  hostnames — does nothing whatsoever. (Super Bot Fight Mode, Pro and above,
  CAN be skipped that way. The free single-toggle version cannot.)

**Recommendation:** go to **Security → Analytics** FIRST and read the event —
it states `Service: Bot fight mode` outright, and no configuration screen in
the dashboard will tell you that. Fix is Security → Settings → Bot Fight Mode →
off, **per zone** (three domains here = three separate toggles). Turning it off
does not touch DDoS protection: the HTTP DDoS managed ruleset is always-on and
cannot be disabled on any plan, and the network-layer/SSL-TLS rulesets are
separate again. Full runbook: `docs/claude/staging-sites.md`.

Related, from the same session: Cloudflare **rate limiting rules** enforce
their cap *approximately*. A 30-request burst against a rule-protected path
came back with 429s interleaved among requests that still reached the origin
(4 of 30 blocked on one host, 21 of 30 on another), because counters are
per-colo and propagate asynchronously. That is normal and not a
misconfiguration — the rule crushes sustained volume but will not give a clean
cutoff at request N, so never test one by asserting "request 11 is the first
429".

---

## 2026-09-15 - `cond && '' || secrets.X` does not withhold a secret

**Context:** Building a run that had to execute with *only*
`MFL_USERNAME`/`MFL_PASSWORD` in scope, so an ACCEPTED write had exactly one
possible explanation.

**Insight:** The obvious way to make a secret conditional is the ternary idiom:

```yaml
env:
  MFL_IS_COMMISH: ${{ inputs.withhold && '' || secrets.MFL_IS_COMMISH }}
```

**It passes the secret anyway.** GitHub expressions use JavaScript truthiness
and `''` is falsy, so when `inputs.withhold` is true the `&&` yields `''`, the
`||` sees a falsy left side, and it falls through to the secret. The run looks
like a proof and proves nothing — worse than not running it, because the green
result gets cited later.

**Do this instead:** two steps with `if:` conditions, one passing the secret and
one not. The second benefit is bigger than the first: **the step NAME lands in
the log**, so the run records which credentials were in scope instead of asking
a future reader to reconstruct it from the inputs. A proof whose conditions you
cannot read afterwards is not evidence.

**Related:** a value exported to `$GITHUB_ENV` by an earlier step is in scope
for every later step in the job. To exclude one, set it to a literal empty value
at step level (`MFL_IS_COMMISH: ''`) — an override, not a conditional secret
read, and the one case where re-declaring the name is correct rather than the
trap the credential-precedence guards pin (`tests/mfl-credential-precedence.test.ts`).

**No guard pins this yet.** It was found while building a proof run that was
then cut as scaffolding, so the knowledge outlived the workflow it came from.
## 2026-09-15 - "This Script Only Uses Built-Ins" Is A Claim About The Whole Import Graph, And Nothing Was Checking It

**Context:** Follow-up to the ERESOLVE hotfix (#1103). Four of the deferred
items were polish; the fourth asked for an audit of the ~8 workflows that run
`node scripts/*.mjs` with `actions/setup-node` and **no install at all** —
the pattern the 2026-07-13 entry above blessed as intentional.

**Insight:** The dangerous CI failure is not the loud one. `npm ci` dying on
ERESOLVE at least turned the run red. A job with no install does not fail:
nearly every package in `scripts/` is reached through a dynamic `import()`
inside a try/catch, so an empty `node_modules` surfaces the way
`schefter-scan.mjs`'s own comment records — "Redis import failed", exit 0, no
posts, green check. And whether a job needs an install is not a property of
its entrypoint; it is a property of the entrypoint's entire transitive import
graph, three modules deep, changed by anyone adding a line to a shared lib.

**Evidence:** Walking the graph turned the hand-audit's answer inside out.
By hand, all eight looked clean — every one of them uses only
`redisCommand()`, which is plain `fetch`. Mechanically, five of them
(`apply-august-cuts`, `apply-pending-contracts`, `phase0-owner-cookie-spike`,
and `schefter-articles` twice) *reached* `@upstash/redis`, because
`scripts/lib/redis.mjs` held both the REST helpers and
`createUpstashClient()` — the SDK factory they never call. Eleven REST-only
scripts were declaring a dependency they did not use. Nobody was one refactor
away from a broken cron; they were one *call site* away, which is much less
visible.

**Recommendation:** Two things, and the second is the general one.
1. Keep the dependency boundary where the import graph can see it. The SDK
   factory now lives alone in `scripts/lib/redis-client.mjs`, and
   `scripts/lib/redis.mjs` is dependency-free — so "does this job need an
   install?" is answerable by reading imports.
2. When a rule's premise is a claim about code that will keep changing
   ("these scripts only use built-ins"), the prose is not the fix — the prose
   is how it rots. `tests/workflow-install-guard.test.ts` now walks each
   no-install workflow's entrypoints via `tests/helpers/module-graph.ts` and
   fails with the exact `workflow -> script -> package` chain. It caught all
   five of the above the first time it ran, which is five more than two
   months of the doc did.

**Also settled here:** the pnpm version had no single home — the composite
action pinned `10.24.0`, `package.json` had no `packageManager`, and Vercel
and local corepack picked their own. It is now `packageManager` in
package.json alone; `pnpm/action-setup` reads it when given no `version:`,
and *throws* if both exist and disagree, so a second copy is worse than none.
Verified locally: corepack fetched 10.24.0 without prompting and
`pnpm install --frozen-lockfile` left the lockfile untouched.


## 2026-09-18 - A committed derived payload goes stale the moment its SOURCE is synced

**Context:** `tests/top-players-data.test.ts` went red on PR #1165 and stayed
red. It had nothing to do with the PR. Over four hours it broke and was fixed
four separate times, once per roster sync landing on `main`.

**Insight:** `data/<league>/derived/top-players.json` is computed from
`rosters.json` by `scripts/compute-top-players.mjs`, which is wired into
**prebuild**. Prebuild runs on Vercel and writes into the build, so the
COMMITTED copy only ever changes when a human commits it. Meanwhile
`roster-sync.yml` commits `rosters.json` on its own cadence and never
recomputes the derived file. Every sync that moves a player therefore leaves
the two disagreeing, and the guard — which exists to catch a player attributed
to the wrong franchise — reads that disagreement as exactly the bug it is
shaped to find.

Three things made this cost far more than it should have:

- **It fails on the MERGE COMMIT, not on the branch.** `pull_request` CI tests
  the merge of head into base, so a branch whose own tree is internally
  consistent still goes red. Running the test locally on the branch passes and
  is worthless as a check. Reproduce by rebasing onto `origin/main` first.
- **"It is not mine, it will clear on the next sync" is the wrong diagnosis,**
  and I shipped it twice. The sync is the CAUSE, so waiting for one is waiting
  for the thing that breaks it. `main` already carried one hand-recompute
  (`3878727`) and the sync right after re-opened the gap.
- **It does not fail every sync,** only the ones that actually move a player,
  so a green check does not mean it is fixed.

The fix while it recurs is to run the generator and commit the result:
`node scripts/compute-top-players.mjs --league=<slug>` for each full-management
league (prebuild calls them as `compute:top-players` / `:afl`).

**Recommendation:** Any file that is (a) generated at prebuild, (b) committed to
the repo, and (c) derived from a cron-synced source is in this trap. Either have
the sync workflow regenerate it in the same commit as its source, or have the
guard compare against the feed the payload was derived FROM rather than the feed
as of HEAD. Both close it; neither is in place yet, so expect this to recur.

**Evidence:** `scripts/compute-top-players.mjs`, steps `compute:top-players`
and `compute:top-players:afl` in `scripts/prebuild.mjs`,
`.github/workflows/roster-sync.yml` (no recompute step),
`tests/top-players-data.test.ts`, and PR #1165's comment
`issuecomment-5736448643`.
## 2026-09-18 - A `generatedAt`-Only Diff Still COMMITS, And A 1:1 Run-To-Commit Ratio Is Not Evidence That Every Run Had News

**Context:** Bridging `schefter-scan.yml` and `groupme-sync.yml` onto the Vercel
cron, after the roster sync proved the pattern (#1146, #1155). The scan's
cadence had to be tiered because it commits, and tiering it meant measuring what
a dispatch actually costs.

**Insight:** The 2026-09-06 entry above establishes that a step whose only diff
is `generatedAt` is deterministic and therefore *skippable* on preview. The
other half of that fact is the expensive one: in a workflow that commits, a
`generatedAt`-only diff is still a **commit to `main`**, and every commit to
`main` is a production build — 91% of the Vercel bill. Determinism does not make
the write free; it makes it worthless *and* billed.

`schefter-scan.yml` committed on every single run for exactly this reason. Of
the six files it commits, two are rewritten from scratch each time and carry a
top-level run clock: `resolved-events.json` (`computedAt`, written by the
workflow's own first step) and `groupme-suppressions.json` (`generatedAt`, an
empty list on almost every run). A scan that found no transactions, wrote no
post and sent nothing still produced a two-line diff and a deploy.

**Why it survived months of review:** the measurement that should have caught it
reads as healthy. Over three weeks `origin/main` carried 5–8 schefter commits a
day, against 5–8 delivered runs a day — and 1:1 looks like *"every run had
news"*, not *"every run commits regardless"*. The ratio was only meaningless
because the scheduler was dropping ~90% of the runs (the 2026-08-27 cliff). A
commits-per-run ratio is only evidence when measured against a cadence that is
actually being delivered; under a dropped scheduler it is unfalsifiable.

**The fix is the repo's existing one**, which makes the omission worse rather
than better: `writeJsonIfChanged` with the run clock in `ignoreKeys`. It has
existed since the Aug 2026 storage work and its own docblock says an unchanged
payload "produces no commit". The two writers simply never adopted it.

**Corollary — whether a cron bridge needs a cadence tier is decided by whether
its workflow COMMITS, not by how urgent it feels.** `groupme-sync.yml` reads
GroupMe and writes Redis; it commits nothing, so a dispatch costs one Actions
run and one function invocation and no build. There is nothing to ration, so it
dispatches on every tick while the two committing bridges share
`sync-cadence.ts`. `tests/vercel-cron-targets.test.ts` now derives that rule
mechanically: it reads each route's `dispatchWorkflow('<file>.yml')` call, looks
for `commit-feed-and-push.mjs` or the `commit-push` action in that workflow, and
requires the route to read `sync-cadence.ts` if it finds one.

**Also worth knowing:** the follow-up brief and issue both stated that
`groupme-sync` "carries Roger's deadline reminders". It does not —
`scanEventReminders` lives in `scripts/schefter-scan.mjs`, and `groupme-sync.ts`
only mirrors the chat into Redis. That inverted which of the two bridges was the
owner-facing one. Check a brief's attribution against the code before sizing the
work off it; a hand-off written at the end of a long session is exactly where
this kind of slip lands.

**Recommendation:** Before tiering a cron's cadence to save builds, first prove
the job does not commit when it finds nothing — otherwise the tier rations a
cost the job pays on every tick anyway. `git show --stat` over a few of its
commits is enough: a recurring two-line diff in a file nobody reads is the
signature. Guard: `tests/cron-commit-churn.test.ts`.

## 2026-09-21 - `vercel.json`'s `images` Block Is Dead Config On This Project — The Adapter Owns It

**Context:** Serving MFL franchise marks through Vercel Image Optimization on MFL Live, to keep one league's 1500×636 / ~400 KB uploads from crossing the wire into a 1.4rem box.

**Insight:** This project deploys through `@astrojs/vercel`, which writes `.vercel/output/config.json` (Build Output API) — and THAT file is what `/_vercel/image` reads. An `images` block in `vercel.json` is silently ignored: the deploy succeeds, the config looks present in the repo, and every optimize request still answers `400 INVALID_IMAGE_OPTIMIZE_REQUEST`. The config belongs in the adapter's `imagesConfig` option in `astro.config.ts`.

Three things that follow, each of which can 400 on its own:

1. **`imagesConfig` REPLACES the derived default; it does not extend it.** Without it the adapter calls `getDefaultImageConfig()`, which supplies `sizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840]` plus Astro's own `image.domains` / `image.remotePatterns`. Passing your own object drops all of that unless you restate it, so a config written to add ONE width silently removes the other eight — and every existing `<Image>` asking for one of them breaks.
2. **The default widths start at 640.** Any `w` below that is a 400 until you add it. There is no nearest-size rounding on a hand-written `/_vercel/image?w=` URL.
3. **`sizes` doubles as Astro's responsive `breakpoints`** (`breakpoints: config.sizes` in `getAstroImageConfig`), so the list is not purely a Vercel concern.

**Evidence:** `node_modules/@astrojs/vercel/dist/image/shared.js#getDefaultImageConfig`. Verified empirically on a preview: with the block in `vercel.json`, `GET /_vercel/image?url=<mfl png>&w=256&q=75` → `400 INVALID_IMAGE_OPTIMIZE_REQUEST`; after moving it to `imagesConfig` with 256 prepended to the default list, the same URL → `200 image/webp, 10,112 bytes` from a 402,878-byte source (97.5% smaller), `cache-control: public, max-age=604800`.

**Recommendation:** Configure image optimization in `astro.config.ts`'s `imagesConfig` only, and restate the adapter's default `sizes` in full when you add to it. Confirm a config change locally with `npx astro build && cat .vercel/output/config.json | jq .images` rather than on a preview — the build output is the artifact that matters, and it is two minutes faster than a deploy. `remotePatterns` is a security boundary (it decides where our own edge will fetch a source image from), so keep it as the single allowlist rather than duplicating it in app code. Guard: `tests/mfl-live-uploaded-mark.test.ts` fails if a `vercel.json` images block returns.

## 2026-12-16 — the MFL integration test no longer reverts anything

`.github/workflows/mfl-integration-test.yml` used to undo (revert) any main
commit whose push failed the MFL write test. That test also fails when MFL is
down, so it removed good work: the breadcrumb hotfix #1867 (CSS only) was
reverted a minute after merging on 2026-12-13 and had to be re-landed as #1870.
Brandon (2026-12-16): never undo a change because MFL is down. The failure job
(`report`) now only opens an issue, with read-only access to the code, and
`tests/mfl-integration-no-revert.test.ts` fails on any revert, reset or push in
that workflow.
