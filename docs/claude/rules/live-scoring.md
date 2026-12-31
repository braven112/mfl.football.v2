# Live scoring — ESPN game data and the ids that lie

> Deep reference extracted from `CLAUDE.md` (Aug 2026 slim-down). `CLAUDE.md`
> carries the one-line rule and points here; this file is the authority on the
> reasoning. Every rule below is load-bearing — each one is a bug that shipped.

## Live scoring — ESPN game data, and the ids that don't mean what they look like

The live-scoring page joins MFL fantasy points to real NFL game data from three
public ESPN endpoints (scoreboard / `summary` box score / core-API `plays`).
Parsers are pure and fixture-tested in `src/utils/espn-game-detail.ts`, fetching
lives in `src/pages/api/nfl-game-detail.ts`, and the derived view model is
`src/utils/live-scoring-view.ts`. ESPN is intermittently 403 from the sandbox,
which is exactly why the split exists — verify parsing offline against
`tests/fixtures/espn-*.json`, verify fetching on a preview.

- **MFL omits `espn_id` for real starters, so `nflEspnId` is MFL's id OR a
  generated backfill.** 23 of 976 skill players had none — including D'Andre
  Swift, Tony Pollard and three starting kickers — and a missing id doesn't
  fail, it silently drops the player out of every ESPN-backed surface (the AFL
  ticker credited "Tre Tucker 26 Yd pass from Geno Smith" to Geno Smith alone).
  `scripts/fetch-espn-athlete-ids.mjs` (prebuild + daily in roster-sync) writes
  `data/theleague/derived/espn-nfl-id-backfill.json`; `player-map.ts` uses it
  ONLY where MFL has no id of its own. Matching is deliberately conservative
  because a wrong id resolves a different athlete rather than failing: team
  rosters first (team + jersey confirm the name), then ESPN search filtered on
  the `~l:28~` NFL segment of the `uid` — that segment is the only thing
  separating the NFL Daniel Carlson from the Arkansas one. A player who has
  never been on an NFL roster has no NFL athlete id to find, and leaving him
  blank is correct; his only ESPN matches are other people (one was a Stony
  Brook BASKETBALL player). `tests/espn-athlete-id-coverage.test.ts` holds the
  line: 100% of rostered players in every league, 95% of the pool.
- **Join on `PlayerIdentity.nflEspnId`, server-side, and never ship an ESPN id
  to the client.** `PlayerMeta.espnId` can hold a COLLEGE athlete id, and
  college and NFL ids are both plain 4-7 digit numbers, so joining on it
  resolves a DIFFERENT athlete rather than failing (same trap as
  `docs/claude/insights/features/player-news.md`). The route translates every
  id to an MFL player id before the response boundary.
- **A play id is not an athlete id.** ESPN builds it by concatenating the event
  id with the play sequence, so it passes 12 digits partway through a normal
  game — `isValidEspnId`'s `\d{1,12}` cap silently dropped 5 of 8 scoring plays
  in the fixture. Don't widen that helper (it guards a real SSRF surface on the
  athlete-news URL path); play ids get their own check.
- **`sequenceNumber` orders plays WITHIN one game only.** Merging a 16-game
  slate on it interleaves quarters into a timeline that isn't one (a Q4 score
  landing between two Q3s — that shipped and was visible). Sort on the shared
  game clock: `comparePlaysChronologically` (period asc, clock DESC — an NFL
  clock counts down).
- **The two team-code normalizers pull in OPPOSITE directions.**
  `normalizeEspnTeamCode` folds WSH→WAS; `normalizeTeamCode` folds WAS→WSH and
  handles the legacy codes. `canonicalNflCode` composes them in that order so
  ESPN's own spellings round-trip to the form `PlayerIdentity.nflTeam` and the
  logo assets use. Comparing a raw ESPN abbreviation against `nflTeam` misses
  Washington and Jacksonville.
- **`isRedZone` belongs to the team WITH THE BALL, not to the game.** Gate on
  `situation.possession === player's nflTeam` (`isPlayerInRedZone`) or you flag
  a receiver while his team is on defense. Same gate for down & distance.
