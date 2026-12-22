# Per-league staging sites

Stable staging hostnames for TheLeague and the AFL, so a browser session
survives a deploy.

**Since 2026-12-22 staging is not a release step.** PRs merge straight into
`main`, which is production, and the staging hosts are the **test slot**: they
show the PR Brandon needs to be SIGNED IN to test. Anything he can check
signed out goes on its ordinary preview link instead (Brandon, 2026-12-22). See *Which deployment they show* below.

## Why they exist

`createSessionCookie` (`src/utils/session.ts`) sets `session_token` with
`Path=/; HttpOnly; SameSite=Lax; Secure` and **no `Domain`** — deliberately, so
the cookie belongs to exactly the host that set it (`leagueOrigin`'s doc
comment is built on that fact). Vercel's generated `*.vercel.app` preview
hostname changes on **every deployment**, which orphans the cookie every push.
That is the whole reason previews feel logged-out; the session is fine, the
host is not.

A fixed hostname fixes it with no cookie changes: log in once, stay logged in
for the cookie's 90 days.

Each test host holds its **own** session, separate from production. That is
the intended design, not a limitation — you can sit signed in as one owner on
test and another on prod. Sharing one session across both would mean setting
`Domain=.theleague.us`, which hands `session_token` to every subdomain
(including any third-party host, as the retired `forum.theleague.us` phpBB
board was) and lets the existing host-only cookies shadow the domain-scoped ones
until they expire. Not worth it.

## The hosts

| Host | Serves | Registry |
|---|---|---|
| `staging.theleague.us` | TheLeague | `stagingDomains` on `theleague` |
| `staging.afl-fantasy.com` | AFL | `stagingDomains` on `afl-fantasy` |
| `staging.mfl.football` | shared host — every league under its path prefix, which is the only way best-ball-1 is reachable | none, by design |

`staging.mfl.football` is attached in Vercel and nowhere in the registry, exactly
like `mfl.football` itself. Mapping a shared host to a slug would rewrite every
*other* league's paths under that one league.

## What is in code

- **`stagingDomains`** on each league in `src/config/leagues-data.mjs`, merged into
  `buildHostToSlugMap()` and nothing else. That map is what makes middleware
  rewrite `/rosters` → `/theleague/rosters` on a league-owned host; without it
  every path on the staging site 404s.
- It is a **separate field from `domains`** on purpose. `domains` feeds
  `leagueOrigin()`, and every absolute URL we emit (nav switch links, GroupMe,
  OG tags) must stay on production hosts — a staging host in a GroupMe link
  would send owners somewhere they are not logged in. `domains` also carries
  invariants a staging host cannot meet: a `www.` twin
  (`tests/leagues-registry.test.ts`) and prefix-strip redirects in `vercel.json`
  (`tests/league-url-prefix.test.ts`).
Guard: `tests/league-staging-domains.test.ts` (host map, rewrite, and the
separation from `domains`/`canonicalDomain`/`vercel.json`, in both directions).

## Which deployment they show

All three domains follow the `staging` branch in Vercel, and that branch is a
display slot: it holds a copy of the PR being tested and nothing else. The host
never changes, so the session cookie survives from one PR to the next.

**Use it only when the change needs a signed-in owner or commissioner to test**
(Set Lineup, My Team, admin pages). Otherwise send the ordinary
`*.vercel.app` preview link and skip all of this. To put a PR on the slot:

1. Rebase the PR's branch onto `origin/main` and push it as usual.
2. `git push --force origin HEAD:refs/heads/staging`. Force is right here and
   only here: the slot's old contents are a copy of some other PR.
3. Wait for the `staging` deployment to be `READY` (about 3 minutes; Vercel
   `list_deployments`, project `prj_Ab677jUnJXlKpHmVLaAYeJIbdG9E`, `branch`
   `staging`) and check its commit is the one you pushed.
4. Link the exact page on each league's staging host (`stagingDomains[0]`,
   with the league prefix dropped; `staging.mfl.football/<slug>/…` for a league
   without its own), and say which PR is on the slot.

Rules that come with a single slot:

- **Nothing is ever released from it.** No PR targets `staging`, nothing merges
  into it, and it is never merged or fast-forwarded into `main`. Being ahead of
  `main` means only that a PR is being tested.
- **One PR at a time.** Each preview message names the PR on the slot;
  "put #1234 on staging" replaces it. A second slot (`staging2.*`) is a
  registry + DNS + Vercel change, only if Brandon asks for one.
- **A push to the PR does not move the slot.** Repeat step 2 after each push
  you want him to see.
- **It costs one extra preview build each time**, so fill it when the change is
  ready to look at, not on every push. `TEST_SLOT_BRANCH` in
  `scripts/vercel-ignore-build.mjs` is what lets the branch build with no PR.
- Vercel's `assign_alias` would avoid that build, but it answers 403 to our
  sessions (tried 2026-12-22).

## Release steps

