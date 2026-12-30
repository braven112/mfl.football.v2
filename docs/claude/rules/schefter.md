# Schefter — multi-league rules, redaction, tipster context

> Deep reference extracted from `CLAUDE.md` (Aug 2026 slim-down). `CLAUDE.md`
> carries the one-line rule and points here; this file is the authority on the
> reasoning. Every rule below is load-bearing — each one is a bug that shipped.

## No league publishes another league's name

TheLeague's registry name, "The League", is also an ordinary phrase. The model
wrote it as one in the AFL's Week 5 Gauntlet (Oct 2026), title-cased it, and
the AFL home page read "The League Hits the Gauntlet". The prompt already said
"never name any other league"; the model did not think it was naming one. The
owner's rule is that this must be impossible, so it is mechanical:

- **One check, from the registry** — `src/utils/league-name-guard.mjs`. Every
  other league's `name`, share-card name and domains (plus the run-together
  "TheLeague") is a foreign name; nothing is hand-typed, so a new league is
  covered with no edit. A league's `shortName` is deliberately NOT a token
  ("Archie's" is also a possessive).
- **Policy: retry once, then fix** (owner's call). The AI article lane
  (`schefter-weekly-articles.mjs`) regenerates once with the slip named, then
  rewrites any survivor to this league's own name. Every other door rewrites.
- **Every door runs it**: `appendToFeed`, `commit-feed-and-push.mjs` (merged
  feeds), the `commit-push` action (`guard-feed-league-names.mjs` before
  `git add`), both GroupMe bot senders (league read from the bot id, mention
  offsets re-based), `push-sender.ts`, AI comment replies and Ask Roger
  answers. Owner-typed GroupMe text (`postAsBot`) is theirs and is exempt.
- **A new door must call it.** `tests/league-name-guard.test.ts` fails on a
  workflow that `git add`s a feed outside the two committers, on a GroupMe
  `bots/post` sender that does not scrub, and on any feed or archive post on
  disk that names another league.

## Schefter multi-league (tips + rumor mill run for BOTH leagues)

The tips → rumor-mill system is multi-tenant since July 2026. Load-bearing
rules — breaking any of these cross-contaminates the leagues:

- **Redis keys** go through `scripts/lib/schefter-keys.mjs#schefterKey(
  navSlug, suffix)` — TheLeague keeps its legacy unprefixed keys
  byte-identical, every other league gets `schefter:<navSlug>:*`.
  `tests/schefter-keys.test.ts` freezes the legacy strings and forbids raw
  `'schefter:'` literals outside the helper. Id-keyed namespaces
  (reactions/replies/threads/impressions/tipster_hash_for_tip) are global
  by design via `globalSchefterKey`.
- **API routes**: authed routes resolve the league from the session JWT
  (`src/utils/schefter-league.ts#resolveSchefterLeague`); public routes take
  `?league=<slug|navSlug>` defaulting to TheLeague. Never import a league's
  config/feed directly in a schefter route — use the helpers.
- **Season years** for tipster counters use each league's own rollover
  clock (`schefterSeasonYear`) — AFL rolls June 1, TheLeague Feb 14.
- **Scanner**: `schefter-rumor-scan.mjs --league <slug>`, one league per
  invocation, sequential workflow steps (parallel would race the feed
  commit). Per-league enablement = registry `features.schefterTips`; the
  `SCHEFTER_RUMOR_MILL_ENABLED` env var is only the global kill switch.
  The trade-offer lane and GroupMe mention ingestion are TheLeague-only
  (`scripts/lib/schefter-leagues.mjs` toggles) — AFL needs its own design
  for duplicate players before that lane can open.
- **Trade-block lane runs in BOTH leagues** (`features.tradeBait`, since
  Sep 2026). `schefter-scan.mjs#scanTradeBait` enqueues into the tips queue
  the rumor-scan drains, so its keys MUST come from the scanned league
  (`schefterKey(league.slug, …)`) — a module-level TheLeague literal put AFL
  listings in TheLeague's GroupMe. And seeding is per LEAGUE, not per
  franchise: MFL's `tradeBait` export omits franchises with an empty block,
  so a franchise absent from an already-seeded state diffs against `[]` and
  its first listing posts. Per-franchise seeding silently swallowed the first
  listing of every franchise not on the block at launch (11 of TheLeague's
  16 had not listed yet). And the export is OWNER-GATED for a private league:
  the AFL answers a bare request with an empty 200, so the fetch carries
  `MFL_APIKEY` (league-scoped — it must be a key for 19621) and the scanner
  holds state when a league with committed listings suddenly reads as empty
  (and refuses to seed from a keyless empty answer). Its MFL year comes from
  `scripts/lib/schefter-league-year.mjs#leagueYearFor` — the AFL rolls June 1,
  so the calendar heuristic the other scan lanes still use would aim it at a
  league year MFL hasn't created from Feb to June.
  `tests/schefter-trade-bait-league-scope.test.ts` pins all of it.
- **Lore/persona** is per-league. The voice files (personality,
  league-lore, running-bits) are trade secrets and live in the PRIVATE
  `braven112/beat-reporter` repo at `lore/<navSlug>/`; the Schefter
  workflows check it out at `.private/beat-reporter` with the
  `BEAT_REPORTER_TOKEN` secret, and `BEAT_REPORTER_DIR` overrides the path
  locally. Never commit voice or lore text back into this public repo. Run
  state (post-history, topic-recurrence) stays under `data/schefter/<navSlug>/`.
  No legacy-path fallback on purpose — a missing lore file warns and the post
  falls back to the inline prompt rather than reading the other league's voice.
  The same repo holds the rumor mill's system prompt and trade-offer playbook
  (`prompts/`), the quiet-day prompt, and Max Insider's example bank and full
  voice (`voice/`), read through `scripts/lib/beat-reporter-pack.mjs`. Without
  the pack, examples go empty and Max keeps his short public stub voice, but
  the rumor mill FAILS CLOSED to its templates: its anonymity rules live in
  that prompt, and a post written without them could out a tipster. Their
  content pins are the private repo's tests; the real-franchise-name guard
  stays here (`tests/schefter-former-name-callback.test.ts`, which CI runs
  against a checkout of the pack).
  Every COLUMN's own text lives there too: `prompts/articles/<type>.system.md`
  and `.user.md` for the nine article types and the Pecking Order, read through
  `scripts/article-utils/article-prompts.mjs` (`{{FACT_SHEET}}` is filled in one
  pass). A missing column prompt also fails closed: the article runner skips
  the column and the Pecking Order keeps its templated voice. The house rules
  every column shares (`BASE_SYSTEM_PROMPT`) stay public. A public test that
  checks prompt STRUCTURE (league line, persona) swaps in a stub with
  `setArticlePromptReader`; one that checks WORDING belongs in the private repo.
- **Pages** are thin per-league wrappers over shared components
  (`src/components/schefter/{TipPage,StyleBookPage,RumorThread,
  AdminDashboard}.astro`) — build tip-page improvements in the component
  once and both leagues inherit them.
- **Topics** come from `src/config/schefter-topics.mjs` — single source of
  truth for ids, labels, placeholders, per-league availability (AFL has no
  `motive`; hotseat is "Relegation watch" there), and scanner naming
  policies (tampering = explicit-pick-only + mandatory hedge; hotseat =
  never-name + scope floor + 14d per-team cooldown). Legacy `commish`
  normalizes to `frontoffice`. Adding a topic requires a scanner
  TOPIC_NOUNS entry — the scanner asserts coverage at startup.
- **Admin** is league-scoped end to end: `adminFranchiseIds` in
  nav-config.json is a per-league map, `isCommissionerOrAdmin` checks the
  session's own league, and both admin pages gate on
  `isAuthorizedForLeague`. AFL franchise 0001 must never pass TheLeague's
  admin gate (different teams, same id).

### Franchise-name redaction — a team answers to every name it ever had

`redactFranchiseNamesInText` in `schefter-rumor-scan.mjs` is the mechanical
backstop for every "Schefter may not name that team" rule — the prompt asks
the LLM not to, this makes it unable to. It scrubs franchise mentions out of
the tipster's raw `text` before the text reaches the prompt, so the token
harvest it runs on is load-bearing, not bookkeeping:

- **Harvest `history[]` (all four name fields per entry) AND `aliases[]`, not
  just the four current name fields.** A retired name identifies a franchise as
  well as the current one and *better* in the AFL, where the last-place
  punitive rebrands are recent and memorable. That gap shipped "Hearing Balls
  Deep and a former Cock Gobbler front office…" (Aug 2026) — a second team
  named in a post allowed to name exactly one, because "Cock Gobbler" is The
  Show's 2025 rebrand and lived only in `history[]`. Both configs are deep
  here: ~250 retired name forms and ~90 aliases across the two leagues.
  `loadTeams` has to carry both fields through or the harvest can't see them.
- **Redact the RESULT, never inside the scope classifier.** `resolveTipScope`
  returns from a dozen branches; a scrub at its tail only protects whichever
  paths fall through, and `league-wide` and `commish` returned raw text for
  months for exactly that reason. `redactSafePayload` runs on whatever the
  classifier hands back, so a new branch is safe by default. It also covers
  **every** free-text field, not just `text` —
  `threadFollowup.parentHeadlineSnippet` is lifted from a published post that
  may legitimately have named a franchise and pinned onto a tip that's fully
  anonymous, and it reaches the prompt through the same `JSON.stringify`.
- **Match with `(?<!\w) … (?!\w)`, never `\b … \b`.** A word boundary can't
  exist after a token ending in punctuation, so `\bBe Rough!\b` matches
  nothing — eight real AFL names (`The Blunt Bros.`, `Lucky Buck$`,
  `Be Rough!`, …) survived redaction verbatim. And run ONE alternation pass,
  not a `replace()` per token: sequential passes re-scan their own output, so
  normalizing "Smokane" → "Smokane FC" then matching "Smokane" again yields
  "Smokane FC FC". Guard tests must not rebuild the same regex to detect
  leaks — ours did, and was blind to precisely the bug it guarded.
- **`keepFranchise` is one display name but a franchise owns many.** Resolve
  it to the franchise and normalize that team's other forms (alias, retired
  name) to the canonical name; redact everything else. Comparing the one
  string fuzzes the kept team's own nicknames and lets Schefter print
  last-season's punishment name for a team he's allowed to name.
