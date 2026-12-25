# Set Lineup — reading a submitted lineup, and MFL's soft failures

> Deep reference extracted from `CLAUDE.md` (Aug 2026 slim-down). `CLAUDE.md`
> carries the one-line rule and points here; this file is the authority on the
> reasoning. Every rule below is load-bearing — each one is a bug that shipped.

## Set Lineup — reading a submitted lineup, and MFL's soft failures

Every league's Set Lineup page is ONE component,
`src/components/shared/lineup/LineupPage.astro`; each `src/pages/<league>/lineup.astro`
is a thin wrapper holding only that league's auth gate and config (unified
Oct 2026 — TheLeague had its own forked copy until then, so "both pages" below
is history: a fix now lands once). A league difference belongs in a prop or in
`src/utils/lineup-page-keys.ts` (API route, draft storage key), never in a
league literal, and `tests/lineup-page-clientrouter.test.ts` fails if a route
grows its own body again. The page SSRs ~9 live MFL calls per view, and a
week switch is a full page reload. Three things that bit us (owner report,
2026-08-18: "future weeks show no players one week and only numbers another"):

- **`myStarters` is an IMPORT type, not an export.** Both pages read the
  owner's saved lineup with `export?TYPE=myStarters`; MFL answers every one
  of those with `Invalid Data Type (myStarters)`, and a bare `catch` swallowed
  it — so the pages had NEVER shown a submitted lineup, silently rendering an
  optimal-by-projection fill instead. The readable counterpart is
  `export?TYPE=weeklyResults&W=<week>`: it carries each franchise's `starters`
  CSV (plus `player[]` rows with `status: 'starter'`) as soon as a lineup is
  saved, for FUTURE weeks too, and unauthenticated. `W=YTD` carries every week
  of the season in one payload with identical `starters`, so it covers a
  week-scoped call that FAILED — not one that answered "no lineup", which is
  already the answer. `resolveWeekLineup` owns that ladder, and the committed
  `weekly-results-raw.json` sits under both as ONE-WAY evidence: it syncs
  daily, so it can confirm a lineup exists and must never be read as proof
  that one doesn't.
  Parsing lives in `src/utils/lineup-sources.ts`
  (`findWeekResultsEntry` / `extractLineupStarters`). Its `allowUnlabeled`
  opt-in belongs ONLY to a week-scoped fetch: enabling it on the YTD payload
  would answer a lookup for ANY week with the season's single entry once one
  exists.
- **`res.ok` is not "the call worked."** MFL answers a throttled or malformed
  request with HTTP 200 and an `{ error: … }` body. A dead `rosters` call
  emptied every slot; a dead `players` call printed "Player 13592" where a
  name belongs. Check for the payload's own shape, fall back to the committed
  feed under `data/<league>/mfl-feeds/<year>/` (`resolveRostersPayload`), and
  take player identity from `getPlayerMap` — which reads that same disk feed —
  BEFORE the live `players` response. Never let a live MFL call be the only
  source for something already synced to disk.
- **"No lineup on file" and "we couldn't read it" are different states, and
  merging them is destructive.** Both yield zero starters. If the second is
  treated as the first, the page labels its projection fill "no lineup
  submitted" AND arms the submit button — one tap then overwrites the lineup
  the owner actually had. `resolveLineupFillState` owns the four-way call
  (`saved` / `unsaved-offer` / `read-failed` / `past-unset`); only
  `unsaved-offer` may submit. A played week never can, and the "best
  projected lineup" copy is only honest when `projectedScores` came back —
  on an empty projection map the sort is a no-op and the fill is roster
  order. Same reasoning as the rosters fallback: absent evidence is not
  evidence of absence.
- **…but a failed read must never leave a dead button.** On AFL Week 16
  (2026-12-22) one MFL stall greyed Submit for the whole visit and the owner
  could not set a lineup. Two things now stand between a stall and a
  stranded owner: the page re-asks for the week-scoped `weeklyResults` once
  when no live source carried a week, and `read-failed` on an open week sets
  `canSubmitBlind`, which arms a "Submit anyway" button behind a `confirm()`
  that says all nine slots will be replaced. `canSubmitEdits` stays false
  there, so a draft built on the guessed base still never persists. Pinned in
  `tests/lineup-sources.test.ts`.