- **Never fabricate a clock.** The old `clockLabel()` divided MFL's
  `gameSecondsRemaining` by 900 and printed a confident "Q3 7:24" that was not
  the game clock and drifted all afternoon (the NFL clock stops; that number
  doesn't). With no ESPN game we now print the STATE and no numbers.
- **A MATCHUP clock is a different object from a GAME clock, and the rule above
  does not reach it.** "Never fabricate a clock" is about asserting a real NFL
  game's state — `Q3 7:24` next to a player is a claim that can be wrong. The
  broadcast board's `matchupTimeLeft` (`broadcast-layout.ts`) asserts nothing
  about any game: it sums the seconds left across both teams' starters and
  prints that fraction as a position on one 60-minute clock, which is a fact
  about the FANTASY matchup and cannot be false about a game it never names.
  Owner's call, and the right one (2026-09-13).
  What it must keep:
  - **ESPN's `period` + `displayClock` are the inputs.** MFL's
    `gameSecondsRemaining` does not tick, so a meter built on it drifts all
    afternoon — the same reason the rule above exists, applied one level up.
  - **A starter ESPN could not place is out of BOTH halves of the fraction.** A
    bye starter has no football left; counting him as an unplayed game floors
    the meter above zero so `Final` never prints. With no starter placed at all
    there is no clock — `assembleBroadcastBoard` substitutes `games: []` on any
    ESPN error, and the empty string is what keeps that outage from printing a
    confident meter made of nothing.
  - **It is spelled so it cannot be mistaken for a game clock.** ESPN writes
    `4:08 - 3rd`; this writes `3rd 4:08 left`.
  - **`Final` may print only for a fraction of EXACTLY nothing.** It is the one
    label on that meter that asserts something rather than measuring it. The
    fraction arrives as the slate's remaining seconds over the starter COUNT,
    so `round()` on it is not rounding toward "nothing left" — with nine
    starters, four real seconds of football rounded to zero and the cell said
    `Final` over a game still being played (Copilot on #1079). Every positive
    fraction floors at one second: `4th 0:01 left`. The NUMERATOR has the same
    floor for the same reason — a game ESPN still calls `in` may not contribute
    zero, or the 4th quarter at `0:00` and any live game whose `displayClock`
    does not parse sum to nothing and say `Final` over a game going to
    overtime. `post` is the one state that may be zero.
  What it replaced was worse than either: the real ESPN clock of the ONE game
  most of the viewer's starters were in, which late on a Sunday is whichever
  game kicked off LAST — a board with a single starter left in the night game
  printed "1:33 - 1st" beside a slate that was otherwise final (owner,
  2026-09-13).
- **The scoring ticker is DERIVED, not accumulated.** `/api/nfl-game-detail`
  returns the whole slate's plays every poll, so `buildMoments` recomputing is
  idempotent — no seen-set to drift. It dedupes per `playId:franchiseId`, since
  a TD credits the scorer AND the kicker and an owner starting both saw the row
  twice.
- **Bench rows travel in their OWN map, never in `players` with a status flag.**
  Everything downstream reads `players` as "the rows that score this matchup":
  `computeTeam` sums each row's remaining projection into the team's projected
  final and counts it in "yet to play", `winProbability` follows from that, and
  `buildMoments` credits a scoring play to whoever is listed. A bench row in
  there inflates every projection and win-probability bar on the board with
  points that cannot be scored, and puts bench touchdowns in a matchup ticker.
  `/api/live-scoring` therefore returns a separate `bench` map and a caller has
  to opt in (`LiveScoringResponse.bench` → `LiveScoringData.bench` →
  `LiveScoringPageProps.initialBench`). A row MFL does not confirm as
  `nonstarter` is treated as a STARTER — dropping a real starter silently
  subtracts his points, which is far worse than one extra row. A franchise with
  no bench is ABSENT from the map, so the island renders no disclosure control
  rather than one that opens onto nothing.
- **A per-league projection rides on the ROW; the shared `playerMeta` keeps its
  0.** The first half of this rule is old and right: a projection belongs to a
  player IN A LEAGUE, and `playerMeta` is ONE map shared by every panel of a
  cross-league board, so it cannot hold one — `buildBoardFromSnapshot` and
  `assembleMflLiveBoard` both set `projected: 0` there deliberately and hand the
  real numbers to `computeTeamTotals` separately. What that left unanswered is
  where the number goes for a PLAYER row, and the answer was nowhere:
  `LvPlayerRow` read `meta.projected`, so `projectPlayerFinal` multiplied 0 by
  the fraction of game left and every in-progress starter printed his own live
  score back as his projected final (20 at halftime off a 20-point projection
  read "proj 20.0", not 30). The TEAM totals and the win-probability bar were
  right the whole time, which is exactly what hid it for as long as it lasted.
  A row sits inside exactly one team inside exactly one panel, so it is the one
  per-league home a projection has: `LivePlayerRow.projected`, stamped by
  `attachRowProjections` in both builders (starters AND bench — the bench
  renders the same component), read row-first by `LvPlayerRow`. A player the
  map has no number for is left UNTOUCHED rather than stamped with 0: "we have
  no projection for him" and "we project him for nothing" are different claims,
  and `projectPlayerFinal` reads the second as a finished game. Guard:
  `tests/live-row-projections.test.ts`.
- **A blend is only true for the moment it was computed, so whatever renders it
  must re-blend on every poll.** Sunday Ticket prints a live score and a
  projection side by side, and the raw full-game number there reads as points
  still to come. `displayProjectionFor` (`sunday-ticket-slate.ts`) applies the same
  model — and blends ONLY while the clock is running, because
  `projectPlayerFinal` hands back what a finished player SCORED and that cell
  sits beside his live score, so a final game would print the same number
  twice and put the league's own projection out of reach. `isClockRunning`
  (strict at both ends) is the one predicate both the number and its tooltip
  branch on. A server-only blend also freezes at the first paint while the live
  score under it keeps updating — a stale number under a pill reading "Live", which is
  the failure the freshness pill exists to prevent. The cell therefore carries
  the RAW projection in `data-st-proj-base` and the island recomputes from it,
  never from the rendered number: re-blending a blend compounds on every poll.
  The box and per-league TOTALS stay raw on purpose — `projTotal` is the ranking
  tiebreak and live points never sort this board, and the only surface that
  prints one (the league-wide board) has no live read at all, so blending there
  would change the order and nothing anyone sees.

- **`res.ok` is not "the data is good" on our OWN routes either.**
  `/api/live-scoring` answers 200 with `ok: false` and empty collections when
  the upstream MFL call fails, and `{}` is truthy — so `if (data.players)` is
  not a guard, it is always taken. Gating on it wiped every score and player row
  off a live board while the freshness pill still reported the poll healthy.
  Both halves gate on the flag: `assembleLiveScoringData` on
  `snapshot?.ok !== false`, the island's poller on `data.ok === false`.
- **DEF/ST gets no stat line, deliberately.** `boxscore.players` is athlete-keyed
  and MFL's 32 defenses carry no `espn_id`, so there is no join key even in
  principle. Deriving one from the opposing team's totals needs each league's
  DEF scoring rules, which we don't model — a plausible wrong number next to the
  real MFL score is worse than a blank.
- **The AFL rosters duplicate players, and that changes who a play belongs to.**
  With `duplicatePlayers: true` the same NFL player is started by two franchises
  at once — 85 of 131 starters in a real AFL week — so a `Map<playerId, fid>`
  keeps the last one written and drops the play from the other owner's ticker
  (41% of AFL scoring-play attributions: 202 rows collapse to 120). `buildMoments`
  therefore keys owners as `playerId -> fid[]`. The MATCHUP ticker then needs the
  opposite guard: it merges two franchises into one list, and in the AFL both
  sides can own the same play, so `selectMatchupMoments` dedupes per `playId` for
  rendering. Two different dedupes, both load-bearing — the first lets one TD
  reach two owners, the second stops the same line printing twice with no team
  attribution to tell it apart.
- **Two pollers on the page, not three.** `src/utils/live-poll-store.ts` holds a
  module-scope store that both islands (`LiveScoreboard`, `NflGamesStrip`)
  subscribe to via `src/hooks/useNfl*`; React state can't cross island roots but
  a shared module chunk can. It runs at the MINIMUM interval any subscriber
  asks, and a failed poll KEEPS the last good data while flipping `status` to
  `'error'` — "the feed says nothing" and "we couldn't reach the feed" stay
  separate all the way to the UI.
- **A server-computed "is it live" hint can only RAISE a poll cadence, never
  lower it.** `getDailySlot`'s live-scoring slot is fixed for the life of the
  page and stays open long past the last whistle (Sunday 8:30pm+ and Monday
  11pm+ both still return it), so `liveNow = hint || …` made `POLL_STALE`
  unreachable on a game day — and because the store runs at the MINIMUM
  interval any subscriber asks, one pinned subscriber pinned the whole page.
  The hint is only good for the first load, before any data exists.
  `shouldPollLive` (`src/hooks/useNflScoreboard.ts`) owns the decision and
  `tests/nfl-scoreboard-cadence.test.ts` pins it.
- **ESPN's slate is a WEEK, not a day**, so no state test alone can end the
  fast cadence. `buildEspnScoreboardUrl` asks for `?week=N`: Thursday through
  Monday arrive together, "some game is `pre`" is true from Thursday lunchtime
  to Monday night, and `every(state === 'post')` is FALSE all Sunday evening
  because Monday's game has not kicked off. Read the CLOCK — a game in
  progress, or a kickoff within `KICKOFF_SOON_MS` (which must stay larger than
  `POLL_STALE`, or a slow board starts a game late). And note the MFL feed
  does NOT work this way: `gameSecondsRemaining` is 3600 before kickoff, so
  `useLiveScoringFeed` can lean on "some remaining > 0" where this cannot.
  Don't port a cadence rule between the two feeds unchecked.
- **Fan-out is bounded and partial results are the point.** `mapWithConcurrency`
  (`src/utils/fan-out.ts`) + `Promise.allSettled` + a per-event TTL cache
  (25s live / 5min final, and a PARTIAL read is never cached). Both routes are
  `no-store`; a CDN copy of a live box score is wrong while looking live.

- **`host` is a hint; `L` is the answer.** `/api/live-scoring` accepts a `host`
  param that is interpolated into a server-side MFL fetch, so it is validated
  against the registry's MFL hosts to stop SSRF. What that validation used to
  do on a miss was fall back to the DEFAULT league's host — and MFL answers a
  league id it does not host with that host's own league rather than an error,
  so a rejected host silently returned another league's scores. `resolveHost`
  now falls back to the registry entry for `L`, and only to the default league
  when `L` names nothing known. Callers may therefore send `L` alone.
  `tests/live-scoring-host-resolution.test.ts` pins all four cases.
- **`res.ok` cannot decide `ok` — a body you could not READ is a failed read.**
  MFL answers a throttled request with an HTML page under a 200. That parses to
  an empty snapshot, and `ok: true` + no matchups is exactly the OFFSEASON
  shape, so the live-scoring page swapped in last season's sample replay —
  "Sample data" badge and all — in the middle of an in-season outage, which is
  the one thing its own comment promises not to do. `loadLiveScoringPayload`
  parses once and sets `ok: false` when the body is not JSON or carries an
  `error` key; only a readable payload can be `ok: true`. (Caught by Copilot on
  PR #1046; it had been true since the logic lived in the route.)
- **A failed POLL is not the failure owners see — a failed LEAGUE READ is.**
  The island's poller has always kept the last good board when the poll itself
  fails (`data.ok !== false`), but on 2026-09-20 an owner screenshotted `/live`
  with BOTH leagues showing "Couldn't read this league" under a pill reading
  "● Live · updated just now". Both were true: the production logs for that
  minute show every `/api/live-board` answering 200, and the panels inside it
  came back `unavailable`. A panel replaced its predecessor wholesale, so live
  scores were wiped by an error card while the transport reported itself
  healthy. `unavailable` now degrades the way a dropped poll does —
  `resolvePanelViews` (`src/utils/live/stale.ts`) holds the last CONFIRMED
  panel for five minutes, `LvStaleNotice` says how old it is, and a held panel
  overrides the pill so it cannot claim "Live" over frozen numbers. Only
  `unavailable` is ever held: `not-played` and `no-matchup` are answers from a
  feed we READ, and substituting older scores for either would invent a state
  MFL did not report. The memory is keyed `(week, league)` — the week picker
  swaps the board without remounting, and both leagues have a franchise `0001`
  — and it lives in the island. A cold load is covered server-side since
  2026-12-19 (see "The 20s cache was per LAMBDA" below). Guard:
  `tests/live-stale-fallback.test.ts`.
- **"Icon" is MFL's word, not a size — and only the rung that EARNED a crop
  may be cropped.** The identity ladder (`mfl-live-identity.ts`) has four rungs
  now: a league we run, then **the mark the franchise uploaded to MFL**, then
  the NFL name match, then initials. The uploaded mark sits above the NFL match
  because art an owner chose outranks art we inferred from their name. Two
  things it forced, both load-bearing: the mark goes out through
  `optimizedRemoteImage` (`/_vercel/image`, one width). That config lives in
  `astro.config.ts`'s `imagesConfig` and NOT in `vercel.json`, whose `images`
  block this project never reads — the Vercel adapter writes
  `.vercel/output/config.json` and that is what the optimizer consults. Both
  halves can 400: a width outside `sizes`, or a host outside `remotePatterns`,
  each takes out every mark at once. `REMOTE_MARK_HOSTS` is the single copy of
  that host list, imported by the config AND checked before a rewrite, because
  a franchise mark is an arbitrary URL — only about 1 in 15 in this repo's own
  league exports is on `*.myfantasyleague.com`, and an unlisted host must be
  served as-is rather than through an optimizer that will refuse it, because Archie's league uploaded a **1500×636 PNG of ~400 KB for
  all 99 franchises** into a 1.4rem box; and it is the ONE rung the UI crops
  square (`object-fit: cover`), because a league crest and an NFL club mark are
  drawn to fit and cropping one takes a bite out of somebody's logo. That is
  what `rung` is for on the wire — the renderer cannot tell a banner from a
  crest by looking at a URL. `icon` is MFL's small slot and `logo` its banner
  slot, so `icon` first and `logo` only in its absence is "the smaller of the
  two" wherever a commissioner kept the convention, at no extra request; where
  both hold the same upload there is nothing to choose and the optimizer is
  what bounds the bytes. The mark rides the SAME `TYPE=league` read as the
  names (`readLeagueFranchiseMarks`), which is the only reason a board fanning
  out across every league an owner is in can show them at all. Guard:
  `tests/mfl-live-uploaded-mark.test.ts`.
- **`liveScoring` has TWO shapes and only one of them says who is playing
  whom.** `{"liveScoring":{"matchup":[{"franchise":[…]}]}}` carries the
  pairings; `{"liveScoring":{"franchise":[…]}}` carries the identical scores,
  starters and bench with NO pairings at all. Both parse, every shape check
  passes, and `hasLiveSignal` is true — so the flat shape lands on the one
  combination of the four honest states that is a lie: `no-matchup`, a bye,
  asserted over a viewer who is being scored. TheLeague and the AFL both serve
  the grouped shape, which is why nothing saw this for a year; Archie's
  Fantasy Football League (10105, 99 franchises, two games a week each) serves
  the flat one and told all 99 of its owners they had no game on 2026-09-21
  while MFL's own `schedule` export listed every pairing. So a league that is
  SCORING but came back UNPAIRED now falls back to `TYPE=schedule&W=`
  (`readLeagueSchedulePairings`), inside the shared cross-league read so
  `/broadcast` and MFL Live cannot diverge. Three things that keep it cheap and
  honest: it is gated on `hasLiveSignal` (an unplayed week is `not-played`
  whatever its pairings say, so there is nothing to fix and no read to spend);
  the WEEK in the answer is checked rather than assumed, because pasting
  another week's pairings over a live board is the same confident wrong answer
  the fallback exists to remove; and an empty answer is never cached, for the
  reason every other never-cache-a-failure rule here exists. Guard:
  `tests/live-schedule-pairings.test.ts`.
  **The fallback now lives in `loadLiveScoringPayload` too (2026-09-29),
  and that is the copy that matters for a league we run.** The one above sits
  in `cross-league-live.ts`, so only MFL Live got it; the league board, the
  homepage live hero (`buildLiveScoringHeroProps`) and `/broadcast` all read
  through `loadLiveScoringPayload` and would have told Archie's 99 owners they
  had no game the moment `features.liveScoring` was flipped. A REGISTERED
  league needs no owner cookie: `readRegisteredSchedulePairings` reads the
  committed `mfl-feeds/<year>/schedule.json` first and a public
  `TYPE=schedule&W=` only when the disk copy lacks the week. Same gates
  (`ok`, `hasLiveSignal`, no pairings yet), same week check. The pairings ride
  inside the 20s payload cache, so a poll costs nothing extra, and MFL Live's
  cookie read no longer fires for a registered league (it arrives paired).
  Guard: `tests/archies-live-scoring.test.ts`.
- **A 99-matchup board gets a division picker; every other board is
  unchanged.** `buildPanelGroups` (`utils/live/board-groups.ts`) stamps
  `LivePanel.groups` only for a league whose config declares
  `structure: 'divisions'` (Archie's). The stamp happens in
  `assembleLeagueBoard`, which serves BOTH the page and the poll route. The
  island replaces its board wholesale on every poll, so groups added at SSR
  only would vanish on the first tick. The viewer's own games stay above the
  chips and are never filtered. A division shows every game with a team FROM
  it (a third of Archie's games cross divisions), and a stale or unknown pick
  shows All rather than nothing.
- **Every failed MFL read now says why, and one league-week is read once per
  20s.** Before that, timeout, refused connection, HTTP error, HTML-under-a-200
  and an MFL `error` key all collapsed into the same silent `ok: false` — the
  only evidence the 2026-09-20 failures happened was the screenshot, which is
  the same "no failing entry next to the page render" signature as 2026-09-09.
  Two things also made those failures likelier: nothing was cached, and the
  `playoffBrackets` export was fetched EVERY week, so one board poll cost two
  MFL requests per league at a 25s cadence per tab per device — against a host
  that answers a client it considers noisy with an HTML page under a 200. The
  bracket read is now gated to `PLAYOFFS_START_WEEK - 1` and up (one week of
  slack, deliberately), and `loadLiveScoringPayload` memoizes a SUCCESSFUL read
  for 20s. Never cache a failure: that pins an outage in front of every reader
  sharing the process, which is what `PROJECTION_EMPTY_TTL_MS` and
  `/api/nfl-game-detail`'s never-memoize-a-partial-read rule each exist to
  avoid. The cache is process-level, so a suite asserting on WHICH URL was
  fetched must call `clearLiveScoringPayloadCache()` per case or it tests its
  own ordering. Guard: `tests/live-scoring-read-load.test.ts`.
- **The 20s cache was per LAMBDA, and that is what kept failing (2026-12-19).**
  Playoff Saturday, Week 15: TheLeague's Live Scoring said "Couldn't read this
  league" for minutes at a time while MFL answered an outside client in ~3s.
  The logs showed our reads timing out at 8s, failing to connect and getting
  the HTML throttle page, from pdx1, sfo1, iad1 and cle1 at once — each region
  a cold cache, so the request rate scaled with VIEWERS. And a playoff-week
  refresh was 8 requests for TheLeague (liveScoring + the bracket list + all
  six brackets, three of which had not started), which is why it clustered on
  playoff Saturdays. Three rules now, all in `loadLiveScoringPayload`:
  (1) the read is SHARED through Redis (`mfl:live:v1:*`) — a copy under 20s
  is served as is, otherwise one server takes a 15s `SET NX` claim and
  refreshes while everyone else serves the copy; the claim is never released
  early, so it is also the site-wide floor between two MFL reads of one
  league-week, including after a failed one (no instant-retry spiral);
  (2) when MFL refuses, the last good copy is served for up to
  `STALE_HOLD_MS` with `heldSince` set, which rides onto `LivePanel.heldSince`
  so a FRESH page load shows the scores with `LvStaleNotice` instead of the
  error card (the island hold could never reach a cold load); (3) brackets
  that have not started by the week are never fetched, and a week's bracket
  games are cached 5 minutes (complete reads only), so a steady-state playoff
  refresh is ONE request. No Redis degrades to the old per-process behaviour.
  A new `liveScoring` reader outside the listed exceptions fails the scan.
  Guard: `tests/live-scoring-shared-read.test.ts`.
- **A page must never fetch its OWN API to render itself.** The live-scoring
  page's SSR first paint called `https://<our domain>/api/live-scoring?…` —
  our own edge, over the public internet, from inside the render. On
  2026-09-09 that hop stopped landing and the board printed "Scores will
  appear here when games begin" over a live slate: the assembler got
  `ok: false` with zero matchups, which is not even the offseason sample's
  trigger (that needs `ok`), so nothing downstream could tell "the feed is
  off" from "we could not reach ourselves". It was invisible in the logs too —
  a request blocked at the edge never reaches the route, so there is no failing
  entry next to the page render, only a page render with no API call beside it.
  `loadLiveScoringPayload` (`src/utils/live-scoring-source.ts`) is now the ONE
  implementation of the fetch + playoff-bracket merge; the route is a thin
  wrapper over it and the page calls it in-process. A server that already knows
  the league's registry host has nothing to gain by asking itself for what it
  can read directly. `tests/live-scoring-self-fetch-guard.test.ts` pins it.
- **`isLive` may set the CADENCE; it may never decide whether to poll.**
  `props.isLive` is `getDailySlot(now).slot === 'live-scoring'` — a HERO
  schedule that knows Thursday, Sunday and Monday and nothing else. The 2026
  season opener was a WEDNESDAY night game, so the flag was false and
  `useLiveScoring`'s `if (!isLive) return;` meant the board never asked MFL for
  a score all game: whatever the server rendered was what you got until you
  reloaded. The MFL poller now runs in every mode except the bundled sample
  (where a live fetch would overwrite the replay), and its interval comes from
  `shouldPollLive(nflSlate, props.isLive)` — the real NFL clock, which a flexed
  kickoff or a midweek game cannot surprise. Same guard test.
- **A `host=<hostname>` param on a public URL reads like SSRF to a WAF.** A
  since-removed pre-kickoff health check probed both leagues' live-scoring
  routes from a GitHub runner and got HTTP 403, with NO matching entry in the
  app's Vercel runtime logs — blocked at the edge, never reached the route,
  while the param-free `/api/nfl-scoreboard` probe from the same runner in the
  same second passed. The same URL from a residential IP returned 200, so it
  scores on datacenter-IP + payload together. Any future automated probe: don't
  put a hostname in a query string the caller controls; name the league and let
  the server resolve it.
- **An UNPLAYED week is a full payload of zeros, not an error.** MFL answers
  `liveScoring` for a week that has not happened with a well-formed 200:
  every franchise present, every `score` "0.00", every player listed
  `nonstarter` (no lineup was ever submitted), `gameSecondsRemaining` 0.
  Verified on both leagues at 2026 W10 — 16 and 24 franchises, zero starters.
  Read literally it says "both teams finished on 0.0", and the Sunday Ticket
  board printed exactly that over a game nobody had played. `res.ok`,
  `data.ok`, a JSON-shape check and a franchise COUNT all pass it; only the
  content can tell you. `hasLiveSignal` (`src/utils/live-scoring-snapshot.ts`)
  is the test: **starters**. MFL cannot be scoring a week in which no franchise
  has one, while a real game that is still 0-0 in the first quarter always
  does. A non-zero score anywhere also counts, so a week whose DETAILS
  breakdown is missing but whose totals are real still reads as live. Both
  halves gate on it — `loadLiveSnapshot` server-side, `useLiveScoringFeed`'s
  `resolved` on the client. `tests/live-scoring-snapshot.test.ts` pins it.
- **The liveScoring parse has ONE implementation.**
  `parseLiveScoringPayload` (`src/utils/live-scoring-snapshot.ts`) is pure and
  backs both `/api/live-scoring` and the Sunday Ticket board's server-side
  first paint. It was inline in the route until Sept 2026; a second copy would
  have meant the starter/bench split and the one-element-list collapse each
  living in two places. Don't re-inline it.
- **Sunday Ticket runs the slate on the LEAGUE year and every live call on the
  SEASON year.** The board's games come from `nflSchedule-full.json` (never the
  current-week `nflSchedule.json`, which lags a new week by up to a day) in the
  league-year feed folder, but live scoring is results-shaped, so it takes
  `getCurrentSeasonYear()`. Between Feb 14 and Labor Day the two differ and the
  league year names a season MFL is not scoring. The live layer is additionally
  gated on `isSeasonWindowOpen` so N MFL reads do not fire on every page view
  in July, and the island is gated from OUTSIDE (`{cond && <Island/>}`) rather
  than by an `enabled` prop — Astro ships the hydration bundle for a `client:`
  component even when it renders null.
- **MFL serves no live scoring before Week 1 kicks off.** `getCurrentNFLWeek`
  returns 0 until the Week 1 Thursday, and clamping that up to 1 is what hides
  the gap: a week-1 live-scoring request in the September pre-kickoff window
  fails against a perfectly healthy league. Anything scheduled year-round must
  read the RAW resolver result rather than a clamped week. (The pre-kickoff
  health check that first hit this was removed in Sep 2026 — it posted its
  failures to the league GroupMe.)
- **A split bar takes its props in the caller's RENDER order, and its colour
  from the matchup SIDE, never from its position.** `LvWinProbBar` once drew
  side 1 on the left while both callers passed their LEFT team as side 0, so
  every matchup detail put the left team's score over the right team's share
  (hotfix #1213, Sep 2026). It also coloured by position, which is wrong the
  moment `renderOrder` swaps the pair (MFL Live puts the viewer first when they
  are matchup side 1): each team wore the other's colour. `--t0`/`--t1` belong
  to `matchup.sides[0]`/`[1]` for good, so anything drawn after a reorder must
  be TOLD which one it wears — `side0Tone={first}` on the bar, `var(--t${first})`
  on the rows. The prop defaults to 0, so a caller that drops it still renders
  a plausible bar; only the swapped case is wrong, and only for a viewer on
  side 1. `tests/live-win-prob-caller-order.test.ts` renders both callers in all
  four viewer/order cases against the header they sit under;
  `tests/live-kit-leaves.test.ts` pins the bar on its own.

- **The stat sheet's total is MFL's; its lines are ours, and the gap is said
  out loud.** Tapping a row in the matchup detail opens `LvStatSheet` (bottom
  sheet on a phone, dialog from 640px): each stat with the points it earned
  under that LEAGUE's rules. MFL publishes no per-stat breakdown, so it is
  re-derived: `boxScoreToMflStats` turns ESPN's box score into MFL's own rule
  codes (`PY`, `#P`, `CC`, …) server-side, league-neutral, on
  `PlayerBoxScore.stats`; `/api/live-scoring-rules?L=` reads `TYPE=rules` for
  ANY league id (registry host, else `api.myfantasyleague.com`, which
  redirects — the host is never read from the request); `scorePlayerStats`
  applies them in the browser. Three things it took to match MFL exactly on
  the 2026 W3 census (TheLeague 500/500, AFL 326/326):
  - a combined event (`UY+KY`) is known when ANY part is — requiring both
    dropped every kick returner's yards;
  - two-point conversions exist only in the TD play's PROSE ("X Pass to Y for
    Two-Point Conversion"), credited by exact, unique name against that GAME's
    box score (`parseTwoPointConversion`);
  - each field goal is scored by its own length (`fgLengths`, from the
    scoring plays) — the box score carries only the longest.
  What it must keep: a rule whose stat ESPN does not report is SKIPPED, never
  scored at zero (a "0 first downs" penalty would be charged to a player who
  had six), and the bottom line is the row's own `live`, with
  `total − itemized` on one "Not itemized" line. A league like Archie's that
  scores first downs and 20-yard plays matches less often, by design, and the
  sheet still adds up. DEF gets no breakdown for the same reason it gets no
  stat line. A league with no published rules ("No League Scoring Rules") is
  an ANSWER, cached; a failed read never is. Guard:
  `tests/live-stat-sheet.test.ts`.

## Game odds and weather — one system for every league

A week's spread, over/under, kickoff and stadium weather come from ONE place:
`loadLiveOdds` in `src/utils/coach-data.ts` (ESPN's scoreboard, with
Open-Meteo filling weather ESPN leaves out). Both roster pages reach it through
`src/utils/rosters/live-odds.ts`, and both lineup pages call it directly. A new
league's pages call the same functions; do not fetch the scoreboard's odds or
Open-Meteo anywhere else. Until Sept 2026 there were four copies and the AFL's
never backfilled weather, so the same NFL game showed weather in TheLeague and
none in the AFL. Match a player's club to the map with `oddsForTeam` (it
settles MFL's WAS / JAC against the map's own spelling), not a bare index.
Guard: `tests/nfl-odds-weather-guard.test.ts`.

## ESPN and MFL points are never added together — one source, whole

Owner's rule (Brandon, 2026-12-06): when ESPN and MFL disagree about a
player's points, the board shows ONE of the two numbers, never arithmetic on
both. The ESPN-first overlay (`src/utils/live/espn-overlay.ts`) returns
exactly MFL's `live` or exactly ESPN's `itemized` (the box score scored by the
league's own MFL rules): ESPN's only while it is AHEAD of MFL (a stat MFL has
not scored yet), MFL's otherwise, and MFL's once ESPN's line has sat ahead,
unchanged, for `STALE_MS`.

It used to keep a per-player gap `u = mfl − itemized` and show `itemized + u`,
to carry a bonus the box score cannot see. Any `u` banked while ESPN was the
feed BEHIND was MFL's lead, and ESPN's catch-up was then added on top. Three
patches narrowed the window and it shipped three times: a board opened
mid-game read 170-odd against MFL's 132.8, Zay Flowers read 17.90 against
10.90 (Nov 2026), and Malik Nabers read 9.50 against 4.70 (Dec 6 2026, ESPN
one catch behind MFL while each feed added a catch, which looked like a
confirmed bonus). The cost of the rule: a player with a bonus MFL scores
beyond the box score waits for MFL on his next stat instead of moving early.
Do not reintroduce a baseline, offset or blend. Guard:
`tests/live-espn-overlay.test.ts` (a seeded property test drives random feeds
and fails on any shown number that is not exactly one source's).

The overlay also needs both feeds to describe the SAME moment. It moves a row
and its team's live total to ESPN's number but leaves MFL's "yet to play" and
remaining projection alone, so it is only coherent while the MFL board is
fresh. A phone tab restored from the background held an afternoon MFL board
while the ESPN feed was current (Dec 6 2026: 89.97 live with "Proj 181.75" and
"4 to play" on final games; a defense ESPN cannot itemize stuck at 0). Two
rules: `LiveBoard` refetches the moment the page is visible again
(`visibilitychange`, and `pageshow` from the back/forward cache), and the
overlay is OFF for a board older than `OVERLAY_MAX_BOARD_AGE_MS`
(`boardFreshForOverlay`). Guard: `tests/live-espn-overlay.test.ts`.