- Over-matching is the safe direction — a miss leaks an identity — but it is
  **not free, and the old "a stray hit just fuzzes a word" framing was wrong**.
  `[a team]` is a SEMANTIC INSERTION: it asserts a franchise reference where
  none existed, and HARD RULES 2/3 then order the LLM to make the tip's content
  survive the fuzz, so the model invents a team's involvement out of "put out
  feelers". A leak names the wrong team; this fabricates one on a tip nobody
  scoped to a franchise. Because the harvest floor is two characters and
  matching is case-insensitive, ~40 real name forms are ordinary words, and
  every one of these was live (Aug 2026): "Deal is dead." → "Deal is [a team]."
  (`DEAD`), "a heavy favorite" (`Heavy`), "put out feelers" (AFL `Feelers`),
  "headed to the Saints" (AFL `Saints` — an NFL club), "Swift is being shopped"
  (AFL `Swift` — an NFL player).
  The relaxation is **two gates, and both must pass**, because two different
  questions are involved and only one is answerable by hand:
  - `AMBIGUOUS_NAME_TOKENS` (curated) — "is this an ordinary English word?"
    Judgment; not derivable. Team-flavored forms that merely happen to be
    words ("Mafia", "Generals", "Pigs") stay out.
  - `computeRelaxableTokens` (derived from the configs) — "is this a name
    people currently CALL the team?" A token relaxes only if EVERY appearance
    across both leagues is an MFL `abbrev` or a RETIRED `history[]` form. The
    moment any franchise wears it as a live `name`/`nameMedium`/`nameShort`/
    alias it is blocked everywhere. Currently 21 relax, 12 are blocked
    (`saints`, `balls`, `feelers`, `herd`, `chat`, `swift`, `fire`, `pain`,
    `indians`, `cowboy`, `dream`, `baked`). This half **self-maintains**:
    rename a team to "Fire" and `fire` drops out on its own.

  Then `readsAsOrdinaryProse` relaxes on **case alone** — lowercase passes,
  any capital redacts. Two relaxations were tried and reverted, both because
  they leaked real franchises: relaxing sentence-initial capitals (destroys
  the only signal there is, and that position is where a tipster names a team
  as the subject — five AFL franchises leaked), and relaxing every ambiguous
  token regardless of whether it is a live nickname ("hearing saints is
  shopping a tight end" reached the prompt intact). Don't re-litigate either
  without re-running the sweep.

  Two more things hold it together: multi-word tokens match with
  `withFlexibleSeparators`, because "dead-cap" otherwise misses "Dead Cap"
  entirely and falls apart into `dead`, letting the FULL name through — every
  Set lookup therefore goes through `canonicalizeNameKey` or the kept team's
  own hyphenated name gets demoted to `[a team]`. The separator set is
  space/hyphen/underscore/slash **plus a period only when not followed by
  whitespace**: a period is also a full stop, so widening it naively welds
  "The deal is dead. Cap space is tight." into one phantom team. And the prose check runs
  **before** the keep-franchise branches, or an ordinary word that is one of
  the kept team's own forms gets rewritten to that team's display name ("the
  deal is Dead Cap Walking"), the same fabrication wearing a real name.
  `tests/schefter-franchise-name-redaction.test.ts` runs the real configs
  through the anonymizer and fails on any surviving alias or retired name —
  one tip per token, each placed mid-sentence in its config casing, because a
  bare `tokens.join(' / ')` cannot express position and position is now
  load-bearing.

### A named team must OWN the players named beside it

The trade-offer lane's graduated reveal names one franchise and, from signal 2,
one or more players. The playbook's wording asserts ownership — "Hearing the
[team] have [Player] on the table" — so the pairing is a factual claim about a
real owner's roster, not flavour.

`buildExposure` (`scripts/lib/redact-trade-offer.mjs`) used to pick the team by
hashing the offer id and the players from `allAssets`, BOTH sides of the offer
merged, with no relationship between the two choices. Roughly half of every
signal-2+ post therefore credited a team with a player it did not own. It
shipped as "the Mavericks have had Colston Loveland on the table" — Loveland is
a Pacific Pigskins player and Maverick was trying to ACQUIRE him (commissioner
report, 2026-09-07). To the owner being described it reads as pure invention.

Three rules hold it together:

- **Sides stay attached to the franchise giving them up.** `franchise1_gave_up`
  are fid1's players, `franchise2_gave_up` are fid2's; `playersByFid` keeps them
  apart. Never merge them into one pool that a team name is then attached to.
- **A team sending only picks cannot be described as shopping a player.** When
  the coin-flip team has no players of its own, the other side is named
  instead — still deterministic, so later signals about the same offer do not
  flip teams.
- **`escalatedPlayer` is scoped the same way once a team is named.** At tier
  `named` the playbook lets the LLM print that player's name, and
  `exposure.team` sits in the same payload — so an escalated player from the
  other side reproduces the identical bug through a different field. With no
  team named, nobody is being credited and the unscoped pick stands.

`tests/redact-trade-offer-attribution.test.ts` runs the real Loveland offer
through six offer ids so both sides of the coin flip are exercised. Note that
`tests/redact-trade-offer-exposure.test.ts` previously PINNED the bug — its
"caps at the number of players actually in the offer" case expected the
opponent's player listed beside the named team. A guard test can encode a
defect as an invariant; read the fixture before assuming a failing test means
the fix is wrong.

A guard test can also encode NOTHING. Those attribution cases ran at
`exposureCount: 1` → signal 2, and `plannedPlayerCount` names a player every
OTHER signal, so `exposure.players` was empty on every one of them and every
assertion sat behind an `if (players.length > 0)` that never fired. The suite
was green through the recurrence below. Any case asserting a NAME needs
`exposureCount: 2` (signal 3) or later.

### …and the side it is named from must actually be its own

The rules above are all downstream of one assumption: that
`franchise1_gave_up` holds fid1's players and `franchise2_gave_up` holds
fid2's. The field names say so, and when the row is well-formed the trade
really does tell us who owns whom with nothing else consulted. **Rows are not
always well-formed.** They reach this lane from three sources — the commish's
league-wide read, a per-franchise read, and an owner self-report normalized by
`src/utils/owner-trade-reports.ts#normalizeRaw` — and only the first carries
MFL's commish-view semantics natively. The other two derive `franchise` (the
ORIGINATOR) *separately* from the two asset strings, so a row can arrive with
its ids right and its SIDES INVERTED.

2026-09-10, three days after the fix above and one day after the memory-mask
fix below: "Fire have been shopping Cyrus Allen and a 2027 second — looking for
a running back that isn't on anybody's block." Cyrus Allen (17518) is a Bring
The Pain (0008) player; Fire Ready Aim (0007) was the team being ASKED.
`buildExposure` was correct throughout — it named the chosen franchise's own
side; the row had made someone else's players into that franchise's own side.
Replaying the real offer through the four plausible row shapes reproduced the
published sentence from exactly one: ids correct, sides swapped.

`attributeSides` (`scripts/lib/redact-trade-offer.mjs`) is now the only place
a side is bound to a franchise, and the roster is what proves the binding. A
PENDING proposal has not executed, so every player in it is still rostered by
the franchise giving him up — that makes roster ownership an exact check here,
not a heuristic.

- **Two DISTINCT, non-empty ids or nothing.** `sidesByFid` is an object literal
  with two computed keys: `fid1 === fid2` drops one side silently on top of the
  other and hands BOTH teams' players to one franchise, and an empty id parks a
  side under `''`, where `buildDealShape`'s `getsFid` scan skips it and the deal
  loses its other half (the post then describes a one-way giveaway). Both are
  reachable — `normalizeRaw` falls back to `offeredto` for `franchise2` and can
  leave `franchise` empty when the description-parse misses.
- **A bad id is asked of the rosters before the row is dropped.** "Who is
  giving this side up" is exactly what the ids were standing in for, and the
  rosters answer it directly. Only a pair of distinct, confident answers is
  accepted; a picks-only side has nothing to look up, so it refuses.
- **Score BOTH orientations and take the winner.** A swapped row is repaired,
  not discarded — the deal is entirely recoverable, and the post ships with the
  right player and the right direction.
- **"No evidence" and "the evidence cancels out" are different answers.** Both
  score zero. Reading the second as the first took a row whose two sides
  claimed the SAME franchise's player and shipped it on the row's word, so the
  known-player count is tracked separately from the score.
- **A missing rosters feed degrades the check, it does not silence the lane.**
  No roster evidence at all → take the row at its word, which is exactly the
  pre-2026-09-10 behaviour.
- **The franchise ORDER is the row's, never the orientation's.** Correcting a
  swapped row must not move `buildExposure`'s coin flip, or a later signal
  about the same offer names the other team and the drip reads as two stories.
- **`buildExposure` no longer re-derives the ids.** It took `rawOffer` and
  computed `fid1`/`fid2` itself, in parallel with `redactTradeOffer` doing the
  same — two derivations of one fact, which is the shape every bug in this file
  has had. It takes the ids from `attributeSides` now, so the coin flip and the
  roster lookup cannot disagree about which franchise is which.
- **The per-player floor stays underneath all of it.** `ownPlayers` filters to
  players the rosters place on that franchise, and `escalatedPlayer` is
  re-picked through the same filter — it prints a name beside `exposure.team`
  through a different field, so an unchecked pick there rebuilds the same bug.

`tests/redact-trade-offer-side-binding.test.ts` runs the real 1078 offer
through all four row shapes and asserts the published sentence is unwritable
from any of them.

Retracting a post that already shipped is `scripts/schefter-retract-post.mjs`,
never a hand edit — the feeds are cron-written, so a hand edit is invisible in
review. It deliberately leaves the scanner's `posted`/exposure state alone, or
the same offer regenerates the same wrong post on the next scan.

**Removing the row is not the retraction.** `mergeFeed` unions our posts with
origin's on every push, so a scan job that CHECKED OUT before the retraction
landed pushes the post straight back — and `archivedThroughTimestamp`, the
other resurrection guard, only shields posts old enough to have been archived,
which a just-published post never is. The retraction is the `retractedIds`
tombstone the script writes onto the live feed; `mergeFeed` unions that list
(never replaces it — a stale runner has the SHORTER one) and filters posts by
it, so it holds under any interleaving. A tombstone is permanent by design.
Pinned by `tests/merge-schefter-feed.test.ts`.

Retracting a re-published DUPLICATE is `--feed-only`. Both copies share one id,
so the default sweep would delete the archived ORIGINAL along with the
duplicate — and the dedup below reads the archive, so deleting it there is how
you arrange for the column to publish a third time.

### Dedup for a long-lived id must read the ARCHIVE, not just the feed

The weekly archiver (`scripts/archive-schefter-feed.mjs`, 300-post cap) moves
the feed's long tail into `schefter-archive/<year>.json`. An id checked against
the live feed alone therefore reads as "never posted" the moment it rotates —
which is how TheLeague's 2026 schedule-release column went out to GroupMe a
second time on Sept 15, three weeks after the real one, six days into the NFL
season.

- **`isDuplicate` and `appendToFeed` share one check** (`isPublished` in
  `scripts/article-utils/feed-writer.mjs`), because two of the three writers —
  `schefter-announce.mjs` and `lib/schefter-assistant-post.mjs` — never call
  `isDuplicate` at all and gate a side effect on `appendToFeed`'s return value.
  Announce sends GroupMe only when it wrote; against the live feed alone that
  no-double-ping guarantee silently expired the moment the slug archived, and
  `sf_announce_dark-mode` had already archived in both leagues.
- **It FAILS CLOSED — on the listing as well as the parse.** An unreadable
  shard throws rather than being skipped, because skipping it reads its ids as
  never posted, which is the repost this exists to stop. The same rule governs
  the DIRECTORY read: only `ENOENT` is benign (that league has no archive yet),
  and every other code means the archive is there but unlistable. The first cut
  guarded the parse and swallowed every listing error, which left the guarantee
  open to an `EACCES`.
- **So every id must be unique for as long as it must not repeat.** The check
  is permanent, so a season-less id is suppressed FOREVER the first time it
  archives — the opposite failure, a warning that silently never posts.
  `assistantPostId` carries the season year for exactly this reason, and it
  throws rather than defaulting one.
- **Which is why this check is NOT for every dedup in the system.** Two other
  shapes are deliberately live-feed-only and must stay that way:
  - **Watermark-driven scanners.** `schefter-scan.mjs`'s ESPN and NFL-wire
    lanes gate on `pubDate > watermarkDate` and only then check the feed; the
    watermark is the real protection and the feed check is a belt (its own
    comment says "in case watermark got out of sync"). Nothing can rotate out
    from under a watermark.
  - **Recurring reminders with season-less ids.** `roger_<eventId>_<touchId>`
    (`schefter-scan.mjs`) is built from constants like `trading-deadline` and
    `rookie-draft` — the SAME id every year. Live-feed-only is what makes next
    season's trade-deadline reminder fire at all; make it archive-aware and
    every recurring Roger reminder goes silent forever after its first
    rotation. If that id ever needs the archive check, it needs a season in it
    FIRST — and note that changing it mid-season re-posts the live reminders
    once.
- **`--week` does not waive the season guard for a type whose id ignores the
  week.** `schefter-weekly-articles.mjs` derives that from `config.id` rather
  than a per-type flag. For `schedule-release`, `draft-grades`, `team-grades`,
  `championship-recap` and `cut-watch`, `--week` changes nothing about the
  article it would write, so letting it bypass the guard is a silent lever for
  publishing the preseason schedule column in December.
- **The kickoff gate is an INSTANT, not a local midnight.** `guardSeason` in
  `schedule-release.mjs` compares against `nflWeekStartInstant(year, 1)`;
  `nflKickoff()`'s local midnight is 5pm PT the day before on a UTC GitHub
  runner, cutting off the last preseason evening.

`tests/schefter-once-per-season-dedupe.test.ts` pins all of it, including a
table of which article types are week-scoped — so an id change that reclassifies
one is a test failure rather than a behaviour change nobody noticed.

### Every cap counts POSTS; one has to count TOPICS

Schefter's rate limiting was thorough and measured the wrong thing. A shared
3/day post ceiling, a 4-hour spacing rule, per-lane caps, a gossip sub-cap, a
per-offer daily dice roll — all of them answering "have we posted too much
today". The complaint that arrived was "is this all he talks about" (owner
report, 2026-09-10), and nothing in the system could see it: **13 of 16 posts
across Sept 4-10 2026 were trade stories, with Sept 6, 7 and 8 running at
100%**, every gate reporting itself satisfied throughout.

THREE lanes are trade-flavored and none of them knew about the others — the
trade-offer rumor lane, the trade-bait lane, and the speculation scanner. So:

- **One trade story a day, league-wide.** `MAX_TRADE_POSTS_PER_DAY`
  (`scripts/lib/speculation-budget.mjs`) over a shared
  `schefter:<navSlug>:rumor:trade_posts_today` counter, on the same
  incr-and-expire-at-PT-midnight idiom as every other daily counter here. It is
  a TOPIC ceiling layered on the post budget, not a smaller post budget — the
  other slots stay open for non-trade beats, so a quiet trade day is not a
  quiet feed.
- **The ceiling governs the DISCRETIONARY lanes, not every trade post.**
  `schefter-scan.mjs` also publishes `trade_pending_rumor` — a trade sitting on
  the commissioner's desk — and that is deliberately outside the budget. It is
  tier `breaking`: a real, already-submitted transaction, the one thing a beat
  reporter should never sit on. Capping it would mean withholding news of an
  actual trade because a rumor or an invented hypothetical spent the slot
  first. The three lanes this governs are trade offers, trade bait and
  speculation.
- **The pending-trade lane reads the commissioner's APPROVAL queue, never
  proposals, and it must never impersonate.** `FRANCHISE_ID=0000` is MFL's
  impersonation parameter, and with commissioner lockout on (`lockout: "Yes"`,
  both leagues) MFL refuses it with "Commissioner can not impersonate another
  franchise with lockout on." The lane logged that on every scan until Sep 2026
  and never posted. On that refusal it now reads the commissioner's own view,
  and every row passes `isApprovalQueueRow` (`scripts/lib/pending-trade-rows.mjs`),
  so an owner-view open proposal (`will_give_up`/`offeredto`) is never
  announced as nearly done. The lane is also league-scoped: bot from
  `league.groupMeSchefterBotId`, year from `leagueYearFor`. It had read
  TheLeague's bot directly, so the first AFL pending trade would have been
  announced in TheLeague's chat. Guard: `tests/schefter-pending-trade-lane.test.ts`.
- **The whisper-back exclusion is shared with the CTA predicate.** The
  scanner's `isTradeFlavoredTip` (the CTA router) drops a tip with
  `repliesToPostId` before checking `topic`, because the owner chose to reply
  to a NON-trade rumor. The budget predicate must drop it on the same terms, or
  that reply routes to the tip page while spending the day's trade slot — a
  non-trade post suppressing the actual trade story.
- **The ceiling reaches the GOSSIP secondary, not just the busy-morning
  split.** `trade_bait` classifies as gossip, so two franchises' block listings
  are two gossip buckets and two trade stories; without the check the day ends
  at 2/1 with both already shipped.
- **The roster snapshot is on the LEAGUE-YEAR clock, not the lane's calendar
  heuristic.** `scanTradeOffers` derives its MFL year with
  `now.getMonth() >= 1`, which advances Feb 1 while TheLeague's MFL rollover is
  Feb 14 PT. For those 13 days that names a league year MFL has not created —
  the rosters file is absent, the map comes back empty, and the ownership check
  degrades silently to trusting the row's own sides, which is the exact failure
  the binding exists to stop. `leagueYearFor` carries each league's own
  rollover; the rest of the lane's calendar heuristic is a documented follow-up.
- **`classifyTipKind` is NOT the topic test.** It answers "which posting lane
  owns this tip", where only `trade_offer` gets its own lane, so a trade-BAIT
  tip classifies as `gossip` — and "Pain's had Cyrus Allen on the block for
  days now" is unmistakably a trade story to a reader. `isTradeFlavoredTip`
  (`scripts/lib/schefter-bucket-logic.mjs`) is the wider test: `trade_offer`,
  `trade_bait`, or `topic: 'trade'`. Reading the narrow one as the budget test
  is a bypass that looks correct.
- **A losing trade bucket is HELD, never dropped.** The rumor mill filters
  trade buckets out of the pick when the slot is spent; their tips stay in the
  queue and the age boost in `bucketPriorityScore` floats them up tomorrow —
  the same partial-drain path any unchosen bucket takes.
- **The filter must not `return` early.** `pickPrimaryBucket([])` already
  yields null and lands on the "no bucket qualifies" path, which can still file
  a quiet-day post. And the Friday mailbag resolves ABOVE the filter off its
  own gossip pool: it is the weekly sweep that stops owner-submitted tips
  ageing out unseen, it is deliberately exempt from the mill cap, and a trade
  ceiling must not become the thing that finally blocks it.
- **The trade counter increments per delivered BEAT, not per cycle.** The two
  counters beside it are post budgets, and a double-post is two feed entries
  against one slot by design; this one is a topic ceiling and a reader counts
  stories. The busy-morning trade split — two trade posts a second apart
  against a single slot — therefore also asks `tradeSlots > 1` before it fires.
- **The speculation lane runs ONCE A WEEK**, `SPECULATION_CEILING_PER_DAY`
  (= 1/7) applied as a `Math.min` over `CADENCE_LADDER` in `resolveCadence`.
  The ladder scales with the trade deadline and wanted 2/day at peak; it still
  records that, because what the calendar WANTS is the part worth reading a
  year from now, and the ceiling is one line to move. A tier already rarer
  (the 1/14 offseason tick) keeps its own number and a tier of 0 stays banned.
  This is the lane that gets the hard ceiling because it is the one whose posts
  are INVENTED — a hypothetical nobody proposed, dressed as talk-radio chatter
  — so unlike the other two it can never run out of material.