- **A submit MFL could not take is held, not lost** (Brandon, 2026-12-22).
  A transient failure (timeout, unreachable, unexpected reply; never a 422
  refusal or a staging block) is queued by `lineup-retry-queue.ts` with the
  owner's cookie sealed, answered 202 `{ queued }`, and re-sent by the
  every-minute `/api/cron/lineup-retry` until MFL answers; a push says set or
  refused. The page must say the lineup has NOT gone through and keep Submit
  live, and any later successful submit cancels the held one so an older
  lineup never follows a newer one. A lineup the owner set on MFL ITSELF since
  also wins (`changedOnMflSince`), but only on evidence: an unreadable or empty
  answer still sends, because a missed lineup is the worse miss. Pinned in `tests/lineup-retry-queue.test.ts`.


## The All-Time Tournament borrows this page

Brandon, 2026-12-25: while the tournament is on (`tournamentIsOn`, TheLeague
only, league-year rollover to a week past the final) Set Lineup and Playoffs
SHOW it, so owners use pages they already know. There is no separate page.

- `loadLineupEvent` returns null outside those dates, and null means the NFL
  page. Every tournament branch in `LineupPage.astro` hangs off that one value.
- With an event the page makes no MFL calls and posts to
  `/api/all-time-tournament/lineup`. It must never reach `/api/lineup`: a
  tournament row's id is `pid|year`, not an MFL player id.
- `closesAt` has to stay ahead of the NFL preseason or it hides real lineups.

## The bench is a DERIVED VIEW of the slots, not a list

Both pages rendered the bench once, server-side, from the `usedPlayerIds` set
the auto-fill happened to accumulate — and then never touched it again, while
the nine slots above it were re-rendered by the page's own client script on
every swap. So the first time an owner seated someone off the bench, the page
showed him **twice** (in his new slot and still on the bench) and dropped the
man he replaced off the page entirely; nothing was wrong with the lineup, only
with the picture of it, which is the worst version — the owner re-fixes a
lineup that was already right. Reported 2026-09-15: "I added DJ Moore to my
starting lineup but he still shows on the bottom."

- **`src/utils/lineup-bench.ts` is the one definition, and BOTH renders go
  through it.** `selectBenchPlayers(roster, slots)` derives the list from the
  SLOTS THEMSELVES — never from a set accumulated during the fill, which is
  only correct at the instant the page renders and has no client-side
  equivalent. `buildBenchRowHTML` is the client's row, and it is a *pair* with
  the `.astro` branch: one stylesheet addresses both, and `applyRankChips`
  finds its rows by `.lineup-bench-row[data-player-id]`, so a class in only one
  of them is an unstyled row after the first swap.
- **`renderBench()` hangs off `updateSubmitBar()`**, which is already the funnel
  every mutation path goes through (swap, undo, undo-clear, Set Optimal, Clear,
  and the init-time draft restore). Six call sites is six chances for the
  seventh mutation path to forget. `innerHTML` wipes the rank chips, so the
  re-render reapplies them.
- **The bench COUNT is the derived list's length**, not `roster.length` minus
  the filled slots. The subtraction agreed with the list only by luck and could
  not move at all client-side.

`tests/lineup-bench-sync.test.ts` pins the derivation, the row markup, the
server/client class parity, and that both pages call it from the funnel.


## A week can schedule more than ONE game

BOTH leagues run double-header weeks — TheLeague's 2026 weeks 1-3 and 13 list
16 matchups for 16 franchises, the AFL has three of its own — so every team
plays two different opponents (home in one, away in the other) off a single
submitted lineup. TheLeague's matchup panel walked the week's matchups and
`break`ed at the first one containing the owner, so it drew one game and
silently dropped the other: half the week they were setting a lineup for was
simply not on the page. (The AFL page had no matchup panel at all until the
strip below was shared with it.)