Every PR into `main` is a production release, and every release runs `/live`'s
steps (or `/hotfix`'s when production is broken right now), whether or not
anyone typed the command (Brandon, 2026-12-22).

- `/live` step 8b and `/hotfix` write `<!-- release-steps: live -->` /
  `<!-- release-steps: hotfix -->` into the PR body once their steps are done.
  `/publish-assets` writes its own, only for a diff its gate proves is artwork.
- `.github/workflows/release-steps.yml` runs `scripts/release-steps-check.mjs`
  on every PR into `main` and fails without a marker. Guard:
  `tests/release-steps-check.test.ts`.
- A GitHub ruleset on `main` ("Require release steps") requires that check,
  with the **deploy key as the only bypass**. Not admins: Claude sessions act
  as Brandon's account, and the older "Protect main" ruleset lets admins bypass
  everything, which is how hotfixes used to be pushed straight to `main`.
- Why GitHub and not a Claude Code hook: `.claude/settings.json` hooks load
  only when a session STARTS inside the repo folder, and most project threads
  start outside it, so a hook would be skipped exactly when it mattered.
- Every workflow that pushes to `main` checks out with the deploy key
  (`tests/workflow-push-triggers-ci.test.ts`), which is what keeps data syncs
  flowing past the rule. A new bot that pushes with any other credential is
  refused.

## One-time manual setup

Not doable from code — Vercel's MCP surface has no domain or env-var tool.

1. **DNS:** at each registrar, `CNAME staging → cname.vercel-dns.com` for
   `theleague.us`, `afl-fantasy.com`, `mfl.football`.
2. **Vercel → project `mfl.football.v2` → Settings → Domains:** add all three
   `staging.*` hosts with **Git Branch = `staging`** (*Which deployment they show*).
   Don't clear it, and don't delete the branch.
3. **Preview env vars:** confirm the **Preview** scope carries `JWT_SECRET` and
   the Upstash credentials (Production and Preview are separate scopes; a new
   environment inherits nothing). `JWT_SECRET` is the one that must be set —
   and the symptom is **login failing**, not sessions quietly expiring.
   `getJWTSecret()` (`src/utils/session.ts`) does have a random-secret
   fallback, but it is gated behind `process.env.VERCEL`, which is always set
   there, so on Vercel a missing secret THROWS. `validateSessionToken` calls it
   inside its own try/catch, so every page merely renders signed-out and the
   failure is invisible until someone tries to log in. `pnpm dlx vercel env ls`
   shows which environments each variable targets.

**Deployment Protection needs nothing.** Checked 2026-09-07 on
`prj_Ab677jUnJXlKpHmVLaAYeJIbdG9E`: password protection, Vercel Authentication
and Trusted IPs are all disabled project-wide. (The `401` in
`docs/claude/insights/domains/deployment.md` from 2026-03-08 predates that.)
Re-enabling SSO protection later would 401 all three staging sites.

## Cloudflare Bot Fight Mode challenges a new staging host

All of these hosts are proxied through Cloudflare (they resolve to the same
Cloudflare IPs as production), and on first setup every one of them answered
with a `403` + `cf-mitigated: challenge` — the "Verify you are human"
interstitial — while production served normally.

**It is Bot Fight Mode.** Confirmed in Cloudflare → Security → Analytics,
filtered to the staging hostname: the event reads `Action taken: Managed
Challenge`, `Service: Bot fight mode`.

**Fix: Security → Settings → Bot Fight Mode → off, in EACH zone.**
`theleague.us`, `afl-fantasy.com` and `mfl.football` are three separate zones
with three separate toggles.

Two things that cost an hour of misdiagnosis, recorded so they don't again:

- **Bot Fight Mode cannot be skipped by a WAF custom rule.** It runs outside
  the custom-rules pipeline, so the obvious fix — a `Skip` rule listing the
  staging hostnames — does nothing at all. (Super Bot Fight Mode, on Pro and
  above, CAN be skipped that way. Plain Bot Fight Mode cannot.) On Pro, prefer
  turning plain BFM off and enabling Super Bot Fight Mode with "definitely
  automated → Managed Challenge" and "likely automated → Allow".
- **Do not rule it out because only some paths are challenged.** The symptom
  looked path-scoped — `/` challenged while `/rosters`, `/favicon.ico`,
  `/manifest.json` and `/api/*` all returned 200 — which reads like a rule
  keyed on hostname + path. It is not. BFM scores each request independently
  and is erratic; it challenges datacenter IPs hard (every challenged IP in the
  log was an AWS/cloud range) and challenges real browsers on a hostname where
  they have no `cf_clearance` cookie yet. Go to the events log FIRST; it names
  the service outright and no config screen will.

Do NOT reach for the other obvious fix — setting the staging DNS records to
DNS-only (grey cloud). It works, but it takes Cloudflare out of the path and
production keeps it, so staging stops reproducing edge behavior that has
already caused a production bug here: the edge replaces an origin 5xx with its
own HTML page, discarding the JSON body (see
`docs/claude/insights/domains/deployment.md`, 2026-07-07). A staging site that
cannot reproduce that is worth less than one behind an annoying rule.

## Outbound writes are blocked; Redis writes are not

The staging sites hold production's secrets, so without a guard they can do
four things that cannot be undone: write MFL (lineups, contracts, waivers) in
the real league, push notifications to real owners' devices with production's
VAPID keys, post to the real GroupMe, and file real GitHub issues from the
suggestion box.

All four are refused. `src/utils/deploy-environment.ts` holds the predicate and
each outbound path calls it immediately before its network call:

| Path | Choke point | On refusal |
|---|---|---|
| MFL write | `mflFetch` (`src/utils/mfl-fetch.ts`) | throws `OutboundBlockedError` |
| Web push | `sendPushToFranchise` (`src/utils/push-sender.ts`) | returns zeros — its contract is never to throw |
| GroupMe | `sendMessage` / `postAsBot` (`src/utils/groupme-client.ts`) | returns `false` |
| GitHub issue | `createGitHubIssue` (`src/utils/github-issues.ts`) | returns a 503 result the Board renders |

Four things about the shape, each of which was a decision:

- **The guard is at the choke point, not the route.** A dozen routes reach
  these services; a route-layer check is one forgotten route away from failing
  open. Five of the six MFL writer utils already funnel through `mflFetch`,
  which is what makes one guard cover them all.
- **It is the DEPLOYMENT that is checked, not the request host.** `VERCEL_ENV`
  answers "is this production?" per deployment with no plumbing, and it covers
  PR previews — which carry the same credentials and have no staging hostname,
  so a host check would miss them entirely. `isStagingHost` is the separate
  host question, used for the noindex header and the banner.
- **Unknown fails OPEN.** `VERCEL_ENV` is unset in GitHub Actions, where the
  cron scripts run against the real league and must keep working, and unset
  under `pnpm dev`. This guard protects against a deployed staging or preview
  site, not against a misconfigured script.
- **Refusal happens at the send, not at the door.** Validation, authorization
  and payload building all still run on staging — "does this request do the
  right thing?" is exactly what staging is for. Only the send is withheld.
- **A refusal must not read as an outage.** `OutboundBlockedError` is its own
  class so a caller can tell "we refused on purpose" from "the network failed",
  and for MFL writes `describeMflFailure` (`src/utils/mfl-fetch.ts`) is the one
  place that reads it. Every MFL write's `catch` goes through it, and the
  routes answer **503** for a blocked send versus **502** for a bad MFL answer.
  Skipping this is expensive in exactly the moment staging is meant to help:
  before it existed, a `Watch player` click on staging answered HTTP 502 "Could
  not update your watch list", which read as a bug in the roster/front-office
  work; a lineup submit answered "Internal server error"; and the contract
  writer retried the refusal three times with backoff. The scan in
  `tests/staging-outbound-guard.test.ts` fails on a POST-to-MFL file that does
  not call it.

`tests/staging-outbound-guard.test.ts` is the mechanical half: it fails when a
choke point loses its guard, and when any other file reaches one of the four
services directly. That is how this realistically breaks — nobody deletes the
guard from `postAsBot`, someone adds a second sender a year from now.

## Not indexed, and it says so

- **`X-Robots-Tag: noindex, nofollow`** is set in `src/middleware.ts` for every
  staging host and every preview deployment. A header rather than a `<meta>`
  tag because it has to cover API routes, OG image endpoints and redirects too;
  `public/robots.txt` cannot do it because one file ships with the deployment
  and would answer every host the same way.
- **A banner** (`src/components/shared/StagingBanner.astro`) names the
  environment on every page, in all three layouts. Owners do end up on these
  hosts, the site is pixel-identical to production and shows production's real
  data, and guessing wrong runs both directions — a bug reported against a
  week-old build, or a "why didn't my lineup save" when the write was refused
  on purpose. Its colors are hard-coded rather than tokenised so it looks the
  same in both themes; a warning that restyles itself into the page's palette
  stops being noticed.

## What the staging sites are NOT

- **Not isolated.** They share production's Upstash, so a click on test moves
  real Board unread badges, watch lists and rankings. Outbound writes (MFL,
  push, GroupMe, GitHub) are blocked — see above — but Redis is not, and that
  is deliberate: staging showing real data is the reason it exists.
- **Not a closed world.** The nav league switcher goes through `leagueOrigin`,
  which is `canonicalDomain` by design, so switching leagues from
  `staging.theleague.us` lands on production `www.afl-fantasy.com`.
- **Not production's code.** They show a PR that has not merged yet.
- **Not fresh data.** `VERCEL_ENV=preview` runs the slim prebuild — 19 of 21
  steps skipped, committed artifacts read instead. Set `PREBUILD_FULL=1` if a
  test needs live feeds.
- **Not the tool for date testing.** `?testDate=YYYY-MM-DD` already does that,
  on production, with none of the above.