- **The clamped label says so.** `resolveCadence` appends "held to 1/week by
  the speculation ceiling" when the ceiling bites. The label is what a quiet
  run prints in the Actions log, and one that keeps announcing "Peak week
  (2/day)" while shipping one a week is a log that actively misleads.
- **Speculation is not exempt via `reservesGlobalSlot`.** That reservation
  lets a marquee deadline-week piece exceed the POST ceiling, which is a
  different question from whether the league has already heard a trade story
  today. A reserved slot is worth nothing if the piece is the day's second
  trade item.

`tests/schefter-trade-budget.test.ts` pins all of it. Note its calendar
fixtures: `resolveCadence({ events: [] })` falls through to the 1/14 offseason
fallback, which is ALREADY under the ceiling, so a case written that way
asserts the ceiling by never engaging it — the cases use real deadline and
in-season calendars so the 2/day and 1/5 tiers are the ones being clamped.

### A speculation post may only claim what its input carries

The lane's copy is written by a model that sees the two team names, the players
and a cap flag — nothing else. Asked for colour, it supplied some: Pacific
Pigskins (Northwest) and Midwestside Connection (Southwest) went out as
"division rivals", the buyer "desperate for QB stability". Neither was true and
neither was in the input.

- **A fact the copy may state must be IN the prompt input.** The shared
  division's NAME (`sharedDivision` in `scripts/lib/speculation-copy.mjs`, null
  when the pair differ) is passed so the model can say "division rival" when it
  is true — a boolean would let it name the wrong division. The prompt forbids
  any division talk otherwise, and forbids characterising either team's
  situation or mood.
- **The prompt is not the guard.** `vetSpeculationCopy` rejects a post that
  mentions a division when the pair share none, names any division other than
  the shared one, or uses a team-situation word (`desperate`, `rebuilding`,
  `contender`, …); the lane falls back to the template. Adding a new fact the
  copy may describe means passing it in AND checking it after.
  `tests/speculation-copy.test.ts`.

### A speculation post's CTA goes to the Trade Builder

The lane's GroupMe CTA read "Read the speculation → /news?post=<id>" — a link,
sent in the chat, to the thing the reader had just finished reading in the
chat. The post is a HYPOTHETICAL TRADE, so the one useful next click is the
place an owner can actually build it, which is where every other
trade-flavored Schefter post already points; this lane was the odd one out
(owner report, 2026-09-11). `?b=<seller>` pre-loads the team holding the
player, the same convention the rumor mill's trade CTA uses, and
`trade-builder-initial-state.ts` puts the viewer's own team on the other side.

Two things came out of it that are not about copy:

- **`post.link` / `post.linkLabel` existed on every rumor post and NOT on a
  speculation post.** The feed card renders that pair as its CTA button, so
  speculation cards had no next click at all. They carry the Trade Builder
  pair now. PREFIXED, like every feed link — it is persisted and rendered raw,
  and the bare form 404s on the shared host.
- **The prefix-aware builder is now ONE implementation**,
  `scripts/lib/schefter-public-url.mjs`. It lived inside
  `schefter-rumor-scan.mjs` and the speculation lane needed the identical
  answer, so it moved rather than being copied — and the copy would have been
  the naive `${base}${path}` concatenation the speculation lane was already
  doing for its `/news` link, which on a prefixed route ships
  `theleague.us/theleague/trade-builder`. `docs/claude/rules/league-urls.md`
  records that exact link as having already shipped from Schefter's Trade
  Builder CTAs once. `buildSpeculationGroupMeText` therefore TAKES a `ctaUrl`
  instead of composing one: only the caller knows the registry entry and the
  operator's base, and those two together decide strip-vs-keep.

The push notification still goes to `/news`, in BOTH lanes. That is the
convention and not an oversight — the push takes you to the feed, the CTA
takes you to the action — so changing one lane's push would split them.

### The MEMORY block is a name surface — mask it

`buildRecentPostsPromptBlock` recalls the last few posts verbatim so Schefter
does not reuse an opener, closer or bit. It never needed the NAMES in those
posts, and carrying them leaked one.

2026-09-07: a trade post read "Fire Ready Aim has Cyrus Allen on the table."
Cyrus Allen (17518) is a Bring the Pain (0008) player and has been since the
May 9 auction — no trade, every roster snapshot agrees; Fire Ready Aim is 0007.
The `exposure` payload **could not** have produced that pairing (that is the
section above, and it works). The name came from the memory block, where the
three previous trade posts had all named Fire Ready Aim.

- **Both scanners read ONE `post-history.json`.** The transaction scanner names
  teams legitimately — a completed trade is public — and the rumor scanner then
  reads those bodies back as memory. So the mask belongs in the shared block
  builder, not in either lane; masking one side leaves the leak open.
- **`maskNames` is required to include bodies at all.** Without one the bodies
  are DROPPED, not passed through raw, and it warns. The block's actual job —
  the opener/closer bans — still gets done; the bodies are the nice-to-have,
  and degrading a nice-to-have beats putting a name in front of the model that
  its payload never authorized.
- **The masker is INJECTED, never reimplemented.** `memoryNameMasker(teams,
  redact)` delegates to the scanner's `redactFranchiseNamesInText`. A second,
  `\b`-anchored matcher written for this lane was wrong in BOTH directions
  against the real config: it under-fired on names with punctuation edges
  (`Lucky Buck$`, `The Blunt Bros.` — a plain `\b` cannot anchor after `$` or
  `.`, so both passed through UNMASKED, which is the leak this exists to stop),
  and it over-fired elsewhere by dropping the ambiguous-token relaxation. Name
  matching has one home; callers inject it.
- **The transaction scanner therefore DROPS its bodies.** It has no redactor of
  its own, and writing it a simpler one is the mistake above. Its posts are
  largely template-built from hard transaction data and its opener/closer bans
  still work, so the safe degradation is cheap. Sharing the real redactor is
  how to get the bodies back — copying it is not.
- **The SUBJECT is masked too, not just the body.** `deriveHistorySubject`
  builds `franchise (Vitside)` and `trade-pending (Team A ↔ Team B)`, and the
  live post-history already holds the first — so masking only `p.body` left the
  leak open, and in the transaction lane (which drops bodies) the
  two-franchise subject would have been the ONLY thing left in the block.
- **The allow-list is read from the MINTED FIELDS, never scraped off the tip.**
  Harvesting `JSON.stringify(tip)` looked equivalent and was privilege
  escalation: `safe.text` is tipster-controlled and `redactSafePayload` skips
  GroupMe text entirely, so a tipster typing `{{TEAM:0008}}` into a tip
  authorized that token — and the prompt tells the model to copy tokens through
  verbatim. It then resolved to the real franchise with `unresolved: false`,
  bypassing the fallback and the scrub, on a `league-wide` scope that forbids
  naming anyone. `authorizedTokensFor` reads only `exposure.team.name`,
  `exposure.team.nameShort`, `formerName.current` and `formerName.former`.
- **Both REGISTERS of an authorized franchise are allowed.**
  `tokenizedFormerName` mints whichever register the caller passed — usually
  the short one, since `pickTeamName` prefers `nameShort` — while HARD RULE
  30's examples all model the long form. Without the sibling, a model following
  the examples wrote an unauthorized token and lost its whole body to the
  template on EVERY callback post. Same franchise, same authority, other
  spelling.
- **A token only resolves if the payload MINTED IT, matched whole.** Gating on
  the franchise id alone left a former-name token's YEAR unchecked, so
  `{{TEAM_FORMER:0004:2019}}` resolved to "Drunk Indians" — an out-of-window
  retired name shipped asserted as last season's, which HARD RULE 30 forbids.
  Gating on the id had the same shape one level up: Resolution
  against the whole team map meant a one-digit slip — `{{TEAM_SHORT:0008}}`
  typed as `0018`, both live AFL franchises — substituted cleanly with
  `unresolved: false`, bypassing both the template fallback and the scrub,
  and shipped a franchise nobody authorized. The allow-list is exactly the ids
  minted into that beat's payload, so the caller derives it from the
  anonymized tips rather than tracking it separately.
- **A former-name token that resolves to the CURRENT name is refused.**
  `pickFormerName` filters re-skin and other-owner rows before offering one;
  `historicalName` walks raw `history[]`, so two rows covering the rename year
  would ship "X — the former X". Latent in both live configs — refused rather
  than relied upon.
- **An unresolved token is ANY stray `{{` or `}}`, not a balanced pair**, and
  the last-resort scrub matches that same widened test — a balanced-only scrub
  leaves exactly the half-mangled markup it exists to remove. The
  model mangling one edge — `{{TEAM_SHORT:0008}` — passed a `\{\{[^}]*\}\}`
  test as resolved and shipped the literal markup to the feed and GroupMe.
  Schefter prose never legitimately contains either brace pair, and erring
  toward "unresolved" costs only a template fallback.
- **The block was reading the file BACKWARDS the whole time.**
  `post-history.json` has two writers with opposite conventions:
  `appendPostHistory` pushed onto the end and pruned `slice(-30)`
  (oldest-first), while `mergeHistory` in `scripts/lib/merge-schefter-feed.mjs`
  sorts newest-first and caps `slice(0, cap)`. The merge runs on every commit —
  both lanes share the file on overlapping crons — so the merge's direction is
  what the file keeps, and `buildRecentPostsPromptBlock`'s `posts.slice(-5)`
  was handing the model the five OLDEST entries. On 2026-09-10 the live file
  spanned May to September and the block recalled posts from May 5-7: the
  anti-repetition memory had been pointed at four-month-old output for as long
  as both writers existed. It has no symptom — a thinner prompt just reads as
  Schefter being repetitive. The same inversion made every append prune the
  NEWEST entry off the top before writing, and only the next merge put it back.
  `postsNewestFirst` now sorts on the timestamp rather than trusting either
  order, both writers agree on newest-first, and
  `tests/schefter-post-history-ordering.test.ts` pins the contract from BOTH
  storage directions — the point being that no reader may assume a writer's
  order.
- **An empty team map produces NO masker, not an identity one.**
  `schefter-scan`'s `loadTeams` returns an empty Map on any config read error,
  and a masker that fails open there ships unmasked bodies — the exact opposite
  of the fail-safe.
- **Masking was half the fix.** It closed the leak PATH; the tokens below
  closed the CAPABILITY.

### The model is never handed a franchise name — `{{TEAM}}`

`exposure.team` reaches the LLM as `{ name: '{{TEAM:<fid>}}', nameShort:
'{{TEAM_SHORT:<fid>}}' }`, and the real franchise is substituted in code after
generation. Naming the wrong team is no longer forbidden, it is unwritable —
the model cannot substitute a name it was never given, which is what "never
name a second team" had been trusting it to choose not to do.

- **Every token CARRIES its franchise id, and a former name carries a year.**
  A franchise identity in this league IS `(franchiseId, year)` — 0003 is
  Maverick now, was Generals in 2014 and Poker in the Rear in 2012 — and the
  config's `history[]` rows are keyed by `yearStart`/`yearEnd` precisely so
  that pair resolves to exactly one name. `{{TEAM:0008}}`,
  `{{TEAM_SHORT:0008}}`, `{{TEAM_FORMER:0003:2014}}`.
- **Do NOT use a bare `{{TEAM}}`.** The first cut did, reasoning that only one
  team is nameable per post (HARD RULE 26) so there was one substitution
  target. True for `exposure.team`, and it made the former-name callback
  impossible to tokenize: `formerName` is built for `scope.franchise` at two of
  its three call sites, which is NOT necessarily the exposure team, so a bare
  token there resolves to the wrong franchise — inventing a fresh
  misattribution while closing an old one. Self-identifying tokens dissolve
  that: correctness stops resting on an invariant holding elsewhere in the
  file.
- **The token preserves the caller's REGISTER.** `buildFormerNameCallback`
  takes `currentName` as a parameter and its call sites pass different forms —
  the scope label is often the short one. Always emitting the full-name token
  silently rewrites "Dead Cap — the former Heavy Chevy" into "Dead Cap Walking
  — the former Heavy Chevy": right franchise, wrong words.
- **Two registers, not one.** `{{TEAM_SHORT}}` exists because the voice needs
  it — real posts read "Pain's been shopping a tight end", not "Bring the
  Pain's been shopping a tight end". One token would flatten the cadence.
- **The examples are tokenized too, with an UNRESOLVABLE franchise id.** They
  teach by demonstration, so an example showing a real franchise name models
  the behavior the rule forbids. Worse, an example id that is a LIVE franchise
  resolves cleanly when the model copies the token out of the examples instead
  of the payload: `unresolved` stays false and the post confidently names the
  wrong team — the exact misattribution tokens exist to prevent, now
  undetectable. Every example uses `9999`, which is not a franchise in either
  league, so a copied token fails loudly. Pinned by test.
- **Token instructions live in the BASE prompt, not the trade-offer playbook.**
  That playbook is appended only when the batch contains a `trade_offer` tip,
  but `formerName` attaches to trade-bait and web scopes, which never mix with
  trade_offer tips — so tokenizing the callback while leaving its only
  explanation in the playbook sent the model tokens with zero instructions on
  every post that could carry one.
- **Legacy tips have no `fid`.** Tips queued before tokenization shipped, and
  held tips requeued, carry an exposure block without one. Those fall back to
  the pre-token shape rather than minting `{{TEAM:undefined}}` — which resolves
  to nothing, discards the AI body, and spends the offer's already-advanced
  exposure counter on a template that names no team. Self-healing: the queue
  drains inside a week.
- **Resolution happens at ONE choke point** — the `const body =` line in the
  beat loop, which every body passes through before the feed, GroupMe and the
  post record. Resolution reads the team map, and the ALLOW-LIST comes off
  `beat.anonymized` — the tokens we actually minted into that beat's prompt.
- **An unresolved `{{...}}` is a FAILED GENERATION, not a body to patch.** The
  model inventing `{{TEAM_NICKNAME}}`, or writing a token on a beat with no
  team, falls back to the template — which is code-built and token-free. A
  literal `{{TEAM}}` in the group chat would be worse than the misattribution
  this replaces. A survivor past the fallback is scrubbed to `[a team]`.
- **Verification is now exact.** Checking for a leftover `{{...}}` is a string
  match. Checking whether prose names the right franchise means fuzzy-matching
  every name form, alias and retired name against text where `balls`,
  `feelers`, `herd`, `chat` and `swift` are all somebody's real short name —
  reliable versus a guess.

- **`formerName` IS tokenized**, and its `lastSeason` is the year in the
  token. `current` and `former` are the two fields the model prints, so they
  become tokens; `lastSeason`, `punitive` and `phase` stay real, because those
  are facts it reasons about rather than names it prints. `exposure.fid` was
  added to the tip's exposure block to carry the named franchise — an opaque
  id, never copied into the safe payload, and the exact-match guard in
  `tests/schefter-offer-beats.test.ts` still fails on any OTHER new key.

