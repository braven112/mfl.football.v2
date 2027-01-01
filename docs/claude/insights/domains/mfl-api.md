# MFL API Insights

<!-- CURATED-HEAD -->
> **Read this head, then stop.** Everything below `/CURATED-HEAD` is a dated
> archive (~150 KB, 50 entries) — do NOT read it start-to-finish. Grep it for
> your topic: `grep -n "taxi" docs/claude/insights/domains/mfl-api.md`.
>
> Not repeated here because they live in the rules docs:
> `docs/claude/rules/lineups.md` (reading a submitted lineup),
> `docs/claude/rules/standings-brackets-draft-order.md` (standings order,
> bracket ids), `docs/claude/rules/live-scoring.md` (ESPN joins).

## Non-negotiables

- **Cookie on the request? Use `mflFetch()`** — `src/utils/mfl-fetch.ts` in the
  app, `scripts/lib/mfl-api.mjs` in a node script (that TS is not importable
  from one). Reads included. `api.myfantasyleague.com` 302s to `www##` and undici
  strips `Cookie` cross-origin, so a raw `fetch()` carrying one arrives
  ANONYMOUS — indistinguishable from a bad credential.
- **HTTP 200 is not success, and absence of `<error>` is not either.** MFL
  returns errors as 200 with an `{error:…}` body; an import with an unrecognized
  parameter answers `<status>OK</status>` having done nothing; and a REFUSED
  import answers 200 with an HTML login page or an EMPTY body, so
  `res.ok && !/error/i` waves it through. Require an affirmative
  `<status>OK</status>` (`readMflImportResult`, `src/utils/mfl-import-result.ts`)
  and never discard the body — a silent no-op is invisible without it. Then
  confirm the write by WATCHING THE VALUE CHANGE: `import?TYPE=franchises`
  answers OK and ignores `waiverSortOrder` entirely. Never overwrite a committed
  feed with a payload carrying `error` — the ADP and feed fetchers have guards
  for exactly this; don't remove them.
- **Never send `FRANCHISE_ID` on an owner-authenticated write.** It is
  commissioner-only and silently switches MFL to a stricter validation path.
- **Writes need the `www##` host, NOT `MFL_IS_COMMISH`** — `MFL_USER_ID` alone
  is accepted for salaries; nothing issues `MFL_IS_COMMISH`, so code awaiting
  one hangs. `probe-write-auth.mjs` (2026-09).
- **Normalize every filtered export.** A one-result query returns a bare object,
  not a one-element array. Use `asArray` (`src/utils/mfl-normalize.ts`) *inside
  shared utils*, not at call sites. Offseason feeds ship a truthy object with
  empty-string fields, so `|| []` does not protect you.
- **Empty ≠ absent.** Owner-gated exports (`tradeBait`, `schedule`) answer an
  unauthenticated request with a well-formed empty payload. Send credentials
  before concluding data is gone — and an export saying "no" is evidence about
  *the export*, not about MFL (13 AFL seasons were recovered from the rendered
  page after the export said they were gone).

## League-shape traps

- **AFL's league year rolls June 1** (`getAflLeagueYear()`), TheLeague's Feb 14.
  Season year is Labor Day for both. Read and write paths must share one clock.
- **AFL is a duplicate-player league** — the same player is legitimately on two
  rosters. Never infer ownership from "he's on someone else's roster."