**The strip is shared, not copy-pasted.** `buildMatchupCards`
(`src/utils/lineup-matchup-cards.ts`) builds the cards and
`LineupGameStrip.astro` (`src/components/shared/`) renders them; the pages
supply only what differs — the schedule payload, the roster feed, and
`brandFor` (TheLeague resolves throwback identities, the AFL reads
`afl.config.json`). Both pages must fetch `TYPE=rosters` LEAGUE-WIDE: a
franchise-scoped roster call has no opponent pool, so their projected total
comes out 0.0 on any week MFL hasn't recorded starters for.

- **`findWeekMatchups` (`src/utils/lineup-sources.ts`) is the reader, and it
  is plural.** Never re-introduce a first-match-wins loop over
  `weeklySchedule[].matchup`. An empty array is the "MFL didn't schedule this
  franchise" state `franchiseAppearsIn` already guards — not an error.
- **Home/away is per GAME, not per week.** Each card resolves its own
  `userIsHome`, which decides which panel wears the accent and which total is
  ours. Reusing the first game's side puts the owner on the wrong side of the
  second scoreboard.
- **One lineup, every card.** MFL takes one lineup per week and scores it in
  both games, so our projected total is the same number on every card — the
  client updates them ALL (`querySelectorAll('.lineup-faceoff__scoreboard')`).
  Updating only `querySelector`'s first hit left the second game showing a
  stale total that contradicted the one a swipe away. The PAGE owns the
  numbers; the strip component owns the carousel — keep that split, or two
  scripts end up fighting over the same DOM. `tests/lineup-sources.test.ts`
  pins the reader, that selector, and both pages using the shared builder.
- **Scroll position is the carousel's only state.** The arrows and dots just
  scroll the track; the dots, the counter, the arrow ends and which
  scoreboard holds `aria-live` are all re-derived from a scroll listener, so a
  swipe and an arrow click land in identical states. Only the card in view is
  a polite live region — two would announce the same new total twice.
- **EVERY scheduled game gets a card, unconditionally.** A game with no cast
  composite and no projections (MFL hasn't published the week, or a throttled
  rosters call left the opponent pool empty) still renders its band, and the
  band names both teams — which is the question being asked. An earlier
  `if (faceoff || hasProjTotals)` guard would have reproduced the
  one-game-of-two bug in exactly the conditions that caused it.
- **The strip re-inits on `astro:page-load`.** With the ClientRouter, a module
  already evaluated this session is not re-evaluated on a return visit, so a
  once-at-module-scope init leaves the arrows dead the second time an owner
  opens the page. `astro:page-load` also fires on the FIRST load, so the init
  is guarded by a `data-carousel-wired` flag on the track — which the router
  replaces along with the DOM, so it never blocks a real re-init.
  (The lineup PAGES' own controllers had the same bug and were fixed the same
  way in Sept 2026 — see the next bullet.)
- **The page controllers re-init on `astro:page-load` too, and tear down their
  globals first.** Both pages resolved every ref and read `__LINEUP_DATA__` at
  module-eval time, so on a return visit tapping a slot opened nothing and
  Submit did nothing, silently — no error, because the handlers were bound to
  nodes the router had already detached. The whole controller now lives in an
  `init()` that re-reads the payload and the refs per load, and the three
  registrations that OUTLIVE a swap (`document` and `window` are the nodes the
  router does NOT replace) are held in module-scoped vars and removed before
  they are re-added: the motion-permission click, the `devicemotion` listener,
  and `onRankingsChanged`'s unsubscribe. A once-flag would NOT do here — it
  gives one listener over dead nodes, which is the original bug. Never call
  `init()` directly; `astro:page-load` fires on the first load too.
  `tests/lineup-page-clientrouter.test.ts` pins the shape on both pages, plus
  a parity check so the next fix cannot land on only one of them.