One gap, named rather than implied:

- **PLAYER names in the memory block are still unmasked.** Same mechanism as
  the franchise leak, different noun — nothing stops the model copying a player
  out of a recalled post into an unrelated one. `exposure.players` controls
  what is in the PAYLOAD, not what the model can read in its own memory.

`tests/schefter-memory-name-mask.test.ts` pins the mask, the fail-safe drop,
that the rumor scanner injects the real redactor while the transaction
scanner passes none, the token substitution, and the unresolved-token
fallback.

### The drip — a beat may only assert what the feeds can see

**Read "The rumor mill is a beat, not an advertising feed" below first.** Since
2026-09-08 a proposal must clear a 7-day repost cooldown and win a fresh daily
roll to reach signal 2 at all, so the ladder below describes what a
re-surfacing offer may REVEAL, not a sequence the lane works through. Most
proposals now post once and never come back. The rules in this section still
hold for the rare offer that does.

`scripts/lib/schefter-offer-beats.mjs` is the second dimension of the
trade-proposal reveal. Before it, signal N named the hash-chosen team and `N-1`
of that team's players in ADP order and nothing else, so post seven was post two
with a longer list — a lane covering six live proposals read as if it reported
every rumor in the league. Beats add the deal's shape, MFL's own expiry clock,
and cross-references against the public trade block, and `leadKind` names the
ONE fact that is new this signal so the prompt opens on it.

- **A name now lands every OTHER signal** (`plannedPlayerCount`: 0,0,1,1,2,2,3…)
  and a beat carries the signals in between. That is what makes it a drip rather
  than a countdown, and it is why
  `tests/redact-trade-offer-exposure.test.ts` reads `exposureCount: 2` where it
  used to read `1`. Both ladders are monotone: a name or a beat that has shipped
  is never withdrawn — the reader is assembling a picture.
- **`blockByFid` is a `Map`, and a MISSING franchise must drop the beat.** "Not
  on anybody's block" is exact only because a player can be listed on one block
  — his own owner's. `feed.tradeBaitState` holds five of sixteen franchises
  today, so an object-of-arrays that can't tell "no block read" from "empty
  block" would report a player as unlisted on the strength of never having
  looked.
- **Every count over "all proposals" is a FLOOR, never a total.** The
  league-wide `pendingTrades` read has returned nothing on every scan since the
  lane went live (`commish sourced 0`); the six visible proposals are the ones
  owners self-reported by loading the trades page. `third_desk` and
  `position_run` therefore carry `atLeast: true` and the playbook forbids
  "exactly" / "only" / a league total.
- **`block_stale` says what is listed, never that nobody called.** Absence of a
  proposal we can see is not absence of interest, and the beat has no field that
  could express one — `tests/schefter-offer-beats.test.ts` pins its key set for
  exactly that reason.
- **Beats are not a second name surface.** `exposure.players` stays
  authoritative; `buildMarketBeats` takes `nameablePlayerIds` and drops to
  position-level phrasing for anyone outside it, so the other side's players are
  never printable however far the ladder runs. `buildExposure` returns
  `playerIds`/`chosenFid` for that purpose and `redactTradeOffer` rebuilds
  `exposure` without them — the block the playbook calls the authoritative name
  surface keeps exactly its three published fields.
- **The named team comes from `chosenFid`, not from matching the display name
  back through `teamMap`.** Two franchises can carry the same display string,
  and the name lookup then hands the beats the wrong side's roster — the same
  class of bug as the Loveland attribution above, one layer down.
- At the end of both ladders (offer 1076 was on signal 7 the day this shipped)
  `leadKind` rotates through the unlocked beats rather than parking on one.
- **A beat leads only on the signal that UNLOCKED it.** Deriving "new" from
  `unlockedBeatCount(signal)` alone is wrong the moment a proposal qualifies
  for fewer beats than its signal number: with one beat available, every even
  signal re-led on it and the rotation was unreachable — post seven reading
  like post two, the exact failure the layer exists to remove. Compare against
  what the PREVIOUS signal had unlocked, capped at the beats that exist.
- **The named escalation tier must not reach the beats.** `nameablePlayerIds`
  is `exposure.players` and nothing else. Admitting the named-tier
  `escalatedPlayer` — on the reasoning that the ladder already authorizes his
  name — let a beat print him at signal 4 while `exposure.players` still held
  one other name, two signals before the drip meant it.
- **Anti-leak Rule B has to cover `deal_shape` too.** It drops `pickTokens` at
  the named tier because a name plus a pick round identifies the deal; the
  shape beat reaches the prompt through a different field and was republishing
  the same labels verbatim, with the playbook inviting the model to use them.
- **The stored shape is the ask AS OF THE LAST REPORT, not the last scan.**
  Written every scan, a changed ask was detectable for exactly one cycle — at
  ~8 scans a day against a 5–35% roll, most changes were overwritten before
  they could post. Anchored to the report, the beat means "changed since we
  last told you", which survives until it is made.
- **Counting beats must count only LIVE proposals.** `positionRuns` is built
  before the expiry filter, so it has to apply the same check itself;
  `owner_reports` keeps resolved proposals indefinitely, and `atLeast` does not
  make a stale count true.
- **The seed store is keyed on navSlug in BOTH lanes.** The writer uses
  `NAV_SLUG`; the reader must resolve it through the registry rather than
  passing the league slug. They are the same string for TheLeague and differ
  everywhere else, so a slug works today and silently splits the store on the
  second league.

### The rumor mill is a beat, not an advertising feed — three rarity gates

Owner report, 2026-09-08: two rumors in one day about the SAME Fire Ready Aim
offer, 7.5 hours apart — once inside a five-tip multi-desk bucket, once as its
own dedicated story. Nothing had malfunctioned; every gate passed. The gates
were simply far looser than the constants read.

**The base probability was never a per-run probability in practice.**
`OFFER_POST_PROBABILITY` was 0.05 and the offer scan ran on the 15-minute cron,
so each live offer drew ~50 rolls a day and compounded to **~92% within 24
hours**. Nominally a 5% chance; actually a near-certainty. Every offer leaked,
almost immediately, which is what made the lane read as an advertisement for
the trade block rather than as a reporter breaking the occasional story.
Three gates now hold the line, and they are independent — removing any one
puts the lane back:

- **One roll per offer per Pacific day** (`trade_offers:last_roll_date`). This
  is what makes the constant mean what it reads like. The base moved 0.05 →
  **0.10 per DAY**, so an ordinary single-suitor offer is roughly a coin flip
  across a week-long life. **Never re-tune the base without checking the roll
  cadence first** — that is the exact mistake three prior bumps made
  (0.0075 → 0.025 → 0.05, each chasing "proposals age out" while the real
  cause was that the roll fired 50 times a day).
- **A reported offer goes quiet for 7 days** (`trade_offers:last_post`,
  `OFFER_REPOST_COOLDOWN_MS`). Checked BEFORE the daily roll, deliberately: a
  cooling-down offer must not spend its roll, or the `trade_offers:rolls`
  counter stops meaning "chances this offer had to leak". The window sits just
  past the 7-day tip expiry, so nearly every proposal dies inside it and is
  reported exactly once.
- **The cooldown is stamped on DELIVERY, never at enqueue** — off
  `consumedBatch`, beside the other daily budgets, under the
  BUDGET-ON-DELIVERY sentinel. `scanTradeOffers` only QUEUES a tip; the post
  ships later and may never ship at all (quality gate, daily cap, strike-out,
  expiry), and roughly half the offers that pass the roll never become their
  own post. Stamping at enqueue silences an offer for 7 days over a post
  nobody read — and because `TIP_EXPIRY_MS` is also 7 days, that usually means
  never. Note this is exactly where `exposure` is wrong and has always been
  wrong (it counts enqueues); do not copy it.
- **The volume boost SURVIVES all of this.** A player three desks are calling
  about is the genuine breaking story; the gradient from 10%/day up to the
  0.35 ceiling is what separates it from a routine offer. Note the ceiling now
  binds before `OFFER_VOLUME_BOOST_MAX` does (0.10 × 4 = 0.40 > 0.35), so any
  test asserting the raw product pins a number the clamp never returns.

**The exposure boost is GONE and must not come back.** Phase 6c multiplied the
base by `OFFER_EXPOSURE_BOOST_FACTOR ^ priorExposure` so an already-reported
offer raced through its reveal ladder. With a repost cooldown in place that
dial points backwards — the offers it accelerates are precisely the ones the
league has already heard about. `offerPostProbability` therefore takes ONE
argument. `priorExposure` is still read and still threaded through the scanner,
because it decides how much detail a re-surfacing offer may reveal — it just
never touches the odds again. `tests/trade-builder-tip-source.test.ts` pins the
signature and greps the scanner for a re-added second argument.

### The rumor mill's cap inverts with the calendar — and it is the mill's ALONE

`scripts/lib/schefter-rumor-cadence.mjs`. In the offseason the rumor mill IS
the league's conversation; in season the league generates its own drama and
three trade rumors a day on top of it reads as spam.

| When | Cap |
|---|---|
| League asleep | `MAX_POSTS_PER_DAY` (3) |
| League awake — draft weekend through championship Monday | 1/day |
| 10 days into each league's trade deadline, through deadline day | 3 again |

- **It counts on its OWN key** (`rumor:mill_posts_today`), never on the shared
  `rumor:posts_today`. That shared budget also carries the transaction
  scanner's big-name-drop pings and the speculation lane, so gating the
  in-season cap on it would let one real roster move silence the rumor mill for
  the rest of the day — muting league news to quiet trade gossip, which is
  backwards. The quiet-day post spends a mill slot too; it is a rumor-mill feed
  entry, and leaving it out lets a quiet-day post and a real rumor both ship
  against a cap of one.
- **The cap may only TIGHTEN the shared budget, never widen it** — the lane
  cannot outspend the budget it draws from. Pinned by test.
- **EVERY double-post path is off wherever the cap is 1**, not just the one you
  are looking at. The counter increments once per delivering CYCLE, so both the
  busy-morning trade split AND the gossip secondary must ask
  `allowsTwoPostCycle`. Gating only busy-morning was a real bug in the first
  draft of this feature, and the tighter cap made the ungated path fire MORE
  often — a 1/day mill drains the gossip queue slower, so it crosses
  `SECONDARY_GOSSIP_POST_PRESSURE` sooner. A third such path asks too.
- **The Friday mailbag is the ONE exemption from the cap**, and it is resolved
  BEFORE `checkGates` because that function returns early. Otherwise one
  earlier rumor spends the day's only in-season slot, the mailbag never runs,
  `mailbag:done_date` is never set, and the swept gossip tips age out unseen —
  the precise loss the mailbag exists to prevent. Losing a tip an owner
  actually wrote is worse than one extra post a week, and its own done-key
  still bounds the exemption to once per Friday. Nothing else gets added to
  this exemption without the same argument: the cap is the feature.
- **The deadline is PER LEAGUE and the two differ** — TheLeague's is a fixed
  Nov 13, the AFL's is the Wednesday between Weeks 10 and 11 (2026: Nov 18). A
  single shared window would be wrong in both leagues on both days. The data
  lives in the registry (`leagues-data.mjs#tradeDeadline`); `tradeDeadlineIsoDate`
  in `src/utils/trade-deadline.mjs` is the only resolver, and Best Ball
  declares `null` rather than being omitted, because a substituted date would
  open a deadline window in a league that never trades.
- **Everything is compared as PT calendar-date strings, not instants.** The
  deadlines sit in November (PT is UTC-8) while kickoff sits in September (PT
  is UTC-7); an instant built from one offset lands on the wrong day under the
  other. The questions are day-grained, so the answers are too.
- **The window opens at DRAFT WEEKEND, not at kickoff** — Labor Day − 8, the
  AFL's NL email draft Sunday. The league is awake the moment the drafts land:
  real rosters, real cuts, real trade talk, which is the entire argument the
  quiet cap rests on. It is anchored to the NL draft rather than the AL Live
  Draft Saturday (LD − 9) on purpose, so the loud cadence still gets AL draft
  morning; `-12` is the offset that would cover the whole weekend.
- **The window is LEAGUE-AGNOSTIC and the anchor is the AFL's calendar.**
  TheLeague's own roster crunch is one to two weeks earlier — Declare Contracts /
  Cut to 22 and Offseason FA Closes are both `august-cutdown` (2026-08-23)
  — so it stays loud through its own deadlines and goes quiet on the AFL's
  draft weekend. Known gap, deliberately not papered over: `leagueAwakeWindow`
  takes no slug, and a per-league window is the fix if it ever bites. Anchored at
  kickoff (Labor Day + 3) it left the LOUDEST cadence — 3/day plus the
  busy-morning double — running through the busiest roster week of the year,
  and on 2026-09-08 the mill shipped two beats about one trade offer a second
  apart, two days before kickoff. The helper is `isLeagueAwake`, deliberately
  NOT named `isLeagueSeasonOpen`: a reader who takes it to mean "games are
  being played" is wrong for eleven days a year, and those are the eleven that
  matter here.
- **Both ends of that window measure from KICKOFF.** `endIso` derived from
  `startIso` instead would drag championship Monday back every time the start
  moves, retiring the quiet cap mid-playoffs. Pinned by test.
- **It still ends at championship Monday**, kickoff + 16 weeks + 4 days, which
  lands in EARLY JANUARY. It checks the current AND previous calendar year for
  exactly that reason. Do not re-derive the season year from
  `getCurrentSeasonYear()` here — it runs on the Labor Day clock and resolves
  to LAST season from February through Labor Day, so a quiet date would test
  against a window that closed months ago and read as awake. Same trap as the
  Pecking Order's, one door down.

`tests/schefter-rumor-cadence.test.ts` pins all of it, including the per-league
deadline split and the gate ordering.

### One tip id, one row — the queue counts rows and the split counts stories

`scanTradeOffers` enqueues a row every time an offer passes its dice roll, and
a row that does not post is requeued for up to `TIP_EXPIRY_MS` (7 days). So one
offer that rolled on two different days sat in the queue TWICE under the same
`to_<offerId>` id, and nothing downstream noticed, because nothing downstream
counted ids.

The busy-morning split is where that became visible: it reads a trade bucket of
two rows as a backlog of two OFFERS and hands `slice(0,1)` and `slice(1,2)` to
two independent LLM passes. Owner report, 2026-09-08 — two GroupMe posts about
offer `to_1080`, one second apart, one CTA pointing at the Trade Builder and the
other at the tip page, so they read as two separate scoops. Duplicate ids had
been landing inside ordinary batches for days first: one post's `tipIds` were
`to_1076, to_1078, to_1081, to_1003, to_1081`, another's carried `to_1081`
three times.

- **`dedupeTipsById` runs on the queue READ**, before anything counts rows —
  `scripts/lib/schefter-tip-queue.mjs`, beside `isUsableTip`. Deduping on
  requeue alone would miss it: fresh offer tips are pushed at the START of the
  run, so the read is the only point that sees every row.