- **Franchise ids collide across leagues; PLAYER ids are identical, which is
  worse.** Session `leagueId` selects config for storage/rendering; the **route
  path** selects it for writes from league-scoped pages (a dual-league owner's
  session lies about the page's league). A wrong-league "is he
  rostered?" is a well-formed WRONG answer, never a miss — nothing errors. An
  endpoint answering a question ABOUT A PAGE takes `?league=` from it and 401s a
  mismatch; the param is a CHECK. With no session it is the ONLY signal — check
  it, DROP on a miss; `getLeagueByPath` on `/api/…` returns the DEFAULT.
- **Pre-2016 years used different league ids.** `L=13522` on a pre-2016 year
  returns a real, valid-looking payload for *a different league*. Use
  `backfill-historical-feeds.mjs --force --year=YYYY`; plain runs no-op.
- **`draftResults.draftUnit` is an OBJECT or an ARRAY depending on the league,
  not on the result count.** A single-draft league gives one object named
  `LEAGUE`; a conference-drafting one (the AFL) gives an array of
  `CONFERENCE00`/`CONFERENCE01`. NOT the bare-object rule above — the singular
  case is a differently-SHAPED object, so `asArray` does not save you. Reading
  `.draftPick` off the raw value gave `undefined`, which every caller read as
  "no picks": an empty board, 200, no error, indistinguishable from a draft
  that hasn't started. Go through `selectDraftUnit` (`src/utils/draft-utils.ts`),
  which takes a unit name; an unknown unit returns null rather than unit 0.
- **`draftPick.comments` is a newline-separated LOG, not a sentence.** One
  `[…]` block holds several statements, some picks carry none, and the trade
  line can follow a closed block — so neither `\[…\]` nor a `^`-anchored line
  match works. `Pick traded to <TEAM>` names the RECIPIENT, so `from` is
  required, and the FIRST hop is the original owner. Go through
  `parseTradeFromComment` (`src/utils/draft-utils.ts`); a comment that fails to
  match reads as never-traded, not as an error.
- **`data/nfl/bye-weeks.json` speaks MFL's team codes, `PlayerIdentity.nflTeam`
  speaks ESPN's.** MFL says GBP/LVR/KCC/NEP; `getPlayerMap()` has already
  resolved players to GB/LV/KC/NE. Joining the two raw gave "no bye week" for
  eight teams, indistinguishable from a player who has none. Run BOTH sides
  through `normalizeTeamCode` (`src/utils/nfl-logo.ts`).
- **MFL ADP is a REDRAFT scale and means nothing against a keeper draft's pick
  numbers.** See `features/draft-broadcast.md`: the AFL keeps 7 per franchise,
  so its 1.01 is the 85th pick of a from-scratch board — a direct comparison
  called 90 of 108 picks a "reach".
- **Owner-facing MFL PAGES are not the API, and each draft type has its own.**
  The live draft room is `https://<www##>/<year>/ajax_ld?L=<id>`; other owner
  pages are numbered options, `.../<year>/options?L=<id>&O=<n>` (email draft
  `O=52`). Neither is on `api.myfantasyleague.com` — they are league-site pages
  needing the league's own host from the registry. The AFL runs BOTH in one
  league id (AL live, NL email), so one "the draft page" link is wrong for one
  conference. Use `buildMflLiveDraftUrl` / `buildMflOptionUrl`
  (`src/utils/mfl-url.ts`), and name every `O=` constant — `O=52` reads as
  nothing.
- **`espn_id` coverage differs BY SEASON in `players.json`.** Pitts, Pittman and
  Likely are absent from 2025 and present in 2026. Never conclude "no ESPN id"
  from one season, nor report a rehearsal year's gaps as a live feature's.

## Before you spend an hour

- `export?TYPE=bogus` prints every valid export type in its error message —
  faster than the docs, and authoritative. It lists ENDPOINTS, not fields —
  see the next bullet.
- **Never conclude "MFL does not expose X" from an anonymous call.** A
  commissioner cookie adds ~20 undocumented fields per franchise in
  `TYPE=league` — `lastVisit` among them, written off as nonexistent on
  anonymous evidence in Aug 2026. Probe WITH the cookie, and make the probe
  assert it authenticated: an anonymous response is missing the field too, so
  the two look identical. `scripts/probe-mfl-franchise-fields.ts` is the pattern.
- **Don't ship inferred parameter names to a write endpoint.** Transaction-log
  fields are past-tense (`activated`); import params are verbs (`ACTIVATE`).
  That guess burned five PRs.
- **MFL egress from web sandboxes: try it before assuming it's blocked.**
  `api.myfantasyleague.com` GETs work through the agent proxy; what you will not
  have is credentials (`MFL_USER_ID` is a GitHub secret), so anything
  owner-gated 302s to login. (2026-08-30)
- **APIKEY and the owner cookie are not additive.** MFL validates the key FIRST
  and refuses on it, so sending both to an owner-gated export fails where the
  cookie alone works: `TYPE=calendar` answered `API Key Validation Failed` for a
  key that worked on `tradeBait` in the same run. (2026-09-02)
- In tests, `resolveWeekLineup` and friends read committed feeds from
  `process.cwd()`. To assert an absence, use `NO_DISK_FEED_YEAR` (1999) — a real
  year asserts against bot-synced data and fails later, on `main`.
<!-- /CURATED-HEAD -->

---

## 2026-10-27 - There Is No Auction API: No Bid, No Nominate, Only Events To Read

Checked for the MFL Football app's auction room (package R, step 3) with a
cookie-authenticated, GET-only probe against TheLeague.

- **`api_info`'s Misc requests are only `live_draft`, `chat_save` and
  `login`.** Nothing nominates a player or places a bid. `import
  TYPE=auctionResults` exists but loads a finished OFFLINE auction; it is not a
  bid.
- **Owners bid on `options?L=<id>&O=43` ("Auction Bid")**; `O=44` is Auction
  Results. Out of season that page renders NO form, so its field names cannot
  be seen (or tested) until an auction is open. TheLeague's opens in March. Do
  not ship a guessed form post — see "Don't ship inferred parameter names to a
  write endpoint" in the head.
- **Reading works today.** `transactions&TRANS_TYPE=AUCTION_INIT,AUCTION_BID,AUCTION_WON`
  carries every nomination, bid and win, `transaction` = `"{playerId}|{amount}|"`,
  `timestamp` in Unix seconds, NEWEST FIRST. `auctionResults` lists closed lots
  (`winningBid`, `lastBidTime`). Who is up, the high bid, and "you were outbid"
  are DERIVED: replay oldest first, the high bid is the max amount (not the
  latest event), and a sale closes a lot only if it is not older than the lot's
  last event, because a player can be nominated again after a sale.
  `src/utils/live/mfl-live-auction.ts` does this; `tests/mfl-live-auction.test.ts`
  pins it.
- **A league can run a draft AND an auction in one year.** TheLeague's
  `loadRosters` is `email_draft_email_auction` and its `draft_kind` is `email`,
  so "is this an auction league?" is `auction_kind`, never `draft_kind`.

---

## 2026-10-27 - League Chat Is A Static File, Not An Export

**Context:** The MFL Football app (package N) needed to read and post a league's
own MFL chat, in any MFL league. The export list has no chat type, and this
sandbox could not reach MFL, so a temporary read-only GitHub Actions probe
(`scripts/probe-mfl-chat.mjs`, deleted after) read MFL's API reference and the
files themselves.

**Insight:** MFL's API reference, `chat_save` entry, verbatim: "Posts a message
to the league chat. Note that there's no API to get the chat messages. Those
are available via the XML file located at
http://HOST.myfantasyleague.com/fflnetdynamicYEAR/LEAGUE_ID_chat.xml … This
file might not exist if no chat messages have been written to your league, so
your client needs to handle a 404." Its params are `L`, `MESSAGE`
(URL-encoded) and optional `TO_FID` (visible to that franchise only).

What the live files showed (TheLeague and the AFL, 2025 and 2026):
- `<messages><message id franchise_id message posted/>…</messages>`, attributes
  in no fixed order, **newest first**. An empty league ships
  `<messages></messages>`, not a 404.
- **Public**: identical bytes with and without the owner cookie. XML only:
  `_chat.json` is a 404.
- `id` is a 16-character string, unique, and does NOT sort with time. It is
  the only stable key.
- `posted` is a display string in the league's zone, `Sat Aug 30 7:40:40 p.m.
  PT 2025`, which `Date.parse` rejects. `parseMflChatPosted` places it.
- MFL keeps a bounded tail (41 messages in the AFL's 2025 file), so a stored
  "last read" id can fall out of the file.
- No sampled message carried a recipient attribute, so it is unknown whether a
  `TO_FID` message appears in this public file at all. The parser keeps any
  `to…` attribute as `toFranchiseId` and readers hide it from everyone else.
- Sent as an EXPORT to a league host, `chat_save` answers "This API request
  must go to api.myfantasyleague.com".
- **`chat_save` is a MISC request, not an import type.** The first version
  sent `import?TYPE=chat_save` and every production send failed with
  `<error>Invalid Data Type (chat_save)</error>`. Misc requests use the form
  `https://api.myfantasyleague.com/<year>/chat_save?L=…&MESSAGE=…`, the same
  shape as `live_draft` and `login`; that path without a session answers
  `<error>Intruder Alert!</error>`, so the path exists and needs the owner
  cookie (probed 2026-10-27, with no cookie and no league id, so nothing was
  posted). `mflFetch` counts `/chat_save` as a write.

**Implication:** Never poll an export for chat; fetch the file, treat 404 as
empty and non-XML (a throttled HTML page) as unavailable. Key dedupe and
unread markers on `id`, scoped by league id AND franchise id.

**Related Files:** `src/utils/mfl-chat.ts`, `src/utils/mfl-chat-read-state.ts`,
`src/pages/api/mfl-live/chat.ts`, `tests/mfl-chat.test.ts`.

## 2026-09-04 - The Cookie Guard Only Sees Cookies It Can Read In The Call

**Context:** emptying the last two entries from `KNOWN_UNFIXED` in
`tests/mfl-cookie-redirect-guard.test.ts` — the contracts sites deferred out of
the waiver PR. The fix itself was mechanical. What was worth keeping is what
the guard could not see.

**The finding:** `bareFetchCalls()` extracts the literal source text of each
`fetch(...)` argument list and filters it with `/Cookie\s*:/`. That only matches
a cookie written **inline in the call**. A call site that builds its headers in
a variable first is invisible to it:

```ts
const headers: Record<string, string> = { 'Content-Type': 'application/json' };
if (this.config.mflUserId) headers['Cookie'] = `MFL_USER_ID=${...}`;
const response = await fetch(url, { headers, signal: ... });  // call text has no "Cookie"
```

That is `src/utils/mfl-matchup-api.ts#makeRequest`, and it is a live instance of
the bug the guard exists to prevent — `baseUrl` defaults to
`api.myfantasyleague.com`, and two other methods in that same file already route
through `mflFetch` with a comment explaining the redirect. The file-level
`source.includes('Cookie')` prescreen passes; the per-call filter is what drops
it.

**The lesson, which generalizes past this guard:** a green run of a
source-scanning test is evidence about *the shapes the scanner can parse*, not
about the codebase. This one has now caught the bug four times and been widened
twice (once to cover `scripts/`, once for the schefter scans), and each widening
immediately found real, in-production offenders rather than theoretical ones.
When a guard's baseline reaches empty, that is the moment to ask what shape it
cannot match — an empty baseline reads like "all clear" and is the most
misleading state it can be in.

Fixing the call site and widening the detection is tracked separately; it was
deliberately kept out of the PR that emptied the baseline, for the same reason
the contracts sites were kept out of the waiver PR.

---

## 2026-09-03 - An MFL Host Answers For A League It Does Not Host. With Its Own League.

**Context:** hardening `/api/live-scoring` so the gameday health check could
send `L` alone (a `host=<hostname>` param on the probe URL was being 403'd at
the edge as an SSRF signature). That meant the route had to resolve the MFL
host itself, and reading `resolveHost` turned up something worse than the thing
being fixed.

**The finding:** every league sits on a different `www##` MFL server, and
asking one server for a league id it does not host does **not** produce an
error. It answers with the league that server *does* host. So this branch —

```ts
// old: any host that isn't in the registry allowlist
return DEFAULT_HOST;
```

— meant that a request pairing the AFL's `L=19621` with an unrecognized or
absent `host` fetched `www49` (TheLeague's server) and got **TheLeague's**
live scoring back: HTTP 200, well-formed, non-empty, correct schema, wrong
league. Nothing downstream can catch that. `res.ok` is true, a JSON-shape check
passes, and the health check's own `evaluateJsonValue` — which exists precisely
to catch 200s carrying an `error` key — sees a perfectly healthy payload.

**This is the same failure mode as the head's pre-2016 league-id rule** (`L=13522`
on a pre-2016 year "returns a real, valid-looking payload for *a different
league*"). Worth generalizing: **`L` and the `www##` host are one composite key,
and MFL validates neither against the other.** A mismatch in either dimension —
wrong year, wrong host — is answered rather than rejected. Any code path that
lets those two come from different places (a query param and a default, a
session and a route) can serve one league's data on another league's page.

**The fix that generalizes:** treat `host` as a hint and `L` as the answer.
`resolveHost` now falls back to the registry entry for `L`, and to the default
league only when `L` names nothing known — so the two halves of the key can no
longer disagree. `tests/live-scoring-host-resolution.test.ts` asserts on the
hostname actually fetched, because the old branch reads entirely reasonable in
isolation: "unknown host → default host" is what you would write.

---

## 2026-09-02 - The Stripped-Cookie Bug Does Not Fail Loudly. It Degrades Into A Plausible Warning.

**Context:** widening `tests/mfl-cookie-redirect-guard.test.ts` past `src/`
found three more `Cookie`-on-a-bare-`fetch` call sites. Two of them were not
latent — they had been broken in production for months.

**The finding:** there is **no `MFL_HOST` repo variable** (`gh variable list`
confirms it), so `scripts/schefter-scan.mjs` and `scripts/schefter-rumor-scan.mjs`
both fell back to their `api.myfantasyleague.com` default. Verified live: that
host answers the exact `pendingTrades` URL they call with

```
302 → https://www44.myfantasyleague.com/2026/export?TYPE=pendingTrades&…
```

so undici stripped the cookie and every commissioner/franchise pending-trade
read arrived anonymous.

**Why nobody noticed, and this is the transferable part.** Both call sites had a
defensive branch for exactly this:

```js
if (text.trim().startsWith('<')) return { trades: null, error: 'Got HTML — auth likely failed' };
```

MFL answers an anonymous request with its login page, that branch caught it, and
the scan logged a warning and carried on. **A dead feature looked like a config
nag.** The guard against the failure mode was also the thing that hid it. When a
credential-dependent read has a "looks like auth failed" fallback, that fallback
needs to be loud — a `console.warn` in a cron log is indistinguishable from
nothing.

**Also fixed:** `scripts/mfl-calendar-event.mjs`, which was safe only because
`host` resolves to the league's own `www##`. `MFL_WRITE_HOST` overriding it to
`api.` would have made a commissioner write arrive anonymous — answered with
HTTP 200 and a login page, i.e. a mysterious no-op.

All three now go through `scripts/lib/mfl-api.mjs#mflFetch`, and the guard's
`KNOWN_UNFIXED` is back down to the two contract-writer entries.

**Rule:** an env var with a redirecting default is a cookie bug waiting for the
var to be unset. Prefer the league's own host from the registry, and route every
cookie-carrying call through `mflFetch` regardless — it costs nothing when there
is no redirect.

---

## 2026-09-02 - The Calendar Export Wants The Cookie ALONE — An APIKEY Alongside It Poisons The Request

**Supersedes the 2026-07-08 entry's aside** that our stored credentials could
not read the calendar. `secrets.MFL_USER_ID` reads it fine for both leagues;
what was wrong was how it was being sent.

**Context:** `calendar.json` had NEVER synced for either league since the feed
was added — no copy has ever been committed. It carries the `WAIVER_UNLOCK` /
`WAIVER_LOCK` / `WAIVER_BBID` / `WAIVER_REVERSE` events that are the only source
of truth for whether the waiver window is open or first-come-first-served, so
`resolveWaiverWindow` returned `unknown` permanently. Both Free Agents pages
read "waiver window unknown", and every claim was submitted as a queued
`waiverRequest` — including during an FCFS window, where that files a round
nobody processes. `tests/waiver-window.test.ts` had been reporting this the
whole time as a SKIP (`calendar.json not synced for: theleague, afl-fantasy`),
which is exactly why nobody noticed.

**Three findings, in the order they were hit:**

1. **`APIKEY` does not authenticate this export**, despite MFL's own error
   naming it as an option ("pass the proper MFL_USER_ID cookie or APIKEY
   parameter"). Consistent with the 2026-08-27 correction: an APIKEY only works
   for a key bound to an account owning a franchise in that league.
2. **A bare `fetch` with a `Cookie` header does not deliver it.** Node's undici
   strips `Cookie` on the `api.` → `www4x.` cross-origin 302, so the request
   arrives anonymous and MFL answers `API requires logged in user in league ID
   19621` — *indistinguishable from a stale cookie*, which is what made this
   look like an expired secret. `scripts/fetch-mfl-feeds.mjs` had declared
   `MFL_USER_ID` since forever and never used it; the first fix reached for raw
   headers because the head only named `src/utils/mfl-fetch.ts`, which is app TS
   a node script cannot import. The scripts-side equivalent is
   `scripts/lib/mfl-api.mjs#mflFetch`, and the head now names both.
3. **THE NEW ONE: the cookie and the APIKEY are not additive.** With both
   attached, MFL validates the KEY first and refuses on it before the cookie is
   ever considered. TheLeague answered `API Key Validation Failed` — for the
   same key that fetched `tradeBait` successfully in the same run — while the
   AFL gave the generic logged-in-user error. Removing `withAuth()` from the
   calendar URL and sending only the cookie fixed both leagues immediately.

**Evidence:** run 33657199368 (both leagues fail, cookie sent via raw headers +
APIKEY) → run 33658098268 (`Saved calendar -> data/theleague/mfl-feeds/2026/
calendar.json`, same for `data/afl-fantasy/`). `scripts/fetch-mfl-feeds.mjs`
now marks owner-gated feeds `cookie: true` and routes only those through
`mflFetch`; the cookie is deliberately NOT sent on `TYPE=league`, whose
commissioner-visible response carries owner emails, addresses and phone numbers
that this job would then COMMIT (see the 2026-08-30 `lastVisit` entry).

**A workflow_dispatch on a branch cannot commit its output.** `roster-sync.yml`
checks out at `fetch-depth: 1`, so `git pull --rebase origin main` has no shared
history with main and every file conflicts add/add. The fetch still runs and the
log still proves whether it worked — which is how the above was diagnosed — but
the data only lands from a run on `main`.

---

## 2026-09-01 - `h2hw` Is The TOTAL, Not A Third Component — Every Article Record Was Doubled

**Context:** Schefter fact sheets across five article types.

**Insight:** in `export?TYPE=leagueStandings`, `h2hw`/`h2hl` are the franchise's
TOTAL head-to-head record. `divw`/`divl` and `nondivw`/`nondivl` are that same
record SPLIT IN TWO, not additional games. So:

```
divw + nondivw === h2hw          # always
```

Five article types computed `wins = h2hw + divw + nondivw`, which double-counts
every game. The 2025 leader (`h2hwlt: "15-3-0"`, divw 5, nondivw 10) was handed
to the model as **30-6**, and the published articles repeated it. Use
`scripts/article-utils/franchise-record.mjs#franchiseRecord`.

**The tell was in the payload the whole time:** `h2hwlt` is MFL's own W-L-T
string. Anything deriving a record should be checked against it — a test now
does, for all 16 franchises.

**Related trap in the same fact sheets:** a doubleheader week (TheLeague plays
them in Weeks 1, 2, 3 and 12) has every franchise in TWO matchups. Any map keyed
by franchise id keeps only the second game — that is how the week's true high
score was being dropped before the superlatives were computed. See
`summarizeWeekFormat` / `resultsByFranchise` in the same module, and note that a
fact sheet must SAY the week is a doubleheader or the model reads a team that
both won and lost as a contradiction.

---

## 2026-09-01 - Waiver Order Is Written Through MFL's Own Form, Gated By A Nonce

**Context:** the follow-on to the 2026-08-31 finding that
`import?TYPE=franchises` ignores `waiverSortOrder`.

**Insight:** the write path is MFL's Custom Waiver Order page,
`csetup?L=<id>&C=WAIVORD` — a commissioner setup page, NOT one of the
`options?O=<number>` pages. Replaying its POST works. Contract, captured from a
real successful save and verified against the resulting live league:

```
form_name=WAIVORD
LEAGUE_ID=<id>
C=WAIVORD
input_expires=<nonce>
WAIVER_ORDER_CONFERENCE<CC>_COUNT=<n>
WAIVER_ORDER_CONFERENCE<CC>_SHOW_INDEX=1
WAIVER_ORDER_CONFERENCE<CC>_<rank 1..n>=<franchiseId>
SUBMIT=Save Custom Waiver Order
```

**`input_expires` is the part that bites.** It is a unix timestamp a few tens of
minutes ahead, and MFL drops a POST carrying an expired one **silently** — HTTP
200, no error, nothing changes. Two captures of the same page minutes apart
differ ONLY in this field: one was accepted, one (20 minutes past expiry) was
dropped. Harvest it with a GET immediately before each POST; never cache or
reuse it.

That expiry is also a safety net worth knowing about: a stale browser tab whose
widget still showed MFL's default order had its Save dropped, which is the only
reason it did not overwrite the league's real order.

**Ranks are 1..n WITHIN each conference**, not a flat 1..24 — MFL models a
two-conference league as two independent orders and the single `waiverSortOrder`
on the export is merely their serialization (American 1-12, National 13-24).
Anything comparing orders must compare within a conference.

**Generalizes:** commissioner settings live under `csetup?C=<CODE>`. When an
import type will not do the job, look there before concluding it is impossible —
and read the real form (`scripts/inspect-mfl-form.ts`) rather than inferring
field names.

**Related:**
- `scripts/set-afl-waiver-order.ts` — the writer
- `tests/afl-waiver-order.test.ts` — pins the body byte-for-byte against the capture
- `docs/claude/afl-rules.md` § Setting the waiver order

---

## 2026-08-31 - `import?TYPE=franchises` Reports OK And Ignores `waiverSortOrder`

**Context:** Setting the AFL's league-wide waiver order from the constitution's
base draft order, days before Week 1.

**Insight:** `waiverSortOrder` is a franchise attribute on
`export?TYPE=league`. It is NOT writable through `import?TYPE=franchises`. MFL
accepts a correctly-formed payload, answers `<status>OK</status>`, and changes
nothing.

**Do not repeat the inference that caused this.** "The field is on the export,
and the franchises import takes franchise data with `OVERLAY=1`, therefore the
field is writable" is wrong, and it was stated as a confident yes before any
write was attempted. It cost a live write against the real AFL league.

**Evidence** (throwaway league 36189, commissioner cookies, `www49`):

| DATA shape | MFL response | Effect |
|---|---|---|
| `<franchises><franchise id=".." waiverSortOrder=".."/>…</franchises>` | HTTP 200, `<status>OK</status>` | none |
| bare `<franchise/>` children, no root | HTTP 200, `<error>XML Parsing Error: Inappropriate ioctl for device</error>` | none |

The parse error on the bare form settles a second question: MFL documents DATA
as "the contents of the `<franchises>` element", which reads as the children
alone, but the **root element is required**. Wrapped is the correct shape — so
the OK-and-ignore above is a real ignore, not a malformed payload.

The same no-op reproduced on the live AFL league (19621, `www44`) with a
24-franchise payload: HTTP 200, every `waiverSortOrder` unchanged, and no field
damage (`OVERLAY=1` held).

**Scope:** none of the 79 documented import types covers waiver order.
`franchises` is documented as "names, graphics, contact information, and more",
and in MFL's own commissioner UI waiver order is a **separate page** from
franchise setup — which is the tell, in hindsight.

**Two traps this exposed in our own write code:**

1. `res.ok && !/error/i.test(body)` is not a success check. A login page, a
   permission notice and a league home page are all HTTP 200 and contain no
   "error". Require an affirmative signal; treat an HTML body as failure, since
   MFL answers imports with XML.
2. Never discard MFL's response body on the success path. A silent no-op is
   invisible without it, and `<status>OK</status>` vs an XML parse error is the
   entire diagnosis.

**Recommendation:** to set waiver order programmatically, replay the form POST
MFL's own commissioner waiver-order page makes (under
`options?L=<id>&O=<number>`; the option number requires an authenticated
capture — the menu is auth-gated and the page is not a bare CGI name, all of
`waiver_order`, `set_waiver_order`, `commish_waiver_order`, `waivers`,
`waiver_priority` 404). This is the pattern `src/pages/api/cut-player.ts`
already uses: it replays MFL's `add_drop` page because `import?TYPE=fcfsWaiver`
would not do the job.

**Related:**
- `scripts/probe-mfl-waiver-order-write.ts` — net-zero probe that produced this
  (swaps two slots on a throwaway league, tries both shapes, restores)
- `scripts/set-afl-waiver-order.ts` — computes the correct order; `--live` is
  blocked pending a working transport
- `docs/claude/afl-rules.md` § Setting the waiver order

---

## 2026-08-30 - MFL DOES Have a Last-Online Value: `lastVisit`, Commissioner-Only and Undocumented

**Corrects an earlier conclusion in this file.** The first pass said MFL had no
last-online number anywhere. That was wrong, and the way it was wrong is the
lesson: every check was run ANONYMOUSLY, and anonymously it is true.

**The field is `lastVisit`** — epoch SECONDS, on the franchise record of
`export?TYPE=league`, populated for every franchise. It appears ONLY when the
request carries a commissioner cookie. Proven by
`scripts/probe-mfl-franchise-fields.ts` (2026-08-30 run): TheLeague 16/16 and
AFL 24/24 populated.

**Why it hid for years.** All four of these are true and none of them found it:

- It is in NO documentation. The words "visit", "online" and "login" appear
  nowhere in MFL's API reference, and `TYPE=league`'s entry says only that a
  commissioner cookie returns "owner names, email addresses, **etc.**" —
  `lastVisit` is inside that "etc."
- None of the 59 export types is activity-shaped (`export?TYPE=bogus` lists
  them all). There is no `lastVisit` ENDPOINT, only a field.
- Anonymously the franchise record carries only `id name abbrev division
  waiverSortOrder icon logo bbidAvailableBalance salaryCapAmount stadium
  sound` — swept across 60 public leagues.
- Every `league.json` committed in this repo was fetched anonymously, so
  grepping our own data finds nothing.

**THE RULE THIS BUYS: never conclude "MFL does not expose X" from an anonymous
call.** A commissioner session adds ~20 fields to each franchise —
`address cell cell2 city country email fax future_draft_picks home_modules
lastVisit mail_event owner_name phone play_audio state time_zone
twitterUsername use_advanced_editor username zip` — plus `commish_username` on
the league object. Anonymous absence is not evidence of absence. Check with the
cookie before writing "MFL has no…" anywhere.

**And the control that makes such a probe trustworthy:** an anonymous response
has no `lastVisit` either, so "field not found" and "cookie did not
authenticate" look identical. The probe therefore asserts owner-private fields
ARE present and reports INCONCLUSIVE otherwise. Any future
"does MFL expose X?" probe needs the same check or its negative result is
worthless.

**Where it is a commissioner-only field, it is genuinely absent.** Best Ball #1
(an owner-only league for this account) adds just `mail_event` + `username` and
no `lastVisit` — so the sync treats "no lastVisit AND no committed file" as a
routine skip, and "no lastVisit BUT a committed file exists" as a credential
regression.

**How it is consumed.** `scripts/sync-owner-last-visit.ts` (cron:
`.github/workflows/sync-owner-last-visit.yml`, every 6h) writes
`data/<league>/owner-last-visit.json`. It must run in Actions, not at page
render: the commissioner cookie is a GitHub secret and does not exist in the
Vercel runtime. **PRIVACY** — the same response carries emails, phone numbers,
street addresses and real names, so the script whitelists `id` + `lastVisit`
and asserts nothing contact-shaped reaches disk;
`tests/owner-last-visit-data.test.ts` re-checks the committed files.

Transaction recency (`src/utils/mfl-activity.ts`) remains the FALLBACK for
where `lastVisit` is unavailable. It is a floor on the same quantity — an owner
must log in to transact — and two exclusions are load-bearing there:
`by_commish` rows (70 of TheLeague's 1,152 in 2025; the commish fixing a roster
is not evidence the owner was awake) and the league-wide system types
`LOCK_ALL_PLAYERS` / `AUTO_PROCESS_WAIVERS` / `BBID_AUTO_PROCESS_WAIVERS` /
`LOAD_ROSTERS`, which fire weekly for everyone.

---

## 2026-08-11 - MFL Display Names Drift Across Seasons — Join on Ids, and Measure Labels Separately from Structure

**Context:** Quantifying how badly archived standings were mis-grouped before
fixing `resolveConfigForYear`'s missing division resolution. The first number I
reported to the commissioner — "34 of 76 division-seasons show the wrong
winner" — was wrong by more than half. The real figure was 21.

**Insight:** Every MFL display name is per-season data that drifts, and joining
on one inflates any divergence measurement. Division names alone changed twice
in TheLeague (Pacific/Midwest/Central/Atlantic → Northwest/Southwest/Central/
East in 2011 → "Eastern" in 2012), franchise names change constantly, and even
the same division under the same commissioner gets re-spelled. **Franchise ids
are the only stable join key** — and even those are only stable *within* an MFL
league id, which pre-2016 changed every season.

The 13 phantom "wrong winners" were division-seasons where the code had the
right team and MFL had the right team, but my comparison looked up
`ledger["2019|East"]` against a ledger that said `"2019|Eastern"`, got
`undefined`, and scored it a mismatch. A silent lookup miss reads exactly like a
real defect.

**Two habits that would have caught it immediately:**

1. **Compare partition structure and labels as separate metrics.** "Are the same
   teams grouped together?" and "is the group called the same thing?" are
   different questions with different fixes — one is a data-integrity bug, the
   other is a display alias. Collapsing them produces a number that overstates
   the first. Canonical signature for the structural half: sort ids within each
   group, sort the groups, stringify.
2. **Make lookup misses loud.** In a throwaway analysis script, `map.get(key)`
   returning `undefined` should assert or print, never fall through to a
   comparison — otherwise the missing-key case and the wrong-value case are
   indistinguishable in the output.

**Evidence:** `src/utils/historical-divisions.ts` (per-season alignment +
`divisionAliases`); `tests/historical-divisions.test.ts` asserts 76/76
agreement between the page and `franchise-history.json`. Note what that test
does precisely, because it is the pattern worth copying: it *keys* on
`year|divisionName` — unavoidable, since a division has no stable id across
MFL league-years — but it **compares `sourceFranchiseId`**, and it asserts the
key resolved (`expect(expected).toBeTruthy()`) before comparing. Naming both
sides through the same alias map is what makes the key safe; the truthiness
assert is what makes a miss loud instead of silent.

**Recommendation:** Any "how many rows disagree" figure derived from MFL feeds
across eras should join on franchise id and report structure and labels
separately — and be re-derived before it goes in a commit message, a changelog,
or in front of the commissioner. A number that shrinks by 40% after review costs
more credibility than it saves time.

**Confidence: High** — both figures verified directly against the committed
feeds.

---

## 2026-08-11 - `leagueStandings` Rows ARE the Official Order — Never Re-Sort Them

**Context:** AFL historical division titles were being computed by sorting each
division locally (division-record pct as the primary key, with a raw
points-for tiebreak bolted on at one point). The league constitution makes
overall W-L-T% primary and division record only tiebreaker #2 behind
head-to-head. The homebrew sort miscredited 22 division titles across
2004-2025 and changed who the all-time trophy leader appeared to be.

**The finding:** MFL's `TYPE=leagueStandings` export returns rows in the
league's **OFFICIAL final standings order**, with that league's configured
tiebreaker chain already applied server-side. The first row of each division
group IS the division winner. No local ranking is needed, and any local
re-sort is a re-derivation of history that will eventually disagree with the
league's own record book.

Independent confirmation, two ways:
- The league's own MFL skin reads division winners straight off the rendered
  standings table by row position — `data/afl-fantasy/mfl-feeds/2020/option07.json`
  does `document.querySelector(".report tr:nth-child(3|9|15|21) img")`, i.e.
  row 1 of each six-team division block.
- Re-ranking every division with the constitution's own chain (overall % →
  h2h → div% → conf% → PWR → PF → all-play → VP → most PA) agrees with MFL's
  row order in **all 100+ division-seasons on disk**, zero divergences.

**Two traps that hide this:**

1. **`ALL=1` changes the column set, not just the volume.** Without it the
   export trims `vp`, `confpct`, and the `div*`/`nondiv*` splits. Any local
   verification chain silently degrades to whatever columns survived — which
   is how a wrong tiebreak looked plausible. `scripts/fetch-mfl-feeds.mjs` now
   fetches standings with `&ALL=1`; extra columns are harmless because
   `enrichTeamStanding` defaults anything missing.
2. **Era-dependent fields.** Pre-2020 feeds ship only overall `h2hw/h2hl/h2ht`
   and no `div*`/`nondiv*` split; `all_play_*` is absent before ~2017; 2003 has
   almost nothing. Note that MFL's `h2h*` fields in this export are the
   **overall** record, NOT a head-to-head stat — real head-to-head has to be
   derived from `weekly-results-raw.json` (`buildHeadToHeadFromRaw`).

**Evidence:** `scripts/compute-afl-awards.mjs#divisionWinners` (now takes
`group[0]` in feed order, `source: "standings:mfl-order"`);
`src/utils/standings.ts` `preserveFeedOrder` option;
`tests/afl-division-titles.test.ts` pins winner === first feed row for every
division-season and runs the constitution cross-check.

**Recommendation:** When MFL is the league's source of truth, render its row
order. Reserve local tiebreaker code for *projections* (draft order for an
unfinished season) and for *verifying* MFL — log divergences, don't override.

---

## 2026-08-11 - A Missing `h2hwlt` Reads as 0-0-0, Not as an Error — Always Fall Back to the Split Fields

**Context:** Applying the "MFL order is truth" ruling to TheLeague surfaced a
second, unrelated bug: the entire 2022 season was missing from
`franchise-history.json`. No division titles, and every franchise carrying a
0-0-0 record for the year despite ~2000 points scored.

**Insight:** The column-set variance documented in the `ALL=1` entry below has a
nastier consumer-side edge than "some columns are absent." MFL's standings rows
carry the overall record **two ways** — the combined `h2hwlt` string
("14-4-0") and the split `h2hw`/`h2hl`/`h2ht` fields — and which ones ship
varies by league-year. TheLeague's 2022 export has the split fields but **no
`h2hwlt` at all**. Code that reads only the combined field doesn't throw and
doesn't warn: `String(undefined || '').split('-')` yields `0-0-0`, a perfectly
valid-looking record. So the season silently becomes "played, but nobody won
anything," which then trips every downstream `hasGamesPlayed`-style guard.

The failure is invisible in aggregate — career totals just come up short by one
season, and a division simply has no champion that year. It survived long enough
that a comment in `compute-franchise-history.mjs` had already *rationalized* the
symptom ("Pigskins 2022 had no W/L recorded but 2k points scored") as a
historical anomaly rather than a parse bug.

**Evidence:** `scripts/compute-franchise-history.mjs#parseOverallRecord` (falls
back to the split fields when the combined string is absent or empty);
`src/utils/standings.ts#normalizeWLT` already had the same fallback for pre-2004
feeds — the two were written years apart and only one of them knew. Column
availability per year for TheLeague 2007-2026 is pinned in
`tests/theleague-division-titles.test.ts` ("the 2022 feed gap").

**Recommendation:** Never read `h2hwlt`/`divwlt` alone. Parse the combined
string, and if it comes back all zeros, fall back to the split fields before
believing it. More generally: treat "a record parsed to 0-0-0" as *suspicious*
rather than *empty* whenever the row has non-zero `pf` — that pairing is
impossible in real data and is the cheapest available tripwire for this class of
bug. A `pf > 0 && wins+losses+ties === 0` assertion in any new standings
consumer would have caught this on day one.

**Addendum 2026-08-16 — this insight existed and the bug still recurred, in a
per-field form the recommendation above does not obviously cover.** A new
consumer (`compute-record-book.mjs`) tried to honour the fallback field by
field:

```js
const [w, l, t] = String(f?.h2hwlt ?? '').split('-').map(Number);
const wins = Number.isFinite(w) ? w || 0 : Number(f?.h2hw) || 0;   // WRONG
```

With `h2hwlt` absent that yields `[0]`, and `Number.isFinite(0)` is **true**, so
`wins` locks to 0 while `losses`/`ties` (parsed as `NaN`) fall through
correctly. The result is a half-real record — the AFL's 2019 and 2021 rendered
as "0-2" and "0-4" beside 2,500-point seasons. Decide validity for the TRIPLE,
never per field: require `w || l || t` before trusting the combined parse, the
way `officialRecord` in `src/utils/record-book.mjs` and the recovery script's
guard both now do. Seasons known to ship without the combined field: TheLeague
2022, AFL 2019 and 2021.

**Confidence: High** — the fix restored 144 games of career record across 15
franchises and four division titles, verified against the raw feed.

---

## 2026-07-15 - tradeBait Export Is Owner-Gated for Private Leagues — Empty ≠ Error

**Context:** The AFL trade builder's live trade-block fetch parsed 0 franchises
from MFL's 2026 tradeBait export minutes after a successful tradeBait import
(200, no `<error>`) — and AFL's synced `tradeBait.json` had been `[]` forever
while owners actually had players flagged.

**Insight:** MFL's `TYPE=tradeBait` export requires owner auth for **private
leagues** — but an unauthenticated request doesn't fail. It returns HTTP 200
with `{"tradeBaits":{},"encoding":"utf-8","version":"1.0"}`, indistinguishable
from "nobody has flagged anyone" unless you know to suspect it. TheLeague
(13522) is public, so its unauthenticated tradeBait fetches genuinely work;
AFL (19621) is private, so every unauthenticated fetch silently came back
empty. Per-league privacy settings mean **"this export works without auth"
proven on one league proves nothing about the other.**

**Pattern:**
- Server-side (Vercel) has **no server-level MFL creds** — `MFL_USER_ID` /
  `MFL_APIKEY` are not in the project env (runtime log showed `auth: none`).
  For league-visible data, authenticate reads with the **viewer's own MFL
  cookie** (`authUser.id`, same cookie `/api/trade-bait` writes with) — every
  AFL page viewer behind the owner gate has one. Caching a member-fetched
  result globally is fine for league-visible data.
- Never cache an unauthenticated fetch of an owner-gated export: the "empty
  success" would overwrite real data. `mfl-trade-bait-cache.ts` refuses to
  fetch with no auth source and logs a raw-payload snippet whenever a fetch
  parses zero franchises, so "genuinely empty" vs "auth ignored" is
  distinguishable in Vercel logs after the fact.
- GitHub Actions feed syncs: the roster-sync workflow exports `MFL_API_KEY`
  but `fetch-mfl-feeds.mjs` read `MFL_APIKEY` — the key never applied. The
  script now accepts both; check both spellings when wiring a new script.
- Cookie-authenticated GETs must go through `mflFetch()` (the api→www##
  redirect strips Cookie in plain fetch); `APIKEY=` as a URL param survives
  redirects on its own.

**Evidence:** `src/utils/mfl-trade-bait-cache.ts`, `scripts/fetch-mfl-feeds.mjs`,
`scripts/fetch-trade-bait.mjs`, Vercel runtime logs on
`claude/trade-builder-player-display-9tpggb` (2026-07-15).

---

## 2026-07-14 - AFL Is a Duplicate-Player League — "On Another Roster" Means Nothing

**Context:** An AFL owner's keeper finalize appeared to fail 10/10 with "You can only cut players from your own roster" — but the cuts had already landed on MFL. The retry was validating against rosters where the *other conference's copy* of each player still existed.

**Insight:** The AFL MFL league (19621) runs **24 franchises as two duplicate-player conferences** — the same NFL player is legitimately rostered by two franchises at once (e.g. franchise 0002 and 0018 both hold Trevor Lawrence). Any logic that infers ownership or state from "this player appears on some other franchise's roster" is invalid for AFL. TheLeague (13522) is a normal unique-player league, so code written against it tends to bake in the uniqueness assumption.

**Pattern:**
- The registry flag is `leagues-data.mjs → afl-fantasy.duplicatePlayers: true`. Gate any cross-roster inference on it (see the cut-player preflight).
- A **player-keyed** roster map (`playerId → franchiseId`, as in `getCachedRosters`) silently collapses duplicate-player leagues — one franchise's copy overwrites the other. Use the **franchise-shaped** cache (`getCachedRosterFranchises`) for AFL.
- Roster freshness architecture: the git-committed `mfl-feeds/*/rosters.json` snapshot lands roughly **hourly** (GitHub throttles the `*/5` cron heavily), so pages that render only from the feed show stale rosters for up to an hour+ after a write. The Redis cache (`src/utils/mfl-roster-cache.ts`, blocking re-fetch when older than 2 min) is the live path; write endpoints should call `bustRosterCaches()` (cheap delete-only, also stamps a bust epoch that stops in-flight pre-write fetches from re-caching stale data) after MFL writes so the next page load re-fetches.
- MFL can return HTTP 200 with a degraded body (maintenance page, throttle, `{"error": ...}`) that parses to an empty roster set. Any endpoint that branches on "player not on roster" MUST first check the user's franchise key exists in the parsed rosters — otherwise a degraded read looks like "everything already dropped".
- Write endpoints that verify success by re-reading rosters should scope the check to the **user's own franchise only** — never "anywhere in the league".

---

## 2026-06-27 - AFL Rolls Over June 1, NOT Feb 14 — Use getAflLeagueYear()

**Context:** AFL Set Lineup (and keepers/calendar/login) were pointing at the wrong MFL league year.

**Insight:** The Feb 14 league-year rollover documented throughout this file is **TheLeague-specific**. AFL creates its new MFL season much later — roughly late spring — so AFL flips to the new league year on **June 1**, not Feb 14. Using the shared `getCurrentLeagueYear()` (Feb 14) on AFL roster-management pages makes them point at a league year that doesn't exist on MFL yet for ~3.5 months (Feb 14 → June 1), causing empty rosters and "your franchise could not be determined" login errors.

**Pattern:**
- AFL roster-management pages/endpoints (lineup, keepers, calendar, login) must use **`getAflLeagueYear()`** (src/utils/league-year.ts), never `getCurrentLeagueYear()`.
- The rollover date is a per-league constant in the registry: `leagues-data.mjs → afl-fantasy.leagueYearRollover = { month: 6, day: 1 }`. Don't hardcode the date elsewhere.
- The date is only the **earliest** switch (every league, since Jan 2027): the year is held at the old one until Roster Sync has seen MFL open the new league (`src/config/mfl-open-years.mjs`).
- **Season** year (standings/playoffs/draft order) is still `getCurrentSeasonYear()` (Labor Day) for *both* leagues — AFL plays the NFL season, so season results roll over the same. Only the *league* year differs.

**Decision rule:** "Does this AFL page manage the roster (lineup/keepers/contracts/calendar/login)?" → `getAflLeagueYear()`. "Does it show game results (standings/playoffs)?" → `getCurrentSeasonYear()`.

---

## 2026-01-18 - MFL Login Redirects Do Not Include User Identity

**Context:** Researching team verification flow for nav redesign

**Insight:** MFL's web login redirect mechanism (`/login?L={leagueId}&URL={returnUrl}`) does NOT pass any user identity back to the return URL. After login:
- User is redirected to the specified URL
- MFL sets `MFL_USER_ID` cookie in user's browser
- But external sites cannot read that cookie (different domain)
- No franchise_id, user_id, or session token is appended to the return URL

**Evidence:**
- Researched via mfl-api-expert agent
- Confirmed by existing pattern in `src/utils/mfl-login.ts:162-207`
- MFL login URL format: `https://www{XX}.myfantasyleague.com/{YEAR}/login?L={LEAGUE_ID}&URL={ENCODED_RETURN_URL}`

**Recommendation:** Two approaches for team identification:
1. **Credential-based:** Host login form, POST to MFL API, call `myleagues` API to get franchise_id
2. **Custom MFL page:** Embed script on MFL custom page that detects logged-in user's franchise_id and adds `?myteam={id}` to links back to our site

---

## 2026-01-18 - The `myleagues` API Returns Franchise ID

**Context:** Need to identify which team a user owns after authentication

**Insight:** The `myleagues` API endpoint returns all leagues a user belongs to, including their franchise_id in each league.

**Evidence:**
```
Endpoint: https://api.myfantasyleague.com/{YEAR}/myleagues
Auth: USERNAME + PASSWORD parameters (or MFL_USER_ID cookie)

Response:
{
  "myleagues": {
    "league": [
      {
        "id": "13522",
        "name": "TheLeague",
        "franchise_id": "0003",
        "franchise_name": "Team Name"
      }
    ]
  }
}
```

**Recommendation:** Use this API after credential validation to map user to franchise_id. See implementation in `src/utils/mfl-login.ts`.

---

## 2026-01-18 - MFL Custom Pages Can Run JavaScript

**Context:** TheLeague uses custom MFL pages with scripts

**Insight:** MFL allows custom pages (via MODULE parameter) that can contain JavaScript. These scripts can access MFL's DOM and detect the logged-in user's franchise.

**Evidence:**
- Custom page URL: `https://www49.myfantasyleague.com/2025/home/13522?MODULE=MESSAGE20`
- Existing scripts add `?myteam={franchiseId}` to links pointing back to mfl.football

**Recommendation:** This is a viable approach for team verification without requiring users to enter credentials on our site.

---

## 2026-02-12 - No Dedicated Franchise History API Exists

**Context:** Researching how to display historical team names when viewing past seasons

**Insight:** MFL has NO dedicated API endpoint for franchise history, name changes, or ownership transfers. There is no single endpoint that tracks franchise identity changes over time.

**What DOES work:** The `league` export endpoint is year-specific. Querying it for different years returns the franchise names **as they were in that year**. This is the only way to retrieve historical team names.

**How to get historical franchise names:**
1. The `league` endpoint's `history.league` array provides URLs to all historical league years
2. Each historical year may have a **different league ID** (pre-2016 years used different IDs)
3. Query `TYPE=league&L={LEAGUE_ID}&JSON=1` for each historical year to get that year's franchise names
4. Franchise IDs (0001-0016) remain stable across years even when league IDs change

**Key findings from TheLeague (13522):**

| Franchise ID | 2007 (L=76273) | 2015 (L=28077) | 2020 (L=13522) | 2024 (L=13522) | 2025 (L=13522) |
|---|---|---|---|---|---|
| 0004 | Las Vegas Elite | Las Vegas Elite | Heavy Chevy | Heavy Chevy | Dead Cap Walking |
| 0002 | Sabertooths | Da Dangsters | Da Dangsters | Da Dangsters | Da Dangsters |
| 0005 | The Executioners | The Executioners | The Mariachi Ninjas | The Mariachi Ninjas | The Mariachi Ninjas |
| 0010 | Witch City Warlocks | Midwestside Connection | Computer Jocks | Computer Jocks | Computer Jocks |
| 0016 | Silver Bullets | Running Down The Dream | Running Down The Dream | Running Down The Dream | Running Down The Dream |

**Historical league ID mapping (from `history.league` array):**
- 2007: 76273 (www42), 2008: 28463 (www43), 2009: 42989 (www47), 2010: 34479 (www48)
- 2011: 33798 (www49), 2012: 48815 (www45), 2013: 34526 (www46), 2014: 35233 (www47)
- 2015: 28077 (www49), 2016-2025: 13522 (www49)

**Project advantage:** The project already caches `league.json` for every year from 2011-2025 in `data/theleague/mfl-feeds/{YEAR}/league.json`. Each cached file contains the franchise names as they were that year. No additional API calls are needed for cached years.

**Recommendation for displaying historical team names:**
1. When viewing a past season, load `league.json` from that year's cached data
2. Extract franchise names from `franchises.franchise` array
3. Use the year-specific name in the UI (e.g., show "Heavy Chevy" for 2024 data, "Dead Cap Walking" for 2025+)
4. The `theleague.config.json` file may need year-aware name overrides, OR the code should dynamically load names from the year-specific league.json

**Caveats:**
- Franchise names can change mid-season on MFL (owner just edits it), so the cached data reflects the name at time of last sync
- Pre-2016 years have different league IDs; the `history.league` array in the current year's league data maps years to their correct league IDs and hosts
- The `api.myfantasyleague.com` base URL works for 2016+ (league ID 13522) but earlier years need their specific host and league ID

---

## 2026-02-13 - MFL Rosters API Inconsistency During Pre-Rollover Window

**Context:** Investigating why dropped players still appear on franchise 0001's roster in the 2025 API

**Insight:** During the pre-rollover window (after the season ends but before the Feb 14 league year rollover), the MFL `rosters` endpoint can return STALE data for recent drops, even though the `transactions` and `freeAgents` endpoints correctly reflect the changes.

**Evidence:**
- Saquon Barkley (13604) and Justin Jefferson (14836) were dropped by franchise 0001 on 2026-02-13 05:21-05:22 UTC
- The `transactions` API correctly shows these as `FREE_AGENT` transactions with format `|{player_id},` (pipe prefix = drop-only, no add)
- The `freeAgents` API correctly lists both players as free agents with `status: "locked"`
- The `rosters` API (even when queried 18+ hours after the drops) STILL returns these players on franchise 0001's roster
- Older drops from January 2026 and earlier ARE correctly removed from the rosters endpoint
- This appears to be an MFL API caching/propagation delay specific to the pre-rollover period

**Transaction format notes:**
- `|{player_id},` = drop only (no add)
- `{add_id}|{drop_id},` = add/drop swap
- `{add_id}|,` = add only (no drop)

**Key finding:** The `rosters` endpoint should NOT be treated as the sole source of truth for current roster state during the offseason window. Cross-reference with `transactions` and `freeAgents` for accurate data.

**Verification URLs:**
```
# Rosters (may be stale):
https://api.myfantasyleague.com/2025/export?TYPE=rosters&L=13522&FRANCHISE=0001&JSON=1

# Transactions (accurate):
https://api.myfantasyleague.com/2025/export?TYPE=transactions&L=13522&TRANS_TYPE=FREE_AGENT&FRANCHISE=0001&JSON=1

# Free agents (accurate):
https://api.myfantasyleague.com/2025/export?TYPE=freeAgents&L=13522&JSON=1
```

**Impact on sync:** The `fetch-mfl-feeds.mjs` script fetches `rosters` once daily and caches it. During the pre-rollover window, this cached data will include dropped players that MFL hasn't yet removed from the rosters endpoint.

**Recommendation:** For accurate roster display during the offseason:
1. After fetching rosters, also fetch recent transactions (`TRANS_TYPE=FREE_AGENT`)
2. Filter out any players that appear in drop-only transactions (`|{id},` format)
3. OR wait until after Feb 14 rollover when the new 2026 league is created and rosters are clean

**Additional finding:** The 2026 league (ID 13522) does NOT exist yet as of Feb 13, 2026. Querying `TYPE=league&L=13522&JSON=1` for year 2026 returns `"Invalid league ID 13522"`. This confirms the Feb 14 rollover hasn't happened yet.

**Follow-up confirmation (2026-02-14 04:54 UTC):** Re-verified this issue 31+ hours after the drops occurred. The `rosters` API (both live and cached) STILL returns Barkley and Jefferson on franchise 0001. The `transactions` API correctly shows the drops at timestamps 2026-02-12T21:21-21:22 UTC (formatted as `|13604,` and `|14836,`). The `freeAgents` API correctly lists both as free agents with `status: "locked"`. The cached `transactions.json` (fetched 2026-02-13T23:15 UTC) also contains these drop records. This confirms the staleness persists until the Feb 14 league rollover, not just for hours but potentially for days.

**Note on transactions API redirect:** The `transactions` endpoint with `FRANCHISE` filter parameter requires following HTTP 302 redirects. The `api.myfantasyleague.com` host redirects to `www49.myfantasyleague.com` for league 13522. Use `-L` flag with curl or ensure your HTTP client follows redirects.

---

## 2026-02-13 - Free Agent Status "locked" During Offseason

**Context:** Checking freeAgents endpoint during pre-rollover window

**Insight:** Players dropped during the offseason appear in the `freeAgents` endpoint with `status: "locked"`. This likely indicates they cannot be picked up until the new league year begins or waivers open.

> **Superseded 2026-09-24** — the lock is not offseason-only and does not lift "when waivers open". It is MFL's recently-dropped lock, in season too; see the 2026-09-24 entry on the recently-dropped lock, below.

**Evidence:**
```json
{
  "contractInfo": "",
  "contractYear": "1",
  "id": "13604",
  "salary": "425000.00",
  "status": "locked"
}
```

**Recommendation:** The `status: "locked"` field on free agents indicates roster moves are frozen. Display these players differently in the UI (e.g., grayed out or with a lock icon).

---

## 2026-02-24 - pointsAllowed API: Defense vs Position (DVP) Data

**Context:** Researching whether MFL has a defense-vs-position endpoint for matchup analysis

**Insight:** MFL does have a `pointsAllowed` export endpoint that returns fantasy points allowed by each NFL team broken out by position (QB, RB, WR, TE, PK, Def). This is the DVP data.

**Key findings:**
1. **Full-season totals only** — the `W` parameter is accepted but completely ignored. All requests return identical full-season cumulative data.
2. **League-specific** — requires `L` (league ID) because it calculates using your league's scoring rules (PPR, passing TD values, etc.)
3. **No authentication required** — this is a public endpoint
4. **MFL non-standard team codes** — returns codes like KCC, JAC, NEP, NOS, GBP, TBB, SFO, LVR instead of standard NFL codes. Use `normalizeTeamCode()`.
5. **Empty position quirk** — some teams have a position entry with `"name": ""` and `"points": "0"`. Filter these out.
6. **No per-week breakdown** — to compute weekly DVP, you must use `playerScores` per week cross-referenced with `nflSchedule` to determine opponents.
7. **Point values are strings** — always `parseFloat()` before math.

**Evidence:**
```
GET https://api.myfantasyleague.com/2025/export?TYPE=pointsAllowed&L=13522&JSON=1
# Redirects to www49, returns 32 NFL teams with 6 positions each
# W=1, W=5, W=10, W=YTD all return IDENTICAL numbers
```

**Recommendation:** For a DVP feature:
- Use `pointsAllowed` for season-long totals (easy, one API call)
- Divide by games played (17) for per-game averages
- For weekly matchup context, combine with `nflSchedule` to show "this week's opponent allows X pts to WR"
- For granular weekly DVP trends, you'd need to build it yourself from `playerScores` + `nflSchedule`

---

## 2026-02-26 - MFL Login Authentication: Critical Implementation Details

**Context:** Implementing user login flow (POST credentials → get cookie → resolve franchise_id)

**Insight:** Three critical findings for MFL authentication from server-side code:

1. **Login endpoint does NOT support `JSON=1`** — it returns an empty body with null content-type. You MUST use `XML=1`. The response is XML: `<status MFL_USER_ID="base64cookie"/>` for success, `<error>Invalid Password</error>` for failure.

2. **The standalone `/myleagues` endpoint returns HTML from server-side `fetch()`** — regardless of auth method (Cookie header, USERNAME/PASSWORD params, JSON=1, XML=1). It always returns the full HTML page. Do NOT use this endpoint from Node.js/serverless functions.

3. **Use `export?TYPE=myleagues&JSON=1` instead** — this follows the standard MFL export pattern, returns proper JSON, and accepts the `MFL_USER_ID` cookie via the `Cookie` header. Returns `{"leagues":{}}` when unauthenticated, and `{"leagues":{"league":[...]}}` with `franchise_id` when authenticated.

**Working auth flow:**
```
Step 1: POST /login with XML=1 → parse XML for MFL_USER_ID cookie
        (fall back to GET if POST returns empty — redirect converts POST→GET)
Step 2: GET /export?TYPE=myleagues&JSON=1 with Cookie: MFL_USER_ID=<cookie>
        → extract franchise_id from leagues array
```

**Additional notes:**
- MFL's `api.myfantasyleague.com` host does NOT redirect for `/login` or `/export` — it serves directly
- The `Cookie` header works with the export endpoint from Vercel serverless functions
- `URLSearchParams` encodes spaces as `+` (form-style); `encodeURIComponent` uses `%20` — MFL may prefer `+`
- MFL returns a single object (not array) when user has only one league — always normalize

**Key files:** `src/utils/mfl-login.ts`, `src/pages/api/auth/login.ts`

---

## 2026-02-27 - myDraftList Has Both Read AND Write API Endpoints

> **⚠️ CORRECTED — see 2026-08-27 entry below.** The export auth line below
> ("MFL_USER_ID cookie or APIKEY") is only half right: APIKEY only ever works
> for a key bound to an account that actually owns a franchise in this
> league, and it **never** works for the import direction at all — MFL's own
> docs say so explicitly, confirmed live. Also the POST-to-`api.` host
> **does** 302-redirect for `/import` (this entry's "no redirect" assumption,
> inherited from the general write-endpoint notes, does not hold specifically
> for POST `/import`) — see the 2026-08-27 entry for the live evidence and
> the URL-length risk that redirect creates for a large `PLAYERS` list.

**Context:** Researching whether MFL supports programmatic draft board management for custom rankings feature

**Insight:** MFL has a fully functional **import (write) endpoint** for `myDraftList` in addition to the export (read) endpoint. This enables programmatic draft board management.

**Export (Read):**
```
GET https://api.myfantasyleague.com/{YEAR}/export?TYPE=myDraftList&L={LEAGUE_ID}&JSON=1
Auth: Owner (MFL_USER_ID cookie or APIKEY — see 2026-08-27 entry for the
      franchise-binding caveat on APIKEY)
Returns: Authenticated franchise's ordered draft board
```

**Import (Write):**
```
POST https://api.myfantasyleague.com/{YEAR}/import?TYPE=myDraftList&L={LEAGUE_ID}
Auth: Owner (MFL_USER_ID cookie)
Params: PLAYERS=id1,id2,id3,... (comma-separated player IDs, required)
Behavior: COMPLETELY OVERWRITES the previous draft list — no partial updates
```

**Key details:**
- The `PLAYERS` parameter order defines draft board ranking order
- POST is strongly recommended — large draft boards (200+ players) can exceed GET URL length limits
- Franchise is determined by auth cookie — no `FRANCHISE_ID` parameter
- No granular operations (move/insert/remove single player) — must send complete list each time
- The import endpoint description explicitly says "completely overwrite"

**Workflow for custom rankings feature:**
1. Export current `myDraftList` to get user's existing draft board
2. Display in UI for reordering (drag-and-drop, tier assignment, etc.)
3. On save, import the modified list back via `PLAYERS=id1,id2,id3,...`
4. Handle the destructive nature carefully — consider confirmation before overwriting

**Related endpoints:**
- `draftResults` (import) — commissioner-only, loads offline draft results (destructive: deletes all existing results)
- `live_draft` (misc) — real-time draft commands: DRAFT, PAUSE, RESUME, SKIP, UNDO

**Recommendation:** This opens the door for a "Custom Rankings" or "Draft Board Builder" feature that syncs back to MFL. The complete-overwrite behavior means we should always export first, merge changes, then import — never blindly import without knowing the current state.

---

## 2026-02-24 - MFL "Coach" Tab / Who Should I Start

**Context:** Investigating what backs the MFL "Coach" feature on their website

**Insight:** MFL has a `whoShouldIStart` API endpoint, but it requires authentication (returns auth error without MFL_USER_ID cookie or APIKEY). The MFL website's lineup advice features likely combine `pointsAllowed`, `projectedScores`, `schedule`, and `injuries` data to generate recommendations. There is no dedicated "coach" export endpoint — the Coach tab on MFL's website appears to be a UI feature that aggregates multiple API data sources.

---

## 2026-02-27 - myWatchList: The Best MFL Endpoint for Full-Player Custom Rankings

> **⚠️ draftPlayerPool question still open — see 2026-08-27 entry below.**
> The "Critical unknown" and "Possibly restricted to draftPlayerPool" lines
> in the `myDraftList` section below are still exactly that: MFL's own docs
> say nothing about it either way (confirmed by re-reading the live
> `api_info?STATE=details` page), and answering it needs a real owner
> `MFL_USER_ID` cookie doing a real (destructive, single-player,
> easily-reversed) write — no credential available in a research session can
> settle it. The 2026-08-27 entry gives the exact test to run and everything
> that WAS confirmed live in its place (auth model, response shape, and a
> read-only way to pre-filter the pool without ever needing this answer).

**Context:** Investigating all MFL endpoints that could store user-personalized player rankings beyond the rookie-only draft pool

**Insight:** MFL has TWO personalized player list endpoints — `myDraftList` and `myWatchList` — plus a read-only `playerRanks` endpoint. For a full-player custom rankings feature, **myWatchList is the strongest candidate** because it supports incremental ADD/REMOVE operations and has no documented player restrictions.

**Complete inventory of MFL personal player list endpoints:**

1. **`myWatchList`** (export + import)
   - Export: `GET /export?TYPE=myWatchList&L={ID}&JSON=1` (owner auth)
   - Import: `POST /import?TYPE=myWatchList&L={ID}` with `ADD=id1,id2` and/or `REMOVE=id3,id4` (owner auth)
   - **Non-destructive** — ADD and REMOVE are incremental, no overwrite
   - **No documented player restrictions** — not tied to draftPlayerPool
   - **Unordered** — appears to be a set, not an ordered list
   - MFL web UI: `options?L={ID}&O=178`
   - Purpose: Year-round player tracking (watch free agents, trade targets, etc.)

2. **`myDraftList`** (export + import)
   - Export: `GET /export?TYPE=myDraftList&L={ID}&JSON=1` (owner auth)
   - Import: `POST /import?TYPE=myDraftList&L={ID}` with `PLAYERS=id1,id2,id3` (owner auth)
   - **Destructive overwrite** — completely replaces previous list
   - **Ordered** — player ID order defines ranking
   - **Possibly restricted to draftPlayerPool** — TheLeague has draftPlayerPool="Rookie", which MAY limit this to rookie players only. Needs auth testing to confirm.
   - Purpose: Pre-draft board builder, shown in MFL's Live Draft Room

3. **`playerRanks`** (export only, read-only)
   - Export: `GET /export?TYPE=playerRanks&JSON=1` (public, no auth)
   - Optional: `POS` (position filter), `SOURCE` (default: "sharks")
   - Returns ALL players ranked by FantasySharks experts
   - **Not personalizable** — static external rankings
   - Fields: `rank`, `id`, `last_week`, `change`
   - Could serve as default/seed ordering for custom rankings UI

**Endpoints that do NOT exist on MFL (confirmed 2026-02-27):**
- No `playerBoard` or `bigBoard` endpoint
- No `favoritesList` endpoint
- No `customRankings` endpoint
- No `tierList` endpoint

**Recommendation for custom rankings feature:**
- Use `myWatchList` as the MFL-synced "flagged players" list (add/remove players the user cares about)
- Store the actual ranking ORDER client-side (cookies, localStorage) or server-side (our own DB/API) since myWatchList is unordered
- Use `playerRanks` as default seed data for initial player ordering
- Use `myDraftList` specifically for rookie draft board ordering (if it accepts all players, it's even better since it's already ordered)
- **Critical unknown:** Need to test with auth whether myDraftList accepts non-rookie player IDs when draftPlayerPool="Rookie"

**Evidence:**
- MFL API docs at `api_info?STATE=details` list both endpoints
- Unauthenticated calls to both return `"API requires logged in user"` error
- playerRanks returns proper JSON from `api.myfantasyleague.com` (confirmed response structure)
- No other personalized list endpoints found in the complete MFL API endpoint inventory

---

## 2026-03-13 - Commissioner Write Operations Require www49 Host AND Two Cookies

**Context:** Testing contract salary writes against test league 36189

**Insight:** MFL commissioner-level import/write operations have TWO critical requirements that differ from read operations:

1. **Host matters:** `api.myfantasyleague.com` rejects commissioner writes with "API requires commissioner access" even with valid cookies. Writes MUST target `www49.myfantasyleague.com` (the league's actual host) directly.

2. ~~**Two cookies required:**~~ **WRONG — retracted 2026-09-05.** This claimed
   commissioner writes need both `MFL_USER_ID` and `MFL_IS_COMMISH`. The
   evidence below sent BOTH cookies on both sides and varied only the HOST, so
   it never isolated the second cookie. A later measurement
   (`scripts/probe-write-auth.mjs`) found `MFL_USER_ID` alone is accepted, and
   MFL's own import sample sends nothing else. Only point 1 survives. See the
   2026-09-05 entry for what this cost.

**Evidence:**
```
# FAILS — api subdomain rejects commissioner imports
POST https://api.myfantasyleague.com/2026/import?TYPE=salaries&L=36189&APPEND=1
Cookie: MFL_USER_ID=xxx; MFL_IS_COMMISH=yyy
→ <error>API requires commissioner access for league id 36189</error>

# WORKS — www49 with both cookies
POST https://www49.myfantasyleague.com/2026/import?TYPE=salaries&L=36189&APPEND=1
Cookie: MFL_USER_ID=xxx; MFL_IS_COMMISH=yyy
→ <status>OK</status>
```

**Impact:** The contract writer (`src/utils/mfl-contract-writer.ts`) was using `api.myfantasyleague.com` as default host, which would fail for all commissioner writes. Fixed to use `www49` for writes and both cookies.

**Environment variables (names match the MFL cookie names):**
- `MFL_USER_ID` — the `MFL_USER_ID` cookie value
- `MFL_IS_COMMISH` — the `MFL_IS_COMMISH` cookie value
- `MFL_WRITE_HOST` — override write host (default: `https://www49.myfantasyleague.com`)
- `MFL_HOST` — override read host (default: `https://api.myfantasyleague.com`)

**Recommendation:** When obtaining commissioner credentials for any MFL league, always capture BOTH cookies from the browser. The `MFL_IS_COMMISH` cookie is set separately by MFL's commissioner login flow.

---

## 2026-03-13 - Node.js Undici Strips Cookie Headers on Cross-Origin Redirects

**Context:** All trade submissions (submit, respond, pending) were failing silently because MFL's `api.myfantasyleague.com` 302-redirects to `www49.myfantasyleague.com`, and Node.js undici strips the Cookie header on cross-origin redirects.

**Insight:** Node.js's built-in `fetch()` (powered by undici) automatically strips sensitive headers — including `Cookie`, `Authorization`, and `Proxy-Authorization` — when following redirects to a different origin. Since `api.myfantasyleague.com` and `www49.myfantasyleague.com` are different origins, the `MFL_USER_ID` cookie was silently dropped on every authenticated request that went through the redirect.

**Evidence:**
```javascript
// Cookie is present on first request to api.myfantasyleague.com
// After 302 redirect to www49.myfantasyleague.com, Cookie header is GONE
// MFL returns "API requires a logged in user" error
```

**Additional finding:** MFL's redirect behavior differs by endpoint and method:

| Endpoint | Method | Redirects? | Notes |
|----------|--------|------------|-------|
| `/export` | GET | Yes — 302 to www49 | Cookie stripped on redirect |
| `/import` | GET | Yes — 302 to www49 | Cookie stripped on redirect |
| `/import` | POST | **No redirect** | Processed directly at api.mfl |

**Fix:** Created `src/utils/mfl-fetch.ts` which uses `redirect: 'manual'` and follows redirects manually, re-attaching the Cookie header on each hop. All trade API routes now use this utility.

**Recommendation:** NEVER use raw `fetch()` with `redirect: 'follow'` (the default) when making authenticated requests to `api.myfantasyleague.com`. Always use `mflFetch()` from `src/utils/mfl-fetch.ts`. This also applies to `src/utils/mfl-matchup-api.ts:updateTradeBait()` which may have the same bug (uses POST with `redirect: 'follow'` — currently works because POST to `/import` doesn't redirect, but is fragile).

**Key files:**
- `src/utils/mfl-fetch.ts` — the redirect-safe fetch utility
- `src/pages/api/trades/submit.ts` — uses mflFetch
- `src/pages/api/trades/respond.ts` — uses mflFetch
- `src/pages/api/trades/pending.ts` — uses mflFetch

---

## 2026-03-13 - Commissioner Can Impersonate Franchise Owners via FRANCHISE_ID Parameter

**Context:** Researching how to let commissioners submit trade proposals through the trade builder when their session has `franchiseId: "0000"`

**Insight:** MFL's API has a documented commissioner impersonation mechanism for write (import) endpoints. From the official MFL API docs:

> "Requests that do not require commissioner access, when requested by a user who has commissioner access will be performed on the commissioner's franchise. Some requests (not all) can also be performed on behalf of another franchise by passing the FRANCHISE_ID parameter. If the commissioner does not have a franchise and no franchise id is given, it will return an error."

This is the root cause of the error "Can not specify a FRANCHISE_ID (0001) other than the owner's ()". The empty `()` confirms the commissioner account has no franchise of its own (`franchiseId: "0000"` in our session), and MFL is rejecting the attempt because it sees a mismatch.

**Resolution:** Pass `FRANCHISE_ID` as a parameter in the POST body (not the cookie). When the authenticated user is a commissioner and a `FRANCHISE_ID` is supplied, MFL performs the action on behalf of that franchise.

**Endpoints that support FRANCHISE_ID for commissioner impersonation (confirmed from MFL API details page):**
- `tradeProposal` — "Commissioner can impersonate owner using FRANCHISE_ID parameter"
- `tradeResponse` — "indicate on which franchise behalf to do the request"
- `lineup` — submit starting rosters for another team
- `fcfsWaiver` — execute immediate add/drop for another team
- `waiverRequest` — file waiver claims for another team
- `blindBidWaiverRequest` — submit FAAB bids for another team
- `ir` — manage IR activations for another team
- `taxi_squad` — handle taxi squad moves for another team
- `messageBoard` — post messages on behalf of another team
- `poolPicks` — submit pool picks for another team
- `survivorPoolPick` — make survivor picks for another team

**What does NOT work:** The `APIKEY` authorization method cannot be used for commissioner-access endpoints — it only works for owner-level endpoints. Commissioner impersonation requires cookie-based auth (`MFL_USER_ID` + `MFL_IS_COMMISH`).

**Critical distinction — two scenarios:**

1. **Commissioner logging in as owner:** A user who is BOTH commissioner AND franchise owner can log in normally. Their `myleagues` response will return their actual `franchise_id` (not `0000`). They do NOT need to use `FRANCHISE_ID` impersonation at all — their `MFL_USER_ID` cookie already identifies them as an owner.

2. **Pure commissioner (no franchise):** A user who is ONLY a commissioner (no franchise in the league) will get `franchiseId: "0000"` from `myleagues`. They MUST use `FRANCHISE_ID` impersonation to act on behalf of any franchise.

**The actual bug in `submit.ts`:** The code at line 57 currently does:
```typescript
if (franchiseId && franchiseId !== '0000') {
  params.set('FRANCHISE_ID', franchiseId);
}
```
This looks correct — it sends `FRANCHISE_ID` when the client provides a non-`0000` franchise ID. The issue is likely that the commissioner's `MFL_USER_ID` cookie is being sent without the `MFL_IS_COMMISH` cookie. MFL needs BOTH cookies to grant commissioner privileges that allow the `FRANCHISE_ID` override.

**The missing piece:** When a commissioner logs in via our login flow (`mfl-login.ts`), we only capture `MFL_USER_ID`. We do NOT capture `MFL_IS_COMMISH`. Without `MFL_IS_COMMISH`, MFL treats the user as a regular owner, but since the account has no franchise (`"owner's ()"`), it rejects any `FRANCHISE_ID` that doesn't match.

**Two possible solutions:**

**Option A — Capture `MFL_IS_COMMISH` during login (preferred for true commissioner accounts)**
- After Step 1 login, read the `Set-Cookie` response headers for `MFL_IS_COMMISH`
- Store it in the session JWT alongside `MFL_USER_ID`
- Forward BOTH cookies in write operations: `Cookie: MFL_USER_ID=${userId}; MFL_IS_COMMISH=${commishCookie}`

**Option B — Commissioner logs in as owner (preferred for dual-role users)**
- If the commissioner IS also a franchise owner, the `myleagues` API returns their real `franchise_id`
- Their `MFL_USER_ID` cookie alone is sufficient for owner-level write operations (no `FRANCHISE_ID` needed, no `MFL_IS_COMMISH` needed)
- This is the simpler path — just ensure `franchise_id` from `myleagues` is correctly stored (not overridden with `0000`)

**Investigating Option B failure mode:** The `mfl-login.ts` code searches `myleagues` for the `franchise_id`. For a commissioner-who-is-also-an-owner, this should return the correct franchise ID. If it's returning `0000`, that means either:
- The `myleagues` API returns the commissioner's franchise_id as `0000` when they are a pure commissioner
- OR the franchise_id field is being normalized to `0000` somewhere

**Recommendation for trade builder:** Implement Option B first (it's free for dual-role users). For the minority case of pure commissioners with no franchise, implement Option A (capture `MFL_IS_COMMISH`).

**Evidence:**
- MFL API docs at `https://www49.myfantasyleague.com/2025/api_info?L=13522` — commissioner impersonation section
- MFL API details at `https://www49.myfantasyleague.com/2025/api_info?STATE=details&L=13522` — per-endpoint FRANCHISE_ID documentation
- Error message from live API: "Can not specify a FRANCHISE_ID (0001) other than the owner's ()"

---

## 2026-03-28 - Lineup Import (setStarters) API: Complete Specification

**Context:** Researching the lineup submission API for a lineup management feature (TheLeague, L=13522).

**Insight:** MFL has a `lineup` import endpoint that is the correct write path for setting a franchise's weekly starters. Here is the full confirmed specification:

### Write Endpoint
```
POST https://api.myfantasyleague.com/{YEAR}/import?TYPE=lineup
(Handles redirect to www49 automatically via mflFetch)
```

**Parameters (POST body, application/x-www-form-urlencoded):**

| Parameter | Required | Description |
|-----------|----------|-------------|
| `TYPE` | Yes | Must be `lineup` |
| `L` | Yes | League ID (e.g., `13522`) |
| `W` | Yes | Week number (integer, e.g., `14`) |
| `STARTERS` | Yes | Comma-separated list of MFL player IDs (see format below) |
| `COMMENTS` | No | Short message saved with the lineup submission |
| `TIEBREAKERS` | No | Tiebreaker player IDs (only for leagues using tiebreaker rules) |
| `BACKUPS` | No | Deprecated — no longer supported |
| `FRANCHISE_ID` | No | Commissioner-only: act on behalf of another franchise |

**Authentication:** Owner (requires `MFL_USER_ID` cookie). Use `mflFetch()` from `src/utils/mfl-fetch.ts` — do NOT use raw `fetch()` because `api.myfantasyleague.com` 302-redirects to `www49` and Node.js undici strips the Cookie header on cross-origin redirects.

**STARTERS format:** Comma-separated MFL player IDs. There is NO position slot designation — MFL figures out which slot each player fills based on their position and league roster settings. Example: `"13592,13604,15255,14836,14974,13674,17104,11936,0532,"` (trailing comma is present in MFL's own data but probably not required on submit).

**Defense player IDs:** Team defenses use a 4-digit numeric ID with a leading zero, e.g., `0532` for the Texans. These are returned by `TYPE=players` with `position: "Def"`. They are NOT regular player IDs — the format is always `0{NNN}`.

**TheLeague starter count:** Exactly 9 starters required (`starters.count: "9"`). Positions: 1 QB, 1-4 RB, 1-4 WR, 1-4 TE, 1 PK, 1 Def (flexible RB/WR/TE slots fill the remaining spots to reach 9).

### Read Endpoint (GET current lineup)
There is no dedicated `myLineup` or `startingLineups` export. To read the current/submitted lineup use one of:

1. **`weeklyResults`** (best for submitted lineups): `TYPE=weeklyResults&W={week}`
   - Response: franchise objects with `starters` (comma-separated IDs), `nonstarters`, `optimal`, and a `player` array where each player has `{ id, score, status: "starter"|"nonstarter", shouldStart: "0"|"1" }`
   - ~~Only available AFTER the week has been processed/played~~ **CORRECTED 2026-08-18:**
     the `starters` CSV appears the moment a lineup is SAVED, for future,
     unplayed weeks as well, and reads unauthenticated. Verified live against
     L=13522 in the 2026 preseason: `W=1` and `W=2` both return franchise
     `starters` for teams that have set lineups, `W=12` returns the matchups
     with no `starters` because nobody has set one yet. `W=YTD` carries every
     week 1-17 in one payload, so it backs up the week-scoped call.
     This caveat was wrong and expensive — it is why both lineup pages reached
     for a `myStarters` export instead (see the 2026-08-18 entry below).

2. **`rosters`** with `W={week}` parameter: `TYPE=rosters&W={week}`
   - Returns all rostered players but NO starter/bench distinction — the roster response only has `status: "ROSTER"|"INJURED_RESERVE"|"TAXI_SQUAD"`, not whether they're starting
   - Use this to know what players are available to slot

3. **MFL web options O=06**: `https://www49.myfantasyleague.com/{YEAR}/options?L=13522&O=06`
   - Viewing page shows submitted lineups for all franchises with timestamps

**Key finding: No GET-before-SET needed.** The `lineup` import completely overwrites whatever was previously set. You just submit the full list of 9 starter IDs.

### FLEX Logic
MFL handles FLEX automatically. TheLeague's starters config says:
- QB: exactly 1
- RB: 1-4 (min 1, max 4)
- WR: 1-4 (min 1, max 4)
- TE: 1-4 (min 1, max 4)
- PK: exactly 1
- Def: exactly 1

As long as you submit 9 player IDs where each position constraint is satisfied, MFL assigns the slots. You do NOT pass slot names like "FLEX" — just player IDs in any order.

### Response Format
MFL API documentation does not explicitly document the success/failure response format for `lineup`. Based on the pattern from other write endpoints:
- **Success:** `<status>OK</status>` (XML) or HTTP 200 with status body
- **Error:** `<error>...</error>` wrapper with description
- Always HTTP 200 even for errors — must check body content for `<error>` tag

### Future Weeks
The `W` parameter accepts any week number. MFL does not document explicit restrictions on setting lineups for future weeks. In practice, lineups lock when the first game of a given week's slate kicks off (NFL game time).

### Commissioner Impersonation
Supported via `FRANCHISE_ID` parameter in the POST body. Requires both `MFL_USER_ID` AND `MFL_IS_COMMISH` cookies for commissioner-level auth (same pattern as other commissioner write operations).

**Evidence:**
- MFL API details page: `https://www49.myfantasyleague.com/2025/api_info?STATE=details&L=13522`
- Live `weeklyResults` W=1, W=14, W=17 responses confirm `starters` field format (comma-separated IDs with trailing comma)
- Defense player IDs confirmed via `TYPE=players` lookup (e.g., `0532`=Texans, `0520`=Commanders, `0504`=Patriots)
- TheLeague starter count confirmed from `data/theleague/mfl-feeds/2025/league.json` starters object
- Write pattern confirmed from `trades/submit.ts`, `move-to-ir.ts`, `tradeBait` import

**Related files:**
- `src/utils/mfl-fetch.ts` — use for all authenticated writes
- `src/pages/api/move-to-ir.ts` — canonical simple write pattern
- `src/pages/api/trades/submit.ts` — canonical mflFetch write pattern

---

## 2026-08-18 - `myStarters` Is Import-Only, and MFL's Soft Failures Look Like Empty Data

**Context:** An owner reported that Set Lineup showed no players on one future
week and player IDs instead of names on another (`/theleague/lineup`,
`/afl-fantasy/lineup`).

**Insight:** Three separate MFL behaviors, each of which renders as "the data is
just missing":

1. **`myStarters` is an IMPORT type, not an export.** Both lineup pages read
   the owner's saved lineup with `export?TYPE=myStarters`. MFL answers every
   one of those with `Invalid Data Type (myStarters)` and lists the valid
   export types — `myStarters` is not among them, and neither is any other
   lineup-read type (`myDraftList` and `whoShouldIStart` are the closest
   names in the list, and neither is it). The pages' `catch` swallowed the
   error, so they had never once rendered a submitted lineup; they silently
   fell back to an optimal-by-projection fill that reads exactly like a saved
   lineup. Use `weeklyResults&W={week}` — see the corrected note above.

2. **MFL's JSON key order is nondeterministic, so a truncated dump lies about
   which keys exist.** An early reading of a `W=14` response concluded the
   week-scoped payload omits `week` — it does not; `week` was simply last in
   that response and fell outside a `head -c 300`. Re-checked across W=12/14/17,
   every week-scoped response carries it. This is the same trait that makes byte
   diffs useless on these feeds (see `writeJsonIfChanged`), and it will burn you
   the same way twice: parse the JSON and inspect keys, never eyeball a prefix.

3. **`res.ok` is not "the call worked."** MFL answers a throttled or malformed
   request with HTTP 200 and an `{ error: … }` body. The lineup pages fire ~9
   live MFL calls per view and a week switch is a full page reload, so
   throttling is routine — and it degraded differently depending on which call
   died: a dead `rosters` emptied every starter slot, a dead `players` printed
   "Player 13592" where a name belongs. Both of those are already synced to
   disk under `data/<league>/mfl-feeds/<year>/`.

**Evidence:**
- `curl 'https://api.myfantasyleague.com/2026/export?TYPE=myStarters&L=13522&FRANCHISE=0001&W=14&JSON=1'`
  → `{"error":{"$t":"Invalid Data Type (myStarters) - needs to be one of the following: players playerProfile …"}}`
- Live `weeklyResults` W=1/W=2/W=12 shape comparison (2026-08-18 preseason)
- `src/utils/lineup-sources.ts` + `tests/lineup-sources.test.ts` — the parsing
  and its regression coverage

4. **A franchise with no opponent is listed OUTSIDE the matchups.** Rows
   normally hang off `weeklyResults.matchup[].franchise[]`, but playoff byes
   and odd-sized brackets put the franchise directly on
   `weeklyResults.franchise[]` with its full `starters` CSV — and MFL may
   publish a week with no `matchup` key at all (weeks 15-17 of both leagues'
   2026 feeds are exactly that: every team flat, no matchups). A parser that
   walks only the matchups therefore loses real lineups AND reports the owner
   as unlisted for that week. `scripts/lib/lineup-warnings.mjs#parseStartingLineups`
   had handled both shapes all along; `weekFranchiseRows` in
   `src/utils/lineup-sources.ts` is the same walk. Grep for an existing parser
   of an MFL shape before writing a second one.

**Recommendation:** Check a live MFL payload's own shape rather than the HTTP
status, and never let a live MFL call be the only source for something already
committed to disk (`getPlayerMap` for identity, `resolveRostersPayload` for
rosters). When a read endpoint "doesn't exist", confirm it against MFL's own
invalid-type listing — `export?TYPE=bogus` prints every valid export type,
which is faster and more reliable than the docs.

**And distinguish a failed read from an empty result before acting on it.**
Because MFL's soft failures are indistinguishable from "no data", any WRITE
affordance built on absent data is a data-loss bug waiting for a bad minute on
MFL's side: the lineup page's projection fill plus an armed submit button would
have overwritten a real lineup on exactly the throttled request that caused the
original report. `resolveLineupFillState` in `src/utils/lineup-sources.ts` is
the pattern — a read that failed gets its own state, and that state can't
submit.

---

## 2026-03-19 - Auction Timing: What MFL Provides vs What It Doesn't

**Context:** Researching how to determine auction end time and bid-level timestamps for league 13522's 2026 auction (March 15-21, 2026)

### What Timing Data IS Available

**On `auctionResults` (completed auctions only):**
Each completed auction object has exactly two timing fields:
```json
{
  "player": "13674",
  "franchise": "0001",
  "winningBid": "2500000",
  "timeStarted": "1742479347",
  "lastBidTime": "1742479419"
}
```
- `timeStarted` — Unix timestamp (seconds) when the auction for this player started
- `lastBidTime` — Unix timestamp of the final/winning bid
- Both are Unix epoch seconds; multiply by 1000 for JS `Date` constructor
- `lastBidTime === timeStarted` means the player sold at the opening bid (no competing bids)
- These fields only appear in `auctionResults`, NOT in `transactions`

**On `transactions` (live auction events):**
Each `AUCTION_INIT`, `AUCTION_BID`, and `AUCTION_WON` transaction has exactly four fields:
```json
{
  "type": "AUCTION_BID",
  "franchise": "0005",
  "transaction": "14073|1550000|",
  "timestamp": "1773967270"
}
```
- `timestamp` — Unix epoch seconds when this specific bid/event occurred
- This IS the "when was the last bid placed" field for live auctions
- The `TRANS_TYPE` parameter filters by type: `?TRANS_TYPE=AUCTION_BID`, `?TRANS_TYPE=AUCTION_INIT`, `?TRANS_TYPE=AUCTION_WON`

### How to Determine "Last Bid Time" for an Active Player

Since `auctionResults` only shows completed auctions, for an **active** (in-progress) player auction:
1. Filter `transactions` for `AUCTION_BID` events matching the player ID
2. The transaction with the highest `timestamp` value is the most recent bid
3. That `timestamp` IS the "last bid time" for countdown purposes

**Derivation approach:**
```typescript
// Get last bid time for player 14823
const bidsForPlayer = transactions
  .filter(t => t.type === 'AUCTION_BID' && t.transaction.startsWith('14823|'))
  .sort((a, b) => parseInt(b.timestamp) - parseInt(a.timestamp));
const lastBidTimestamp = bidsForPlayer[0]?.timestamp; // Unix seconds
const lastBidMs = parseInt(lastBidTimestamp) * 1000;  // JS Date
```

### What MFL Does NOT Provide

**No auction-wide end time:** The API has no field indicating when the overall auction week ends (e.g., "auction closes Friday at midnight"). This must come from league rules or manual configuration.

**No per-player countdown/expiry:** The `AUCTION_BID` and `AUCTION_INIT` transactions have no `expires` or `deadline` field. The only timing-related field is the transaction's own `timestamp`. Compare this with `TRADE` transactions, which DO have an `expires` field — auctions do not.

**No bid timer on active auctions:** Unlike the league settings' `draftLimitHours` field for drafts, there is no `auctionBidTimer` or equivalent field. The auction "24-hour bid clock" (if the league uses one) is not exposed via API.

**No current player on block:** The API has no "currently active player" field. You must infer it from the most recent `AUCTION_INIT` that hasn't been followed by `AUCTION_WON` for the same player.

**`calendar` endpoint is auth-gated:** `TYPE=calendar` returns "API requires logged in user" for league 13522. Any auction scheduling events stored there are inaccessible without authentication.

### League Settings Fields (from `TYPE=league`)

These auction-related fields exist but none are timing fields:
- `auction_kind`: "email" — meaning auction nominations/bids happen via email
- `auctionStartAmount`: "45000000" — total cap ($45M)
- `minBid` / `bbidMinimum`: "425000" — floor bid
- `bidIncrement` / `bbidIncrement`: "25000" — minimum raise
- `bbidTiebreaker`: "SORT" — tiebreaker rule
- `bbidConditional`: "Yes" — conditional bids allowed

**Key implication:** `auction_kind: "email"` explains why there's no real-time bid timer. This is an email-based auction (owners email bids), not a live web interface. MFL processes those emails and records them as `AUCTION_BID` transactions, but the timing of the auction closure is determined by the commissioner's rules, not the API.

### Inferring Auction Status From Transaction Data

Since there's no explicit "auction active" flag, use this heuristic:
```typescript
// Is there an active auction?
const recentWindow = Date.now() - (7 * 24 * 60 * 60 * 1000); // last 7 days
const hasRecentAuctionActivity = transactions.some(
  t => ['AUCTION_INIT', 'AUCTION_BID', 'AUCTION_WON'].includes(t.type)
  && parseInt(t.timestamp) * 1000 > recentWindow
);

// Is the auction still going? (no AUCTION_WON for the most recent AUCTION_INIT player)
const latestInit = transactions.find(t => t.type === 'AUCTION_INIT');
const latestInitPlayerId = latestInit?.transaction.split('|')[0];
const hasWon = transactions.some(
  t => t.type === 'AUCTION_WON' && t.transaction.startsWith(`${latestInitPlayerId}|`)
);
const isAuctionActive = latestInit && !hasWon;
```

### Evidence (Live Verification 2026-03-19)

Verified against live league 13522 during active 2026 auction (March 15-21):
- `auctionResults`: Returns `{ "auctionUnit": { "unit": "LEAGUE" } }` with NO auction objects during active auction (0 completed auctions yet)
- `transactions`: 80+ `AUCTION_INIT` transactions, many `AUCTION_BID` transactions, 0 `AUCTION_WON` transactions — confirms auction is mid-stream
- First AUCTION_INIT timestamp: `1773955259` → Thu Mar 19 2026 (UTC)
- Recent AUCTION_BID timestamp: `1773967270` → same day, confirms real-time updates
- TRADE transactions DO have `expires` field; AUCTION transactions do NOT

**URLs used:**
```
https://www49.myfantasyleague.com/2026/export?TYPE=transactions&L=13522&TRANS_TYPE=AUCTION_INIT&JSON=1
https://www49.myfantasyleague.com/2026/export?TYPE=transactions&L=13522&TRANS_TYPE=AUCTION_BID&JSON=1
https://www49.myfantasyleague.com/2026/export?TYPE=transactions&L=13522&TRANS_TYPE=AUCTION_WON&JSON=1
https://www49.myfantasyleague.com/2026/export?TYPE=auctionResults&L=13522&JSON=1
https://www49.myfantasyleague.com/2026/export?TYPE=league&L=13522&JSON=1
```

---

## 2026-04-22 - `pendingTrades` Requires Authentication; Completed Trades in `transactions`

**Context:** Querying pending trade proposals for TheLeague (13522, 2026) to report current trade activity.

**Insight:** The `pendingTrades` export endpoint requires owner-level authentication (`MFL_USER_ID` cookie). Without credentials it returns HTTP 403 — not a JSON error body, just a 403. This differs from some other endpoints that return a JSON error message when unauthenticated.

**Workaround for read-only trade inspection:** Completed (accepted) trades appear in the `transactions` export as `type: "TRADE"` entries. This IS accessible without auth via the cached `transactions.json`. However, it only shows trades that have already been processed — not proposals still pending a response.

**TRADE transaction field notes (confirmed from 2026 TheLeague data):**
- `franchise` = the originating franchise (who sent the proposal)
- `franchise2` = the receiving franchise (who got the offer)
- `franchise1_gave_up` = comma-separated assets given by `franchise` (trailing comma present)
- `franchise2_gave_up` = comma-separated assets given by `franchise2` (trailing comma present)
- `timestamp` = Unix seconds when the trade was ACCEPTED/PROCESSED (not when it was proposed)
- `expires` = Unix seconds of the original proposal's expiration deadline (still present even on completed trades)
- `by_commish: "1"` = trade was initiated or processed by the commissioner

**Draft pick decoding in transaction data:**
- `DP_2_10` = current-year pick, round 3, pick 11 (both indices are zero-based: add 1 to each)
- `FP_{franchiseId}_{year}_{round}` = future-year pick (round is 1-based here, no offset needed)

**2026 TheLeague trade activity (as of April 22 cache):**
- Only 1 completed trade in 2026: Bring the Pain (0008) traded their 2026 Round 3/Pick 11 to Computer Jocks (0010) for Isiah Pacheco (RB, DET). Processed 2026-03-11, commissioner-initiated.
- No pending trades could be confirmed without auth, but the `transactions` cache (fetched 2026-04-22T04:57Z, most recent activity 2026-03-28) shows no additional trade activity.

**Additional finding (confirmed 2026-04-22):** The live `transactions` endpoint for 2026 also returns HTTP 403 when queried without auth from a server context (both `api.myfantasyleague.com` and `www49.myfantasyleague.com`). This is notable because the 2025 transactions endpoint was accessible unauthenticated. The 2026 league may have stricter access controls, OR the server environment's IP is blocked. The cached `transactions.json` (fetched by the daily `fetch-mfl-feeds.mjs` script with auth) remains the reliable source for completed trade history.

**Recommendation:** To programmatically check pending trades without requiring user login, consider polling the project's own `/api/trades/pending` route (which handles auth server-side) from a server context where session cookies are available. For commissioner-level visibility of ALL pending trades across all franchises, use `FRANCHISE_ID=0000` parameter on the `pendingTrades` export.

---

## 2026-04-22 - Commissioner Lockout Setting: Field Name and API Interaction

**Context:** Researching whether MFL's "commissioner lockout" feature gates the `pendingTrades` API endpoint, and what the league setting field is named.

**The field name is `lockout`** — confirmed present in the `league` export across multiple years and both leagues (TheLeague and AFL Fantasy):

```json
"lockout": "Yes"   // commissioner lockout enabled
"lockout": "No"    // commissioner lockout disabled
```

TheLeague 2026 (`data/theleague/mfl-feeds/2026/league.json`) has `"lockout": "Yes"` at line 119.

**Does the lockout restrict `pendingTrades&FRANCHISE_ID=0000`?**

**MFL docs are not directly accessible** (api_info pages return 403 from this server environment). However, based on codebase evidence and MFL's design intent:

- The lockout setting is documented in MFL as preventing the commissioner from viewing other teams' pending trades/transactions in the **MFL web UI**. This protects franchise owners' trade negotiation privacy from the commissioner.
- **Best guess (high confidence): Yes, the API also respects the lockout.** MFL's lockout is a server-side access control, not just a UI toggle. If MFL enforces it only in the UI but not the API, the entire feature would be trivially bypassable — which would defeat its purpose. MFL's design philosophy is to gate authenticated commissioner reads at the server level.
- A commissioner calling `pendingTrades&FRANCHISE_ID=0000` when `lockout: "Yes"` is likely to receive either an error or only trades involving the commissioner's own franchise — NOT all league-wide pending trades.

**There is no definitive API documentation confirming the exact behavior.** The `pendingTrades` entry in `docs/features/mfl-api.md` documents the `FRANCHISE_ID` parameter but does not mention lockout interactions. This should be tested empirically with a commissioner-authenticated session against a lockout-enabled league.

**Summary table:**

| League setting field | Values | Source confirmed |
|---|---|---|
| `lockout` | `"Yes"` / `"No"` | Multiple cached `league.json` files across both leagues |

**Related data files for reference:**
- `data/theleague/mfl-feeds/2026/league.json` — `lockout: "Yes"`
- `data/afl-fantasy/mfl-feeds/2025/league.json` — `lockout: "Yes"`
- `data/afl-fantasy/mfl-feeds/2012/league.json` — `lockout: "No"` (earliest "No" example)

---

## 2026-05-04 - IR and Taxi Squad Write Endpoints: Authoritative Specification from Transaction Evidence

> **⚠️ SUPERSEDED — see 2026-05-07 entry below.** The parameter-name inference in this insight was WRONG. The transaction log uses past-tense field names (`activated`/`deactivated`/`promoted`/`demoted`) describing what happened; the import endpoint uses verb-form parameter names (`ACTIVATE`/`DEACTIVATE`/`PROMOTE`/`DEMOTE`) describing what to do. They are not the same. Sending the past-tense names produces a silent `<status>OK</status>` response with no actual state change — the symptom that wasted #166 / #171 / #173 / #174 / multiple iterations on #175. Kept here as a record of the failure mode.

**Context:** Researching the correct owner-level write endpoints for IR moves and taxi squad moves for TheLeague (L=13522, 2026). The MFL api_info pages return 403 from this server environment. Authoritative data was extracted from the cached `transactions.json` files (2025: 1152 transactions, 2026: 759 transactions).

### Evidence Source

The `transactions` export uses the SAME field names as the corresponding import endpoint parameters. MFL's API design is consistent: the import parameters are named to match what appears in the transaction log. This is confirmed by comparison across multiple known endpoints (e.g., `tradeProposal` → TRADE transaction uses `franchise`, `franchise2`, `franchise1_gave_up`/`franchise2_gave_up`; `lineup` → `starters` field).

### IR Transactions: Confirmed Field Names

From 90 IR transactions in the 2025 data (0 had `by_commish: "1"` — ALL were owner-initiated):

```json
{"type": "IR", "franchise": "0001", "activated": "14800,", "deactivated": "", "timestamp": "..."}
{"type": "IR", "franchise": "0009", "deactivated": "13113,", "activated": "", "timestamp": "..."}
{"type": "IR", "franchise": "0010", "activated": "16269,", "deactivated": "16175,", "timestamp": "..."}
```

**Transaction field semantics:**
- `activated` = players MOVED TO IR (activated onto the IR list) — comma-separated with trailing comma
- `deactivated` = players REMOVED FROM IR (returned to active roster) — comma-separated with trailing comma
- `franchise` = the owning franchise (4-digit string)
- No `by_commish` field — all IR moves in 2025 were done by owners, not commissioner

**CRITICAL IMPLICATION:** The transaction terminology (`activated`/`deactivated`) maps directly to the import parameter names. This means the `import?TYPE=ir` endpoint almost certainly uses `ACTIVATED` and `DEACTIVATED` parameters (not `PLAYER` singular, not `MOVE=ACTIVATE/DEACTIVATE`).

### IR Endpoint: Inferred Write Specification

The `import?TYPE=ir` endpoint is the **canonical** owner-level IR endpoint, NOT `freeagency?TYPE=moveToIR`. Evidence:

1. The MFL api_info (confirmed from the agents README at line 88) lists both:
   - Commissioner-impersonable endpoints include `ir` (documented in the 2026-03-13 insight above)
   - The `freeagency` endpoint is a separate legacy path

2. The transaction type is `IR`, matching `TYPE=ir` — not `TYPE=moveToIR` or `TYPE=freeagency`

3. The `freeagency?TYPE=moveToIR` path appears to be a LEGACY endpoint. The current implementation in `mfl-matchup-api.ts:544` uses this legacy form and appears to be functionally incorrect for the modern MFL API.

**Likely correct import endpoint:**
```
POST https://api.myfantasyleague.com/{YEAR}/import?TYPE=ir&L={LEAGUE_ID}
Content-Type: application/x-www-form-urlencoded
Cookie: MFL_USER_ID={userCookie}

ACTIVATED={player_id_1},{player_id_2}&DEACTIVATED={player_id_3}&FRANCHISE_ID={franchise_id}
```

**Parameters (inferred from transaction data):**
- `ACTIVATED` — comma-separated player IDs to place ON the IR (move from active roster to IR)
- `DEACTIVATED` — comma-separated player IDs to return FROM IR to active roster
- Either or both can be populated in a single call (swap supported)
- `FRANCHISE_ID` — required for commissioner impersonation; behavior for owner mode TBD (may or may not be required when owner calls with their own cookie)

**Confidence: Medium** — The field name mapping from transactions is strong evidence, but the exact parameter names for the write endpoint have not been verified by a live API call or documentation access.

**The existing `freeagency?TYPE=moveToIR` implementation:**

```typescript
// src/utils/mfl-matchup-api.ts:544 (current implementation)
const url = `${this.baseUrl}/${this.config.year}/freeagency`;
params: { TYPE: 'moveToIR', L: ..., PLAYER: playerId, FRANCHISE: franchiseId }
```

This uses:
- Path: `/freeagency` (not `/import?TYPE=ir`)
- `PLAYER` singular (not `PLAYERS` or `ACTIVATED`)
- `FRANCHISE` (not `FRANCHISE_ID`)

This may still work if MFL kept the legacy endpoint functional, but it is NOT the canonical documented import endpoint. The `src/pages/api/move-to-ir.ts` uses this via `mflClient.movePlayerToIR()` which also uses raw `fetch()` with `redirect: 'follow'` — this is a double problem: wrong endpoint AND missing redirect safety.

### TAXI Transactions: Confirmed Field Names

From 113 TAXI transactions in the 2025 data (107 were owner-initiated, only 6 had `by_commish: "1"`):

```json
{"type": "TAXI", "franchise": "0001", "promoted": "17096,", "demoted": "", "timestamp": "..."}
{"type": "TAXI", "franchise": "0008", "promoted": "17037,", "demoted": "17076,", "timestamp": "..."}
{"type": "TAXI", "franchise": "0011", "promoted": "", "demoted": "17036,", "timestamp": "..."}
```

**Transaction field semantics:**
- `promoted` = players MOVED TO TAXI SQUAD (promoted from free agent/active to taxi) — comma-separated with trailing comma
- `demoted` = players REMOVED FROM TAXI SQUAD (demoted from taxi to active or released) — comma-separated with trailing comma
- `franchise` = the owning franchise (4-digit string)
- Most taxi moves (107/113 = 94.7%) did NOT have `by_commish: "1"` — owners DO this themselves

**CRITICAL IMPLICATION:** The import endpoint almost certainly uses `PROMOTED` and `DEMOTED` parameters.

### Taxi Squad Endpoint: Inferred Write Specification

```
POST https://api.myfantasyleague.com/{YEAR}/import?TYPE=taxi_squad&L={LEAGUE_ID}
Content-Type: application/x-www-form-urlencoded
Cookie: MFL_USER_ID={userCookie}

PROMOTED={player_id_1},{player_id_2}&DEMOTED={player_id_3}&FRANCHISE_ID={franchise_id}
```

**Parameters (inferred from transaction data):**
- `PROMOTED` — comma-separated player IDs to place ON the taxi squad
- `DEMOTED` — comma-separated player IDs to remove FROM the taxi squad
- Either or both can be populated (swap-style operations confirmed in transactions)
- `FRANCHISE_ID` — optional for owner mode; required for commissioner impersonation

**Owner mode authentication:** The 107 owner-initiated taxi moves confirm that owner-level auth (`MFL_USER_ID` cookie alone, no `MFL_IS_COMMISH`) IS sufficient for taxi squad moves on the owner's own roster.

### Eligibility Rules (From League Config and Transaction Evidence)

**Taxi squad size:** TheLeague has `taxiSquad: "3"` — maximum 3 players on taxi at any time.

**Rookie-only restriction:** Examining all taxi squad players in 2025 and 2026:
- All 2025 taxi players: IDs 17033, 17064, 17074, 17031, 17076, 17108, 17056, 17036, 17243
- All 2026 taxi players: IDs 17462, 17501, 17499
- The IDs 17xxx are all 2024/2025/2026 rookies — the range is consistent with recent draft classes
- There is no counter-example of a veteran (ID < 15000) on taxi squad in the entire dataset

**Conclusion:** In TheLeague, taxi squad IS restricted to rookies in practice. This is likely enforced by MFL based on the `draftPlayerPool: "Rookie"` league setting, though no explicit `taxiSquadEligibility` field is exposed in the league API.

**`contractInfo: "TO"` field:** The 2026 taxi players all have `contractInfo: "TO"`. This appears to mean "Taxi Option" — a special contract status for taxi squad players. The 2025 taxi players have `contractInfo: ""` (empty). This field change between 2025 and 2026 likely reflects a league rule change for how taxi contracts are recorded.

**Player must be on active roster first:** Transaction evidence shows all `promoted` moves are players transitioning from roster status to taxi status, not from free agent. The player must be on the franchise's active roster before being taxied.

### Implications for Existing Implementation

The current `movePlayerToIR()` in `mfl-matchup-api.ts:544` has three issues:
1. Uses `/freeagency` path instead of `/import?TYPE=ir`
2. Uses `PLAYER` singular instead of `ACTIVATED`/`DEACTIVATED`
3. Uses raw `fetch()` with default redirect behavior (will silently drop Cookie on redirect)

Recommend migrating to `/import?TYPE=ir` with `ACTIVATED`/`DEACTIVATED` params via `mflFetch()`.

**Evidence files:**
- `data/theleague/mfl-feeds/2025/transactions.json` — 90 IR + 113 TAXI transactions analyzed
- `data/theleague/mfl-feeds/2026/transactions.json` — TAXI transactions confirmed same structure
- `data/theleague/mfl-feeds/2026/rosters.json` — TAXI_SQUAD status players with `contractInfo: "TO"`
- `data/theleague/mfl-feeds/2026/league.json` — `taxiSquad: "3"`, `draftPlayerPool: "Rookie"`

---

## 2026-05-04 - getRosters() Was Stripping Cookies on api→www49 Redirect

**Context:** Building owner-mode roster-move endpoints (`/api/move-to-ir`, `/api/move-to-practice`) that preflight by calling `mflClient.getRosters()` to verify the player belongs to the user's roster before submitting the write.

**Insight:** `MFLMatchupApiClient.getRosters()` in `src/utils/mfl-matchup-api.ts` used the internal `makeRequest()` helper (raw `fetch()` with `redirect: 'follow'`). Node's undici strips sensitive headers — including `Cookie` — on cross-origin redirects, and `api.myfantasyleague.com` always 302-redirects authenticated GETs to `www49.myfantasyleague.com`. The `MFL_USER_ID` cookie was silently dropped on the redirect, so the response came back as if unauthenticated.

If MFL ever auth-gates the rosters export (the 2026 transactions endpoint is already auth-gated — see 2026-04-22 entry), `getRosters()` would silently return `{}`, and every roster-membership preflight check on top of it would yield a spurious "You can only move players from your own roster" 403.

This is the exact same redirect-strip bug previously fixed for trade endpoints and `move-to-ir` write calls. `getRosters()` was missed because reads "looked fine" — until they didn't.

**Evidence:** `src/utils/mfl-matchup-api.ts:237` (before fix). Five callers across the codebase relied on it: `move-to-ir.ts`, `move-to-practice.ts`, `trade-bait.ts`, `trades/submit.ts`, `cut-player.ts`. All were affected.

**Recommendation:** Any MFL fetch carrying an auth cookie must go through `mflFetch()` from `src/utils/mfl-fetch.ts` — even for reads. Default-on rule: if you're attaching `Cookie: MFL_USER_ID=...`, you're using `mflFetch`. If you're hitting a public endpoint with no cookie, raw `fetch()` is fine. The fix path: when `mflUserId` is configured, route through `mflFetch`; otherwise fall back to the unauthenticated `makeRequest` for non-auth callers.

---

## 2026-05-04 - MFL `players` Export Single-Object Quirk on Single-ID Queries

**Context:** Server-side rookie-status gate in `/api/move-to-practice` queries `TYPE=players&PLAYERS={id}&DETAILS=1` for one player at a time.

**Insight:** When the `PLAYERS` filter narrows the response to exactly one player, MFL returns `players.player` as a SINGLE OBJECT — not a one-element array. This is the same single-vs-array shape quirk documented for `myleagues` and other filtered exports. Code that does `data.players.player.find(...)` will throw because `.find` doesn't exist on a plain object.

**Evidence:** `src/pages/api/move-to-practice.ts:fetchPlayerStatus` normalizes with `Array.isArray(raw) ? raw : [raw]` before `.find`.

**Recommendation:** Always normalize. Standard pattern across the codebase:
```ts
const raw = data?.players?.player;
const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
```
The triple-step (`Array.isArray ? : (raw ? [raw] : [])`) handles all three shapes: array, single object, and missing. Reuse this pattern wherever you read filtered MFL exports.

---

## 2026-05-07 - IR and Taxi Squad Write Endpoints: Verified Specification from Live api_info

**Context:** Final fix for the persistent silent-failure bug on `POST /api/move-to-ir` and `POST /api/move-to-practice` chased through PRs #166, #171, #173, #174 and several iterations on #175. The on-page debug panel added in #175 captured MFL returning `<status>OK</status>` 200 for every variant of `import?TYPE=ir` / `import?TYPE=taxi_squad` we tried — never an error, never persistence. The `/freeagency?TYPE=moveToIR` "legacy" path documented elsewhere in this codebase 404'd at every host.

**Insight:** **The MFL api_info spec page lists DIFFERENT parameter names than the transaction log fields.** The 2026-05-04 entry above inferred parameter names from the transaction log; that inference was wrong. The actual spec, copied verbatim from MFL's API Test Form on 2026-05-07 by an authenticated user (the page returns 403 from this server, so it can only be read from a logged-in browser):

### IR — `import?TYPE=ir`

> **ir** — Import an IR (activate/deactivate) move. Access restricted to league owners. Commissioner can impersonate owner using FRANCHISE_ID parameter.
>
> | Param | Description |
> |---|---|
> | `L` | League Id (required) |
> | `ACTIVATE` | Comma-separated list of player ids to activate (move from Injured Reserve to Active Roster). |
> | `DEACTIVATE` | Comma-separated list of player ids to deactivate (move from Active Roster to Injured Reserve). |
> | `DROP` | Comma-separated list of player ids to drop from the roster. Applies to all players regardless of roster status. |
> | `FRANCHISE_ID` | When called by the Commissioner, you must pass this parameter to indicate on which franchise behalf to do the request. |

### Taxi — `import?TYPE=taxi_squad`

> **taxi_squad** — Import a Taxi Squad (promote/demote) move. Access restricted to league owners. Commissioner can impersonate owner using FRANCHISE_ID parameter.
>
> | Param | Description |
> |---|---|
> | `L` | League Id (required) |
> | `PROMOTE` | Comma-separated list of player ids to promote (move from Taxi Squad to Active Roster). |
> | `DEMOTE` | Comma-separated list of player ids to demote (move from Active Roster to Taxi Squad). |
> | `DROP` | Comma-separated list of player ids to drop from the roster. Applies to all players regardless of roster status. |
> | `FRANCHISE_ID` | When called by the Commissioner, you must pass this parameter to indicate on which franchise behalf to do the request. |

**Critical clarifications**

- **Verb form, not past tense.** It is `ACTIVATE` / `DEACTIVATE` / `PROMOTE` / `DEMOTE` — not `ACTIVATED` / `DEACTIVATED` / `PROMOTED` / `DEMOTED`. The trailing `D` was the bug. MFL's import endpoint silently no-ops requests with unrecognized parameter names while still returning `<status>OK</status>` (it processed `TYPE` and `L` but had no recorded action to perform).
- **Direction semantics are inverted from how the transaction log reads.** `PROMOTE` means *move FROM Taxi TO Active* — i.e. promote off the practice squad up to the active roster. The transaction log's `promoted` field records the opposite: a player who got *placed onto* the taxi squad. Same flip for IR. Code that calls these has to map UI direction to the right verb carefully:

  | UI direction | IR (TYPE=ir) | Taxi (TYPE=taxi_squad) |
  |---|---|---|
  | "to" (move to IR / move to practice) | `DEACTIVATE` | `DEMOTE` |
  | "from" (off IR / promote to active) | `ACTIVATE` | `PROMOTE` |

- **Owner mode does NOT pass `FRANCHISE_ID`.** Per the spec, FRANCHISE_ID is *only* required when the commissioner is impersonating an owner. Owner-mode auth (`MFL_USER_ID` cookie alone) implies the franchise. Sending FRANCHISE_ID in a non-impersonating owner request is the same class of issue that broke the cron auto-taxi under league lockout (see "Commissioner Can Impersonate Franchise Owners via FRANCHISE_ID Parameter", 2026-03-13 entry).
- **The legacy `/freeagency?TYPE=moveToIR` path does not exist** at either `api.myfantasyleague.com` or `www49.myfantasyleague.com` for this league/year. It returned 404 on every test against `/2026/freeagency`. The references to it in `.claude/agents/qa-principal-engineer.md` and `.claude/agents/qa-api-debugger.md` (and `docs/features/mfl-api.md`) are wrong; they should be removed or updated to point at the canonical `import?TYPE=ir`. The 2026-05-04 inference above incorrectly classified `freeagency` as legacy-but-functional; in reality the canonical `import?TYPE=ir` works once the parameter names are right.

**Working request shape (owner mode)**

```http
POST https://api.myfantasyleague.com/{YEAR}/import
Content-Type: application/x-www-form-urlencoded
Cookie: MFL_USER_ID={userCookie}

TYPE=ir&L={leagueId}&DEACTIVATE={playerId}    # move TO IR
TYPE=ir&L={leagueId}&ACTIVATE={playerId}      # move OFF IR

TYPE=taxi_squad&L={leagueId}&DEMOTE={playerId}    # move TO taxi
TYPE=taxi_squad&L={leagueId}&PROMOTE={playerId}   # move OFF taxi
```

`mflFetch` handles the `api.* → www49` 302 redirect and re-attaches the cookie. Single-direction body (only the active param, no empty companion) — this matches the `cut-player.ts` working pattern.

**Process lesson:** Inference from observed transaction-log field names is *not* the same as a verified API spec, even when the names look matched. The 2026-05-04 entry above stated "Confidence: Medium — The field name mapping from transactions is strong evidence". That confidence was misplaced — every single one of those parameter inferences was wrong by one letter. Rule going forward: **don't ship inferred parameter names to a write endpoint without a live verification.** If the spec page returns 403 from this environment, ask the user to copy the relevant section from their authenticated browser before guessing.

**Evidence:** `src/utils/mfl-matchup-api.ts:597-690` after the fix; PR #175. The on-page debug panel from #175 captured both the silent-`OK` symptom (with wrong params) and the post-fix request shape — see `src/pages/theleague/rosters.astro` for that surface (intended to be ripped out in a follow-up once the fix is verified end-to-end).

---

## 2026-05-10 - Historical Champion Extraction: playoffBracket vs weeklyResults, and the Pre-2020 Cutoff

**Context:** Researching how to backfill AFL Fantasy (L=19621) champion data from 2003 to present via API rather than manual data entry.

**Finding 1: The only two viable endpoints for historical champion data are:**

1. `TYPE=playoffBracket&BRACKET_ID=1` — returns the championship game with `franchise_id` + `points` for each team in the final round. The winner is the franchise with the higher `points`. Bracket ID `1` is always the league championship bracket. This is the **preferred source** when it works.
2. `TYPE=weeklyResults&W={championship_week}` — returns all matchups for a given week including playoff games tagged with `isPlayoff=1`. The championship game can be identified by filtering for the bracket 1 championship week (readable from `TYPE=playoffBrackets` metadata: `startWeek + startWeekGames - 1`). This is a **fallback** for years where the bracket endpoint returns seed-only data.

**Finding 2: MFL does NOT have a `leagueHistory` or `championshipHistory` endpoint.** The `history.league` array inside `TYPE=league` returns URLs (host+year+leagueId) for every historical season, but does not include champion data.

**Finding 3: Pre-2020 playoffBracket returns seeds only — no franchise_ids or points.** For seasons 2019 and older, `TYPE=playoffBracket&BRACKET_ID=1` returns bracket structure (seeds, `winner_of_game` references) but no `franchise_id` or `points` fields. Confirmed by inspecting TheLeague's backfilled 2019 and 2020 data:
- 2020+: `{ "franchise_id": "0006", "points": "141.37" }` in each game slot
- 2019 and older: `{ "seed": "2" }` only — no franchise_ids

For pre-2020 years, `TYPE=weeklyResults&W={champ_week}` with `isPlayoff=1` matchup filtering is the correct path to identify the championship game participants and winner.

**Finding 4: The response shape for `playoffBracket` (BRACKET_ID=1) for a completed season (2020+):**
```json
{
  "playoffBracket": {
    "bracket_id": "1",
    "playoffRound": {
      "week": "17",
      "playoffGame": {
        "home": { "franchise_id": "0022", "points": "175.54", "seed": "1", "winner_of_game": "3", "bracket": "3" },
        "away": { "franchise_id": "0005", "points": "111.08", "seed": "2", "winner_of_game": "3", "bracket": "2" },
        "game_id": "1"
      }
    }
  }
}
```
Champion = franchise with higher `points`. Multi-round brackets have `playoffRound` as an array; single-game finals have it as an object.

**Finding 5: AFL Fantasy has a different host AND different league ID for every season 2003-2015, then settles on www44/L=19621 from 2016 onward.** The complete mapping is in `data/afl-fantasy/mfl-feeds/2024/league.json` under `league.history.league[]`. Each entry has `year` and `url` (extractable: `https://{host}/{year}/home/{leagueId}`):

| Year | Host | League ID |
|------|------|-----------|
| 2003 | www45 | 55011 |
| 2004 | www47 | 23644 |
| 2005 | www42 | 29232 |
| 2006 | www45 | 49793 |
| 2007 | www43 | 47555 |
| 2008 | www44 | 13233 |
| 2009 | www47 | 21465 |
| 2010 | www46 | 30033 |
| 2011 | www49 | 36377 |
| 2012 | www45 | 26792 |
| 2013 | www45 | 48338 |
| 2014 | www45 | 40840 |
| 2015 | www44 | 14236 |
| 2016-2025 | www44 | 19621 |

**~~CAUTION:~~ RESOLVED 2026-08-12.** This entry used to warn that the cached 2011 AFL data (`data/afl-fantasy/mfl-feeds/2011/`) had been fetched with league ID `48815` (a TheLeague year ID) and needed a re-fetch. It has since been corrected: `data/afl-fantasy/mfl-feeds/2011/league.json` now reads `id: 36377`, `name: "American Football League"`, 24 franchises, matching the `history.league[]` URL exactly. Independently confirmed by reconstructing all ten of 2011's playoff brackets from that feed's `schedule.json` and matching them game-for-game against MFL's own bracket pages. **Do not re-fetch 2011 on the strength of this warning.**

**Finding 6: Authentication — historical bracket and weeklyResults reads are public (no auth required).** These are `TYPE=export` read-only endpoints. No cookie or API key needed for past seasons.

**Finding 7: The existing `scripts/compute-franchise-history.mjs` `getChampionshipResult()` function already handles both cases** — it reads `brackets['1'].playoffBracket`, finds the last `playoffRound`, takes `franchise_id` + `points` from the final game, and falls back to null if `franchise_id` is missing. AFL backfill can reuse this logic.

**Recommended backfill strategy for AFL champions 2003-2025:**
1. Use `data/afl-fantasy/mfl-feeds/2024/league.json` → `history.league[]` to build the host+year+leagueId map.
2. For each year 2016-2025: `https://www44.myfantasyleague.com/{year}/export?TYPE=playoffBracket&L=19621&BRACKET_ID=1&JSON=1`
3. For years 2003-2015: same endpoint pattern using the correct host and league ID per the table above.
4. If `franchise_id` is absent in the response (pre-2020 era), fall back to `TYPE=weeklyResults&W={champ_week}` and filter for `isPlayoff=1` matchups. Championship week = `startWeek + startWeekGames - 1` from `TYPE=playoffBrackets` metadata.
5. For the oldest years (2003-2010), MFL's playoff bracket endpoint may not exist at all on archived hosts — in that case weeklyResults is the primary source, or manual curation is required.
6. The resulting data should be stored as `data/afl-fantasy/championship-history.json` mirroring TheLeague's `data/theleague/championship-history.json` shape: `{ championships: [{ year, champion, runnerUp, championName, runnerUpName }] }`.

**Evidence:**
- AFL 2024 playoff-brackets.json: `data/afl-fantasy/mfl-feeds/2024/playoff-brackets.json` (bracket 1, week 17 game: 0022 defeats 0005)
- TheLeague 2019 playoff-brackets.json: seeds only, no franchise_ids (pre-2020 cutoff confirmed)
- TheLeague 2020 playoff-brackets.json: franchise_ids + points present (2020+ works)
- History mapping: `data/afl-fantasy/mfl-feeds/2024/league.json` → `league.history.league[]`
- AFL champion extraction logic: `scripts/compute-franchise-history.mjs:181-227` (`getChampionshipResult()`)

---

## 2026-06-14 - MFL Does NOT Have an API to Set the Base Draft ORDER (Pick Sequence)

**Context:** Researching whether MFL exposes a programmatic endpoint to set which franchise picks in which slot (the pre-draft pick order / draft sequence) for the AFL Fantasy league (L=19621, www44).

**Distinction that matters:** There are THREE different "draft" concepts in MFL's API:

1. **`draftResults` (import)** — Commissioner-only endpoint that RECORDS draft picks (player X was selected by franchise Y in round R). This is for loading results of an offline draft AFTER it happened. It destroys and replaces all existing picks. It does NOT set pick ORDER — it records who picked whom.

2. **`myDraftList` (import)** — Owner-level endpoint that sets a franchise's personal pre-draft rankings board (which players THEY want to target). This appears in MFL's Live Draft Room as a guide. It is a per-franchise preference list, not the draft pick order.

3. **`live_draft` (misc)** — Real-time draft commands (DRAFT, PAUSE, RESUME, SKIP, UNDO) for use during an active snake/linear draft. Does not set the pre-draft pick sequence.

**Finding: No endpoint exists to set the base draft pick order (who picks 1st, 2nd, 3rd, etc.).** MFL does not expose a `draftSort`, `draftOrder`, `draftSequence`, or equivalent import endpoint via its public API. The draft pick sequence is set by commissioners inside the MFL commissioner web UI only, and cannot be written programmatically via the documented API.

**What the MFL commissioner UI DOES provide (web-only, not API):**
- Manual slot assignment: commissioner drags/reorders franchises into draft slots
- Auto-generate by standings (worst record picks first)
- Auto-generate by reverse standings
- Import from a CSV/URL-based text list (MFL's own commissioner import tool, not an API endpoint)

**Evidence basis:** The MFL insights knowledge base documents `draftResults` import as "loads offline draft results (destructive: deletes all existing results)" (2026-02-27 entry). No `draftSort` or `draftOrder` import endpoint appears in any searched documentation. The api_info pages return 403 from this server environment and could not be scraped directly; however the MFL API's full set of documented import endpoints has been surveyed across multiple prior research sessions with no draft-ORDER endpoint found.

**Confidence: High** — Draft order is a commissioner setup operation in MFL. The distinction between "recording results" and "setting the pick sequence" is explicit in MFL's web UI. If such an API existed, it would have appeared in prior comprehensive API surveys.

**Recommendation:** To set AFL draft order programmatically, the options are:
1. Use MFL's commissioner web UI manually (only reliable approach today)
2. Use browser automation (Playwright/Puppeteer) targeting the MFL commissioner draft-setup page — brittle but feasible
3. Request the feature from MFL support if this is a recurring need

---

## 2026-06-24 - `fcfsWaiver` DROP-Only Fails When Roster Exceeds In-Season Limit [SUPERSEDED — see 2026-06-25 `add_drop` fix below]

> ⚠️ The `ir?DROP=` workaround proposed in this section was later disproven
> (it enforces the limit too). The definitive fix is the **`add_drop` page
> handler** — jump to the "DEFINITIVE" entry dated 2026-06-25 further down.
> This section is kept only as a record of the investigation.

**Context:** AFL Fantasy league (19621, www44) — offseason, rosters legally over 16 (in-season limit). `fcfsWaiver` with DROP-only returns "Transaction Would Create An Invalid Roster For X: 19 Players On Roster Exceeds League Limit of 16".

### Root Cause

`fcfsWaiver` validates that the **resulting** roster size is within the in-season `rosterSize` limit — even for a pure drop. If the roster is currently at 19/16, dropping one player leaves it at 18, which still exceeds 16, so MFL rejects it. This validation fires regardless of whether an ADD is included. There is NO documented bypass parameter (`IGNORE_ROSTER_LIMIT`, `OFFSEASON`, etc.) for `fcfsWaiver`.

### Why It's Not a Drop-Only Restriction

The `fcfsWaiver` endpoint documentation explicitly states "At least one player to be added or dropped is required" — drop-only IS supported. The rejection is about the resulting roster count, not about the absence of an ADD.

### Workaround: `ir` Endpoint with `DROP` Parameter

The `ir` import endpoint has a `DROP` parameter documented as:

> "Comma-separated list of player ids to drop from the roster. This applies to all players on the roster, **regardless of roster status**."

The key distinction: `ir?DROP=` is framed as a roster management operation, not a waiver transaction. In practice (confirmed by AFL 2025 transaction history), teams with oversized rosters DO successfully execute pure drops during the offseason — those transactions appear as FREE_AGENT type with `|playerId,` format (pipe prefix, no add). These were likely executed via the MFL web UI, which may route through `ir?DROP=` internally rather than `fcfsWaiver`.

**Recommended endpoint for owner-authenticated drop when over roster limit:**
```
POST https://www44.myfantasyleague.com/2025/import?TYPE=ir&L=19621
Content-Type: application/x-www-form-urlencoded
Cookie: MFL_USER_ID={userCookie}

DROP={playerId}
```

Do NOT send `FRANCHISE_ID` in owner-mode (it triggers impersonation-lockout checks).

### Caveat: Unconfirmed Live

The `ir?DROP=` workaround is strongly inferred from the docs and transaction evidence, but has not been live-tested against AFL 19621. Confirm by testing against a test transaction before shipping.

### Summary Table

| Endpoint | Drop-Only | Over-Limit Safe | Notes |
|----------|-----------|-----------------|-------|
| `fcfsWaiver` | Yes (documented) | **No** — validates resulting roster size | Use for normal in-season drops |
| `ir?DROP=` | Yes | Likely yes — "regardless of roster status" | Intended workaround for over-limit offseason drops |
| `waiverRequest` | No | N/A | Requires ADD, not applicable |

### Related Files
- `src/pages/api/cut-player.ts` — see corrected fix below.
- `src/utils/mfl-fetch.ts` — use for all authenticated writes

### Update 2026-06-25 — DEFINITIVE: use the `add_drop` page handler, not the `import` API
Captured MFL's own web-UI request (DevTools) for a successful over-limit owner
drop. It does NOT use the `import` API at all:

```
POST https://{www-host}/{year}/add_drop          (e.g. www44 for AFL, www49 for TheLeague)
Content-Type: application/x-www-form-urlencoded
Cookie: MFL_USER_ID=...; (MFL_IS_COMMISH/MFL_PW_SEQ present but incidental)

L={leagueId}&add_settings=&PROJSRC=mfl&add_pid=&drop_pid={playerId}&ROUND=1&COMMENTS=&SUBMIT=Perform+Add%2FDrop
```

`add_drop` is the standard owner free-agent add/drop **page** every owner uses
to cut down to the limit before the season — it permits reducing an over-limit
roster. The `import?TYPE=fcfsWaiver` / `ir` **APIs** apply a stricter
"resulting roster ≤ in-season limit" validation that refuses over-limit drops.
That API-vs-page difference — NOT commish status, NOT `FRANCHISE_ID` — is why
the website worked and our API calls didn't. The commish cookie in the capture
was incidental (the account happened to be commish).

**Shipped fix (`cut-player.ts`):** POST the form above to
`https://{getLeagueById(leagueId).mflHost}/{year}/add_drop` with the OWNER's
own `MFL_USER_ID` cookie (no commish creds). `add_drop` returns an HTML page,
so success is verified by re-reading the roster and confirming the player is
gone (not by status code or an `<error>` tag). Works for every owner,
over-limit or not. Roster-ownership check still scopes the drop.

**Rules of thumb:**
- For owner roster add/drops that must work over the in-season limit (offseason
  cutdown), use the `add_drop` page handler, not the waiver/IR import APIs.
- `add_drop` returns HTML — verify via a roster re-read, never by parsing the body.

### Superseded 2026-06-24 — REAL root cause: a spurious `FRANCHISE_ID` on an owner call
(Kept for history; the FRANCHISE_ID removal was necessary cleanup but did NOT by
itself fix over-limit cuts — see the 2026-06-25 entry above for the actual fix.)
Both earlier theories were wrong dead-ends, recorded here so nobody re-walks them:
- `ir?DROP=` was shipped + live-tested → **FAILED** ("Activating 0 and only
  deactivating 0 Would Give You 18 Players ... League Limit is 16"). The `ir`
  endpoint enforces the limit too.
- Commissioner-mode was theorized next, but that's NOT why the web-UI drop worked.

**The actual cause:** `cut-player.ts` sent `FRANCHISE_ID` on the owner
`fcfsWaiver` call. MFL's docs define `FRANCHISE_ID` as *"When called by the
Commissioner, you must pass this parameter to indicate on which franchise's
behalf to do the request."* Passing it on an OWNER call forces MFL down the
commissioner-acting-on-a-franchise validation path — the tell is the error
phrasing **"...Invalid Roster For Smokane FC..."** (the "For <franchise>" =
franchise-scoped/commish path). That path refuses any change leaving the roster
over the in-season limit. A **plain owner drop with NO `FRANCHISE_ID`** (the
cookie already implies the franchise) goes through the normal free-agency drop
path, which lets an owner reduce an over-limit roster — exactly what MFL's web
UI does for any owner. This is the same reason `runRosterMove` (IR/taxi) omits
`FRANCHISE_ID` in owner mode.

**Shipped fix (`cut-player.ts`):** pure owner mode — `TYPE=fcfsWaiver`, `L`,
`DROP` only, **no `FRANCHISE_ID`, no commish creds**. Works for every owner,
over-limit or not. The roster-ownership check still scopes the drop to the
caller's own players.

**Rule of thumb:** never send `FRANCHISE_ID` on an owner-authenticated MFL
write. It's commissioner-only and silently changes the validation path.


---

## 2026-07-02 - Pre-2016 Feeds Fetched With L=13522 Silently Return the WRONG League

**Context:** 2015 standings showed 12 teams; the league had 16. Root cause: MFL reassigns league IDs to other leagues in years where a league lived under a different ID.

**Insight:** Querying a pre-2016 year with `L=13522` does NOT error — it returns a real, valid-looking response for whatever league owned that ID that year (2015's 13522 is "Most Ultimate Fantasy Football", a 12-team league). `scripts/fetch-mfl-feeds.mjs` uses one league ID for all years, so a `MFL_YEAR=<pre-2016>` run silently contaminates `data/theleague/mfl-feeds/<year>/`. Found contaminated: 2007, 2010, 2011, 2015 (each fetched with a neighboring year's ID or 13522).

**Fix/prevention:**
- `scripts/backfill-historical-feeds.mjs` resolves per-year IDs from the current league's `history.league` array — it now supports `--force --year=YYYY` for targeted re-pulls. Use it (not fetch-mfl-feeds) for anything pre-2016.
- Verify with `data/.../mfl-feeds/<year>/league.json` → `league.id` must match the history map (2007: 76273, 2008: 28463, 2009: 42989, 2010: 34479, 2011: 33798, 2012: 48815, 2013: 34526, 2014: 35233, 2015: 28077).
- After re-pulling history, a recompute run WITH `--emit-milestone-posts` (the backfill workflow passes it; plain `pnpm compute:franchise-history` no longer writes the feed since Sept 2026) emits retroactive Schefter milestone posts for "new" badges — revert `src/data/theleague/schefter-feed.json` if the badges are just corrected history, not news. Dedupe is snapshot-based (`franchise-history.json`), so the revert doesn't re-emit later.

**Historical banner/icon recovery:** each year's `league.json` franchise records carry `icon` (300×50 mini-banner) and `logo` (full banner) URLs — the authoritative per-season art. Old hosts (`theleague.us`, `dynastytheleague.com`, `afl-fantasy.com`) are dead, but most `*_icon.png` mini-banners are in the Wayback Machine (`web.archive.org/web/<ts>if_/<url>`; find `<ts>` via the CDX API), and `mfladdons.com` assets are still live (needs a browser User-Agent — 406 otherwise). Recovered files live in `public/assets/theleague/history/`. Full-size banners were mostly never archived; the mini-banner doubles as the banner (same 6:1 ratio as current 950×158 banners).

**Last three art gaps closed from Brandon's personal files (2026-07-04):** **Mistakes Were Made** (0003, 2007–09), **Acer FC Edge** (0007, 2007–09), and **DangerZone** (0013, 2007–08) had NO surviving art anywhere online — exhaustively verified: the Wayback Machine's *complete* inventory of `dynastytheleague.com/images/*` is a single 2011-02-08 crawl of the 16 icons live that day (all three teams were renamed by 2010, so their files were unreferenced and never captured), and exact-URL CDX queries (both hostname variants, any status), `theleague.us`/`afl-fantasy.com` archives, `mfladdons.com` listings, live-host probes, and web mirror searches were all empty. Brandon then found the **original source PSDs** (900×150 full banners — larger than anything the Wayback had) plus 100×100 circle icons in his Downloads folder. Flattened via `sips -s format png` and wired into config as `{slug}_banner.png` + `{slug}_icon_circle.png`. Brandon's stash also included the **complete original 100×100 logo-button set for every identity** — all 18 legacy `*_icon_circle.png` files were replaced in place with the authentic buttons (previously they were circles improvised by cropping the 300×50 mini-banners). Most were byte-for-byte filename-compatible overwrites (no config change); Drunk Indians moved from `drunk_indians_afl_icon.png` (deleted) to `drunk_indians_icon_circle.png`, and both Midwestside Connection history entries (0010 2011–15, 0011 2019–24) moved from the modern active icon to the vintage `midwestside_icon_circle.png`. Poker in the Rear's button matches the 2012–13 art; the 2015 era keeps its distinct mfladdons-derived crop. With these, **every historical identity in both leagues has authentic art** — the only feed identities not in either config are AFL 2009's two "(open team)" placeholder slots, which is intentional. If art ever looks missing again, check owner's personal files early; the web has nothing pre-2011 for this league.

**Second batch (same day):** full-size banner PSDs restored The Executioners, Rolling Rockers, Amish Rakefighters, and BOYZ II MEN banners (config `banner` upgraded from the 300×50 minis), and three same-name era entries were added for teams whose art changed without a rename: **Pacific Pigskins 2007–2012** (black razorback), **Bring The Pain 2007–2022** (skull & crossbones), **Dark Magicians of Chaos 2007–2022** (classic wordmark) — files named `{slug}_2007_banner.png` / `{slug}_2007_icon_circle.png` (year-suffix convention from `poker_in_the_rear_2015_*`). Same-name history entries fold into the active team's Asset Library card (PR #310 fold logic) while still driving era-correct standings art via `getTeamIdentityForYear`; include `nameMedium`/`nameShort`/`abbrev` in them or historical contexts lose the short names. All source PSDs live in `public/assets/theleague/history/psd/` and are linked as downloads from the `vintage-art-restored` What's New entry. The defending-champion medallion on standings is era-correct now too (standings.astro prefers era identity; falls back to current only for placeholder icons). Third batch (same day) delivered full banners for 11 of those plus AFL Minnesota Road Kill (in-place overwrite of the Wayback mini). Still missing: full banners for **LBer-DeCleaters** and **Devil Dogs**; a logo button for **Generals (2014)**; the 2007–09 team pages (850×420) for everyone but Acer.

**Update 2026-07-03 — same bug hit AFL, plus two sharper traps found fixing it:**

- `backfill-historical-feeds.mjs` is now league-generic: `--league=theleague|afl` (default `theleague`) selects the feeds dir and the current-league history source from `src/config/leagues-data.mjs`'s `LEAGUES` registry — never hardcode a second league's constants into the script. AFL's per-year map (host `www44.myfantasyleague.com` from 2016+, various earlier hosts): 2003: 55011, 2004: 23644, 2005: 29232, 2006: 49793, 2007: 47555, 2008: 13233, 2009: 21465, 2010: 30033, 2011: 36377, 2012: 26792, 2013: 48338, 2014: 40840, 2015: 14236, 2016+: 19621. AFL's contamination was worse than TheLeague's: **2007–2023 (17 seasons)** were wrong, including 2015–2023 literally serving TheLeague's own 13522 data cross-league.

- **`isInvalidFeed()` cannot detect cross-league contamination.** A wrong-league response is a fully well-formed payload — no `.error` field — so `attemptEndpoint`'s "skip if already valid" check treats it as fine forever. Plain (non-`--force`) runs on a contaminated year are a permanent no-op. `--force --year=YYYY` is mandatory for remediation, not just for refreshing.

- **`SIMPLE_ENDPOINTS` does not include `rosters` or `salaryAdjustments`.** After bulk-refixing 17 AFL years, spot-checking turned up 2019 with a *correct* `league.json`/`standings.json` (24 franchises) but a still-contaminated `rosters.json` (16 franchises, the old wrong league) — the backfill script simply never touches those two endpoints. Verify roster/salary files separately with a small inline fetch loop (same pattern as the TheLeague 2010/2011/2015 fix) any time you backfill a year that has them; don't assume "league.json is right" implies "everything for that year is right."

- **Validate by cross-referencing counts, not just IDs.** The fast sanity check that caught the 2019 gap: for every backfilled year, `league.json`'s `franchises.franchise.length` must equal `standings.json`'s `leagueStandings.franchise.length`. A mismatch means one file got refetched with the correct ID and a sibling didn't — a state that "the ID matches" checks alone won't surface.

---

## 2026-07-03 - weeklyResults has TWO payload shapes; the older one silently produced empty scores

**Context:** AFL 2016-2019 regular-season weeks all-play records computed to
garbage/empty — `weekly-results.json`'s `scores` maps were empty for weeks
1-13 of those years, only weeks 14-17 (playoff weeks) had data.

**Insight:** MFL's `TYPE=weeklyResults` response shape depends on era, not
just on whether the week is a playoff week:
- **Modern shape:** `weeklyResults.matchup[]`, each matchup wrapping a
  `franchise[]` pair — this is what every existing normalizer (both
  `fetch-mfl-feeds.mjs` and `backfill-historical-feeds.mjs`) understood.
- **Older archive-year shape (regular-season weeks, pre-2020ish):** a FLAT
  `weeklyResults.franchise[]` with no `matchup` wrapper at all. Playoff weeks
  in the SAME season/year can still be matchup-shaped (MFL apparently only
  flattened the regular-season display, not every week), so a year can be a
  mix of both shapes across its own 17 weeks.

Both normalizers only read `.matchup`, so any week in the flat shape silently
normalized to `{ week, scores: {} }` — no error, no thrown exception, just an
empty week that looked like "no games happened."

**Fix:** extracted a shared `scripts/lib/normalize-weekly-results.mjs` that
reads BOTH shapes per week (adds from `matchup[].franchise[]` AND top-level
`franchise[]`, whichever/however-many are present) and is now imported by
both `fetch-mfl-feeds.mjs` and `backfill-historical-feeds.mjs` so they can't
drift apart again. As with other MFL single-item quirks, both `matchup` and
`franchise` may arrive as a bare object instead of an array when there's only
one — normalize with `Array.isArray ? x : [x]` before iterating.

**Recommendation:** any time a season's derived stat (all-play, VBD, etc.)
looks suspiciously flat or zero for older years, check whether the *source*
week data is actually flat-shaped before assuming the derivation logic itself
is broken — sanity-check with `Object.keys(week.scores).length` across all 17
weeks of the affected year, not just week 1.

---

## 2026-07-04 - `weeklyResults` Payload Shape Varies THREE Ways, Not Just Two — and Backfill `--force` Has a Blast Radius Beyond Weekly Scores

**Context:** Auditing TheLeague's `weekly-results.json` for the same flat-shape bug already found and fixed in AFL (see the 2026-07-02/03 entries above — that fix added `scripts/lib/normalize-weekly-results.mjs`, shared by `fetch-mfl-feeds.mjs` and `backfill-historical-feeds.mjs`). Ported the shared normalizer to TheLeague and found the bug is not one shape variant but three, all silently dropping real scores under the old per-script inline normalizers:

1. **Flat archive-year shape** (the original AFL finding): `weeklyResults.franchise[]` with no `matchup[]` wrapper — hit TheLeague's week 17 for 2007–2018.
2. **Whole weeks missing from the raw feed entirely** — not a shape bug, a fetch gap. 2019–2024 raw files had as few as 5 of 17 weeks on disk (transient fetch failures were silently `continue`d past, never retried). Only fixable by refetching, not by re-normalizing local raw.
3. **Mixed shape within a single week** — some 2025+ weeks carry BOTH a `matchup[]` (paired teams) AND a separate flat `weeklyResults.franchise[]` for teams with no pairing that week (e.g. a playoff bye). The old normalizer only read `matchup`, so paired teams scored fine but the bye team's real score vanished. `normalizeWeeklyResults()` now reads both structures unconditionally and merges by franchise ID.

**A quiet trap in the old normalizers, not just missing shapes:** the pre-fix inline code computed `Number(team.score) || 0` with no null check, so a franchise entry present in the payload but genuinely lacking a `score` field (true of an unplayed future season, e.g. auditing 2026 in July before the NFL season starts) still produced a fake `0` — making an empty season look "fully scored." The shared normalizer's `addFranchise()` requires `team.score != null` before writing anything, so a season with no real data now correctly reports zero scored weeks instead of a wall of zeroes.

**The `backfill-historical-feeds.mjs --force --year=YYYY` blast radius:** there's no per-feed-type flag — `--force` refetches league, standings, schedule, transactions, draftResults, auctionResults, playoffBrackets, AND weekly-results together for that year. Used it to patch missing weekly-results weeks for 2019–2024, but `backfill`'s `playoffBrackets` fetch is a **shallow single call** (`TYPE=playoffBrackets` metadata list only) while `fetch-mfl-feeds.mjs`'s is a **two-step fetch** (metadata, then per-bracket `TYPE=playoffBracket&BRACKET_ID=X` detail merged into a `brackets: {...}` object). Re-running `--force` on years that already had the rich two-step data replaced it with the shallow version, silently breaking `thirdPlace` resolution and `playoffRound`/`playoffBracket` labels in `compute-franchise-history.mjs`'s derived output for 2020 and 2023. Caught it by diffing the derived `franchise-history.json`'s `thirdPlace` field before/after — a value flipping to `null` for a year outside the intended fix is the tell. Fixed by `git checkout HEAD --` on every non-weekly-results file the `--force` run touched, then regenerating derived data from the untouched originals.

**Rule of thumb:** when using `--force --year=YYYY` to patch one feed type, diff `git status` for that year afterward and revert anything you didn't mean to touch — don't assume `--force` is scoped to your target.

---

## 2026-07-04 - Off-Season `projectedScores` Ships an Empty-Field Object, and Shared Utils Must Normalize (Not Just Call Sites)

**Context:** `/theleague/matchup-data` (SSR debug page) threw a 500 `TypeError: playerScores is not iterable` in July. It imports the committed `data/theleague/mfl-feeds/2025/projectedScores.json`.

**Insight:** Two nuances beyond the known single-vs-array quirk:

1. **The "zero entries" off-season shape is a bare object with EMPTY-STRING fields**, not a missing key or empty string: `{"projectedScores": {"week": "23", "playerScore": {"id": "", "score": ""}}}`. So `data?.projectedScores?.playerScore || []` does NOT protect you — the object is truthy, and `for...of` over it throws. The daily sync overwrites this feed year-round, so any page that renders fine in-season can start 500ing the day the season ends.

2. **The crash was in the shared util, not the page.** `matchup-data.astro` dutifully did the `Array.isArray` dance for its own maps, then called `getTeamProjection()` which iterated the raw field directly. Normalizing at call sites gives false confidence — the normalization belongs INSIDE the shared utility so every consumer is covered.

**Evidence:** `src/utils/mfl-normalize.ts` now exports the shared `asArray()`; it's applied in `projections.ts`, `mfl-matchup-api.ts#getProjectedScores` (the live-API twin of this bug, previously masked by a caller's try/catch), `lineup-data-builder.ts`, and `matchup-data.astro`, and it replaces the former private copies in `afl-structure.ts` / `afl-player-scoring.ts`. Regression suite: `tests/projections.test.ts` — includes the exact off-season fixture.

**Recommendation:** When consuming raw MFL feed shapes in TypeScript, import `asArray` from `src/utils/mfl-normalize.ts` (node scripts: `scripts/lib/normalize-weekly-results.mjs#toArray`) and widen the input types to `T[] | T`. Filter empties by field presence (`if (player.id && player.score)`) since the empty-object sentinel survives `asArray`. Do not reuse `asArray` for scalar lists — it drops falsy values by design.

---

## 2026-07-08 - MFL Never Exposes the *Scheduled* Draft/Calendar Time; Derive It From Completed Drafts

**Context:** Our AFL calendar (`src/data/afl-fantasy/league-events.json`) hard-coded both conference drafts at 9:00 AM. The commish reported the American League draft time was wrong, and MFL is the source of truth.

**Insight:** There is **no unauthenticated MFL export that returns a scheduled draft or calendar time.**
- `TYPE=calendar&L=<id>&JSON=1` → `error: "API requires logged in user"` (needs the commish `MFL_USER_ID` cookie or an `APIKEY`; our stored commish creds are scoped to contract writes only, so we don't use them here).
- `TYPE=draftResults` on a **not-yet-held** draft returns picks with **empty `timestamp` fields**, and the static-XML root `timestamp` is the **file-generation time** (when the draft order was set), *not* the scheduled start — the two conference units were 169 s apart, which gave it away.
- The live-draft start time lives only in the commissioner web UI (Setup → Live Draft) + the League Calendar; neither is writable via the import API.

**How to get the real time:** pull a **completed** past season's `draftResults` and read the **first pick's `timestamp`** per `draftUnit`. Across 2023–2025 the AFL first picks clustered tightly:
- **`CONFERENCE00` (American League, live draft)** → first pick ~12:31 / 12:59 / 12:38 PM PT → scheduled **12:30 PM PT Saturday**.
- **`CONFERENCE01` (National League, email/slow draft)** → first picks 9:50 / 11:32 / 10:38 AM → consistent with a **9:00 AM PT Sunday** start (picks trickle after).

AFL is one MFL league (`19621`) with two draft units keyed `CONFERENCE00` (franchises 0001–0012) and `CONFERENCE01` (0013–0024).

**Also — a calendar window-close date is NOT necessarily the official rule deadline.** MFL "Select Keepers" closed **Jul 20**, but the AFL constitution's keeper deadline is **Jul 15** (Jul 20 was a soft buffer; the commish later moved MFL to Jul 15 @ 8:45 PM to match). When MFL and the constitution disagree on a *deadline*, confirm with the commish — MFL is authoritative for *official data* (rosters, scores), not necessarily for commish-configured buffer windows.

---

## 2026-07-14 - API Routes Are League-Blind Unless They Resolve Per-League Config From the Session's `leagueId` — Franchise IDs Collide Across Leagues

**Context:** `/api/trades/pending` resolved franchise names/icons (and draft-pick
"via" abbrevs) from a module-level map built from `theleague.config.json`. On the
AFL site an offer to Team Minty Fresh (AFL `0003`) displayed as "Maverick"
(TheLeague `0003`) in the trade alert modal.

**Insight:** Franchise IDs are per-league sequence numbers (`0001`, `0002`, …)
that collide across leagues, so any ID→team lookup keyed on a single league's
config is silently wrong on the other site. Server API routes can't use
`getLeagueContext(Astro.url)` — `/api/...` paths carry no league segment, and
`getLeagueByPath` falls back to the default league (TheLeague). The league
identity for an API request lives in the **session JWT** (`user.leagueId`);
select per-league config with it (compare against `LEAGUES[...].id` from the
registry, never a literal id). Three sub-gotchas fixed together:
- **Year clock:** AFL's MFL league year rolls over June 1 (`getAflLeagueYear()`),
  not TheLeague's Feb 14 (`getCurrentLeagueYear()`) — an AFL API route using the
  TheLeague clock queries the wrong MFL year from Feb 14 to June 1. Worse, the
  read path and write path must agree: pending.ts on the AFL clock while
  respond.ts/submit.ts stayed on TheLeague's would show trades whose
  accept/reject POSTs a `TRADE_ID` into a season that doesn't contain it. Use
  `getLeagueYearForMflId(user.leagueId)` (`src/utils/league-year.ts`) in every
  trade route so all three share one clock.
- **Schefter rumor intake is TheLeague-only:** `reportOwnerTrades()` writes to
  the shared `schefter:trade_offers:owner_reports` hash keyed only by MFL
  `trade_id`, and the scanner (`scripts/schefter-rumor-scan.mjs`,
  `LEAGUE_ID='13522'`) resolves franchises against TheLeague's config. Feeding
  it AFL rows would surface AFL trades as the wrong TheLeague teams. The gate
  lives INSIDE `reportOwnerTrades` (required `leagueId` param, no-op unless
  TheLeague) so call sites can't forget it — the first fix gated only
  pending.ts and a reviewer caught submit.ts still leaking.
- The global player map (`getPlayerMap`) is fine to share — MFL player IDs are
  global across leagues; only *franchise* lookups need league scoping.

**Recommendation:** When touching any `src/pages/api/` route that renders team
names/icons or writes to league-scoped storage, grep it for
`theleague.config.json` and a hardcoded `'13522'` fallback — both are the
league-blind smell. Regression test: `tests/trades-pending-league-teams.test.ts`.

**Evidence:** `src/pages/api/trades/{pending,respond,submit}.ts` (fixed
2026-07-14), `src/utils/owner-trade-reports.ts`, `src/config/leagues-data.mjs`.

## 2026-07-15 - Session `leagueId` Is the WRONG League Signal for Write Endpoints Called by League-Scoped Pages — Pin by Route Path

**Context:** Phase 2 registry sweep merged `api/lineup.ts` + `api/afl-fantasy/lineup.ts` into one implementation. First iteration resolved the league from `user.leagueId` (per the 2026-07-14 insight above). Review caught a real regression: `/theleague/lineup` gates only on `franchiseId` — not session league — so a dual-league owner holding an AFL session legitimately uses that page, and session-resolution would have silently submitted their TheLeague starters as their **AFL** lineup (a cross-league write).

**Insight:** The 2026-07-14 rule ("select per-league config from the session's leagueId") is right for *league-scoped storage and rendering*, but wrong when a route's callers are league-specific PAGES whose league can differ from the session league. For those, the **route path carries the league intent** — pin it there (`createLineupRoute(slug)` factory in `src/utils/lineup-route.ts`, instantiated by both paths). Rule of thumb: session `leagueId` answers "which league is this user scoped to?"; the route path answers "which league is this page operating on?" — for MFL writes, the page's league wins because the user's MFL cookie is account-global and works for any league they own a franchise in.

**Related hardening from the same review:** `/api/auth/login` passes the client-supplied `leagueId` through into the JWT (`mflResponse.leagueId || leagueId || ''`), so sessions with arbitrary non-registry leagueIds are mintable. Write endpoints that DO use session league (cut-player) must fail loudly (400) on a non-registry leagueId rather than guessing a host — never silently redirect a destructive write to a fallback league.

**Evidence:** `src/utils/lineup-route.ts`, `tests/lineup-route-merge.test.ts` (cross-league cases), `src/pages/api/cut-player.ts` (unknown-league guard), PR #439.

## 2026-07-15 - `PUBLIC_MFL_HOST` / `PUBLIC_MFL_LEAGUE_ID` Are TheLeague-Scoped Globals — Never Read Them on AFL Pages

**Context:** `afl-fantasy/playoffs.astro` built its live-scoring polls and options links from `import.meta.env.PUBLIC_MFL_HOST || <fallback>`. Fixing only the fallback (www49 → registry AFL host) was dead code: those env vars are set for TheLeague (the shared layout/header and `utils/playoffs.ts` rely on them), so the env branch always won in deployment and AFL links kept pointing at TheLeague's MFL server.

**Insight:** Treat `PUBLIC_MFL_HOST`/`PUBLIC_MFL_LEAGUE_ID` as TheLeague's values. A non-default-league page must read its host/id from the registry directly and deliberately ignore those env vars. More generally: when "fixing a fallback," check whether the primary branch (env override) is also league-wrong — otherwise the fix never executes.

**Evidence:** `src/pages/afl-fantasy/playoffs.astro` (fixed 2026-07-15, PR #439).

## 2026-07-15 - MFL Player Photos: www49 Is the Only VERIFIED Photo Host — Don't "Fix" Photo URLs to Per-League Hosts

**Context:** The registry sweep initially made `getPlayerImageUrl`/`getPlayerHeadshot` per-league (AFL → www44). Review flagged the risk: whether `www44.myfantasyleague.com` serves the `/player_photos_2010/` and `/player_photos_big_2014/` static paths was never verified (dev-environment egress to myfantasyleague.com is proxy-blocked), while www49 photo URLs demonstrably work in production for BOTH leagues — every committed data file (including AFL identity maps and AFLActionModal's fallback) uses www49.

**Insight:** Player photos are pinned to one canonical `MFL_PHOTO_HOST` (the default league's registry host) in `src/constants/roster-constants.ts` and `scripts/update-salary-averages.mjs`. This is intentionally NOT per-league. If a future session has MFL egress: fetch the same player photo from www49 and www44, compare status/bytes, and either document host-agnosticism or make it per-league — until then, switching AFL photo fallbacks to www44 risks replacing working images with 404s.

**Evidence:** `src/constants/roster-constants.ts` `MFL_PHOTO_HOST` comment, PR #439 review round.

## 2026-07-17 - "Has the Draft Happened?" Cannot Be Inferred From draftResults Existing — Check for Real Player IDs

**Context:** Seasonal framing for the draft-order pages ("predictor" in-season, "official" post-playoffs, "drafted" after the rookie draft) needs a reliable draft-conducted signal. The naive check — `draftResults.json` exists / has `draftPick` entries — is wrong twice over.

**Insight:** Two traps: (1) MFL can emit `draftResults` with STUBBED pick slots before the draft (rows carrying `round`/`pick`/`franchise` but an empty or placeholder `player` field), so presence of pick rows ≠ draft happened; only a pick whose `player` is a real numeric id counts as a made selection. (2) The year window: between the spring rookie draft and Labor Day, `getNextDraftYear()` still returns the just-completed draft's year — so "the draft for nextYear is already conducted" is a real state every page consuming that helper must handle (~4 months of the calendar).

**Recommendation:** Use `isDraftConducted(draftResultsData)` from `src/utils/draft-utils.ts` (checks `/^\d+$/` on `player`) rather than re-deriving. Phase logic for order framing: `isDraftConducted` → drafted; else `isLeagueDraftOrderFinal` (champion + all 3 toilet bowl comp slots) → official; else projected. AFL equivalent: `isDraftOrderFinal` in `src/utils/afl-draft-utils.ts` (both conference champs + all 5 NIT positions). See CLAUDE.md "Draft order framing" for the framing rule itself.

**Evidence:** `tests/draft-order-phase.test.ts`, `data/theleague/mfl-feeds/2026/draftResults.json` (51 real picks), `src/pages/theleague/draft/order.astro` phase switch.

## 2026-07-19 - `export?TYPE=myleagues&JSON=1` Returns TWO Different Wrapper Keys — Accept Both

**Context:** The autocut save endpoint verifies the owner's MFL credential at save time with the cheap authenticated `myleagues` read.

**Insight:** The same export endpoint wraps its response as `{"myleagues":{"league":[...]}}` in some cases and `{"leagues":{"league":[...]}}` in others (the two earlier myleagues entries in this file each show one shape — both are real, from the same endpoint). Code that destructures only one wrapper key intermittently sees "no leagues" for an authenticated user.

**Recommendation:** Always read `data?.myleagues?.league ?? data?.leagues?.league ?? []`. Also remember the single-league case may be an object, not an array — normalize before iterating.

**Evidence:** `src/pages/api/autocut-list.ts` (credential verification read, ~line 52); prior entries "The `myleagues` API Returns Franchise ID" and "MFL Custom Pages Can Run JavaScript" (point 3) in this file.

## 2026-07-21 - ADP `IS_KEEPER` Takes League-Type LETTER Codes — Numeric Values Are Silently Ignored

**Context:** The cut-watch combined-value blend needed genuinely different redraft and dynasty ADP. Diffing the committed feeds revealed `adp-redraft.json` and `adp-dynasty.json` were data-identical (all 341 rows, same `averagePick`), and had been since the fetch was written.

**Insight:** `export?TYPE=adp` filters league type via `IS_KEEPER` with letter codes — `N` (redraft/non-keeper), `K` (keeper), `D` (dynasty), `R` (rookie-only) — NOT `0`/`1`. A numeric value or an omitted param is silently ignored and returns the unfiltered all-leagues aggregate, so both "slices" were the same dataset and every dynasty-ADP consumer (hero casting, best-available, cut-watch blend) was actually reading mixed data. MFL rejects nothing — there is no error signal at all.

**Recommendation:** `scripts/fetch-adp.mjs` now sends `IS_KEEPER=N` / `IS_KEEPER=D` and warns loudly (`::warning::`) when both payloads fingerprint identical — treat that warning as "the filter regressed again," not noise. Related endpoint worth knowing: `TYPE=aav` returns average AUCTION values with the same filter params — arguably the better value signal for a salary-cap auction league.

**Production verdict (2026-07-21, same day):** the first scheduled fetches proved the codes HALF right — `IS_KEEPER=N` is accepted and returns data, but `IS_KEEPER=D` is REJECTED with an HTTP-200 body of `{"error":{"$t":"Invalid value for IS_KEEPER"}}`, which the roster-sync cron then committed over BOTH leagues' `adp-dynasty.json`, breaking every dynasty-ADP consumer and the `afl-hero-casting` test on every PR merge ref. Two lessons: (1) an MFL "success" response can be an error payload — both fetch scripts now carry an error-payload guard (`writeOut` in fetch-mfl-feeds.mjs, the fetch loop in fetch-adp.mjs) that refuses to overwrite a committed feed with a payload carrying `error` or missing `adp.player`; never remove it. (2) The correct dynasty letter code is still UNVERIFIED (`K`? something else? MFL egress is proxy-blocked from dev sandboxes) — until someone probes live, the dynasty fetch fails loudly every run and the committed file stays at its last good (unfiltered-aggregate) state.

**Evidence:** `scripts/fetch-adp.mjs` (endpoints + guards), `scripts/fetch-mfl-feeds.mjs#writeOut`, error payloads committed to main by `chore: sync rosters` commits f81f049/213d418 on 2026-07-21, restored in PR #467.

---

## 2026-08-09 - leagueStandings ALL=1 Recovers Columns the League-Year Never Configured

**Context:** AFL 2010–2022 committed standings.json had no `pf`/`pa` — only `avgpf`/`avgpa` — so the franchises index approximated career points.

**Insight:** The plain `TYPE=leagueStandings` export returns only the columns that league-year had *configured* on its standings page, and refetching never changes that. Adding `ALL=1` returns the full column set for archive years — `pf`, `pa` (2013+), `vp`, `confpct`, `divpct`, and the `h2ht` that 2019–2022 were missing. `scripts/backfill-standings-points.mjs` (+ its request-file-triggered workflow) does a standings-only backfill this way, gated on every franchise's `h2hw`/`h2hl`/`h2ht`/`divwlt` values matching the committed feed — franchise *ids* (0001…) are generic across all MFL leagues and prove nothing.

**Trap that looked like wrong-league data:** for 2010–2012, exact `pf` came back exactly 17/18 of `avgpf × (h2hw+h2hl+h2ht)` on all 24 franchises (spread <0.001). Those seasons played 18 H2H games in a 17-week span (one double-header week), and `avgpf` divides by weeks, not games — so the site's old approximation ran ~5.9% high. A tight, uniform ratio across every franchise means a denominator mismatch in the *approximation*, not foreign data; records matching the committed feed is the reliable identity check. 2003 has no points data at all on MFL (`pf` ".00" even with ALL=1).

**Confidence: High** — verified by dry-run + written backfill across all 14 target years, full unit suite green.

---

## 2026-08-10 - `weekly-results-raw` Can't See Free Agents — `playerScores&W=YTD` Is the Only Full-Pool Source

> **Note (2026-08-10, same day):** the keeper report card dropped
> points-over-replacement for fixed backup credits (see
> `features/keeper-report-card.md`), so the `playerScores-ytd` fetch entry was
> removed from `fetch-mfl-feeds.mjs` — nothing consumed it.
>
> **Restored 2026-09-15**, and the "Unverified" caveat at the bottom of this
> entry is now settled: `W=YTD` was probed live in-season against BOTH leagues
> and returns real season-to-date totals for the whole pool, free agents
> included (484 rows each, week 1 of 2026). The Free Agents pages' points
> column is the consumer. Two things that entry could not know:
>
> - **Before a season's first game, `W=YTD` answers with a SINGLE BLANK ROW**
>   (`{ id: '', score: '' }`), not an empty list. The old guard counted rows,
>   so that placeholder passed it and got committed over both leagues' feeds
>   in the offseason. The guard now requires a row with a real id AND a
>   positive score.
> - **The weekly sum is not a lesser version of this feed, it is a wrong
>   one.** A franchise appears in two matchups in a doubleheader week, so
>   summing player scores across `weekly-results-raw` matchups bills the same
>   performance twice: all 260 of TheLeague's scored 2026 players came out at
>   exactly 2x their real total, and Khalil Shakir's 9.00 shipped on the AFL
>   page as 18.0. Never fall back from YTD to that sum — show nothing instead.
>   (A rate over it survives, because the double cancels.)

**Context:** The keeper report card needed replacement level ("what would a freely available player at this slot have returned?"), which by definition is set by players *nobody rostered*.

**Insight:** `weekly-results-raw.json` records a player's score only for weeks he sat on some roster, so the free-agent pool is structurally invisible in it — you cannot compute replacement level, positional scarcity, or "best available" from that feed no matter how you slice it. Symptom when you try: the pool at thin positions comes up *shorter than the number of startable slots* (2025 had 21 QBs, 13 kickers and 18 defenses rostered 8+ weeks against 12 starting slots each in a 12-team pool), so a rank-based baseline clamps onto the worst player anyone happened to keep and biases replacement upward. The committed `playerScores.json` is **one week only** (`W` defaults to the current week). `TYPE=playerScores&W=YTD` returns season totals for every player in the pool; it was briefly fetched as `playerScores-ytd.json` in `scripts/fetch-mfl-feeds.mjs` (recover that fetch entry from git history if a future feature needs it).

**Caveat:** the YTD payload carries totals with **no games-played field**, so it can't be normalised per week — treat its totals as full-season and divide by `maxCompletedWeek` when you need a rate.

**Recommendation:** Any future feature reasoning about scarcity, replacement, or waiver-wire value must use the YTD feed and fall back visibly (not silently) when it's absent — the removed PoR implementation did this with a `replacementFromFullPool` summary flag driving an on-page note rather than letting an estimated baseline pass as fact; copy that pattern. Guard the fetch's parser against MFL's HTTP-200 error bodies so a rejected `W=YTD` can't overwrite a good committed feed (the deleted entry's parser refused zero-row payloads).

**Unverified at the time, SETTLED 2026-09-15:** MFL egress is proxy-blocked from Claude Code *web* sandboxes (`CONNECT tunnel failed, response 403` for `www44.myfantasyleague.com` — same block noted in the `IS_KEEPER` entry above), which is why `W=YTD` sat unprobed for five weeks. A **local desktop session reaches MFL directly** — a plain `curl` from Bash works — so the probe is one command there, and the browser pane is a second path when it is not. Don't burn time on it from a web session (check `$HTTPS_PROXY/__agentproxy/status` and move on), but don't assume the block applies locally either.

---

## 2026-08-12 - Seed-Only Playoff Brackets Are Fully Recoverable From `schedule.json` — and Bracket IDs Lie

**Context:** `/afl-fantasy/playoffs` rendered "Bracket data not available" for every season before 2024. The 2026-05-10 entry above documents *why* (pre-2020 `playoffBracket` returns seeds only) and recommends `weeklyResults` as the fallback for identifying the championship game. That recommendation is right as far as it goes, but it recovers one game per season. The whole postseason is recoverable.

**Insight 1 — the games were never missing; only the structure was.** `schedule.json` carries every playoff week fully scored for every season on record. What the seed-only export withholds is solely the mapping of games→brackets. Reconstruct it by walking the schedule as a single-elimination tournament seeded with the qualifying field, and emit MFL's own `brackets` shape so the existing renderer consumes it unchanged. This recovered 19 seasons × every declared bracket (championship, NIT, and all consolation/placement brackets) — roughly 40 games a season, versus one from the `weeklyResults` approach.

**Insight 2 — `bracketWinnerTitle` is NOT a finishing position.** The AFL wrote custom titles into its brackets for years ("#1 Pick in 2nd Round", "*NIT 3rd Place or 6th Place", "3rd Place"), and MFL's own results page renders a custom title as a placement it does not mean. That is why MFL lists 2005's Da Dangsters as **2nd** when they actually finished **3rd** — they won the AFL Losers Bracket, whose winner takes third; second is the title-game loser. Never derive standings, placements, or awards from this field. Only the games are trustworthy. (A guard test greps the reconstruction script to keep the string out.)

**Insight 3 — bracket IDs do not mean the same thing across seasons.** The 2026-05-10 entry says "Bracket ID `1` is always the league championship bracket." That is true in the sense that bracket 1 is always the *title*, but its **shape changes**: 2003-2017 bracket 1 IS the 8-team field (three rounds); from 2018 it is only the 2-team FINAL, fed by separate "AL Championship" / "NL Championship" brackets. Reading bracket 1 as the field in the modern era seeds a walk with the top ONE team per conference and produces the wrong champion. The NIT moves too — bracket 3 in 2005, 4 in 2006, 5 in 2007-2017, 6 from 2018 — and ids 2/3 are the conference brackets only in the modern era (in 2005 they are the AFL Losers Bracket and the NIT). Classify by bracket **name**, never by an id range (`src/utils/afl-bracket-kind.mjs`).

**Insight 4 — the standings row order does not always describe the playoff field.** `leagueStandings` rows are the official final order (see the 2026-08-11 entry), but "who qualified" is a different question. In 2004 and 2011 the AFL ran six divisions into an eight-team bracket, so division winners took most of the slots and teams *outside the top eight* qualified ahead of better records (2011 seeded a 8-10 team). Any code that infers a playoff field from standings order must be able to detect its own failure — a seeded walk that finds only some of its opening games with teams left idle is the tell.

**Insight 5 — archived schedules contain rows that are not games.** 2012 week 14 has an outright `0023 vs 0023` self-matchup (an MFL bye row); 2013, 2014 and 2015 week 14 each carry a stray extra matchup pairing two teams already scheduled that week. Left in, they render as phantom games — 2012 showed five quarterfinals, one of them a team playing itself. Filter self-matchups, and treat a franchise appearing twice in one round as a data artifact, not a tournament.

**Evidence:**
- `scripts/reconstruct-afl-playoff-brackets.mjs` (`walkBracket`, `pruneRound`, `reconstructConsolation`, `searchChampionshipField`)
- `data/afl-fantasy/derived/reconstructed-playoff-brackets.json` — output, never written into `mfl-feeds/`
- `tests/afl-reconstructed-brackets.test.ts` — asserts every scored game in the playoff weeks lands in exactly one bracket
- `tests/afl-bracket-kind.test.ts` — runs the name classifier over every committed feed

**Recommendation:** Before concluding an MFL export "doesn't have" historical data, check whether the underlying games exist in `schedule.json` and only the grouping is missing. That was true here for twenty seasons across four different bracket families.

---

## 2026-08-12 - MFL's Schedule Export Is Owner-Gated, And Its Archives Are Partial

> **CORRECTED 2026-08-16 — point 2 below was WRONG, and it was the confident
> kind of wrong.** "The archives are partial and this is final. Do not
> re-litigate this." was written after an exhaustive audit of the EXPORT API,
> and it held for that surface. It did not hold for the site. Every one of
> 2007-2019 was recovered in full from the authenticated *rendered* schedule
> view ("Fantasy Schedule → By Franchise"), which prints games the export
> refuses to. See the 2026-08-16 section below. Read point 1 — it is still
> exactly right — then read the correction. Leaving the original text intact
> deliberately: the reasoning was sound and the conclusion was still false,
> which is the lesson.

**Context:** The AFL's 2007-2019 regular-season head-to-head pairings were
missing. Rivalry pages need them; nothing else in any committed feed carries an
opponent (`weekly-results.json` is `{franchiseId: score}`). Establishing whether
MFL still had them took six workflow runs and produced three wrong answers
first, so the method matters as much as the result.

**Insight — two separate facts, both load-bearing:**

1. **`TYPE=schedule` is private-league gated.** MFL's own docs say "Private
   league access restricted to league owners." An unauthenticated request does
   NOT error — it returns the week skeleton with matchups stripped
   (`{"week":"1"}`, no `matchup` key), which is byte-for-byte indistinguishable
   from "MFL no longer has this data." Every request we had ever made was
   anonymous. Adding `APIKEY` immediately recovered 2024 and 2025 schedules that
   had never been fetchable. **`APIKEY` authenticates the export API only — HTML
   pages still answer as `Guest ( Login )`.**

2. **Even authenticated, the archives are partial, and this is final.** Per-week
   audit across all 13 seasons: 2007-2011 and 2016-2019 hold only weeks 14-17;
   2012-2015 hold 14 of 17 (missing weeks 1-3). Identical results from
   season-wide, per-week, `ALL=1`, XML, and `liveScoring`. The rendered
   "Weekly Results" page returns 35-49KB for an empty week with ZERO matchup
   rows. There is no second source. Do not re-litigate this.

**Three false negatives/positives worth learning from:**

- Concluding "the data is gone" from two empty responses on ONE endpoint. It was
  an auth problem, not an absence.
- A detector that looked for `F=####` links in the HTML, found none, and was read
  as proof of absence — too weak; schedule tables print team NAMES.
- A detector that counted franchise names anywhere on the page and scored 24/24
  — on the **transactions** page, whose filter menus list every team, reached via
  a *guessed* `O=03`. This one produced a confident, wrong "the games are there".

**Recommendation:** When probing an undocumented surface, (a) send credentials
before concluding absence — a stripped payload and a missing one look identical;
(b) discover URLs from the site's own navigation rather than guessing option
codes; (c) make the positive test specific to the thing you want (a scoreboard
signature: two different team names within a short span containing a decimal
score), because a loose test on the wrong page is how you get a confident wrong
answer; and (d) treat HTTP 429 as INCONCLUSIVE, never as zero — MFL rate-limits
hard and a 429 body is 4 bytes.

**Evidence:** `scripts/audit-mfl-schedule-availability.mjs` (per-season, per-week,
with the strict HTML test), surfaced by the backfill workflow whenever gaps
remain. `franchise-history.json#h2hCoverage` records the shortfall per season so
the UI can state it precisely rather than blanket-claiming "postseason only",
which is wrong for 2012-2015.

## 2026-08-16 - Archived Regular Seasons Are Recoverable From the Rendered Schedule View — And MFL Can Serve FABRICATED Pairings

**Context:** Follow-on from the 2026-08-12 entry, which concluded the AFL's
2007-2019 regular-season pairings were gone. They were not. All thirteen
seasons plus 2007-2009 were recovered, taking the AFL from 2,763 to 5,507
head-to-head games. Two findings, and the second is the dangerous one.

**1. The rendered schedule view holds what the export does not.**
`TYPE=schedule` returns archived regular-season weeks with matchups stripped
even WITH `APIKEY`. But the site's own "Fantasy Schedule → By Franchise" page,
viewed by a logged-in league member, prints every game as
`W @CSKA (153.96-105.19)` — result, `@` for away, opponent, own score, their
score. Pasting that table into a text file and parsing it recovers the season
exactly. Two independent surfaces, two different answers, same credentials:
**an export saying "no" is evidence about the export, not about MFL.**

The parser is `scripts/recover-afl-schedule-from-html.mjs`. What the AFL's own
archives threw at it, each found by a season that would not parse — expect more:

- Rows keyed by team NAME (2013-2015) or by ABBREVIATION (2011, 2009).
- Mixed-case (`boo`, `Chat`) and punctuated (`St.`) abbreviations.
- Franchises with NO abbrev in `league.json`, where MFL generates the opponent
  label from the name in two shapes *in the same table*: the name truncated
  (`Fullyba`, `Chatmas`) and the name's initials (`TBB`, `DMTI`, `420A` — a
  leading numeric word is kept whole). 2008 has no abbrevs at all, all 24.
- A header row that arrived as `ranchise/Week`, having lost its first
  character — so the header is found by SHAPE (every cell after the first is a
  number), never by its label.
- Pastes truncated mid-token, missing only the final `)`.
- Doubleheader weeks: one score, two opponents, so a franchise's weekly cell
  holds two games separated by a newline while TABs separate weeks. Weeks come
  from the TAB layout; the score-join against `weekly-results.json` is a
  cross-check, not the primary signal (2015's weekly-results has no scores at
  all for weeks 1-3).

**2. MFL served 46 regular-season matchups per season for 2012-2015 whose
SCORES were correct and whose OPPONENTS were invented.**

This is worse than missing data. It validates against every cheap check: the
scores agree with `weekly-results.json` exactly, each franchise appears once
per week, and the weeks are real. Three things exposed it:

- All four seasons had byte-identical per-week matchup counts
  (8,8,12,6,5,2,2,1,1,1 for weeks 4-13). Four different NFL seasons cannot
  share a game-count shape by chance.
- In every week, `matchups × 2 === franchises holding a score that week` —
  the fingerprint of pairing off whoever has a score, not of a real schedule
  partially surviving.
- 2012 was impossible on its own terms: franchise 0003 collected 7 wins from a
  46-game subset against an official season total of 6. **A subset of a season
  can never out-count the season.** That check is cheap and worth running on
  any partial feed.

**The arbiter is the standings, and it is decisive.** MFL computes `h2hwlt`
from the true schedule, so a recovered season is required to reproduce all 24
records AND every franchise's official games-played exactly. Once it does,
any stored game the recovery contradicts can be tested: swap it in, and if a
franchise's record moves, that game cannot be real. 24 of 2015's 46 were
refuted that way; 2013, 2014 and 2012 refuted 29, 28 and 27. Twenty-four
simultaneous record constraints cannot come out right by accident, which is
what makes this stronger than spot-checking games.

**Do not let a "MFL wins" rule stand unconditionally.** The obvious policy —
never overwrite MFL's own data — would have preserved fabricated pairings and
rejected the real schedule. The recovery script arbitrates instead: contested
games are decided by the records, and if NOTHING is refuted it fails rather
than overwriting on a hunch.

**Recommendation:** (a) When an export says data is absent, try the rendered
page before concluding anything — they disagree. (b) Never trust a partial
archived feed's *pairings* just because its *scores* check out; score
agreement is not pairing agreement. (c) Reconcile against `leagueStandings`,
which is the only independent witness to who actually played whom. (d) Watch
for a repeated structural shape across seasons — it means a generator, not
history.

**Evidence:** `scripts/recover-afl-schedule-from-html.mjs` (parser +
arbitration), `scripts/purge-fabricated-afl-schedule-weeks.mjs` (evidence-gated
removal for any season no paste replaced — currently flags nothing),
`tests/afl-schedule-recovery.test.ts` (replays every recovered season and
asserts all 24 W-L-T against MFL's standings, so a silent corruption fails CI).
Sources are committed under `data/afl-fantasy/schedule-recovery/<year>.txt`.

**Still unrecoverable:** 2003. The league played that season on Yahoo and only
standings were entered into MFL, so no game in any week has a score. There is
nothing behind it — don't spend time, and don't ask for a screenshot.

## 2026-08-20 - `resolveWeekLineup` Reads the Committed Feed From Disk — Tests Passing a Real League Year Assert Against Bot-Synced Data

**Context:** Two tests in `tests/lineup-sources.test.ts` went red on `main`
with no code change: *"does not read that omission as no lineup submitted"*
and *"is told it has no game, not that MFL went silent"*.

**Insight:** `resolveWeekLineup()` calls `loadWeeklyResultsFeedFromDisk()`
internally — it is not a pure function of its arguments. It reads
`data/<league>/mfl-feeds/<leagueYear>/weekly-results-raw.json` from
`process.cwd()`. Any test that passes a real league year is therefore
asserting against whatever the roster-sync bot last committed, and the bot
commits daily.

Both tests set up "MFL's live answer omits this franchise" and asserted that
nothing could vouch for the lineup. True when written. Then the 2026 feed
gained 9 starters for franchise `0001` in week 15, the disk copy legitimately
answered, `lineupReadOk`/`franchiseListed` flipped true, and the tests failed.

The resolver is correct: a disk copy proving a lineup **present** is the
allowed direction of the one-way rule — it is proving a lineup **absent**
that is forbidden — and showing the saved lineup is strictly safer than
rendering a projection fill under an armed submit button. The fixtures were
wrong, not the code.

**Evidence:** Instrumenting the call returned
`{lineupReadOk: true, fromCache: true, starters: 9}` where the test expected
`false`. `franchiseAppearsIn()` correctly returned `false` for `0001` — the
live payload was never the problem.

**Recommendation:** Assertions of the form "nothing can vouch for this" must
use `NO_DISK_FEED_YEAR` (1999 — TheLeague's feeds start at 2007, the AFL's at
2003, so no sync can ever create it). Keep a real year only when the disk
fallback is deliberately the thing under test, and say so in a comment.

More generally: before asserting an absence against a function that touches
`process.cwd()`, check whether a committed feed can answer on your behalf. A
test that depends on bot-synced data is a scheduled failure, and it lands on
`main` rather than on the PR that caused it.
---

## 2026-08-21 - `playerRanks` and `adp` MUST Go to `api.myfantasyleague.com` — a League Host Answers With an Empty Body

**Context:** Evaluating MFL's own ranking exports as built-in sources for
Import Rankings.

**Insight:** Both `TYPE=playerRanks` and `TYPE=adp` are **host-gated**. Sent to
a league host (`www49.myfantasyleague.com/2026/export?...`) they return:

```json
{"error":{"$t":"Invalid request. This API request must go to api.myfantasyleague.com"}}
```

The dangerous part is how that reads downstream: for `playerRanks` the body
comes back effectively empty, which is indistinguishable from "these rankings
aren't published for this season yet" — a wrong but entirely plausible
conclusion that stops the investigation.

Both work unauthenticated on `api.myfantasyleague.com` and neither needs `L=`:

- `TYPE=playerRanks` — FantasySharks expert ranks. Params: `SOURCE`
  (default `sharks`), `POS`. Returns `rank`, `id`, plus `change` and
  `last_week` for week-over-week movement.
- `TYPE=adp` — real ADP. Params: `PERIOD` (ALL/RECENT/DRAFT/JUNE/JULY/AUG1/
  AUG15/START/MID/PLAYOFF), `FCOUNT`, `IS_PPR`, `IS_KEEPER`, `IS_MOCK`,
  `CUTOFF`, `DETAILS`. Returns `averagePick`, `minPick`, `maxPick`,
  `draftsSelectedIn`, `draftSelPct`.

**Evidence:** The same query returned an error payload on `www49` and full data
on `api` in the same minute.

**Recommendation:** Both key on **global MFL player ids**, so they need no name
matching and resolve to 100% of the pool by construction — strictly better than
any external ranking source for this repo. When an MFL export returns nothing,
check the host before concluding the data doesn't exist.

---

## 2026-08-21 - MFL Team Codes Are Their Own Dialect — Normalize Before Comparing

**Context:** Using NFL team as a tiebreaker when matching external ranking
sources to MFL players.

**Insight:** MFL emits `TBB`, `NOS`, `GBP`, `NEP`, `KCC`, `SFO`, `LVR`, `WAS`,
`JAC`, `HST`, `BLT`, `CLV`, `ARZ` where ESPN, Sleeper and FantasyCalc all emit
`TB`, `NO`, `GB`, `NE`, `KC`, `SF`, `LV`, `WSH`, `JAX`, `HOU`, `BAL`, `CLE`,
`ARI`. Comparing raw strings silently fails for roughly a third of the league —
and it fails *quietly*, as a missing tie-break rather than an error.

`TEAM_CODE_MAP` in `src/utils/nfl-logo.ts` is the canonical map; node scripts
that can't import the `.ts` must mirror it and say so in a comment.

**Recommendation:** Team is a **tiebreaker, never a filter**. Rankings go stale
the moment a player is traded or cut, so a team mismatch must cost a candidate
its confidence boost, not its place in the running — filtering on team drops
every traded player from every import.

---

## 2026-08-27 - myDraftList Auth Model Fully Confirmed Live; draftPlayerPool Restriction Still Needs an Owner Cookie to Settle

**Context:** Designing a "My Draft List" importer/exporter (replacing/extending
`/cr`) for both leagues, all owners, using ONLY the repo's existing
session-JWT-as-`MFL_USER_ID`-cookie write pattern (`cut-player.ts`'s method),
never an APIKEY. This session's egress to `myfantasyleague.com` was NOT
proxy-blocked (contra the "don't burn time curling it" line in this file's
curated head — that may be sandbox-dependent; it worked cleanly here), so
everything below marked "live" is a real unauthenticated request/response
pair captured this session, not inference. No credential of any kind
(`MFL_USER_ID`, `MFL_APIKEY`) exists anywhere in this repo or its env — every
write-shaped question below that needs owner identity is answered with an
exact test spec instead of a result, per the task's explicit no-destructive-
write-without-approval constraint.

### A. Auth model — CONFIRMED

**Import never accepts APIKEY, for any request type, full stop.** This isn't
inferred from a rejection — it's MFL's own docs, verified on the live
`api_info` page (fetched this session):

> "Note that for security reasons, this alternate method does not work for
> import requests, only export. It also does not work for requests that
> require Commissioner access (i.e. it's only valid for owners)."

So the prior entry's "Auth: Owner (MFL_USER_ID cookie or APIKEY)" for
`myDraftList` **import** was wrong — the APIKEY half of that line never
applied to import, for this endpoint or any other. Confirmed independently by
sending a bogus `APIKEY=BOGUSKEY123` on `import?TYPE=myDraftList`: MFL replies
`<error>API Key Validation Failed</error>` — a different error than the
no-cookie case, so MFL still *parses* the param on import (it isn't silently
ignored the way the docs' wording might suggest), but per the docs text it can
never grant write authorization even when valid.

**For export, APIKEY is franchise-bound, not merely league-scoped** — this
resolves the task's open hypothesis. Per the same docs page: "This API key is
tied to a user/franchise/league combination and does not work outside that
context." `tradeBait` is a league-wide report (works for any authorized
viewer); `myDraftList`/`myWatchList` are "for the current franchise" and can
only resolve if the key's bound account actually owns a franchise in that
league. A key that's valid-but-not-franchise-bound-in-this-league (e.g. a
commissioner-only account, or a key generated against a different league)
explains the task's finding #3 (`tradeBait` OK, `myDraftList` "must be an
owner") without needing "APIKEY is only league-scoped" as a hypothesis — the
key format was fine, the bound account just doesn't resolve to an owner here.

**No commissioner impersonation for `myDraftList` (or `myWatchList`).** The
API details page marks `FRANCHISE_ID` impersonation explicitly, per-endpoint,
with the sentence "Commissioner can impersonate owner using FRANCHISE_ID
parameter" — present on `messageBoard`, `keepers`, `poolPicks`,
`survivorPoolPick`. The `myDraftList` and `myWatchList` import entries have
**no such sentence and no `FRANCHISE_ID` parameter listed** — their param
tables are just `L` + `PLAYERS` (`myDraftList`) and `L` + `ADD` + `REMOVE`
(`myWatchList`). A commissioner without their own franchise cannot set another
owner's draft list at all. This matches (and further justifies) the project's
decision to use the real owner's own session-derived `MFL_USER_ID` cookie —
there is no alternate path for this endpoint even for admins.

**Conclusion for our design:** `mflFetch()` with the viewer's own
`MFL_USER_ID` cookie (exactly `cut-player.ts`'s pattern) is not just the
chosen approach, it is the *only* approach MFL exposes for this endpoint.

### B. draftPlayerPool restriction — STILL UNCONFIRMED, exact test below

No official documentation mentions any relationship between `myDraftList` and
`draftPlayerPool` — re-confirmed by grepping the live `api_info` (both the
overview and `STATE=details` pages) for "draft list" / "draftPlayerPool"; zero
hits either way. This is a real gap, not a documented rule we failed to find.
It cannot be settled without a real owner `MFL_USER_ID` cookie performing an
actual (small, reversible) import against a `draftPlayerPool: "Rookie"`
league — no credential available anywhere in this repo/environment, and this
session did not attempt one (destructive write, out of scope per the task's
constraints). **Exact minimal test for the user to run themselves,
in TheLeague (13522, `draftPlayerPool: "Rookie"`):**

```
# 1. SNAPSHOT — capture the owner's current list before touching anything
GET https://www49.myfantasyleague.com/2026/export?TYPE=myDraftList&L=13522&JSON=1
Cookie: MFL_USER_ID=<real owner cookie>
→ save the response body verbatim

# 2. WRITE — a single known-veteran id (confirmed live this session as a
#    real, non-rookie 2026 player: 11936 = Chris Boswell, PK, drafted 2014;
#    any TheLeague roster player with no "status":"R" in TYPE=players works)
POST https://www49.myfantasyleague.com/2026/import?TYPE=myDraftList&L=13522&JSON=1
Cookie: MFL_USER_ID=<same cookie>
Body: PLAYERS=11936

# 3. OBSERVE — the raw response body verbatim. Three distinguishable outcomes:
#    a) <status>OK</status> (or {"status":"OK"} — see section C on why XML is
#       likelier) AND step 4's re-export shows 11936 in the list → ACCEPTED,
#       no pool restriction on write.
#    b) <error>...</error> naming eligibility/pool/rookie → REJECTED outright,
#       hard error.
#    c) <status>OK</status> but step 4's re-export shows the list unchanged
#       or missing 11936 → SILENTLY DROPPED (MFL's `<status>OK</status>`
#       silent-no-op failure mode is already documented elsewhere in this
#       file for other endpoints, so this is a real possible outcome, not a
#       remote one).

# 4. RE-EXPORT to see the actual resulting state (repeat step 1's call)

# 5. RESTORE — re-run step 2 with step 1's original PLAYERS list (or an
#    empty PLAYERS= if the snapshot was empty) to put the owner's real board
#    back, since import is a full overwrite by design.
```

Do not skip step 1 or step 5 — this import type has no partial-update mode,
so any test against a real owner's account destroys their existing list until
restored.

### C. Import response shape — CONFIRMED live (unauthenticated calls only)

**Import ignores `JSON=1` and always answers in XML — this differs from
export, which honors it.** Captured live, same host, same league, same
missing-auth condition, only the command differs:

```
GET  .../export?TYPE=myDraftList&L=19621&JSON=1   (no cookie)
→ {"encoding":"utf-8","version":"1.0","error":{"$t":"API requires logged in
   user in league ID 19621 - Please be sure to pass the proper MFL_USER_ID
   cookie or APIKEY parameter"}}

POST .../import?TYPE=myDraftList&L=19621&JSON=1   (no cookie)
→ <?xml version="1.0" encoding="utf-8"?>
   <error>API requires a logged in user in league ID </error>
```

Same test repeated against `myWatchList`, `tradeBait`, `taxi_squad`, `ir` all
returned the identical XML shape regardless of `JSON=1` — this is a property
of the import auth-gate in general, not specific to `myDraftList`. Note also
the message text itself is degraded on the import path (doesn't interpolate
the league id, unlike export's message) — a second, independent MFL
inconsistency between the two commands, not something to read into.

This matches every previously-recorded *successful* import in this codebase
(`<status>OK</status>` for salaries, ir, taxi_squad — never a JSON success
shape recorded anywhere in this file). **Design rule: treat every
`import?TYPE=myDraftList` response as XML, never attempt to parse it as
JSON even with `JSON=1` set, and check for `<error>` before trusting
`<status>OK</status>` at face value** (the "unrecognized parameter name still
returns OK" failure mode in this file's curated head applies here too if a
param name is ever mistyped).

**Root-caused this session: why POSTing params in the request BODY (not the
query string) to `api.myfantasyleague.com/{year}/import` returns MFL's HTML
"Developers Program" landing page instead of an API response.** Reproduced
exactly: `TYPE`/`L`/`APIKEY` sent as POST body only → `api.` host 302s to
`https://www44.myfantasyleague.com/2026/import` (bare, no query string,
because nothing in the query string survives — it was never there) → a
plain HTTP client following that redirect converts POST→GET and drops the
body per spec → the resulting bare GET to `/import` with zero params lands on
the `api_info` dev-portal page. **`TYPE`, `L`, and `JSON` must be query-string
parameters; only the write payload (`PLAYERS=...`) belongs in the POST body.**
`mflFetch()` already does this correctly for every existing write endpoint —
this is a warning for anyone hand-rolling a new call outside it, not a bug in
the shared utility.

**Correction to the 2026-03-13 entry's redirect table:** "`/import` POST — No
redirect — Processed directly at api.mfl" does **not** hold today. Live this
session, POSTing to `api.myfantasyleague.com/{year}/import` 302-redirected to
the league's home host (`www44` for L=19621, `www49` for L=13522) in **every**
case tried — `myDraftList`, `ir`, and `taxi_squad` alike, both with params in
the query string and params in the body. `mflFetch()` still produces correct
end-to-end behavior for small payloads because its manual redirect handling
re-attaches the Cookie header AND folds the POST body into the redirect
target's query string when a 302 demotes POST→GET (see its own comment: "302/
303 converts POST→GET and drops the body ... Preserve params by appending
them to the redirect URL"). **This is exactly why existing single-player
writes (IR, taxi) have never shown a symptom** — one player id folds into a
URL with room to spare. It is also why this matters newly for `myDraftList`:
see section E.

**Posting directly to the league's own write host skips the redirect
entirely** — confirmed live: `POST https://www44.myfantasyleague.com/2026/
import?TYPE=myDraftList&L=19621&JSON=1` (unauthenticated) returned
`200 OK` immediately, no redirect, same XML auth-error body. This is the same
`www##`-direct pattern the 2026-03-13 commissioner-write entry already
established for a different reason (commissioner access requires it); it
turns out to be worth doing for owner-mode `myDraftList` writes too, for the
size reason in section E.

### D. Read-only pool enumeration — CONFIRMED, and already free in this repo

**`export?TYPE=players&DETAILS=1` (no `L`, no auth — public) exposes a
current-season rookie flag: `"status":"R"`, present ONLY on players drafted
in the current league year, absent on every veteran and on every prior
draft class.** Verified live and cross-checked three ways this session:

- A 2026 rookie (id 17462, Fernando Mendoza, drafted round 1) → `"status":"R"`
  present, `"draft_year":"2026"`.
- Two confirmed veterans on TheLeague's actual 2026 rosters (id 11936, Chris
  Boswell, drafted 2014; id 14974, Darnell Mooney, drafted 2020) → no
  `status` field at all.
- Two players from the **2025** draft class (ids 17033, 17064 — the same
  players last year's taxi-squad insight, 2026-04-22 entry, used as "recent
  rookie" evidence) → in the **2026** player DB, `status` is **absent**. The
  flag tracks "rookie this season," not "was ever a rookie," and it rolls off
  automatically the following year — exactly the semantics
  `draftPlayerPool: "Rookie"` needs.
- Confirmed against the repo's own already-committed feed, zero extra API
  calls required: `data/theleague/mfl-feeds/2026/players.json` — 2609 total
  players, exactly 293 carry `status: "R"`, and every one of those 293 has
  `draft_year: "2026"`.

**This means our UI can grey out/filter ineligible players before the user
ever attempts an import, entirely from data already synced daily** (this
file's own "players DB updates at most once a day" note, and
`scripts/fetch-mfl-feeds.mjs` already pulls it) — **no live MFL call needed
per page view, and no dependency on section B's still-open question.** For a
`draftPlayerPool: "Both"` league (AFL, 19621) the filter is simply "no
filter" — every player is eligible regardless of `status`. This is a
league-registry-driven UI concern (`leagueHasFeature`-shaped), not an MFL API
concern.

Caveat: this confirms what the **pool of rookies** is, not what
`myDraftList`'s import actually *enforces* — those are two different
questions. If section B's test comes back "silently dropped" or "hard
error" for a `draftPlayerPool: "Rookie"` league, this `status: "R"` filter
is still exactly the client-side gate needed to prevent the user from ever
hitting that rejection in the first place. If B comes back "accepted", this
filter becomes optional UX (grey out anyway to match the league's actual
draft rules) rather than load-bearing.

### E. Size limits — no documented cap; the real risk is the redirect, not a hard limit

MFL's docs state no numeric limit on the `PLAYERS` list anywhere (checked the
full `api_info` page for any length/character-count language — none found).
GET is not rejected by the auth gate any differently than POST (confirmed
live — both return the identical XML auth error), so there's no server-side
method restriction either.

**The actual size risk is the POST→redirect→GET-with-body-as-querystring path
documented in section C**, which existing single-player writes never exercise
long enough to hit. A full `myDraftList` board (TheLeague carries ~2600
players in `players.json`; even just the ~1500 skill-position players at
~6 characters + comma each is 9,000+ characters) sent through
`api.myfantasyleague.com` would have its POST body folded into a GET URL on
the mandatory redirect hop — well past the ~2,000-8,000 character URL limits
common to browsers, proxies, and Apache itself (this server identifies as
Apache 2.4 in every response header captured this session).

**Recommendation: for `myDraftList` specifically, POST directly to the
league's own write host** (`league.mflHost` from the registry — `www49.
myfantasyleague.com` for TheLeague, `www44.myfantasyleague.com` for AFL, same
`MFL_WRITE_HOST`-style override already used by `mfl-contract-writer.ts`),
**not** `api.myfantasyleague.com`. This was confirmed live to return `200 OK`
with no redirect at all, so the full POST body reaches MFL exactly as sent,
regardless of list length. `mflFetch()` still works correctly either way (its
manual-redirect handling is spec-correct), so this is a size/robustness
recommendation, not a functional requirement — but it removes an entire class
of "list mysteriously truncated at ~N players" bug before it can happen.

**Evidence:** Live requests this session against `api.myfantasyleague.com`,
`www44.myfantasyleague.com`, and `www49.myfantasyleague.com` for
`export`/`import` on `TYPE=myDraftList`, `myWatchList`, `tradeBait`,
`taxi_squad`, `ir`, and `players`; the live `api_info` and
`api_info?STATE=details&L=13522` pages (fetched fresh this session, not
quoted from memory); `data/theleague/mfl-feeds/2026/players.json`;
`data/theleague/mfl-feeds/2026/league.json` (`draftPlayerPool` values);
`src/utils/mfl-fetch.ts` (redirect-preservation logic); `src/pages/api/
cut-player.ts` (the chosen owner-cookie auth pattern); `src/utils/
mfl-matchup-api.ts` (`runRosterMove` — the existing `import?TYPE=ir`/
`taxi_squad` call shape this design should mirror, adjusted per section E for
the write host); `src/config/leagues-data.mjs` (`mflHost` per league).


## 2026-08-31 - A Draft Pick's `comments` Is a LOG, Not a Sentence — and `traded to` Means the Opposite

`parseTradeFromComment` (`src/utils/draft-utils.ts`) read `draftPick.comments`
as one bracketed sentence. It is a newline-separated LOG of statements, and the
gap shipped `Pick 1.11 · via from Bring the Pain` to a 65-inch screen on draft
night. Four independent bugs in one regex; counted across every committed
`draftResults.json`, **157 of 287 trade statements parsed before, 287 after.**

**The `[…]` block holds SEVERAL statements, newline-separated.**
`[Pick traded from A.\nPick made from Pre-Draft List]` — so `.]` does not follow
the team name, and `.` does not match `\n`. 93 bracketed comments failed to
match at all, and a pick that does not match reads as NEVER TRADED. That is the
dangerous half: a wrong name is visible, a missing one is not.

**Not every statement is bracketed, and not every one comes first.** 77 comments
carry no brackets (`Pick traded from A.`); 8 put the statement AFTER a closed
block (`[Pick made based on Pre-Draft List] Pick traded from A.`). So anchoring
on `\[…\]` and anchoring each line with `^` each fail, on different rows. The
terminator that works is a period followed by end-of-line, `]`, or end-of-string
— which also preserves a team name that legitimately ends in one
(`Be Gentle. It's my first time.`).

**`Pick traded to <TEAM>` exists and names the RECIPIENT.** Requiring `from` is
therefore load-bearing, not cosmetic. The original regex was
`(?:traded|traded from)` — a dead alternation, since ordered alternation always
matched `traded` first and left ` from ` to the capture, so every name came back
as `"from X"`. Writing the obvious repair as an optional `(?: from)?` matches
the `traded to` line too and reports the origin exactly BACKWARDS. There is no
`[Pick traded <TEAM>.]` form anywhere in the corpus; the branch was never real.

**The `"from X"` prefix also broke every name→franchise join in silence.** No
team is called "from Bring the Pain", so each `config.name === originalTeamName`
lookup that resolves the original owner's crest returned nothing — those logos
had never once rendered. The doubled preposition was the only visible symptom of
a bug with two halves. A downstream `replace(/^from\s+/i, '')` had been added in
`BoardCell.tsx`, which fixed that one label while the `title` beside it still
said `via from X`: the tell that the fix belonged at the parse, not the render.

**MFL appears to APPEND one line per hop, oldest first, so the FIRST names the
ORIGINAL owner** and the rest are intermediate holders — the shape
`formatTradeChain` already renders as `from <first> via <rest>`.

The technique for checking it: a `draftType: SAME` league drafts the same order
every round, so an UNTRADED pick at position N reveals that position's original
owner, and a multi-hop pick at N can be tested against it. **Mind the second
gate, which cost a wrong conclusion once already** — it only holds if every
round is the SAME SIZE, and TheLeague's are not (2024 opens with 17 picks in
round 1, so position N slides). Of the corpus's 47 multi-hop picks exactly 3
clear both gates, all in TheLeague 2023, and all 3 put the original owner
first: position 07 is The Music City Mafia and 3.07 leads with it, position 09
is Wascawy Wabbits and 3.09 leads with it. Run it over the other 44 without the
even-round gate and you get 23 first / 4 last / 8 neither — noise from an
invalid inference, which reads exactly like counter-evidence. **n=3 is the real
support here; treat first-hop-wins as well-founded but not proven.**

Guards live in `tests/draft-broadcast.test.ts` — one per shape above, the
`traded to` and owner-chatter rejections, a sweep asserting every comment in the
2023 feed saying `Pick traded from` parses, and a check that no consumer
re-strips a `from ` prefix downstream.

---

## 2026-09-05 - ~~MFL_IS_COMMISH Comes From a League-Scoped Login~~ (WRONG)

> **RETRACTED the same day, by measurement — see the next entry.** A
> league-scoped login issues no commissioner cookie either; nothing does. Every
> claim below about *where* the cookie comes from is wrong. The entry is kept
> because the reasoning it records is exactly how the day was lost: a theory
> that explained the symptom, was written up as a finding, and was built on
> twice before anyone tried to observe it.

**Context:** The accounting console told a signed-in commissioner "Your session
has no MFL commissioner credential" while the site's own nav showed him as
commissioner. Six carry-over runs had already failed the same way through the
workflow's stored cookies.

**Insight:** `api.myfantasyleague.com/<year>/login` has no league in scope, so
it has no commissioner to grant — it sets `MFL_USER_ID` and nothing else. Only
a LEAGUE-SCOPED login issues `MFL_IS_COMMISH`:

```
https://<mflHost>/<year>/login?L=<leagueId>&USERNAME=…&PASSWORD=…&XML=1
```

`authenticateWithMFL` had only ever called the `api.` host, so no session it
built could write as commissioner. Two consequences that cost real time:

- **The app's commissioner role and MFL's cookie are different things.** Ours
  comes from the session JWT; MFL's comes from that cookie. A user can be one
  without the other, and only the cookie can write.
- **"Sign out and sign in again" was unfixable advice** — it sent the user back
  through the same `api.` login. Any error text telling a user to re-auth must
  be checked against whether re-authing can actually produce the credential.

Three things the fix has to get right, each of which was a bug in a draft:

- **Both cookies come from the league-scoped response, or neither does.** It is
  a SECOND login, so it is a SECOND session; pairing its `MFL_IS_COMMISH` with
  the api login's `MFL_USER_ID` is the mismatched pair MFL refuses as "not
  authorized". Worse than failing outright: the write gate would see a commish
  cookie, stop refusing up front, and the commissioner would collect one
  failure per record instead of one banner.
- **It is on a short shared leash.** `!commishCookie` is the NORMAL state —
  every non-commissioner owner takes this path on every sign-in — and an
  unbounded retry across years and redirect hops can exceed the 30s
  `maxDuration`, turning a working owner login into a 504 with no session.
- **The year candidates are the league year, not `getFullYear()`.** The MFL
  league year does not advance until Feb 14, so a January calendar year names a
  league that does not exist yet. The AFL also signs in against a past season
  via the login route's `year` override, so both are tried.

**Still open:** `scripts/lib/mfl-api.mjs#loginToMFL` remains api-host-only, so
the six scripts that use it (`apply-pending-contracts`,
`sync-draft-pick-contracts`, `fetch-owner-names`, `export-best-ball-draft`,
`spike-owner-add-drop`, and its own callers) still cannot obtain a commissioner
cookie by logging in — they depend on the stored secrets, which expire.
`accounting-carry-over.ts` sidesteps this by calling
`fetchCommissionerSession` per league instead; the others have not been moved.

**Watch for:** the cookie is set at LOGIN, so sessions created before this
shipped still lack it — those users must sign out and back in once.

**Pinned by:** `tests/mfl-login-commish-cookie.test.ts`

**SUPERSEDED 2026-09-05 — see below. The hunt described above was for a cookie
that is not required for anything.**

---

## 2026-09-05 - MFL_IS_COMMISH Is Not Required for Writes

**Context:** A day spent chasing a commissioner cookie the accounting console
demanded, across six failed carry-over runs, two PRs and three theories.

**Insight:** MFL accepts a commissioner import with **`MFL_USER_ID` alone**.
Measured on test league 36189 with a no-op write (each value written back
unchanged), `scripts/probe-write-auth.mjs`:

```
www49.myfantasyleague.com — MFL_USER_ID only ................ ACCEPTED
www49.myfantasyleague.com — MFL_USER_ID + MFL_IS_COMMISH .... ACCEPTED
```

MFL's own developer import sample sends `Cookie: MFL_USER_ID=…` and no
commissioner cookie at all. Nothing issues `MFL_IS_COMMISH` on any login —
api host, league host, HTML or XML, before or after visiting a commissioner
page — because nothing needs to.

**How the wrong rule survived so long.** The 2026-03 entry above recorded:

```
FAILS  api.myfantasyleague.com/…/import   Cookie: MFL_USER_ID=xxx; MFL_IS_COMMISH=yyy
WORKS  www49.myfantasyleague.com/…/import Cookie: MFL_USER_ID=xxx; MFL_IS_COMMISH=yyy
```

One variable changed: the host. Both cookies were present throughout. The
experiment proved the host mattered and said *nothing* about the second
cookie — but it was written up as "two cookies required", and everything since
was built on that sentence rather than on the data three lines above it.

**The rule to take from this:** when an insight states a requirement, check
that the recorded experiment actually varied it. A conclusion broader than its
evidence is indistinguishable from a correct one until something is built on
the difference — here, a gate that locked a signed-in commissioner out of his
own ledger while every other write path in the app worked.

**Also disproved along the way**, each by measurement rather than argument:
a league-scoped login does not mint the cookie (CI's `mint-mfl-session`); no
request does (`probe-commish-cookie.mjs`, steps A–E); and the registry's
`mflHost` matches what `myleagues` reports for both leagues, so host discovery
was a good hypothesis and a wrong one (step F).

**Pinned by:** `tests/accounting-access.test.ts` (the write-without-the-cookie
case, whose assertion is the inverse of what it was) and
`scripts/probe-write-auth.mjs`, which is re-runnable whenever someone doubts
this.


## 2026-09-09 - `transaction` is absent on most transaction types, so it cannot identify a row

The `TYPE=transactions` export keeps each type's payload in a DIFFERENT field.
Verified against a live export plus the full committed archive (36,392 rows,
TheLeague 2007+ / AFL 2003+):

| Type | payload field | has `transaction`? |
|---|---|---|
| `FREE_AGENT`, `BBID_WAIVER`, `AUCTION_*` | `transaction` | yes |
| `WAIVER` (the AFL's rolling priority) | `added` / `dropped` | **no** |
| `IR` | `activated` / `deactivated` | **no** |
| `TAXI` | `promoted` / `demoted` | **no** |
| `TRADE` | `franchise2` + the two `gave_up` lists | **no** |

Four of the five shapes carry no `transaction` at all. So a row identity of
`type|franchise|timestamp|transaction` — which reads as complete — collapses
distinct rows: a waiver run stamps EVERY claim in the league with one timestamp,
so a franchise winning two claims produces two rows with an identical key.
Measured cost of that key across the archive: **572 rows silently dropped**,
566 of them AFL waiver rows, plus a 2008 pair of distinct TheLeague trades
executed in the same second. Key on the whole row instead.

Two more properties of this export, both of which a naive identity gets wrong
in the opposite direction:

- **MFL's key ORDER is nondeterministic between fetches.** The same row comes
  back with its fields ordered differently, so `JSON.stringify(row)` reads one
  row as two. Sort the keys first.
- **MFL genuinely emits some rows twice.** TheLeague's archive holds two
  byte-identical `AUCTION_WON` pairs (2012-07-10, 2017-05-27) — one auction win
  written as two records. A content-addressed key collapses them correctly;
  a uniquifying counter would render the signing twice.

Also worth knowing: `W=YTD`, `TRANS_TYPE=*` and the bare export all return
IDENTICAL data for this type (863 rows, checked live) — the default is already
the full year, so a missing row is never explained by the parameters. And rows
present in BOTH the committed feed and a live `DAYS=3` fetch are byte-identical
once key order is normalized (11/11), which is what makes a whole-row key safe
against false splits when merging the two sources.

## 2026-09-11 - An Unplayed Matchup In `TYPE=schedule` Already Says `result: "T"`

**Context:** Building the Schedule page, which reads
`data/<league>/mfl-feeds/<year>/schedule.json` for the whole season at once.

**Insight:** MFL stamps every franchise entry with a `result` field the moment
the schedule is created, and its value for a game that has not kicked off is
`"T"` — the same letter a real tie carries. There is no `"P"`/`"pending"` and no
flag distinguishing the two. Anything that derives an outcome from `result`
alone therefore reports the entire remaining season as ties: a 0-0 team reads as
"9 ties" in September.

**The discriminator is `score`, not `result`.** An unplayed entry has no `score`
key at all (it carries `spread: "0"` instead); a played one has both. So:

```js
const played = mine.score != null && opponent.score != null;
const outcome = played ? mine.result : null;   // never the other way round
```

Both sides are checked deliberately — MFL has published a half-filled matchup
mid-scoring, and a game with one score is not a result yet.

`result` is still the right source for the outcome ONCE played: it applies the
league's own tie rules, which a score comparison does not reproduce.

This is the second shape in this export that reads as data but isn't:
a franchise appears in TWO matchups in a doubleheader week (TheLeague 2026 runs
weeks 1, 2, 3 and 12; the AFL 1, 2 and 12), so any per-franchise accessor must
return an array per week. Which weeks those are moves every season — derive them
from the feed, never from last year's numbers.

Both are held in one place now (`src/utils/schedule-data.mjs`) rather than
re-walked per page, and pinned by `tests/schedule-data.test.ts`.

---

## 2026-09-10 - Astro's CSRF Guard Makes An UNAUTHENTICATED Endpoint Look Protected — Until You Send JSON

**Context:** auditing which `src/pages/api/` write routes an anonymous caller
can reach. `POST /api/groupme/sync` had no auth check of any kind — its handler
was `export const POST: APIRoute = async () => {`, which does not even receive
the request, so it could not have checked one.

**The finding:** probing it with `curl -X POST` (no `Content-Type`) came back
`403 Cross-site POST form submissions are forbidden`. That is **Astro's
built-in CSRF guard** (`security.checkOrigin`), not the route, and reading it
as "the endpoint is protected" is the trap. `checkOrigin` only covers the
content types a browser can send cross-origin *without a CORS preflight* —
`application/x-www-form-urlencoded`, `multipart/form-data`, `text/plain`. A
POST carrying `Content-Type: application/json` is not a "form submission" and
sails straight past it.

**Evidence (production, no credentials):**
- `curl -X POST …/api/groupme/sync` → `403 Cross-site POST form submissions are forbidden`
- same URL, `-H 'Content-Type: application/json' --data '{}'` → **`200
  {"synced":0,"message":"No new messages"}`** — a real GroupMe poll, triggered
  anonymously.

**Recommendation:** never conclude a route is authenticated because a curl
probe returned 403 — re-probe with `Content-Type: application/json` before
believing it. `checkOrigin` defends against a *browser* being tricked into
posting on a logged-in user's behalf; it is not, and cannot be, an
authorization check on a route anything server-side can reach. Every route
that acts on the world needs its own gate: a session check
(`getAuthUser` + `isCommissionerOrAdmin`), a `CRON_SECRET` bearer that fails
CLOSED when the secret is unset, or both — see
`src/pages/api/groupme/sync.ts` and `src/pages/api/cron/push-fanout.ts`.
Watch for the second-order leak too: that route's `catch` reports
`upstashUrlPrefix`/`kvUrlPrefix` for debugging, so an anonymous caller who
could force an error also read back the Redis hostname.

**Correction (2026-09-15):** "only the three form content types" is incomplete.
In Astro 7.1.3 (`astro/dist/core/app/origin-check.js`) a non-GET request with
**no `Content-Type` at all** is also forbidden unless `Origin` equals the URL's
origin exactly — which is why the bare curl above 403'd. The same rule cuts the
other way for our OWN browser traffic: a body-less `navigator.sendBeacon` has
no content type, so every browser that omits or nulls `Origin` had its visit
beacon silently 403'd (see `features/visit-surface-tracking.md`). JSON is the
only exempt shape; `text/plain` (a string body's default) is checked too.

---

## 2026-09-10 - A Missing `JWT_SECRET` On Vercel Throws; The Random-Secret Fallback Is Local-Dev ONLY

**Context:** bringing up per-league staging hosts and needing to know whether
`JWT_SECRET` was present in Vercel's **Preview** environment scope (production
and preview are separate scopes; a new environment does not inherit).

**The finding:** `getJWTSecret()` (`src/utils/session.ts`) looks like it
degrades gracefully — there is a `console.warn` and a `randomBytes(32)`
fallback. It does not, on Vercel. The fallback is gated behind
`if (process.env.NODE_ENV === 'production' || process.env.VERCEL) throw`, and
`VERCEL` is always set there, so a missing secret **throws**. The random
secret is reachable only in local dev.

What makes it hard to observe: `validateSessionToken` calls `getJWTSecret()`
*inside* its own `try/catch`, so on any page load the throw is swallowed and
returns `null` — indistinguishable from "not signed in". `createSessionToken`
calls it OUTSIDE a try, so **login** is the only place the real failure
surfaces.

**Recommendation:** the symptom of a missing `JWT_SECRET` on a new Vercel
environment is *login failing*, NOT sessions silently rotating or expiring —
do not go looking for cookie problems. It cannot be detected from outside by
loading pages, because every page just renders signed-out; attempt a login, or
run `pnpm dlx vercel env ls` and read which environments each variable targets
(Vercel's UI ticks Production/Preview/Development by default, so a variable
added that way is usually already there).

## 2026-09-15 - `playerScores` Holds ONE Week, So Its Max Week Is Not "The Last Completed Week"

**Context:** issue #1086 F1. The Tuesday recap hero had just been fixed (PR
#1085) for naming an unplayed week — `getCurrentNFLWeek` rolls to the UPCOMING
week on Tuesday, the exact morning the recap slot runs. The fix moved the hero
onto `getLatestScoredWeek`, which reads the scores rather than the calendar. The
review then pointed out that reading the scores has the same failure, arriving
from the other direction.

**The finding:** `data/<league>/mfl-feeds/<year>/playerScores.json` is fetched
with no `W=`, and MFL defaults that to the current week — so the committed file
holds **exactly one week's rows**, not the season. Measured: the 2026 file is
484 rows, every one `week: "1"`; the frozen 2025 file is 473 rows, every one
`week: "17"`. (The one-week shape is also noted in the 2026-08-10 entry above,
which found `W=YTD` is the only full-pool source. This is its consequence.)

That makes `max(row.week)` — the obvious reading of "the latest scored week" —
a value that tracks **whatever week MFL currently considers live**, not what has
been played. The moment MFL rolls the feed, the number jumps with nothing
played, and it jumps on exactly the morning a Tuesday job runs. Nor can the feed
recover the real answer once it has rolled: the completed week's rows are simply
gone from the file, so no rule reading that file alone — not "require a nonzero
score", not "require every franchise to have scored" — can return the week that
was actually played. It can only return zero.

Note the trap in the obvious alternative: `getCompletedWeek`
(`scripts/article-utils/week-resolver.mjs`) applies the right rule — every
franchise scored — but reads `weekly-results.json`, and **both leagues' 2026
copies carry `scores: {}` for all 17 weeks**. Switching to it looks like
consolidating on the stricter derivation and actually returns 0 year-round.
That empty feed is the same root cause that had stopped the weekly recap article
from generating all season (#1086 F3).

**Recommendation:** treat the feed as a lower bound and the CALENDAR as the
ceiling. `getWeekInTheBooks` (`src/utils/offseason-hero-data.ts`) is
`min(feed week, nflWeekFor(year, now) - 1)` — `nflWeekFor` hands week N to N+1
on the Tuesday after N opened, so inside week N's window the last week that can
possibly be complete is N-1. A ceiling and not a floor, so a league whose scores
land late still reads honestly instead of having a week invented for it. It
needs no special case for an archive season: `nflWeekFor` saturates at
`MAX_WEEK` (22) for a season long past, so the cap never bites there.

`getLatestScoredWeek` was deliberately left unchanged and still backs
`getMarqueeGame` — "which game do I feature" is a different question from "which
week is finished", and it is asked on days the cap would shift the answer.
Guard: `tests/offseason-hero-data.test.ts`.

---

## 2026-09-15 - The commissioner cookie cannot be obtained, and two jobs waited for it anyway

**Context:** Approved contract declarations stopped reaching MFL when the stored
`MFL_USER_ID` secret expired, and the MFL Integration Test went red on nine
consecutive runs on main.

**Insight:** Three facts, and the third only bites because of the first two.

1. **No MFL request issues `MFL_IS_COMMISH`.** The 2026-09-05 probe
   (`.github/workflows/probe-commish-cookie.yml`) walked every candidate — the
   api login, the league login with `XML=1`, the same login *without* `XML=1`,
   a commissioner-only `csetup` page, and the league home as a control — and
   none set it. It appears to come only from MFL's interactive browser flow,
   which is why every copy in this repo traces back to a manual paste.
2. **The write does not need it.** A commissioner's freshly-logged-in
   `MFL_USER_ID` **alone** is ACCEPTED for `import?TYPE=salaries`. The cookie
   the code waited for is neither obtainable nor required. Measured for
   `TYPE=salaries` ONLY — `TYPE=draftResults` has never been tested, which is
   why `export-best-ball-draft.mjs` keeps the old ordering.
3. **So a condition requiring it is unreachable.** `pickMflSession` gated the
   fresh login on `login.mflUserId && (login.mflIsCommish || !stored.isCommish)`.
   The middle term is always undefined by (1); the right is false whenever the
   secret is set. The script logged in successfully on every run and threw the
   session away, exporting the very expiring pair its header says it exists to
   survive.

**The reusable shape, and it is not MFL-specific:** *a credential that fails by
being PRESENT AND EXPIRED defeats every fallback written as "use the login only
if the cookie is missing".* A present cookie is a non-empty string forever.
`apply-pending-contracts.mjs` and `sync-draft-pick-contracts.mjs` had the plain
version; `mint-mfl-session.mjs` had it behind a condition subtle enough that
nobody noticed. `docs/claude/rules/accounting.md` had already recorded the
lesson from the accounting job — never ported, which is the real failure.
`tests/mfl-credential-precedence.test.ts` now scans for the ordering, comparing
the `loginToMFL()` call against the first USE of the stored cookie as a value:
an earlier version matched on the shape of the `if (…)` line and passed
vacuously for the very files it was written to protect.

**A diagnostic naming the wrong cause is worse than none.** The mint script
warned *"this account is not its commissioner, or the credentials are wrong"*
and sent an incident after the commissioner's league access, which was fine
throughout. It was reporting (1), a normal condition, as a misconfiguration.

**Still open:** (2) rests on ONE dated probe run, not continuous evidence. A CI
proof job was built and then cut — it was most of the change's risk for none of
its value. Before deleting the stored cookie secrets, put the proof somewhere
that re-answers "is it still true", and note `probe-write-auth.mjs` reports its
matrix and exits 0, so it needs a failure mode first.

---

## 2026-09-15 - `playerScores` Has No Season In It, And Summing `weekly-results-raw` Double-Counts In The AFL

**Context:** The AFL roster page showed an "Avg" column and no season total.
The user asked for total points and for Avg to use current-season stats.

**Insight 1 — averaging `playerScores.json` is averaging one week.** The feed
is fetched with no `W=`, and MFL answers a W-less `TYPE=playerScores` with the
CURRENT WEEK ALONE (the 2026-08-10 entry above established the shape; this is
the second consumer it bit). `aggregateScores` took the mean of every entry in
the file, which is the mean of one week — so from week 2 onward the column
silently meant "last week's score" under a season label, and there was no total
to compute at all. It looked correct in week 1, which is exactly when someone
would have checked it.

**Insight 2 — the fix's own trap: never SUM per-player rows in
`weekly-results-raw`.** Two AFL facts multiply a naive sum:

- the same NFL player is routinely rostered in BOTH conferences (Breece Hall
  sat on 0001 and 0024 every week of 2025), and
- the AFL plays double-header weeks (weeks 1 and 12 in 2026; 1, 2 and 13 in
  2025), where a franchise appears in two matchups and its players' scores are
  listed again.

A player therefore appears 2× in a normal week and 4× in a double-header. The
canonical `processWeeklyScores` (`src/utils/coach-data.ts`) returns
`Map<playerId, Record<week, score>>` — keyed by week, so duplicates collapse by
construction. Anything computing a season total must go through it, never over
the rows.

**The denominator, verified against a full season.** A bye carries NO `score`
key at all (Hall's week 9, NYJ's 2025 bye); a real 0.00 is present. So
"weeks with a numeric score" is games played, and total ÷ that is points per
game. Hall's 2025: 209.7 in 16 games = 13.1 — matches hand-summing his scored
weeks with the bye excluded and no double count.

**Coverage limit, measured rather than assumed:** `weekly-results-raw` records
a player only for weeks some roster held him, so free-agent weeks are invisible
(`playerScores&W=YTD` is the only full-pool source and ships no games count).
Against the live 2026 rosters: of 397 rostered AFL slots, 26 had no week-1
entry and **none of them had scored a week-1 point**, so every total rendered
was exact. Revisit with the YTD feed only if a waiver pickup's total reads low.

**Confidence: High** — cross-checked three ways: 2026 totals reproduce the old
playerScores-derived values exactly (one week played, so they must); a full
2025 season was hand-summed; and the roster parity harness showed the change
was a single inserted column across 48 renders / 1,051 rows.
---

## 2026-09-16 - A Doubleheader Week Lists Every Player Twice — Sum Per Week, Not Per Matchup

**Context:** the Dead Money and MVP pages, and the franchise-history salary
awards, all read `points` from `mfl-player-salaries-<year>.json`. Those totals
were high by 20-30% in every season on record.

**Insight:** in a doubleheader week MFL lists a franchise under BOTH of its
matchups, and repeats its entire lineup — same players, same scores — in each.
So `sum(matchup[].franchise[].player[].score)` counts every doubleheader week
twice. This is the player-side mirror of the franchise-side trap noted under
"2026-09-01 - `h2hw` Is The TOTAL" above (a franchise-keyed map keeps only the
SECOND game); one mistake drops data, the other duplicates it.

TheLeague schedules far more of these than "Weeks 1, 2, 3 and 12" suggests.
Within the week-1-to-14 salary window: every season from 2007 had at least
three, 2013 had eleven, and 2024 had four (1, 2, 3, 13). Saquon Barkley's 2024
figure was 373.35 against MFL's own per-week total of 278.25 — the four weeks a
second time, to the cent.

**Recommendation:** key the accumulator by `(playerId, week)` and let a repeat
overwrite — `scripts/lib/player-season-points.mjs#buildPlayerPoints`, the same
shape `src/utils/afl-keeper-analysis.ts` already used. A RATE over the naive sum
survives (points and games both double), which is why a PPG built on it looks
right and hides the bug. Before "correcting" committed history, prove the old
summation reproduces each file exactly at some cutoff and apply the fix at that
same cutoff — `scripts/repair-salary-points-doubling.mjs` does, and it is what
exposed that two of the 2025 copies were frozen before week 14 was scored.

**Evidence:** the repair reproduced all 5,908 committed player totals for
2007-2024 exactly under the old logic before rewriting them; the fixed logic
matches MFL's per-week `playerScores` for every rostered player in 2024
(410/410) and 2025 (405/405). Pinned in `tests/player-season-points.test.ts`.

## 2026-09-21 - `TYPE=liveScoring` Has TWO Shapes, And Only One Names The Opponent

**Context:** MFL Live told every owner in an outside league (Archie's Fantasy Football League, id 10105 on `www48`, 99 franchises) that they had no matchup, while the same feed was returning their live scores.

**Insight:** `export?TYPE=liveScoring` answers in one of two shapes, and which one you get is a property of the LEAGUE, not of the request:

```jsonc
{"liveScoring":{"matchup":[{"franchise":[{…},{…}]}, …]}}  // grouped — pairings
{"liveScoring":{"franchise":[{…},{…}, …]}}                // flat  — NO pairings
```

Scores, `gameSecondsRemaining`, `playersYetToPlay` and the `players.player[]` breakdown are identical in both. Only the grouping differs, so a parser reading the flat shape gets a complete, healthy, well-formed payload with zero matchups — indistinguishable by any shape check from a league where the viewer is genuinely on a bye. TheLeague (13522) and the AFL (19621) both serve the grouped shape, so this is invisible until an outside league appears on a cross-league surface.

`export?TYPE=schedule&W=<week>` is the reliable pairing source for any league, and it is where the two-games-a-week case is visible at all: 10105's week 2 carries 99 matchups over 99 franchises — 198 slots, every franchise scheduled twice. Its `weeklySchedule` is a bare object when `W` is given and an array when it is not, and each `matchup.franchise[]` carries `isHome` ("0"/"1"), `result` and `spread`. A one-sided entry is how MFL writes a BYE.

**Evidence:** Read live while diagnosing. `https://www48.myfantasyleague.com/2026/export?TYPE=liveScoring&L=10105&W=2&DETAILS=1&JSON=1` → `liveScoring.franchise[]`, 99 entries, franchise 0001 at `score: "114.95"` with 9 starters. Same week from 13522 on `www49` → `liveScoring.matchup[]`. `TYPE=schedule&L=10105&W=2` listed 0001 at home to 0097 AND away at 0054.

**Recommendation:** Never treat "no matchups in the liveScoring payload" as "this viewer has a bye". Fall back to `TYPE=schedule&W=` when a league is scoring (real starters / non-zero scores) but came back unpaired — `readLeagueSchedulePairings` in `src/utils/mfl-schedule-pairings.ts`, wired into the shared cross-league read. Check the WEEK in the schedule answer rather than assuming it matches `W`. Guard: `tests/live-schedule-pairings.test.ts` carries both real payload shapes.

## 2026-09-21 - A Franchise `icon` Is Whatever Was Uploaded — Smaller Than `logo`, Never Reliably Square

**Context:** Showing outside-league franchises their own artwork on MFL Live, where the marks render into 1.4rem and 2.25rem boxes.

**Insight:** `league.franchises.franchise[].icon` and `.logo` are both arbitrary uploads. The CONVENTION is `icon` = the small slot, `logo` = the banner, and TheLeague follows it exactly (`/assets/theleague/icons/*.png` against `/assets/theleague/banners/*.png`) — but neither field has an enforced size or aspect ratio, and "smaller" does not mean "square": the historical-art entry in this file records TheLeague's own `icon` values as **300×50 mini-banners**, a 6:1 ratio. League 10105 is the other extreme — all 99 franchises carry a **1500×636 PNG of ~400 KB in BOTH slots**, the commissioner having uploaded the same banner twice.

So neither "prefer `icon` because it is small" nor "the subject is centered" can be assumed from the API. (Both sampled 10105 banners did center their crest and wordmark, which is what makes a center crop the right default — but that is an observation about one league's art, not a contract.)

**Evidence:** `TYPE=league&L=10105` → every franchise has `icon`/`logo` under `fflnetdynamic2026/10105_franchise_{icon,logo}NNNN.png`; fetched, they are 1500×636 PNGs of 392–408 KB, `icon` and `logo` differing by a few KB. Line ~2095 of this file records the 300×50 `icon` mini-banners for TheLeague's own history.

**Recommendation:** Take `icon` first and `logo` only in its absence — that is "the smaller of the two" wherever the convention holds and costs no extra request, and a byte-size probe (2 HEADs per franchise against a host that throttles noisy clients) buys nothing once the mark is served through an image optimizer. Normalize the SHAPE at render time (`object-fit: cover` into a square box), never by trusting the field name, and bound the BYTES through `/_vercel/image` — see `docs/claude/rules/live-scoring.md` and the deployment-domain entry on where that config has to live.

## 2026-09-24 - `status: "locked"` Is The Recently-Dropped Lock, Per Unit, And Needs No Auth

**Context:** During the AFL's first-come window an owner claiming the 49ers DEF (`0530`, dropped in the AL earlier that week) saw only "Claim failed (HTTP 502)". MFL had refused the add; `/api/waiver-claim` relayed that as a JSON 502, and the edge replaced the body (deployment domain, "The edge eats origin 5xx"). Hotfix #1209, follow-up #1210.

**Insight:** `export?TYPE=freeAgents` tags every player MFL will not currently let anyone add with `status: "locked"` — the rows its own add/drop page marks `*`. Three things the 2026-02-13 entry above got wrong or did not know:

1. **It is not an offseason state.** In season it is the recently-dropped lock both constitutions describe: the AFL locks a dropped player until the next Sunday kickoff, TheLeague until Sunday 10:15 AM PT. ~~The claim window and the lock window do not overlap, so a locked player is never legitimately claimable — not by FCFS and not by a queued waiver claim.~~ **WRONG — see the 2026-09-30 entry below: in the WAIVER window the whole pool reads `locked`, and a queued claim is how every one of them is added. Reading this sentence as true refused every claim in both leagues for three days.**
2. **It is per unit.** The AFL answers `CONFERENCE00` and `CONFERENCE01` separately, and `0530` was locked in the AL while rostered in the NL. TheLeague answers one `LEAGUE` unit.
3. **It needs no owner cookie.** `docs/features/mfl-api.md` listed this export as owner-authenticated; an unauthenticated read (the `api.` host, following its redirect, no `MFL_USER_ID`) returned `{ '00': 10, '01': 7 }` locked players for the AFL, `0530` among the AL's, and TheLeague's `LEAGUE` unit too.

**Evidence:** Live reads on 2026-09-24 while diagnosing, from the sandbox and from a Vercel preview of #1209. No runtime errors were logged for the incident: the error was handled, then its body was discarded at the edge.

**Recommendation:** Ask MFL for the lock list rather than deriving it from a calendar — `fetchDropLocks` (superseding the raw `fetchLockedPlayers`, now private) / `isPlayerLocked` in `src/utils/mfl-locked-players.ts`, keyed by unit, failing open (a failed read is "unknown", never "locked"). And return every handled failure from a route whose message the owner must read as `200` + `{ success: false }` — `handledFailure` in `src/utils/api-response.ts`; guard `tests/claim-route-handled-failure-guard.test.ts`. Still open: whether a locked player takes a bid in TheLeague's offseason auction (Feb–Mar) — the Free Agents page leaves the auction flow ungated until that is observed.

## 2026-09-30 - `status: "locked"` Means "No INSTANT Add" — The Whole Pool In The Waiver Window

**Context:** From ~2026-09-27 to hotfix #1280 every waiver claim in both leagues was refused by our own pre-check ("This player is locked on MFL — he was recently dropped…"), and both Free Agents pages hid Add on every row. Reported in the AFL GroupMe. Follow-up #1281.

**Insight:** The freeAgents flag does not say "recently dropped". It says "cannot be added INSTANTLY", and that has two causes the export does not tell apart:

1. **The waiver window locks the whole pool.** 812/812 AL, 814/814 NL and 619/619 TheLeague free agents read `locked` on 2026-09-30. There a queued waiver claim is exactly how a locked player is added, so the flag carries no information about a claim.
2. **Only in FCFS is it a drop lock** — the player-specific lock both constitutions describe (AFL: until the next Sunday kickoff; TheLeague: Sunday 10:15 AM PT), which MFL refuses on an instant add with "<Name> Cannot Be Added Because Is Locked."

Which window is live is MFL's own calendar (`resolveWaiverWindow`), never inferred from "every row is locked" — the user rejected that heuristic explicitly. The calendar export is owner-gated, so a page reads it live with the viewer's cookie (`waiverEventsLiveFirst`, `src/utils/live-waiver-calendar.ts`) and falls back to the synced `calendar.json`; a lagging sync otherwise shows one window's locks while the claim route, reading live, decides by the other.

**Still unknown (F1 of #1281, dropped pending observation):** whether MFL refuses a queued claim on a player dropped DURING the waiver window (Sun→Wed, before FCFS opens). The export cannot distinguish that drop lock from the pool lock, so the app shows nothing and lets MFL decide; a refusal at submit time reaches the owner verbatim through the route's `Cannot Save Request:` pattern. If an owner reports a claim that was filed but silently never processed, the drop set has to come from the transactions feed (FREE_AGENT/WAIVER drops since the window opened), verified against that real case first.

**Evidence:** Production 409s on `/api/waiver-claim` (7 over 3 days); freeAgents reads on 2026-09-30 during the waiver window; verified after #1280 that no row reads locked on either page in that window.

**Recommendation:** Never read the flag raw. `fetchDropLocks(leagueId, year, mode)` is the only door — it answers null outside FCFS without an MFL read. Guard: `tests/mfl-locks-window-gate.test.ts` (the raw reader is private; every consumer goes through `fetchDropLocks`; both pages resolve the window live before reading locks).

---

## 2026-10-27 - `live_draft` is a WRITE, and its reply is unverified

**Context:** The MFL Football app's draft room (package R) makes picks for any
MFL league through `live_draft` with `CMD=DRAFT` (`src/utils/live/mfl-live-draft-actions.ts`).

**Insight:** `live_draft` mutates on any method, so `/live_draft` is now one of
`MFL_MUTATING_PATHS` in `src/utils/mfl-fetch.ts` and staging/preview refuse to
send it (`tests/staging-outbound-guard.test.ts`). Its parameters
(`PLAYER_PICK`, `FRANCHISE_PICK`, `ROUND`, `PICK`) and reply shape have NOT
been seen live: `api_info` is robots-blocked and returns 403 from our sandboxes,
and no draft was running when this was built. So the app reads the reply only
for an explicit `<error>` and decides success by re-reading the board (the slot
must show the player); anything else is "sent, not confirmed". The request is
built in one function, `buildDraftPickRequest`, so the first live draft can
correct it in one place.