- **That `init()` needs a DOM gate, and `__LINEUP_DATA__` cannot be it.** The
  listener lives on `document`, which the swap does NOT replace, so once an
  owner has opened Set Lineup the lineup controller re-runs on EVERY page they
  visit for the rest of the session. The payload it read as its "am I on this
  page" check is a `window` global, equally un-replaced, so `if (!data) return`
  was unfalsifiable after the first visit: on the next page the Submit button
  id answered null and `submitBtn.querySelector(...)` threw an uncaught
  TypeError that took the whole page down — Set Lineup -> Roster rendered the
  red error box, in the one week of the year it is the most-used flow. The gate
  has to ask for a node the router actually replaced
  (`document.getElementById('lineup-slots')`), and it has to sit AFTER the
  teardown above, because leaving the page is exactly when those surviving
  `document`/`window` registrations must come off.
- **…and that node has to NAME ITS LEAGUE, because both lineup pages render the
  same ids.** A node the router replaced is necessary but not sufficient: these
  are forked siblings, so `#lineup-slots` exists on `/theleague/lineup` AND
  `/afl-fantasy/lineup`. A cross-league navigation is same-origin, so it is a
  ClientRouter SWAP rather than a fresh document — and on the shared host
  (`mfl.football`) the nav header's own league switcher emits a RELATIVE href
  (`buildSwitchUrl` in `nav-utils.ts` returns the bare equivalent path whenever
  the league prefix is not hidden), so the chevron on Set Lineup is exactly
  that swap, one click away. Gated on the id alone the DEPARTING league's
  surviving listener passes on the ARRIVING league's DOM and both controllers
  bind the same nodes — and their submit handlers post to different endpoints
  (`/api/lineup` vs `/api/afl-fantasy/lineup`), so a dual-league owner can
  write their lineup into the wrong league. The page root therefore carries
  `data-league={...}` from the registry and the gate reads
  `document.querySelector('.lineup-page[data-league="<slug>"]')`.
  `tests/cross-league-init-gate.test.ts` pins that for every forked pair,
  the players pages included — theirs was worse, because both sides guarded
  with the same `dataset.init` flag, so the wrong league's controller not only
  bound the table but locked the right one out of running at all.
- **The AFL watermark takes `iconDark` first, ungated.** The panel is a
  team-color gradient over near-black in BOTH themes, so the site-wide
  `html.dark` crest swap (`TeamIconDarkStyles`) never fires on it. Nine of the
  24 AFL crests measure illegible on a dark card
  (`src/data/crest-dark-stroke-manifest.json`) and ten ship a hand-authored
  dark variant; taking the light crest unconditionally hid those behind a
  0.34-opacity watermark in light mode.


## The pre-kickoff lineup warning — push-first, and gated on real kickoff

`scripts/schefter-lineup-check.mjs` is the pre-kickoff "your lineup is broken"
alert. Every rule below is a bug that shipped:

- **It runs ahead of EVERY kickoff slot, never on a fixed day.** It used to be
  one GitHub `schedule` at Sunday 9:15am PT. GitHub delivered it at 11:44,
  12:44 and 12:34 PT on three straight Sundays, so on 2026-10-04 it posted
  Keenan Allen (IND, 6:30am PT London game) and Colby Parkinson (LAR, 10am)
  as OUT around 12:35 PT — both locked for hours. A fixed Sunday time was
  wrong even when delivered: London games and Thursday openers lock earlier.
  The trigger is now the Vercel cron bridge `api/cron/lineup-check.ts`, which
  dispatches ~75 minutes before each distinct kickoff in the committed
  `nflSchedule-full.json` (`lineupCheckDecision`, `sync-cadence.ts`). The
  workflow has no `schedule:` and must not grow one back.
- **A locked player is dropped silently.** MFL locks each starter at his own
  game's kickoff, so `dropLockedProblems` removes any problem whose team has
  kicked off, and drops no-lineup / empty-slot warnings once no game is left.
  The post does not mention locked players at all — that was the owner's
  call. A player with no game (bye, unknown team) never locks.