- **It keeps the NEWEST row's PAYLOAD under the EARLIEST row's `submittedAt`** —
  two questions, not one. The payload must be newest because
  `redactTradeOffer` stamps `to_<offerId>` on every tip it mints for an offer,
  **the closure callback included**: keeping the earliest row wholesale let a
  stale "still shopping" row swallow the "this one got done" tip behind it, and
  `OFFER_CLOSED_KEY` is written at ENQUEUE, before the tip ships, so a dropped
  closure is never retried. It also discarded the newer row's `framingHint`,
  `offerAgeMs` and `exposure`, so an ask-changed beat never shipped and the
  post understated the offer's age. The timestamp must be earliest because
  `submittedAt` is the anchor the framing, the age-boost and `TIP_EXPIRY_MS`
  all read; carrying the newest forward lets a re-rolled offer refresh its own
  clock forever — the "dead proposals never leave" failure of the 2026-09-07
  insight, wearing a plausible timestamp.
- **Election is by story CLASS first, timestamp second — a closure outranks a
  live row whatever the clock says.** On timestamp alone, a live row enqueued
  AFTER a closure destroyed it: accepted-closure detection reads the
  transactions feed and that read is warn-only, so when it fails `wasAccepted`
  is false, the offer takes the live path again, and the fresh row wins on
  recency. `OFFER_CLOSED_KEY` was written at enqueue, so the terminal tip never
  comes back.
- **Within a class the newest row wins, compared against the HELD ROW.** Comparing against the merged value —
  which is the oldest — meant that once two rows had folded together, any third
  row beat the accumulated payload on a timestamp it never had:
  `[closure@9000, live@1000, changed@5000]` elected `changed` and dropped the
  closure. Two rows behaved correctly and three did not, which is why the
  two-row tests passed.
- **A CLOSURE keeps its own clock and a clean strike ledger.** The
  oldest-timestamp rule is there to stop a re-rolled duplicate of the SAME
  story refreshing its clock; a closure is a different terminal story that
  merely shares the id. Dedupe runs at the queue read and the expiry/strike
  filter immediately after it, so a closure handed a 6d23h-old row's
  `submittedAt` is dropped as `expired` within the hour — and `OFFER_CLOSED_KEY`
  was written at enqueue, so it never returns.
- **That exemption is CROSS-STORY, not blanket — two closures still fold.** A
  second closure row under one id is reachable: the `sadd(OFFER_CLOSED_KEY)`
  that guards re-detection is warn-only and the tip is pushed regardless, so a
  failed write or a lapsed 30-day TTL re-enqueues one on the next scan.
  Exempting those from the fold as well let each duplicate relaunder both the
  clock and the ledger, so a closure the quality gate kept suppressing would
  never age out at all — strictly worse than the 7 days it had before the
  dedupe existed. Budget is inherited only from rows telling the SAME story.
- **It merges into a COPY, never onto the input row.** Folding the fields onto
  the kept row leaves two rows sharing one `submittedAt`, and the newest-wins
  compare then breaks that tie by arrival order — so a second pass over the
  same array answers differently. The scanner dedupes once per run; a function
  whose result depends on whether it has already been called is a trap
  regardless.
- **Strike state folds FORWARD from every duplicate**, never inherited from the
  kept row alone — otherwise a newly enqueued copy launders a tip out of
  hold-and-strike by resetting its counter to zero.
- **The busy-morning split counts DISTINCT ids and picks a secondary beat with
  a DIFFERENT id**, not the next row along. That is belt-and-braces over the
  dedupe on purpose: it is the one place in the scanner where "two tips" means
  "two stories", and the cost of being wrong there is not a bad log line, it is
  the same trade reported twice in the chat.
- **The per-offer repost cooldown cannot cover this.** `trade_offers:last_post`
  is stamped on DELIVERY, and duplicate rows deliver inside the SAME cycle. Any
  future "don't repeat yourself" rule has to hold WITHIN a cycle as well as
  across days.

- **A beat's CTA comes from that BEAT'S OWN TIPS, never from a parallel bucket
  array.** `pickPrimaryBucket` hard-codes `secondaryBucket` to `null` for a
  trade primary, so `[primaryBucket, secondaryBucket][1]` handed beat 2
  `undefined`: no trade-flavored tips, so it shipped the generic "Got a tip?"
  link while beat 1 shipped the Trade Builder one. That is why the 2026-09-08
  pair read as two separate scoops rather than one story told twice.
  `resolveCta` only reads `.tips`, so it takes the beat's batch. The parallel
  array survives for the recurrence fingerprint alone, which reads the bucket's
  key and kind.
- **The Friday MAILBAG is the exception — it stays on the tip-page CTA.** It
  never assigns `primaryBucket`, so it used to reach the generic link by
  accident of `null`; its batch is the whole gossip pool, and
  `classifyTipKind` puts everything that is not `source: 'trade_offer'` in
  there, `trade_bait` and `topic: 'trade'` web tips included. Handing that to
  `resolveCta` points a multi-topic roundup at one franchise's trade builder
  and drops the whisper-back link, which is the one CTA a mailbag most needs.
  This governs the `resolveCta` path only: `buildDirectedCta` short-circuits
  ahead of it, so a mailbag led by an explicit-pick tip still gets a directed
  dare — which is still the TIP PAGE (`?target=<fid>`), so the whisper-back
  affordance survives. Pre-existing, and left alone.

`tests/schefter-tip-queue-admission.test.ts` pins the dedupe behavior;
`tests/schefter-busy-morning.test.ts` pins the distinct-id split and both
beats' CTA.

### An expired proposal is a SEED, not a post

`scripts/lib/speculation-seeds.mjs` routes an expiry into the daily speculation
lane instead of the rumor feed. A proposal that ran out the clock is the
strongest private evidence the site has about who will move whom; announcing
that a specific real deal died spends that once, while seeding it lets the
speculation matcher build its own pairings off it for 30 days.