- **Each problem is alerted once per week.** Several runs a week would
  otherwise repeat the same OUT player before every slot. A per-week Redis set
  (`lineup_check:alerted:<year>:w<week>`) records the keys from
  `warningAlertKeys`, written only for warnings a channel actually CARRIED —
  a push that landed, or a chat post that went out. A held chat post leaves
  them unmarked so the next slot's run retries.
- **Quiet hours yield only to a deadline inside them.** The chat fallback
  still holds 11pm–7am PT, except for warnings whose own deadline
  (`warningDeadline`) falls inside that window — a 6:30am PT London game. In
  quiet hours the post carries ONLY those; the rest wait for the next run.
  Push is never held.
- **Push tag and feed-post id carry a hash of the alert's problem keys.** A
  per-franchise-only tag let a later run's alert replace an earlier unread
  one, and `assistantPostId` is per week, so a second run's post was a
  duplicate id that silently never wrote. Not "the next kickoff" either:
  before a 1:25pm game the 1:05pm game is still upcoming, so two slots' runs
  would share it.
- **Only owners a channel actually named are marked.** `buildFallbackPost`
  sheds names past GroupMe's length cap; record `post.named`, never the whole
  batch, or a dropped owner is silenced for the week.
- **The season gate looks ahead by the dispatch lead.** `isSeasonWindowOpen`
  opens AT the opener's kickoff, so a gate on `now` alone would make both
  pre-opener runs check nothing. `isInSeason` also asks about `now + 3h`.

- **Web push is the channel; the GroupMe post is a fallback.** Every flagged
  owner gets a private push. The chat post carries the warning only for the
  flagged owners the fan-out could not reach, @-mentions them, and links
  `/<league>/notifications`. Nobody unreached, no chat post. When push cannot
  run at all the fan-out reports everyone unreached, so the chat gets the full
  broadcast — the failure direction has to be a redundant message, never a
  league that was not warned. `CRON_SECRET` is what makes the push half work;
  `lineup-reminders.yml` did not pass it until Sep 2026, so that half had never
  run once.

- **"In season" is Labor Day + 3, not September 1.** The gate was
  `month >= 9 || month === 1`, but week 1 kicks off the Thursday AFTER Labor
  Day — up to nine days into September. On Sunday 2026-09-06, four days before
  the opener, that gap posted a warning naming every team that had not yet set
  a week 1 lineup: 4 of 16 in TheLeague and **17 of 24 in the AFL**, for a week
  nobody could have set a lineup for. There is always at least one such Sunday.
  Use `isSeasonWindowOpen` (`src/utils/pecking-order-season-window.mjs`), asked
  about both candidate years so January stays correct without re-deriving the
  rollover pivot.

## The Saturday roll call, and no lineup chat on Sunday (Nov 2026)

Brandon's call: the chat hears about lineups ONCE a week, on Saturday, as the
first of two posts (the lineup roll call, then the Matchup Preview promo).
Sunday is push only.

- **The roll call names EVERYONE with a problem**: no lineup, an empty slot,
  or an OUT/IR/bye starter, for every team actually playing that week
  (`playingFranchiseIds`). It is `schefter-lineup-check.mjs --saturday`, run
  by `schefter-articles.yml` in the matchup-preview job BEFORE the article is
  generated, so it lands first. The text is `buildSaturdayLineupPost`
  (`scripts/lib/lineup-broadcast.mjs`): no-lineup teams first, the URL last,
  and when it runs long it drops detail before it drops a name.
- **It is not the pre-kickoff warning.** It never reads or writes the
  per-week `alerted` set (a Saturday mention must not silence Sunday's push),
  dedupes on its own key (`lineup_check:saturday:<year>:w<week>`), and posts
  as kind `lineup-saturday`, which `groupme-day-plan.mjs` exempts from the
  one-post-a-day cap so it cannot cost the preview its slot.
- **"Saturday" and "Sunday" are the LEAGUE's clock** (`officialClock.zone`,
  `leagueWeekday`), never the runner's UTC date: 5pm PT Saturday is already
  Sunday in UTC.