- **Only the PROPOSER's half is signal.** Their offered players are an
  availability fact about their own roster — the same KIND of fact as a public
  trade-block listing, arrived at privately — and the positions they asked for
  are their own stated need. The RECIPIENT said nothing: someone else asked
  about their player. Marking that player available would publish a willingness
  its owner never expressed, which is the redaction bug arriving through a
  different lane. `buildSeedFromProposal` reads the sides off the resolved
  proposer (never off `franchise` alone — MFL's owner-view rows omit it), and
  the asked-about player's ID never leaves the function; only his POSITION does.
- **The pair that actually talked is excluded from being paired.** Otherwise a
  "hypothetical" could reproduce the real proposal and publish it named, which
  is worse than the closure post this replaced. `seedSignals().excludedPairs`
  feeds a check inside `findTwoTeamCandidates`'s buyer loop.
- **Seeds are Redis-only, and must stay that way.** Everything else this lane
  writes (`speculation-history.json`) is committed; a seed holds an unpublished
  proposal, so committing one would permanently publish exactly what the
  trade-offer subsystem exists to meter out.
- **A seeded player becomes an eligible marquee**, not merely a re-ranked one —
  `buildHaves` takes `seededIds` as a third qualifier beside the block and
  positional surplus, because a seed that only reordered already-eligible
  players would do almost nothing. The pool stays mixed for that reason too: if
  seeded players were the ONLY unlisted ones ever speculated about, an
  appearance would itself signal that a real offer had been made.
- **`accepted` still posts, `expired` never does.** A completed trade is public
  the moment it processes, so the callback reveals nothing; an expiry is
  private, so it only ever moves the matcher's inputs.

### Closing a proposal — only the two endings MFL states

Movement beats (`ask_changed`, `re_offer`, `closure`) run off two new Redis
keys: `trade_offers:shape` (a sorted, order-independent fingerprint of the ask,
so the next scan can tell "changed" from "still sitting there") and
`trade_offers:closed` (idempotency — a proposal reads as expired on every scan
for the rest of its 30-day TTL).

- **There is no `withdrawn` closure, and adding one would be a fabrication.**
  A proposal leaving the scan is NOT evidence it was pulled: with `commish
  sourced 0` the lane is fed by owner self-reports, and the `owner_reports`
  hash has no per-row TTL, so a resolved proposal lingers in it while a live one
  drops out the moment its owner stops loading the trades page. The two endings
  we publish are the two MFL states outright — `accepted` (a TRADE in the
  committed transactions feed with the same signature) and `expired` (the row's
  own `expires` has passed). `CLOSURE_REASONS` is the allowlist and
  `buildClosureBeat` returns null for anything else.
- **`tradeSignatureOf` must keep hashing a proposal and the TRADE it became
  alike.** MFL calls a different side "franchise1" depending on the export, so
  the signature is the sorted franchise pair plus every asset from both sides
  sorted together — the same shape
  `schefter-scan.mjs#buildTradeSignature` builds for its supersede rule.
  `tests/schefter-offer-beats.test.ts` runs the real 2026 TRADE row and the
  owner-view proposal it would have come from through it and fails if they
  diverge.
- **A closure HOLDS the exposure signal instead of advancing it.** Ending a
  story is not a licence to reveal one more name on the way out, so a proposal
  closed after a single team-only post closes team-only.
- **A proposal with `priorExposure < 1` closes silently.** Never having passed a
  dice roll means the league was never told it existed; a closure post would be
  the lane's first word on it, which is exactly what the roll exists to prevent.
  It is marked closed and dropped.
- **The expiry check also fixes a quieter bug:** before it, a proposal MFL
  dropped weeks ago kept drawing dice rolls and shipping fresh rumors off a
  stale owner report. That is where this lane's 26-to-56-day-old "live"
  proposals came from.
- **A changed ask jumps the rotation** rather than waiting for an even signal —
  by the time its slot came up the ask may have changed again — and its shape
  row is written on every scan, whether or not the dice landed, because the
  change is a fact about the proposal rather than about whether we reported it.

### MFL Live feeds `owner_reports` passively (Nov 2026)

The owner-report intake used to fill only when an owner opened a trades
surface. Brandon (2026-11-16) wanted it fully passive: any signed-in MFL Live
load or poll (web `/live` and the app's `/api/live-board`) now reads that
owner's pending offers in the background, through
`src/utils/live/passive-trade-capture.ts`. Rules it keeps:

- **The owner's own session only** — the MFL cookie inside the signed JWT they
  made by signing in to Live. Never MFL's pages, never their browser cookies,
  never a commissioner or env credential. No new sign-in prompt.
- **One read per account per 15 minutes**, claimed with Redis `SET NX EX`
  BEFORE the MFL call, so a tab plus the phone cost one read and a failed read
  is not retried every poll. The key is a hash of the cookie, never the cookie.
- **Time-boxed beside the board** (`capturePendingOffersQuietly`, 4 s, never
  throws) and awaited before the response, so the function is not frozen
  mid-read; a slow MFL can't delay a scoreboard past its own assembly.
- **Only leagues with the "Trade rumors" setting on** — registry
  `features.tradeRumors` (catalog key `tradeRumors`, requires `schefterTips`).
  That ONE flag gates the intake (`ownerReportsKeyFor`) AND the scanner's offer
  lane (surfaced as `features.tradeOfferRumors` by `schefter-leagues.mjs`; the
  old `schefter.lanes.tradeOfferRumors` toggle was removed so the two can't
  disagree). TheLeague and the AFL are on (Brandon, 2026-11-16). A league
  switched on also needs its team names in its registry `configPath` (read
  through the league-data store, never imported), or MFL's prose-only
  proposer would reach the scanner as `'0000'`; intake refuses such a league
  and `tests/owner-trade-reports.test.ts` fails on that pairing.
- **Player escalation is per player POOL.** The AFL rosters one player in
  both conferences, so `player_offer_history` is keyed by the offering team's
  conference there (`playerOfferHistoryKey`); single-pool leagues keep the
  legacy key.

This makes live proposals stay in `owner_reports` far more often, which is
why "dropped out of the scan" still must never be read as withdrawn (see "Closing a proposal" above).

### Past the deadline, a pending offer is history — and a traded player kills the offer

TheLeague, Sat 2026-11-14, 8:06 AM PT, eleven hours after MFL closed trading:
"Four trade offers are circling, and The Dream are at the center of the
McCaffrey chatter… More to come," with an "Open in Trade Builder" link.
Two bugs in one post, both now guarded in
`scripts/lib/schefter-trading-window.mjs`:

- **The rumor mill knows when trading is closed.** `tradingWindowState` reads
  MFL's calendar `TRADE` event (live, else the committed feed): it starts at the
  instant trading closes and, where MFL fills `end_time`, ends when trading
  reopens. MFL is the source of truth (Brandon, 2026-11-13); the Constitution
  formula only stands in when the calendar has no deadline. With no usable end
  (the AFL's is `'18'`), trading stays closed until the league year rolls.
  While closed: the trade-offer lane does not run, queued `trade_offer` /
  `trade_bait` tips are dropped, no post links the Trade Builder, and every
  rumor prompt carries `tradingClosedPromptBlock` — trades only in the past
  tense, never "more to come". Web/GroupMe chatter tagged `topic: 'trade'` still
  posts ("the Geeks got fleeced") under that rule. A failed calendar read reads
  as OPEN, so a bad fetch cannot mute the lane mid-season.
- **A proposal is dead once a player in it changes hands.** MFL cannot execute
  it, but owner self-reports keep it in view forever. `deadOfferReason` drops
  it before anything counts it when a player in it is rostered OUTSIDE the
  deal's two franchises, or moved in a completed trade AFTER the proposal was
  made (that second test catches the partner having acquired him in a
  different deal, which the roster check alone reads as a valid "corrected"
  orientation). Pinned by `tests/schefter-trading-window.test.ts`.
- **One deadline wrap-up per deadline** (`scripts/lib/schefter-deadline-wrap.mjs`,
  `maybePostDeadlineWrap` in the rumor scan). In the first three days after the
  cutoff, outside quiet hours, the scan files ONE post, keyed in Redis on the
  cutoff instant and outside the mill's caps: how many deals got done in the
  run-up, how many offers were still open when the clock hit zero (made before
  the cutoff, not expired, not executed, counted once), and, per Brandon
  (2026-11-14), a deal whose player was since traded elsewhere is a MISSED
  OPPORTUNITY while an untouched one may still materialize in the offseason —
  the offseason line only where rosters carry over (`contracts` or `keepers`).
  It names players, never teams; model text that carries a franchise name is
  replaced by the deterministic template. Feed only, like every trade lane.

### Former-name callbacks — the bit is the pairing, and it expires

Schefter nodding to a name a franchise just retired ("Dead Cap Walking, the
former Heavy Chevy…") is a wanted bit, not a bug — but only under three
constraints, all enforced in `scripts/lib/schefter-former-name.mjs` +
HARD RULE 30 (commissioner, 2026-08-15):

- **The current name always rides along.** A bare old name is the failure
  mode — a reader who joined this season doesn't know who that is, and the
  joke needs both halves. The redactor normalizes any old name in the tip
  text to the canonical one, so `formerName` on the scope is the ONLY channel
  the old name reaches the prompt through. No payload, no callback.
- **Last season's name, and only last season's.** `pickFormerName` requires
  an explicit `lastSeason` and matches `yearEnd === lastSeason` — never "the
  most recent rename", which is a different question with the same answer
  most of the time and a wrong answer the rest. A franchise that rebranded in
  2017 has no callback available at all, even though that name is genuinely
  its most recent former one. The bit is a nod to something the league just
  lived through; two seasons back it's trivia.
- **It decays and then stops.** Eligible only for the season AFTER the
  rename: occasional in the offseason, ~2× as often in preseason (Aug 1 →
  Labor Day) and regular-season weeks 1–3, then **nothing** from week 4 on,
  permanently. `resolveCallbackPhase` owns the window; the dice roll per post
  so the bit stays a callback rather than a tic.
- **Naming-allowed scopes only.** The payload attaches to
  `franchise-multi-source`, `franchise-explicit-pick`, and `trade-bait` — the
  same three the IRON RULES let Schefter name. An old name identifies a team
  as well as the current one, so a callback on a fuzzed scope would be the
  redaction bug wearing a costume.

Applies to EVERY rename, not just the AFL's last-place punishments —
`punitive` is a voice flag (lean into the sentence lore) not a gate.
**Name collisions need an OWNERSHIP map, not a set of taken names.** A
franchise keeps its own retired name in `aliases` so people can still search
by it (the documented convention), so a flat "these names are in use" set
can't tell "another team has this" from "this team kept its own nickname" —
and it silently zeroed out AFL 0014's callback, the league's current punitive
rename, while two quieter renames worked fine.
Two `history[]` rows look like renames and aren't: **re-skins** that repeat
the current name under a new icon (nearly every TheLeague franchise has one —
"the Pigskins, formerly the Pigskins") and **names that moved between
franchises** ("Midwestside Connection" is 0010's old name and 0011's current
one, so the callback would point at a live team that isn't the subject).
`pickFormerName` excludes both.


## Tweet-shaped posts — one-liners, IR moves and roster lists (Nov 2026)

Brandon sent Adam Schefter screenshots asking for variety: not every move
should be a model-written paragraph. `scripts/lib/schefter-wire-formats.mjs`
writes three shapes IN CODE, from the move alone
(`tests/schefter-wire-formats.test.ts`):

- **One-liner** — "Pacific Pigskins released QB Austin Reed." About one
  ROUTINE move in three (`shouldUseOneLiner`, hashed on timestamp + franchise,
  never `Math.random`, so a re-scan agrees). Stamped `format: 'one-liner'` and
  `storyVersion`, so the Transactions page leads its row with it and the
  backfill does not rewrite it.
- **IR post** — MFL's `IR` row (`deactivated` = placed, `activated` = back),
  no longer in the scanner's `SKIP_TYPES`. The injury is printed only from
  MFL's own `export?TYPE=injuries`, keyed by MFL player id — never a name
  match against ESPN (`docs/claude/rules/live-scoring.md`: a bad join names
  the wrong person). "Undisclosed"/"Personal" print nothing. A second
  placement by the same team on the same league day leads with "Another
  player added to IR:". IR posts do NOT join the push digest: owners who
  subscribed to transactions were never pushed IR moves.
- **Roster list** — "Notable X roster moves today:" with a 🏈 header per kind.
  A team's routine moves for one LEAGUE-CLOCK day fold into it once they name
  3+ players across 2+ MFL rows; a later scan the same day EXTENDS the list
  (same id `sf_roster_<fid>_<yyyymmdd>`, old copy removed, so reactions stay).
  Each folded pickup/cut keeps its one-liner in `moves[]`, and
  `expandRosterLists` (src/utils/transaction-stories.ts) spreads them back into
  per-row stories — a list post must never lead one Transactions row itself.

**Only `tier: 'minor'`, non-`bigDrop` moves are routine.** A standard or
breaking post (every BBID claim, a $1M+ auction, a big drop) keeps its own
post and its model story, because that post IS what the AFL's chat lane and
the big-drop lane send. Folding one into a list would silently stop an alert.

Bodies are plain text like every other story (the feed renders `set:html`, the
Transactions page renders text, so an entity escape would show on one of
them). A roster list's line breaks render through `format === 'roster-list'`
→ `sf-post__body--lines` / `sfc-post__body--lines` (`white-space: pre-line`).

The Transactions page shows the story WITHOUT a bold headline (Brandon picked
tweet style, Nov 2026). The headline is still written: the widget, front page
and push digest read it.

## A first-come-first-served pickup is never free in a salary league

MFL writes **no price** on a `FREE_AGENT` row, but in TheLeague that player
still signs at the league minimum. Priced from the row alone, the Week 3 2026
waiver column called two FCFS adds *"free assets for zero dollars"* (#1311).
Two layers now hold the line:

- **The fact sheet** prices an FCFS add at `LEAGUES[league].minimumSalary` and
  keeps it out of "highest single bid" (it is a salary, not a bid) —
  `tests/article-transaction-parse-guard.test.ts`.
- **Every article type's system prompt** states the floor, from the registry,
  in `buildCachedSystem`'s UNCACHED league block (`minimumSalaryRule`), so a
  cut-watch, recap or ranking whose fact sheet shows an FCFS add cannot call it
  free either — `tests/article-type-league-option.test.ts`. A league with no
  salaries (AFL, Best Ball) gets no floor line and must stay unpriced.

The figure itself lives ONLY in the registry (`minimumSalary`), read through
`leagueMinimumSalary(slug)` in app code; `tests/minimum-salary-literal-guard.test.ts`
fails on a bare `425000` / `425_000` anywhere else in `src/` or `scripts/`
(comments quoting MFL's own strings are exempt).

## A fact sheet parses MFL's transaction string with `parseRosterMove` — never a split

MFL encodes a roster move as a **positional** pipe-delimited string whose add
side carries a **trailing comma**:

```
FREE_AGENT / WAIVER:  "addId,|dropId,"      either side may be empty
BBID_WAIVER:          "addId,|bid|dropId,"  middle segment is a PRICE, not a player
```

`scripts/lib/roster-move-parse.mjs#parseRosterMove` is the one parser that
reads it correctly. `waiver-pickups.mjs` rolled its own
`.split('|').filter(Boolean)` and published a column that was wrong twice over:

- **The trailing comma is part of `parts[0]`.** The lookup key was `"16171,"`,
  which no player map holds, so every claim fell through to its
  `` `Player ${playerId}` `` placeholder and the article read *"dropping
  three-quarters of a million on Player 16171"* for what was Kendre Miller.
  Nothing threw — the placeholder IS the fallback. The same bad key also missed
  `playerMeta`, so `pickHeroPlayer` returned null and the article lost its
  composite hero with no error either.
- **`.filter(Boolean)` erases the empty segment that marks a pure drop.**
  `"|15749,"` collapsed to `["15749,"]` and was indexed as an add, so the column
  credited Bring The Pain with *"snagging Player 15749 at no cost"* in a week
  they had **dropped** Isiah Pacheco. This is the identical bug
  `roster-move-parse.mjs`'s own header records shipping once already in the
  scanner — which is the point: the rule is only safe where the shared parser
  is actually called.

So: an add side that parses EMPTY is a drop — `continue`, never a claim. Count
CLAIMS rather than transaction rows, or a week of nothing but drops reports
pickups it does not have. And a bid buys the one player on the add side; a
free-agent add is never the previous row's price — and in a salary league it is
not $0 either (next section).

A placeholder is not a safe degradation here. It is prose the pipeline will
publish, so the fact sheet asserts it never contains `Player <digits>` or a
`??` position.

Guard: `tests/article-transaction-parse-guard.test.ts` — the behavioral half
over `buildFactSheet`, plus a scan that no file in `scripts/article-types/` or
`scripts/article-utils/` re-grows its own `split('|')`.

While in that fact sheet: `sortedTeams` is ordered by **spend**, so
`sortedTeams[0]` is the biggest spender. Reading its `claims.length` for
"Most claims" told the model a one-bid team was the week's busiest while
another had twice the moves. Max by count.

A row the parser could not read is **unparsed** — not a drop, and not a free
pickup. Both of those readings are silent, and which one a mangled row got
depended on nothing but the order of two checks: the bid check sat below the
"nothing added" skip, so a BBID string bad enough to lose its add id was filed
as a plain drop and vanished, while the same string with a readable add warned
loudly three lines later. Warn on both, and warn on neither ordinary drop — a
warning that fires on normal rows is one the operator learns to skip.

The fact sheet is read as **prose**, so its own grammar is part of its
correctness: "1 claims" is a sentence the column can echo verbatim.

### A parity test is only as strong as its corpus

**Three** parsers read this same MFL field — `parseRosterMove` for the scanner,
`parseTransactionString` (`src/utils/contract-eligibility.ts`) for the
contract-declaration window, and `parseAcquisitionAdds`
(`src/utils/august-cut-selection-core.mjs`) for the August cutdown ordering —
and `tests/contract-eligibility.test.ts` runs all three over
`tests/fixtures/mfl-transaction-strings.json` to hold them equal.

The third one is the cautionary tale. It was never in the corpus, and it was
the **strictest** of the three, which made it the wrongest: it enumerated
shapes, and every shape it had not enumerated returned no adds rather than
failing. It missed `"0502,|425000|"` — a winning claim with nothing cut, in the
**current** format, 281 rows — and its docstring advertised support for
`"addId,|bbid|,"`, the hand-written string MFL has never emitted, which is the
exact fabrication that hid this same bug in `contract-eligibility.ts` a week
earlier. An acquisition that parses to no adds does not error; it silently
never happened, and `scripts/apply-august-cuts.mjs` cuts real players off that
ordering. **Enumerate segments, never shapes** — and if you write a fourth
parser of this field, add it to the corpus test in the same commit.
That test was green for months while the two genuinely disagreed, because the
fixture had been recorded from **one league's one season**: 10 shapes out of
the 60 MFL has actually sent. All three disagreements lived in shapes it did
not contain, so it could not have failed on any of them. A corpus that cannot
contain the counterexample is decoration, not a guard.

Re-record with `node scripts/record-transaction-shapes.mjs` — offline, reading
the committed feeds for every league and every season. **Widen it; never trim
it to make a test pass.** Every entry is a row that really happened.

The census also settles two things the string alone cannot:

- **`type` decides the two-segment shape.** `"8925|625000"` is an auction
  **price** (1410 rows) where `"11957,|9122,"` is a cut list, and both are bare
  digits. Without the type, an auction's price is reported as a dropped player
  id — a number no lookup resolves, which is precisely how `Player <digits>`
  reaches published prose. Pass the type wherever it is known.
- **`0000` in a pre-2017 drop segment is a SENTINEL, not a player.** It is
  where MFL used to write "nothing was cut", 276 rows carry it, and no season
  of either league has a player with that id. Returned as a dropped id it
  reaches `describePlayer` and publishes *"Player 0000"*.

Both parsers keep these rules and the parity test is what holds them in step —
so an edit to either one is an edit to both. The shared parser
(`scripts/lib/roster-move-parse.mjs`) belonged to no path-guard domain until
this follow-up, which meant the file at the centre of the incident ran no guard
on edit at all; it is in `contracts-eligibility` now.


## Articles must link — and must plug the site

Schefter has two jobs: report the league, and get owners USING the site. Until
Aug 2026 he did neither half of the second one — a `grep '<a '` over the whole
published feed (396 posts, every article type, both leagues) returned **zero**.
The article that made it visible was the 2026 schedule release: eight
paragraphs about a schedule, and not one link to the schedule release page the
column existed to announce.

`scripts/article-utils/article-links.mjs` is the whole mechanism. Three layers,
because the model is one of them and the model is not reliable:

1. **Declare.** Every article type exports
   `relatedLinks(enrichment, { league })`. The pipeline calls it
   **unconditionally**, which is the load-bearing part:
   `tests/article-type-interface.test.ts` derives its required-export list by
   reading `schefter-weekly-articles.mjs`, so a new article type that omits
   `relatedLinks` fails the suite. Wrapping that call in a
   `typeof mod.relatedLinks === 'function'` guard silently re-opens the hole —
   `tests/article-links.test.ts` asserts the call stays unguarded for exactly
   that reason.
2. **Ask.** `withLinkDirective` appends copy-this-verbatim anchors to the fact
   sheet. Never "link to the standings": a model asked to build a URL builds a
   *plausible* one, and `/theleague/schedule` 404s as hard as gibberish.
3. **Enforce.** `applyArticleLinks` runs on the built post before the feed
   write. It repairs alias spellings (`/schedule-release` → the prefixed form,
   absolute URLs → paths), **unwraps** any href not on the declared list, and
   injects the primary link if it is still missing. Publishing a linkless
   article is not a reachable state.

Load-bearing details:

- **Three tiers, three different instructions.** `primaryLink` is the article's
  subject and gets injected if dropped. Plain `articleLink` is subject-adjacent
  and merely encouraged. `featureLink` is a **site-feature plug** and is
  offered, never injected — a plug the model had to wedge in reads as an ad,
  and readers stop clicking a columnist who sounds like an ad. Aim for one plug
  per column; do not enforce one.
- **hrefs are root-relative and league-prefixed** (`/theleague/standings`).
  Article `content` is raw HTML through `set:html`, so it never gets the
  `resolveLeaguePath()` treatment a component's `<a>` gets — the string in the
  JSON *is* the href. Prefixed root-relative is the one form that resolves
  everywhere: directly on the shared host and on localhost/preview, via the
  `vercel.json` 301 on each apex domain. `leagueUrl` absolutes are for text
  that LEAVES the site (the GroupMe promo) — an absolute in the body bounces a
  preview-deploy reader to production.
- **`DESTINATIONS.leagues` is checked BOTH ways.** A listed league that lacks
  the page is a dead link; an **unlisted league that has the page** is a
  feature Schefter is silently not allowed to mention there — the failure mode
  that hides, because nothing breaks. The test enumerates `src/pages/<slug>/`
  and fails on either. It already caught one: `/activity` exists in both
  leagues but is owner-visit tracking in TheLeague and the transaction log in
  the AFL, which is why that entry carries a per-league `labels` override
  rather than one label promising the wrong page.
- **`articleLink` returns null for a page the league lacks; `primaryLink`
  throws.** The AFL has no salary cap, so cap-flavoured plugs drop out through
  `linkList` instead of forcing every `relatedLinks` into per-league branches.
  A missing PRIMARY is different — that league has no business running the
  article type at all, so it fails loudly.
- **Grade-card types are covered too.** `draft-grades` / `team-grades` put
  prose in `intro[]` plus `grades[].body`, not `content[]`. Sanitising only
  `content` would leave the grade cards as the one place a hallucinated href
  still ships.
- **Link styling lives in `src/styles/schefter-feed.css`, not a page `<style>`
  block.** `set:html` content carries no Astro scoped-style attribute, so a
  scoped rule cannot reach these anchors — and both leagues' news pages import
  the shared sheet, so one definition serves both.

`tests/article-links.test.ts` also checks the **shipped feeds**: every
`type: 'article'` post must contain an anchor and every href in one must
resolve to a real route. That is what catches a hand-edited feed, which no
amount of pipeline enforcement would.

## The tip queue — a producer and its consumer must agree on shape

Three independent failures in Sep 2026 all had the same signature: the tip
line looked alive from every angle we normally check, and delivered nothing.
Read this before touching the queue, the scan workflow, or the tip page.

- **`text` is required only of sources that CARRY text.**
  `scripts/lib/schefter-tip-queue.mjs#isUsableTip` is the single admission
  rule; `TEXTLESS_TIP_SOURCES` is its allowlist and `trade_offer` is in it.
  A trade-offer tip is built by `redactTradeOffer` with `text: ''` on purpose
  — the signal is `volumeHint` / `positionTokens` / `pickTokens` /
  `playerNames`, and prose comes later. The scanner used to demand truthy
  `obj.text` from every queue item, so from the lane's launch (2026-04-30) to
  2026-09-03 it enqueued a trade-offer tip, re-read its own queue ~200ms
  later, parsed zero usable tips, and then hit the "no fresh tips" branch and
  **deleted the queue**. Forty consecutive workflow runs logged
  `Enqueued 1 trade-offer tip(s)` immediately above `Queue depth: 0`.
  Two things that let it hide for four months, both worth generalizing:
  - **The enqueue logged success.** A producer reporting "wrote 1" is not
    evidence the consumer can read it. Nothing logged the drop until this fix
    added the `unparseable` warn — a silent `else` branch on a filter is a
    data-loss path with no alarm on it.
  - **The downstream was fully built and tested.** `resolveTipScope` has a
    complete `trade_offer` branch, and `schefter-trade-cta`,
    `schefter-trade-corroboration` and friends all cover it. Every test used a
    hand-built fixture that carried the fields the consumer wanted. None
    round-tripped the REAL producer's output through the REAL admission check
    — which is exactly what `tests/schefter-tip-queue-admission.test.ts` now
    does, and the one thing that would have caught it on day one.
- **A `hidden` attribute loses to any author `display`.** `.tip-confirm` set
  `display: flex` and shipped with `hidden`, so every owner opening the tip
  page saw "Schefter's got it." over a dead "Undo 60s" button before typing a
  word — a tip line that looks like it already ate something you never sent.
  Restate `[hidden] { display: none }` on any element you give a `display` to.
- **Scoped CSS cannot reach markup the page builds at runtime.** Astro
  compiles `.foo` to `.foo[data-astro-cid-…]`, an attribute only the
  server-rendered template carries. Anything written in by `innerHTML` — the
  whole tipster record rail — needs `:global(...)`, wrapping the FULL
  selector (`:global(html.dark .foo)`, not `:global(html.dark) .foo`).
- **Do not re-state `--color-gray-*` under `html.dark`.** The ramp inverts
  itself: `gray-700` is `#374151` in light and `silver` in dark, `gray-50` is
  `#f9fafb` / `#181818`. "Fixing" dark mode by overriding to `gray-300`
  resolves to `#3a3a3a` there and ships near-black text on a near-black card.
  Only literal hexes need a dark variant.

### The GroupMe mention ingest is TheLeague's, and needs its own credentials

`ingestGroupMeMentions` hardcodes TheLeague's keys (queue, watermark, style
book) because TheLeague owns the only group chat we read. Two consequences:

- It **must** be gated on `SCHEFTER_LEAGUE.features?.groupmeListen` at the
  call site. Before Sep 2026 it was called unconditionally for both leagues
  and only the missing credentials stopped the AFL invocation from reading
  TheLeague's group and pushing into TheLeague's queue a second time per
  cycle. A missing env var is not an access-control mechanism.
- `GROUPME_SERVICE_TOKEN` + `GROUPME_GROUP_ID` must be in the scan workflow's
  env for TheLeague's step. Both secrets existed in the repo for months while
  the workflow passed neither, so every run logged `GROUPME_SERVICE_TOKEN or
  GROUPME_GROUP_ID not set — skipping mention ingest` and every mention tipped
  in the group chat was discarded. The job exited 0 throughout.

### Every terminal tip outcome leaves a receipt

`recordTipReceipt` writes `schefter:<league>:tipster:last_receipt:<hash>`
(14d TTL, web tips only, one per tipster) at all three points a tip can end:
consumed into a post (`published`), struck out by the quality gate
(`spiked` — 3 strikes or past `MAX_HELD_MS`), or aged out unposted
(`expired`). `/api/schefter/tipster-stats` returns it as `me.lastReceipt` and
only ever for the caller's own hash.

This exists because "a post appeared, or it didn't" was the tipster's entire
feedback channel, and the back half of the pipeline — suppression, holding,
expiry — all rendered identically as silence. An owner's tip on 2026-09-02
was generated, scored 2/10, held, and struck out over ~30h with no signal
reaching them; from their seat the tip line was simply broken, and they were
not wrong to say so. If you add a new way for a tip to die, give it a receipt.

## Schefter tipster context (Phase 8 — bot intelligence)

The rumor-mill scanner weights bucket priority and surfaces voice cues
based on per-tipster signals. The whole flow lives in three files:

- **`scripts/lib/schefter-tipster-context.mjs`** — `buildTipsterContext`
  reads two Redis keys per queued web tipster and returns a
  `Map<hashedOwnerId, { isFirstTime, isProlific, tipsInQueue, beat }>`:
  - `schefter:tipster:rumors_total:{hash}` (STRING, lifetime post count)
  - `schefter:tipster:topic_counts:{hash}` (HASH, topic → lifetime count)
- **`scripts/lib/schefter-bucket-logic.mjs`** — `bucketPriorityScore`
  accepts the context as an optional third arg and adds a tipster delta
  (first-time voice +5, burst regular −3, prolific −1). Without the
  context, falls back to the pre-Phase-8 size+age math — both the
  scanner and the admin preview pass the context now.
- **`scripts/schefter-rumor-scan.mjs`** — `anonymizeTips` surfaces the
  voice flags on every web-tip scope: `firstTimeTipster`,
  `prolificTipster`, `tipsterBeat: { topic }`. HARD RULES 22 / 23 / 24
  drive the phrasing. Post-commit increments live in
  `schefter-tipster-counters.mjs` (`incrementTipsterCounters` plus
  `incrementTipsterTopicCounters`).

**Privacy contract — DO NOT WEAKEN.** The codename↔topic binding stays
server-side. That's option B from the design discussion in
`#enhance-bot-intelligence-tAh6t` — public codenames (Style Book bit)
are fine, but pairing a codename with a beat (e.g. "Burner Phone keeps
feeding me trade chatter") correlates over time and starts narrowing
source identity. HARD RULE 24 enforces "never name the codename"; the
`tipsterBeat` payload deliberately carries only the topic name, never
the codename or hash. The admin route keeps a server-only
`pendingTipsWithHashes` array for the priority preview math but strips
`hashedOwnerId` from everything that crosses the response boundary.


## Schefter quiet-day post (Phase 8 — feature 7)

When the scanner's normal lane finds no qualifying bucket AND the queue
meets one of three honest-quiet conditions (`queue-empty`,
`single-prolific-tipster`, `all-stale`), Schefter ships ONE candid
"slow news day" post instead of going silent. Lives entirely inside
`scripts/schefter-rumor-scan.mjs` (no separate module — the logic is
specific to the scanner flow):

- **Cooldown:** `schefter:rumor:quiet_day_last_date` (PT-date string),
  guarded by `QUIET_DAY_COOLDOWN_DAYS` (default 3).
- **Distribution:** writes the feed entry and consumes one of
  `MAX_POSTS_PER_DAY`, but **deliberately skips the GroupMe webhook** —
  a slow-news-day post buzzing every owner's phone is the opposite of
  slow. This invariant is locked by a sentinel comment that the
  regression test (`tests/schefter-quiet-day.test.ts`) greps for; do not
  delete the comment without also adding GroupMe-skip coverage another way.
- **Voice:** `generateQuietDayBody` uses its own tiny system prompt (not
  the main HARD-RULES block) with a 4-template fallback when
  `ANTHROPIC_API_KEY` is unset, so dry-runs still produce recognizable
  output.


## Schefter recurrence ledger v2 (Phase 8 — feature 10)

`data/schefter/<navSlug>/topic-recurrence.json` (per-league since the AFL launch) bumped to v2. Each fingerprint
entry now carries `tipsterHashes` (sorted-unique, capped at 64) in
addition to the existing `weeksSeen`. The bump powers cross-week memory
recall (HARD RULE 25): when a bucket reappears with at least one voice
that wasn't on its prior roster, `getMemoryRecall` returns a
counts-only payload (`weeksSinceFirstSeen`, `totalWeeksSeen`,
`distinctVoicesAcrossTime`) that the anonymizer attaches to each tip
in the bucket.

`loadLedger` migrates v1 files in place by backfilling empty
`tipsterHashes` arrays. The migration is transparent — no manual
intervention needed when a deployed branch first hits the v2 code.
Unknown future versions (>2) are discarded and replaced with an empty
ledger (safer than trusting a schema we don't understand).

**Privacy contract:** the ledger stores raw hashes for set-membership
checks (so we can detect "fresh voice"), but `getMemoryRecall`'s return
value contains only counts. The hashes never reach the LLM prompt or
the response payload. Don't change that without re-litigating the
correlation argument from option B above.


## The trade lanes never post to chat (Oct 2026) — feed and opt-in push only

The rumor mill (which carries **trade-bait** listings and trade-offer leaks)
and the daily trade **speculation** lane are in `PUSH_ONLY_KINDS`;
`OWN_BUDGET_KINDS` is empty. Owner's call, Oct 2026: these live in the website
news feed and reach phones through the opt-in `rumor` push category, and stay
out of GroupMe. Re-opening chat for them is a set change plus
`tests/reminder-push-first.test.ts`, and needs the owner's yes.

Until then they posted to chat on their own budget, which still paces the FEED
(`scripts/lib/schefter-groupme-budget.mjs`):

- `MAX_POSTS_PER_DAY` (3) per Pacific day, **shared across both lanes**
- `MIN_SPACING_MS` (4 hours) between any two
- a one-hour marinate window before a fresh tip may post
- quiet hours (11pm–7am PT), plus an LLM quality gate

Three things that are load-bearing:

- **`transaction` stays push-only.** Every add, drop and waiver claim — scanned
  as often as every five minutes in a waiver tail now that the scan rides the
  Vercel cron bridge — is the firehose that got the chat muted. Trades are
  separable (`raw.type === 'TRADE'` → `breaking` tier) if that ever changes.
- **Speculation is budgeted ONCE, by its script, and the sender must not look
  again.** `schefter-trade-speculation.mjs` checks the shared 3/day + 4h gate
  at its step 3 (`checkGlobalBudgetGate`) and increments `posts_today` +
  stamps `last_post_ts` at step 9 — both BEFORE it calls
  `postSpeculationToGroupMe` at step 10. A second budget check inside the
  sender therefore reads a millisecond-old timestamp and refuses on 4-hour
  spacing every single time. That is not hypothetical: it was written that way
  in this very PR, and it made the lane post nothing at all while every log
  line and test read as correctly gated. **A gate and the consume it guards
  must stay on the same side of the send.** The sender's only check is
  `isPlannedToday`, the day-plan question, which is a different question.
  `tests/reminder-push-first.test.ts` pins the split.

Speculation also had **no push route at all** until Sep 2026: held out of the
chat by the day cap and never sent to a phone either, so a daily job published
into the feed and reached nobody. It now rides the existing `rumor` category
rather than adding a toggle of its own.

**Every step that runs a scanner needs `CRON_SECRET`**, including BOTH league
steps of `schefter-rumor-scan.yml`. The 2026-09-06 08:49 PT run is the worked
example of what its absence costs, and why the two failures are worse together
than apart:

```
[quality-gate] 8/10 ALLOW — Named franchise (Fire Ready Aim), named
                player (Demond Claiborne), concrete trade assets (2027 3rd)
Appended to feed: 2 new post(s) (total: 379)
[push] CRON_SECRET not set — skipping rumor push.
[groupme] Held: rumor is push-only — it never posts to chat.
```

Two posts the gate scored 8/10, written to the feed, held from chat AND
skipped on push — delivered to nobody, with the run still green.
`tests/reminder-push-first.test.ts` now pins the secret onto every scanner
step by name.

`tests/groupme-day-plan.test.ts` enforces that every GroupMe sender shows a
real cap. Note its escape hatch matches a CALL with import lines stripped — a
bare identifier regex is satisfied by the import statement alone, which let a
lane delete its gate and stay green.

## The article persona names its league in the UNCACHED block

An article type names its league in three independent places, and they were
fixed in three separate passes because each is invisible from the others
(issue #1086 F4, then the follow-up):

1. **The feed tag and permalink** — `buildPost`'s `league` and `link`.
2. **The facts** — `buildFactSheet`'s `loadTeams(projectRoot, league)`, and the
   fact-sheet header line.
3. **The persona** — `getSystemPrompt`, which is the one that survived longest,
   because the runner called `mod.getSystemPrompt()` with **no arguments**: a
   type had nothing to honour, so no amount of `{ league }` plumbing elsewhere
   reached it.

The persona bug was not a mis-naming the model could shrug off.
`BASE_SYSTEM_PROMPT` opened *"beat reporter and league insider for TheLeague —
a **16-team** dynasty fantasy football league"* for every league. The AFL is 24
teams in two conferences, so an AFL column was written by a reporter who had
been told, with authority, a league size wrong by eight — above a fact sheet he
was separately instructed to treat as the only source of truth.

**The fix is NOT a league-aware `BASE_SYSTEM_PROMPT`**, and this is the part
worth remembering. That block carries `cache_control: { type: 'ephemeral' }`:
it is tokenized once and reused across every generation in the window, across
types *and across leagues*. Baking a league name into it forks one cache entry
into one per league, so each league's first article of a window pays full
tokenization for a preamble identical apart from a proper noun.

So the cached block names **no** league, and `buildCachedSystem(text, { league })`
appends the `LEAGUE:` line to the *second*, uncached block.
`scripts/lib/pecking-order-ai.mjs` worked this out independently and names its
league inline in the per-issue text — it passes no `league`, which is why the
option is optional rather than required.

Guard: `tests/article-type-league-option.test.ts` pins all three places, derived
from the directory rather than a list, plus that the cached block stays
byte-identical between the two leagues and asserts no `\d+-team` size anywhere.

### Weekly-column chat posts are one sentence and a link (Oct 2026)

The Pecking Order and Gauntlet GroupMe posts name one hook and link the
column; the column does the talking. Never re-tell the column in the chat
(`tests/groupme-one-sentence-promos.test.ts`).

## Week 18 is off by default; the AFL ends on its own finale (Dec 2026)

Owner's rule (Brandon, 2026-12-29): from the start of NFL Week 18 no weekly
column runs unless the league lists it in registry `week18Articles`. The gate
is `week18Allows` (`src/utils/sync-cadence.ts`), so it stops the schedule only;
a run started by hand still works. The Tuesday that settles Week 17 is already
Week 18, so a league that wants its last Pecking Order must list it.

A league's last Pecking Order can be its own finale (registry `seasonFinale`).
The AFL's (`scripts/lib/afl-competition-finale.mjs`) recaps the Premier League
and D-League from the `competition-finale` prompts and rides in the Week 17
issue file as `finale`. It computes the movement itself, because the rollover
job runs an hour later. It freezes team names, because the last-place team is
renamed afterwards: never read them from the live config on that page. Any
section with an unsupported number or a missing team falls back to plain copy.
Guard: `tests/afl-competition-finale.test.ts`.

The finale reuses the weekly issue's classes from `src/styles/pecking-order.css`
(owner's rule, 2026-12-30: same CSS in every article, never a new look each
time), and players render through `ArticlePlayerList`. Its own styles cover only what
no other article has.

## Every recap is about its team (Dec 2026)

Owner's rule, a core tenet of every league's column: "each short recap to be
unique and relevant to the team ... so it feels like a real person wrote it."
The 2026 Week 16 AFL Pecking Order told 21 of 22 eliminated teams they were
"out of the title hunt", because the fact sheet gave the writer a stats row,
that label, and an instruction to say it.

- **Give the writer a story, not a stats row.** `buildTeamStories`
  (`scripts/lib/pecking-order-stories.mjs`) hands each team its game, how its
  title run ended, its lineup, what is next, and last week's recap.
- **Code picks the angle.** No angle covers more than about an eighth of the
  teams, so the column cannot settle on one point.
- **A recap never restates its heading.** The page already prints the playoff
  status over each group.
- **Check, then rewrite.** `recapProblems` names every recap that shares four
  words in a row with another team or with last week, states the status, or
  uses a number its own facts lack. Only those go back to the writer.
- **MFL freezes `strk` after the regular season**, so a playoff streak is
  counted from the games (`deriveStreak`).

### How a team got here is looked up

Brandon, 2026-12-29: "I need a deterministic way for you to determine facts
like how they got to the current game." A hand-written line and then an answer
to him both got Fire Ready Aim's route wrong; the bracket data had it all along.

`playoffPath` (`src/utils/playoff-path.mjs`) is the one answer: title bracket or
not, seed, bye, every bracket game, the game that ended a title run, the next
game and what its winner gets. The writer receives it as "HOW THEY GOT HERE".
`pathClaimErrors` then reads the finished recap and refuses an opponent,
result, streak, round, bracket or title run the results do not show. A recap
still wrong after its rewrites is replaced by `plainRecap`, never published.
`scoreClaimErrors` does the same for weekly scores ("fallen three weeks
running"): a league with no playoff games, like Archie's, writes about those.

**Anyone about to write or answer how a team got somewhere runs the lookup
first**, Claude in a session included:
`node scripts/playoff-path.mjs --league theleague --team "Fire Ready Aim"`.
Tests: `tests/playoff-path.test.ts`.

Preview the writer without publishing: dispatch `schefter-articles.yml` with
`type: pecking-order`, `week`, `dry_run: true`, and `lore_ref` for a prompt
branch. Tests: `tests/pecking-order-stories.test.ts`.

## Every column renders in 1-2 sentence paragraphs (Nov 2026)

Owner's call: the previews read as a wall of text on a phone, and he then
chose "every column". The base prompt (`BASE_SYSTEM_PROMPT` /
`PERSONA_NEUTRAL_RULES` in `scripts/article-utils/ai-client.mjs`, and
`scripts/schefter-article.mjs`) asks for paragraphs of one or two sentences,
with a type's "N paragraphs" read as N beats. Every article page renders
`content` through `articleParagraphs(post)` (`src/utils/article-paragraphs.mjs`),
which re-flows any paragraph written long, and every article already in the
feed, into at most two sentences, two only while they stay under ~200
characters together. It never splits inside a link, never merges the writer's
own paragraphs, and leaves a paragraph holding block markup (a list, table,
heading, quote or line break) exactly as written. All three article renderers
(`SchefterArticlePage.astro`, TheLeague's and the AFL's `news/[id].astro`) must
go through `articleParagraphs`, never `post.content.map` directly. Tests:
`tests/article-paragraphs.test.ts`.

## The Matchup Preview's copy lives on each game's card (Nov 2026)

Owner's call: no block of prose between the race board and the cards. The
model returns `content` (a one- or two-paragraph opener, the only place links
go), `games` (one entry per fact-sheet MATCHUP number: the FEATURED GAME, the
first card, gets about 10 sentences; every other game a 2-5 sentence quick
hitter) and `closing` (the broadcast guide). `attachGameStories` maps each
MATCHUP number through `enrichment.pairKeys` to its card, since the cards are in
stakes order and the fact sheet in schedule order, and stores the text on the
snapshot as `matchupVisuals.matchups[i].story` / `matchupVisuals.closing`. The
text is PLAIN (`plainText`) and renders escaped on `StakesGameCard`, re-flowed
by `shortenParagraphs`. Posts written before this have no `story` and render as
before. Tests: `tests/matchup-preview-stories.test.ts`.

## Each Matchup Preview card names its key NFL game (Nov 2026)

Owner's call: every fantasy game shows the NFL game that will swing it, by the
total projected points of BOTH teams' starters in that NFL game (the submitted
lineup when MFL has one, else the nine best projected). It reuses the Sunday
Ticket board's data: the same `nflSchedule.json` through ONE reader,
`selectWeekMatchups` in `src/utils/nfl-week-games.mjs`, which
`sunday-ticket-slate.ts` re-exports, because the article scripts are node and
cannot import TypeScript. The live `nflSchedule.json` carries only the current
NFL week, so the article falls back to `nflSchedule-full.json` when it names
another week. `keyNflGame` is stored on the snapshot as
`matchupVisuals.matchups[i].keyGame` (top four players) and given to the model
as a `KEY NFL GAME` fact line. Team codes stay MFL's (the players feed uses the
same ones); the card prints them through `normalizeTeamCode`.

## One weekly preview: the Friday Weekend Preview is retired (Nov 2026)

Owner's call: the Friday Weekend Preview and the Saturday Matchup Preview
picked the same games a day apart, so they were combined into the Saturday
column. Its Friday cron is commented out in `schefter-articles.yml` (the type
stays dispatchable and its old posts still render), Friday's chat slot holds
only the schedule release, and the homepage's Friday article hero is gone: the
article slot shows the latest column every day. Do not bring a second preview
back without asking.

## Every Matchup Preview pick carries a predicted score (Nov 2026)

Owner's call: "a score prediction no matter what league". The prompt only
said "your pick", so the Week 10 run scored every TheLeague game and none of
the AFL's twelve. The prompt now demands "My pick: Team, 124-117" from the
projected totals, and `correctionFor` (matchup-preview.mjs) names any game
whose write-up has no score AFTER the word "pick" — a series record like
"21-16" elsewhere in the paragraph is not a score. The runner rewrites the
draft ONCE with that note (`mod.correctionFor`, optional, typeof-guarded in
`schefter-weekly-articles.mjs`); `validate` still warns if the rewrite misses.
Guard: `tests/matchup-preview-stories.test.ts`.

## Contract moves and franchise-tag rumors (Nov 2026)

`scanContractMoves` (schefter-scan.mjs) reports the contract-declaration record
(`contract-declarations` hash, PR #1742); every rule lives in
`scripts/lib/schefter-contract-moves.mjs` and `tests/schefter-contract-moves.test.ts`
pins it. TheLeague only (`features.contracts`). Brandon's rulings, 2026-11-15:

- **Applied moves post, all of them** — veteran extension, rookie extension,
  team option, franchise tag — as a `CONTRACT` one-liner with `Was:` / `Now:`
  terms from `contractTermsChange` (`src/utils/contract-terms.mjs`, the ONE
  copy the Contracts page also reads). Tags all land Feb 15, so the tags a run
  finds applied fold into one "Franchise tags are official" list. An applied
  move older than 3 days when first seen is history and never posts.
- **A pending tag is insider info, posted as a rumor (`tag_rumor`).** The
  public Contracts page hides it, so the rumor is the only public signal. It
  names the TEAM and the POSITION, never the player or the value. When the team
  has 2+ tag-eligible players at that position they are "in the mix" together;
  with one, nobody is named, because a lone name IS the player. The rumor post
  carries no `playerIds` and no declaration id.
- **The window opens with a tag watch** (`sf_tagwatch_<year>`): the highest-paid
  tag-eligible players, at most two per team, priming the audience.
- **A cancelled tag gets "plans have changed", exactly as likely as a rumor**:
  leaks and corrections are one pool and the daily draw is uniform over it. A
  cancel the team immediately re-filed for the same player is `superseded` and
  never posts. Every pending tag is fair game; there is no opt-out.
- **Cadence: a rare, delayed drip.** At most one tag post a day (20h gap), each
  1-2 days after the filing (stable per-id delay, so the timing cannot be traced
  to the click), none in the last 24h before Feb 14 8:45 PM PT.
- **Feed and opt-in push only; never GroupMe.**
- **The lane's state lives in Redis** (`schefter:...contract-moves:state`), never
  on the feed object: the feed is committed to a PUBLIC repo, and a state row
  naming a pending tag's player would publish what the rumor holds back. The
  test fails on any `feed.contract*` / `feed.tag*` write in the lane.

## Correcting a post that is already published

Editing `schefter-feed.json` cannot fix a post: the live feed is in Redis and
every merge lets the live copy win on a shared id. List the fix in
`scripts/lib/schefter-post-corrections.mjs` instead. It applies on the site's
read (`getSchefterFeed`) and on every feed job's pull, carrying a
`storyVersion` so a writer holding the old text cannot merge it back
(`tests/schefter-post-corrections.test.ts`). Once the daily snapshot carries
the corrected post, its entry can go. Check the trade against MFL's own
`franchise1_gave_up` / `franchise2_gave_up` before writing who got what.

## Doc Rivers reads ESPN's injury report, joined on ESPN id (Nov 2026)

Doc posted NOTHING from launch until Nov 2026: ESPN changed the injuries
response (league-wide = 32 teams each with `injuries`; per-team = a flat list;
`athlete.id` gone, the id only in the player-card link) and the old parser
found no rows without throwing. The parser is `scripts/lib/espn-injuries.mjs`,
pinned by `tests/espn-injuries.test.ts` against a recorded sample
(`tests/fixtures/espn-nfl-injuries.json`). Rules:

- **Active rows are dropped.** The report now lists healthy players too.
- **The MFL join is on `espn_id`** from the league's players export
  (`mflPlayersByEspnId`), never on the name.
- **Only players rostered in that league post**, because Doc and Vegas Vic now
  run in the league's main lane (`SOURCE_PREDICATES.theleague`, so the
  homepage's My News too); NFL Insider is a narrower filter over the same
  posts, a SUBSET of the league lane (`tests/schefter-sources.test.ts`).
- **An empty `lastInjurySnapshot` seeds and posts nothing**, the same rule as a
  league's first transaction scan: otherwise every current injury reads as a
  change.
- **Avatars:** the site-wide art is `SCHEFTER_AUTHORS` (`?v=2` busts the
  in-place replacement from #1735); a league overrides it with
  `reporterAvatars` in the registry, read by `leagueAuthorAvatar`.

## The waiver wire is ONE code-written post per league, read LIVE

Thursday 8 AM PT the `waiver-pickups` slot runs `scripts/schefter-waiver-wire.mjs`
for every league in `article:waiver-wire` (TheLeague and the AFL): a list of
the claims Wednesday night's run awarded, then the first-come-first-served adds
made after it. It replaced the AI waiver column (Brandon, 2026-11-26: "we don't
need a recap for either league but a single post in each league is great").
It reads MFL's transactions export live, posts nothing when MFL can't be read,
and skips when no `*AUTO_PROCESS_WAIVERS` row falls in the last week, so a
stale copy can never read as an empty week. Feed only, no chat or push. The
AFL's `WAIVER` rows carry `added`/`dropped` with no `transaction`, so read them
through `rosterMoveString`. Guard: `tests/schefter-waiver-wire.test.ts`.

## The weekly columns read transactions LIVE, and a missing waiver run is a skip

The committed `mfl-feeds/<year>/transactions.json` is not current: the roster
sync publishes through the live league-data pointer and holds changed store
files out of git. On 2026-11-25 the waiver column read that copy (newest row
six days old) and published "Zero claims, zero dollars" three hours after the
scanner posted a $725K claim from the same run. So `schefter-weekly-articles`
fetches transactions from MFL (`fetchLiveTransactions`) and falls back to disk
only with a warning, and the waiver column returns null when its window holds
no `*AUTO_PROCESS_WAIVERS` row — a copy that does not reach the run must never
read as an empty week. The column runs Thursday 8 AM PT and covers the seven
days before it, labeling each pickup as a waiver claim, an FCFS add after the
run, or an FCFS add before it; the AFL's `WAIVER` rows carry `added`/`dropped`
with no `transaction`, so read them through `rosterMoveString`.
Guard: `tests/waiver-recap-window.test.ts`.

## The championship preview

`championship-preview` (Brandon, 2026-12-29) is its own article on the title
game's Thursday, 10 AM PT, for TheLeague and the AFL. The slot fires every
Thursday; `titleGame` (`src/utils/championship-preview.mjs`) declines any week
where the bracket does not have exactly two teams left who meet that week, so
never gate it on a week number.

- The snapshot on the post (`post.championship`) is the only source of numbers:
  the page and the fact sheet both read it.
- MFL files a 5th place game under "playoffs". A past playoff meeting is named
  from that season's bracket, or "Placement game" when it was played in title
  week and was not the title game. Never call one a title game.
- It makes no pick. Saturday's Matchup Preview does, and two columns must not
  disagree.
- A doubleheader week is one score and two games.
- The draft is checked against its fact sheet (`scripts/article-utils/draft-facts.mjs`):
  every score, record, week and day must be printed there, and each season is
  told in week order. The first real draft had right scores and still had a team
  "bounce back" from a Week 13 low with a streak in Weeks 3-9. It gets three
  rewrites, then a paragraph still wrong is cut.
- `dry_run` on `schefter-articles.yml` writes a draft and publishes nothing.

Guard: `tests/championship-preview.test.ts`.

### Players in an article callout: `ArticlePlayerList`

A list of players on any article (who carried a team, the key NFL game, auction
and draft acquisitions) is `src/components/shared/ArticlePlayerList.astro`, over
the shared `PlayerCell` and one stylesheet, `src/styles/article-players.css`
(Brandon, 2026-12-30). Never a bare name and position, never rows styled for
one article. The photo comes from the player map at render
(`src/utils/article-players.ts`), never from what the post stored: posts without
an `espnId` drew MFL's archive photos, with players in a former team's uniform.
A post with no id resolves by name and position, and an ambiguous name stays a
silhouette. Guards: `tests/article-player-list.test.ts`,
`tests/article-players.test.ts`.