- **Sunday: push, feed post, no chat.** `isChatQuietDay` short-circuits the
  chat fallback after the push. Only the owners a push REACHED are marked
  alerted, so an unreached owner is retried by the next slot's run on Monday
  or Thursday, where the chat fallback is allowed again.


## MFL stores starters as a SET, so the slot arrangement lives on our side

MFL's lineup import takes the nine starters with no notion of which one is in
the WR slot and which is in FLEX. The page used to rebuild the slots from MFL's
list after every load (`assignLineupSlots`: fixed positions first, in roster
order). An owner who moved Amon-Ra into the WR slot and D.J. Moore into FLEX saw
"Lineup Saved", then watched the page put Moore back at WR. The save had
worked, but the arrangement had nowhere to live (Brandon, 2026-11-30: "Submit
lineup isn't working").

- **`src/utils/lineup-slot-order.ts` owns it.** The page already POSTs the
  starters in slot order, so `createLineupRoute` stores that ordered list after
  MFL accepts it (Redis `lineup-order:<mflLeagueId>:<year>:<week>:<franchiseId>`,
  keyed by MFL league id because both leagues have a franchise 0001).
- **The stored order is honored only while it describes exactly MFL's
  starters.** `applySavedSlotOrder` returns null when the set differs (the
  lineup was changed on MFL or by another client) or a player can't fill his
  stored slot, and the page falls back to `assignLineupSlots`. Never seat a
  stored order over a lineup MFL doesn't hold.
- The MFL Football app's `/api/mfl-live/lineup` does not store or read the
  order yet; it still shows the default layout.

`tests/lineup-slot-order.test.ts` pins the fallback rules and the wiring.

## Auto-sub (Dec 2026) — the owner's backup, the owner's login

An opted-in owner picks ONE backup per starter on Set Lineup
(`AutoSubPanel.astro`); if the starter is ruled Out / IR / Suspended before his
game locks, `api/cron/auto-sub.ts` swaps the backup in on MFL and pushes the
outcome (`auto-sub` category). Brandon's rules, 2026-11-30:

- **The owner chooses, never us.** No backup, or a backup who is hurt, on bye,
  already playing, already starting or illegal for the slot → nothing is
  swapped and the owner gets a push saying why. A locked player is never moved.
  Questionable and Doubtful never trigger. `planAutoSubs`
  (`src/utils/auto-sub-rules.ts`) owns all of it and the picker imports the
  same `isLegalSwap`, so the UI never offers a backup the cron would refuse.
- **A backup is picked in the starter sheet, not a second picker** (Brandon,
  2026-12-01). `AutoSubPanel` sends `lineup:pick-backup` with the legal
  candidate ids; LineupPage's change-player sheet opens in backup mode (same
  current card, same table, plus a "No backup" row) and answers with
  `lineup:backup-chosen`. Never grow a separate backup sheet again.
- **It writes with the OWNER's stored login, never commissioner access.**
  Both leagues keep MFL lockout on, which refuses every impersonating write
  ("Can not impersonate another franchise when LOCKOUT is on"). Turning
  auto-sub on proves the session cookie live and stores it encrypted
  (key derived from the push-credential root, `PUSH_CREDENTIAL_KEY` else
  `JWT_SECRET`, under its own HKDF label); turning it off deletes it; a sign-in refreshes it only
  for an owner who opted in. Keys carry the MFL league id — both leagues have
  a 0001.
- **Timing is checkpoints, not a band.** The cron ticks every minute and runs
  only when a kickoff is exactly 75/50/35/25/15/8/4 minutes away
  (`AUTO_SUB_CHECKPOINT_MINUTES`), in-process rather than a GitHub bridge,
  because a swap that lands after the lock is no swap. Each outcome is pushed
  once per week (`claimOutcome`).
- **Live reads only.** Rosters, injuries, the week's lineups and kickoffs are
  read from MFL on the tick; any one missing skips the league until the next
  checkpoint. Never decide a swap on the committed feeds.

Guard: `tests/auto-sub-rules.test.ts`.
