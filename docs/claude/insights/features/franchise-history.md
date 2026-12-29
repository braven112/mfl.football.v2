# Franchise History Pages — Insights

## 2026-12-29 — When two sources disagree on a season, check who played it

**Context:** the config's `ownerHistory` and the owner tenures disagreed on three
teams. We took the tenures as right in all three and shipped them (#1921).

**Insight:** they were right about one (Computer Jocks 2014, now in the config).
The two in Archie's were an id collision: a current owner's inferred id is
franchise id + first year, and a former owner of that franchise id can start the
same year. The Demons (0029 in 2022, 0044 from 2024) took on the Cardinals'
2022-2023 at 0044. Nine pairs shared an id. `tests/owner-history-boundaries.test.ts`
caught it, because MFL's feed still named the 2023 team Cardinals.

**Resolution:** `buildOwnerTenures` never hands out an id twice (the former owner
gets `:former`), and `owner-tenures-data.test.ts` pins it. The config's seasons
must equal `teamSeasons` in every league, so trades, drafts, trophies and badges
cannot drift from the pages again.

## 2026-12-26 — Ask `teamSeasons` which seasons are a team's, never a franchise id

**Context:** the All-Time Teams board showed Chatmaster "Since 2010". They
started in 2004 at another franchise id: an AFL team that changes conference
gets a new MFL id. The franchise page, keepers and pick trades had the same gap.

**Insight:** each of those filtered one franchise id by its latest owner, so an
owner's years at an earlier id fell off every one of them while the owner page
had them all. Six teams in the two main leagues and about half of Archie's.

**Resolution:** `src/utils/league-history/team-seasons.mjs` is the one answer
(season → the id it was played at), read by all of them.
`tests/league-history-team-seasons.test.ts` checks that the franchise page, the
owner page and the all-time teams list the same seasons in every league. The
"All owners" view stays the franchise id's own seasons.

**Follow-up (same day, Brandon: "all leagues will need a single source of
truth"):** the franchises indexes and the AFL homepage card added up their own
careers from `franchise-history.json` or the raw standings, whose seasons come
from the config's `ownerHistory`. That missed Computer Jocks' 2014. They now read `team-careers.mjs`, and the test holds the list of files
still reading a career from `franchise-history.json`. An owner under five
seasons counts BOTH their seasons at another id and everyone's at this one, so
a year can count twice: pass `countedSeasons().stints`, never a year → id map.

## 2026-12-21 — A playoff that MFL never recorded has to be written down

**Context:** the franchise All-Time Team has a "Playoffs only" view. Archie's
playoffs are combined points, so its history has no playoff games to find.
Brandon's rulings: Weeks 15-17 count, and only for teams playing for the title;
lower tiers are like the AFL's NIT.

**Insight:** the field differs by season and only 2025 (bylaws) and 2026 (rule
book, frozen field) are documented. The 2021-2024 fields were inferred by
testing cutoffs against the finishers listed on the league's MFL home pages and
the Weeks 15-17 pairings. The first reading, "every team before 2026", was wrong.

**Resolution:** `src/data/playoff-fields/archies-past.json` lists each season's
teams with its basis; correct a season there. `compute-league-history-players`
keeps the playoff weeks, which the Week 14 cutoff would otherwise drop on the
next rebuild. Also: MFL's `starters.count` can be a range (`1-9`), so read its
top, and cap flex picks at each position's limit.

## 2026-12-20 — A league's late-season pairings can be filler: `realGamesThroughWeek`

**Context:** Archie's plays real head-to-head games Weeks 1-14 only; its
playoffs are combined points and Skins needs no opponent, but MFL keeps
pairing teams through Week 18 and its standings count those "wins". Career
totals, milestones and the Record Book were all carrying filler results.

**Insight:** MFL's `lastRegularSeasonWeek` cannot be trusted as "last real
week" for a league whose format lives outside MFL. Brandon's ruling: history
counts real games only.

**Resolution:** registry `realGamesThroughWeek` (Archie's: 14).
`compute-franchise-history` recounts W-L-T from the schedule and points from
weekly results through that week (replacing MFL's standings record), and
`compute-league-history` drops later games, so the ledger, owner tenures and
League History dataset agree. Column helpers (`team-history.mjs`,
`league-records.mjs`) take the same week so an article never quotes a number
the History pages contradict. Points scored in filler weeks are excluded too,
so a playoff-week score cannot set the all-time week record.

## 2026-10-25 — A head-to-head record has one source, and it is not `matchupHistory`

**Context:** Brandon caught one rivalry reading 16-14 on the index and 13-14 on
its page (PR #1489). Fixing those two pages left every other surface on
franchise-history.json's `matchupHistory`.

**Insight:** `matchupHistory` counted consolation games and stored each game
twice, each copy resolving its own side's owner history, so it disagreed with
the rivalry pages on 83 of TheLeague's 114 pairings and 139 of the AFL's 218
(41 AFL pairings disagreed with themselves). Matchup previews, the
schedule-release column, the Owner Map and Archie's front page and Top Rivals
all printed from it. It was also keyed by franchise id, so Archie's, which
renumbers teams, credited one owner with results against an id's earlier holder.

**Resolution:** league-history/rivalry.mjs is THE definition: the games the
two CURRENT owners played each other, from whichever slots they held, regular
season and playoffs, consolation left out (`rivalryPairs`,
`headToHeadMeetings`, `rivalEntries`, `rivalrySeries`). Every caller reads it
from league-history.json, which now rides the derived chain (it reads the
ledger and the tenures) so the node scripts never read a stale copy, and every
league with a franchise history gets one, Archie's included.

**Evidence:** `tests/head-to-head.test.ts` pins the rule and the three views'
agreement on every league's real data; `tests/head-to-head-source-guard.test.ts`
fails on any `matchupHistory` read outside its producer and the rivalry route's
round labels.

**Recommendation:** A new surface that prints a series asks rivalry.mjs. Never
tally games at a call site, from any file.

## 2026-10-09 — A franchise id is not an identity in a league that renumbers

**Context:** The derived chain warned "standings name franchise 0100, which is
not in the league config" for Archie's. The fix looked like one config entry.

**Insight:** 0100 was the SeaBirds in 2023–2024; they are 0048 from 2025, and
0048 was the Mavericks 2022–2024. MFL renumbered 33 of Archie's 99 current
teams across 2021–2026, so `buildAttributor` — which credits a season to the
id it was played under unless `ownerHistory` says otherwise — was mixing teams
on every franchise page, and the warning was the one visible symptom. Two
further id-shaped assumptions surfaced behind it: a claimed or unclaimed
season was LABELLED with whoever holds the id today (the Assassins' 2021 read
"Chickens"), and owner-tenures grouped unclaimed seasons per id, so one
departed team that moved ids split in two while one id's seasons from three
different departed teams merged into one "former owner".

**Resolution:** `scripts/derive-owner-history.mjs` writes each current team's
`ownerHistory` (by MFL owner when commissioner access covers every season,
else by exact team name); a season's label falls back to MFL's own name for it
only where no config era exists, so TheLeague and the AFL are byte-identical;
the registry's `renumbersFranchises` groups departed teams by name. Archie's
2026 co-commissioner login names 2026 owners only, so the shipped answer is
the conservative name join: 138 of 467 seasons stay unattributed rather than
guessed.

**Rule:** before trusting a new league's history, survey the feeds' names per
id; see `docs/claude/rules/package-leagues.md` § Franchise pages.

## 2026-10-04 — the AFL's franchise pages are the shared ones

`src/components/shared/franchises/FranchisePage.astro` and
`FranchisesIndexPage.astro` now render the AFL's franchise pages and, next,
package leagues' (TheLeague's stay its own, by the owner's call). The shared
page reads the league's `franchise-history.json` and `owner-tenures.json` as
props; the AFL's own competition comes in through slots and a component prop:
its tier pill, trophy summary and trophy wall (`afl-fantasy/AflFranchiseTrophies`)
and its card title badges (`afl-fantasy/AflFranchiseCardBadges`). The identity
lineage (`nameEras`) is built in the route, because the AFL's comes from its
ownerHistory claims and award attribution. Moved with SSR output identical
(five franchises + index) and screenshots pixel-identical.

Trap found on the way: an HTML comment (`<!-- -->`) inside a JSX expression
compiles, then fails the TypeScript transform, and the dev server answers the
route with a silent 404 — no error in the log. Check a moved component by
compiling it with `@astrojs/compiler` and running the output through esbuild.


## 2026-09-29 - A data test that replays the LIVE season races the roster sync

**Context:** Main went red on `tests/division-strength-data.test.ts` ("builds a season that is under way"). Roster sync had committed 2026 `schedule.json` with 6 games played, while the committed `season-ledger.json` still held 4. Hotfix #1269 carried a chain recompute to get green; follow-up #1270 F2 asked which lane should own it.

**Insight:** No lane was at fault. `buildLeague` replays EVERY ledger year against that year's `schedule.json`. The live season's schedule is rewritten on the sync cadence, but the ledger only moves when the daily derived-chain lane runs. So any test that calls `buildLeague` on the committed files is a race against the sync. After every game day it was red for up to a day, on main and on every PR. It was the only chain suite affected: all eleven chain guard suites at the red commit failed that single test.

**Resolution:** The test now simulates "in progress" on the newest FINISHED season (the newest year with a `wonDivision` row) and cuts every later year from its scratch ledger. A finished season's schedule never moves again. Freshness stays the chain lane's job: `recompute-derived-chain.mjs` fails its own run on the replay invariant before it commits. Two alternatives were rejected. Having roster sync dispatch the chain costs a production build per result commit. Recomputing the chain inside roster sync means touching the hottest workflow and adding a feed-merge commit for milestone posts.

**Rule:** A committed-data test must never compare two files written by different lanes on the in-flight season. Pin it to a finished season, or compare files one lane commits together.

## 2026-09-15 - The derived chain had three partial committers; now one script commits it whole

**Context:** follow-up to the milestone entries below. `franchise-history.json`
and `season-ledger.json` (one run) → `owner-tenures.json` →
`division-strength.json`, and their data tests demand row-for-row agreement.
The Schefter nightly committed TheLeague's history alone, `fetch-owner-names.yml`
committed tenures + division strength on top of whatever ledger was on disk, and
NOTHING committed the AFL's history or ledger. The first in-season nightly would
have failed `season-ledger.test.ts` on main. That nightly had been down since
09-11 on an unrelated npm ERESOLVE, which hid the problem.

- **The AFL was already stale, not just at risk.** `compute-division-strength`
  replays the live `mfl-feeds/<year>/schedule.json`, which roster-sync commits
  every few minutes. On an untouched tree it rewrote both leagues'
  division-strength (AFL: `latestPlayedYear` 2025 → 2026, plus an empty 2026
  membership era) against ledgers whose 2026 rows still said
  `seasonNotStarted`. A producer that reads a live feed lets its committed
  inputs go stale without anyone touching them.
- **Relaxing the tests was the wrong fix.** Regenerating the WHOLE chain from
  the week-1 feeds passes all 12 suites that read it (413 tests); only a
  partial commit fails. The tests were right, and the lanes were wrong.
- `scripts/recompute-derived-chain.mjs` owns the order (every league's history,
  then tenures, then division strength). It also owns the commit list
  (`--print-outputs`, whose feed paths come from the registry) and the gate
  (`--print-guard-tests`). `.github/workflows/derived-history-chain.yml` runs it
  daily, gates, and commits through `commit-feed-and-push`.
  `backfill-historical-feeds.yml` and `fetch-owner-names.yml` call the same
  script, and the speculation job no longer touches history.
- **The milestone baseline is now mechanical.** With `--emit-milestone-posts`
  the script refuses to run if any `franchise-history.json` already differs
  from HEAD, since the diff would then be against a snapshot nobody committed.
  Every lane that commits the snapshot passes the flag, so
  `diffNewAwards(main, regenerated)` happens in the run itself instead of being
  a step someone has to remember.
- **Timestamp-only rewrites are restored.** Every producer stamps
  `generatedAt`, and the nightly had committed a 2-line `franchise-history.json`
  diff every day, each one triggering a production build. Verified by
  committing a regenerated chain and re-running it: all six rewritten files
  were restored, division strength was already `unchanged`, and there was
  nothing to commit.
- `tests/derived-chain-lane.test.ts` fails on any workflow that runs a chain
  producer directly, names a chain file, or commits before gating. `prebuild`
  still recomputes the chain without committing, which is fine because nothing
  it writes reaches git.
- **Committing by hand:** start from main's derived files, run
  `node scripts/recompute-derived-chain.mjs --emit-milestone-posts` and then
  `pnpm vitest run $(node scripts/recompute-derived-chain.mjs --print-guard-tests)`,
  and commit every path `--print-outputs` lists, the feed included.

## 2026-09-15 - Division titles waited for a finished season; season BADGES did not

**Context:** One week into 2026 the feed carried "Music City Mafia closed 2026 at
the bottom of the standings", plus a top-seed and a scoring-title post for the
week-1 leader. Reproduced by running `compute-franchise-history.mjs` against the
week-1 standings feed: three `sf_milestone_*-y2026` posts.

- `isSeasonComplete` (`scripts/lib/theleague-season-complete.mjs`) gated
  division titles and playoff appearances, but `scripts/badges.mjs` read
  `regSeasonRank` / `pointsFor` straight off the in-progress year. Any
  single-season verdict built from a mid-season table is wrong, and the
  milestone diff makes it AUDIBLE, not just a stale chip.
- The gate now rides `yearSummaries[].seasonComplete` into
  `buildBadgeContext` (`ctx.incompleteYears`) and is applied ONCE in
  `computeBadgesFor` for every `tier: 'season'` badge, plus the two context
  aggregates (scoring champ, highest-scoring season). A new season badge
  inherits it without remembering to.
- Single-GAME records are deliberately not gated: a played game is final.
- `tests/badges-season-complete.test.ts` pins it.

## 2026-09-15 - Follow-up: milestone posts were written by the BUILD, not by a commit

**Context:** follow-up to the entry below (#1091). The three week-1 posts were
live on theleague.us and in no commit. `prebuild` runs
`compute-franchise-history` on every production deploy, and Phase 5 prepended
milestone posts to the DEPLOYED feed with the build's timestamp.

- Emission is now opt-in: `--emit-milestone-posts`
  (`resolveMilestoneEmission`, `scripts/lib/franchise-milestone-posts.mjs`).
  Only the workflows that commit the feed beside the snapshot pass it. At the
  time those were `schefter-trade-speculation.yml` and
  `backfill-historical-feeds.yml`; today it is the three lanes that call
  `recompute-derived-chain.mjs` (see the entry above).
  Default-OFF so a new caller (prebuild, a local run) cannot re-split git from
  production by forgetting a flag. A local recompute no longer dirties the feed.
- Cost: a newly earned badge shows on the franchise page at the next deploy but
  its Schefter post waits for the nightly (≤ 24 h). Accepted — the post is then
  in git and removable with a commit.
- `tests/milestone-emission-lane.test.ts` pins both halves: the build path never
  passes the flag, the committing workflows always do (a flag nobody passes
  would kill the lane silently).
- **Before committing a regenerated `franchise-history.json` by hand, run
  `diffNewAwards(mainSnapshot, regenerated)`.** The snapshot is the milestone
  diff's baseline: any award in it that the nightly has not posted is never
  posted. (Now enforced by `recompute-derived-chain.mjs --emit-milestone-posts`,
  per the entry above.)
- **And don't commit it alone.** `season-ledger.json` (same run),
  `owner-tenures.json` and `division-strength.json` are derived from it and
  their data tests demand row-for-row agreement. Regenerating only part of the
  chain fails `season-ledger.test.ts` or `division-strength-data.test.ts`.
  **Resolved** by the single chain lane in the entry above.
- The badge unit test fed `seasonComplete` in by hand, and the gate reads a
  missing field as complete — so renaming the producer field would stay green.
  `tests/franchise-history-season-complete-data.test.ts` now checks the
  committed snapshot against `isSeasonComplete`, with `generatedAt`'s year as
  the clock. It skips snapshots generated before #1090 merged (they cannot
  carry the field); `generatedAt` only moves forward, so it cannot skip again
  once a post-hotfix snapshot lands.
- **A skipped data test is not coverage.** Until that snapshot lands, the live
  check is `tests/franchise-history-producer.test.ts`: `--output-root=<dir>`
  re-roots every write (and the snapshot + feed read back for the diff) into a
  temp dir, so the test runs the REAL producer in under a second — both flag
  states on byte-identical inputs, plus the emitted `seasonComplete`. Reach for
  `--output-root` before hand-building a fixture of this script's output.

## 2026-09-05 - Five copies of the ownership boundary became one, and the proof was a dump, not a screenshot

**Context:** PR 3 of `docs/plans/owners-feature.md`. `compute-franchise-history.mjs`,
`afl-awards.ts`, `franchise-eras.ts` and the AFL franchise page each carried
their own "when did the current owner take over" walk-back, and the awards
copy lacked the `ownerEra` clause. They agreed only because no AFL team used
`ownerEra`. All of them now call `inferCurrentOwnerSince` / `buildAttributor`
in `src/utils/owner-tenures.mjs`.

**Insight:** a "zero user-visible change" refactor of a function that feeds
three committed artifacts and two pages is cheapest to prove at the FUNCTION
level, over every real input, rather than by rendering pages.

- **Dump every boundary output over every (slot, year) before touching
  anything.** One `vite-node` script called `buildFranchiseEras`,
  `renderedEraStarts`, `buildHistoricalIdentities`, `attributeAwardYear`,
  `getCurrentOwnerSince` and `attributeSeason` for every team and every ledger
  row in both leagues (plus an unknown id and every slot × 2003-2026 for the
  awards path) and wrote ~120 KB of JSON. After the migration the file was
  byte-identical. That is a stronger statement than two screenshots of two
  franchise pages, because it covers every page and every year at once, and it
  costs seconds to re-run.
- **`generatedAt` is the only line a no-op regenerate should move.** Both
  leagues' `franchise-history.json` and `season-ledger.json` differed from the
  committed copies by exactly that line after `pnpm compute:franchise-history`
  and `--league=afl`. Discard the timestamp-only diff (`git checkout -- data/`)
  rather than committing it — a derived-file commit with no content change is
  noise the next rebase has to carry.
- **Unify on the PREDICATE, not on a grouping key.** `franchise-eras.ts`
  grouped adjacent history entries by a key (`era:N` else `name:x`), the
  walk-back used a predicate (`sameName || sameEra`). Those differ when an
  `ownerEra` entry sits next to a same-name entry without one. Real config
  never hits that case, so switching the grouping to the shared predicate was
  a no-op today and closes the gap for the day it isn't. The exported
  `entriesShareEra` is deliberately narrower than `entriesShareTenure` — a
  rebrand group or punitive rename bridges a TENURE but starts a new ERA and
  has always stopped the walk-back; widening it would move the attribution
  boundary of every slot with a punitive rename.
- **The behavioural parity test could never see the divergence it existed to
  guard.** It compared outputs on the real config, and the real config was the
  one place the two copies agreed. `tests/owner-boundary-parity.test.ts` now
  has a structural layer too: the three former copies must import
  `owner-tenures.mjs`, must call it, and must not contain a walk-back
  signature. A re-forked copy fails the day it is written. Beside it, a
  synthetic 0003 with the era run AT the boundary shows the clause is worth
  three seasons (2012 vs 2015) — the real config only exercises it, it never
  differentiates on it.
- **Fail-closed was the one behavioural difference, and it was the awards
  copy that had it right.** `attributeAwardYear` returned null for an unknown
  or null franchise id; the compute script's copy returned the id back. The
  shared attributor now fails closed. Nothing changed on disk because no
  ledger row names an unknown slot, but it is the correct default for a
  function whose callers include award rows typed by hand.

## 2026-09-05 - An award's `franchiseId` says who gets CREDIT, not who WON — without the winning slot a departed owner's title reaches no page

**Context:** PR 4 of `docs/plans/owners-feature.md`, the award-badge half.
`awards-history.json` had 192 rows and 59 of them carried `franchiseId: null`
— a departed owner — with nothing else to place them by. So AFL owner pages
showed only the trophies `yearSummaries` happens to carry and none of the
league's own award slugs (conference titles, the NIT, the tier champions), and
a former owner's championship appeared nowhere on the site.

**Insight:** the ledger's `franchiseId` answers "which current franchise gets
this on its trophy wall" and is null on purpose for anyone gone. That is the
right field for a franchise page and the WRONG key for an owner page, which
needs the raw `(slot, year)` — the same key `divisionWinners[].sourceFranchiseId`
and the raw ids in `yearSummaries` already use. Pre-2016 the two are routinely
different franchises (2007's champion was slot 0007 that season, 0021 today),
so no amount of reading `franchiseId` recovers the slot. Every row now carries
`sourceFranchiseId`, and `owner-tenures.mjs` attaches awards with the existing
`owns(slot, year)` shape into `totals.awards`.

Three things about the producer that were not obvious from the diff:

- **`manual:*` rows never pass through the enrichment.** The merge in `main()`
  keeps them untouched by design, so stamping the field in `computeYear` alone
  left every hand-curated row (all 23 pre-2016 titles) without a slot. A
  `backfillSourceSlots` pass resolves those by the row's CONTEMPORANEOUS name
  in that season's own `league.json`, loosely normalized and required to be
  unique. Pre-2016 a row's `franchiseId` is an owner pointer, so it is used
  only to recover the name that owner wore that year (2005's al-champion is
  recorded as "Smokane FC", a name 0001 adopted in 2006; the 2005 feed says
  "Smokane"). All 38 preserved rows resolve; a row that does not is warned
  about and fails `tests/afl-awards.test.ts`, never silently dropped.
- **`--offline` is enough and idempotent.** The offline run was byte-stable
  before the change and is again after: the pass touches only rows with no
  slot, so a second run is a no-op. The 2016+ bracket rows the offline run
  cannot re-derive get their slot from `franchiseId`, which is owner-stable
  from 2016 on.
- **The gate is the file, via the registry.** `loadLeagueInputs` reads
  `<league.dataPath>/awards-history.json` and returns an empty list when it is
  absent — the same structural skip that keeps best-ball-1 out of the pipeline.
  TheLeague's file gains an empty `awards: []` per owner and nothing else.

Two rendering facts worth keeping:

- **The badge chips are ADDITIVE to the 🏆 / 🛡 chips, not a replacement.**
  `yearSummaries` and `awards-history.json` are not the same set: 2003's six
  division winners exist only in franchise-history (the awards script starts at
  2004 because MFL recorded no division play that year), and 2003's champion
  exists only in the awards ledger. Replacing one with the other loses a row
  either way.
- **Whitespace inside an `.era-award` chip renders.** Splitting the chip's
  markup across lines to add the optional badge `<img>` put a visible space
  inside the padding on TheLeague's franchise page — caught by diffing the
  rendered HTML against main before and after. The chip is one line on
  purpose, and both franchise pages render byte-identically apart from the
  unused `.era-award-badge` rule in the component's stylesheet.

Verified: 192 of 192 rows land on exactly one owner and the sum of
`totals.awards` across owners is 192; conservation counts unchanged (320 /
576); `pnpm test:unit` 345 files / 8761 tests, `pnpm test:types` at 1764.

## 2026-09-01 - Retiring a team's artwork into an era touches FOUR derived files, and none of them are the ones /publish-assets names

**Context:** The Gridiron Geeks got new art (white facemask → orange) as their
2026-forward identity, so the 2014-2025 look had to become an era of its own.
Config edited, assets installed, `sync-theleague-assets.mjs` and
`measure-crest-contrast.mjs` run, all 304 test files green. The franchise page
still served today's crest on all twelve retired seasons.

**Insight:** `/publish-assets` lists three generated downstreams — the crest
manifest and the two asset registries — and that list is correct *for a logo
swap*, which is what that command is scoped to. Retiring art into a `history[]`
era moves a fourth chain the command never had reason to mention, because a
plain swap does not touch eras:

```bash
pnpm run compute:franchise-history   # season-ledger.json + franchise-history.json
pnpm run compute:owner-tenures       # owner-tenures.json  (reads the two above)
pnpm run compute:division-strength   # division-strength.json (reads tenures)
```

Each of those bakes a **resolved icon path per franchise-season** at compute
time. `getTeamIdentityForYear` is never consulted at render time for these
pages, so a stale path is not re-resolved — it is served. And the failure is
silent in every channel that normally catches things: the JSON is valid, the
file exists, the image 200s, and no guard test compares a derived row against
the config it came from.

This is the **third** entry in this file about the same bug class (see the
2026-08-25 fold bug and the `dominantIdentity` one under it). The shape repeats:
identity rows assembled ahead of time keep serving artwork that was correct when
the row was written. A stale-but-valid local path is the worst possible input
here — it looks healthy and wins.

**The check is a grep against a sibling, not a screenshot.** Pick a franchise
that already has a retired era and compare crest filenames in the served HTML:

```js
const t = await (await fetch('/theleague/franchises/0013')).text();
[...t.matchAll(/([a-z0-9_]*geeks[a-z0-9_]*\.png)/gi)]   // want geeks_2014_*  ×12
```

0001 served `pigskins_2013_icon_circle.png` twelve times; 0013 served
`geeks.png` seventeen times and the history file zero. That one-line difference
is the whole bug, and it is invisible in the config diff.

**The trap underneath it: an era can point at the LIVE asset path.** Before this
change 0013's era carried `icon: /assets/theleague/icons/geeks.png` — the file
about to be overwritten. Dropping the new art in place would have retroactively
repainted 2014-2025 with a helmet those seasons never wore, and left the two
eras indistinguishable. The fix is a snapshot copy first
(`history/geeks_2014_icon_circle.png`, `history/geeks_2014_banner.png`) plus an
`eraLabel`, which is what `throwback-settings.astro` renders to tell apart eras
that share a name.

**Five teams are still in that state**, so the trap is live for whoever gets art
next — Maverick, Music City Mafia, Computer Jocks, Cowboy Up, Running down the
Dream. Enumerate before editing, never from memory:

```bash
node -e "const c=require('./src/data/theleague.config.json');
for(const t of c.teams) for(const h of t.history??[]) if(h.icon===t.icon) console.log(t.franchiseId,t.name)"
```

**The wordmark banner takes the swap in place when the silhouette is unchanged.**
New art that only recolors is pixel-identical in alpha (checked: 0 pixels differ
either way, same bbox), which means the 950×158 banner does not need re-drawing
— the new crest composites over the old one and covers it completely. Recover
the placement by template-matching the 400px crest against the banner over
scale and offset; the Geeks fit was 160px at (446, −2). Verify by compositing
the OLD crest back at that fit and diffing: only thin anti-aliasing edges should
light up, never a solid blob. Do NOT do this when the new art changes the
outline — the old keyline will halo out from under it.

**Confidence: High** — 12 season rows verified serving `geeks_2014_icon_circle.png`
in the running app, hero serving the new banner, all 8 asset paths 200; icon
derivation confirmed as a plain lanczos downscale against the shipped pair
(1.30 / 0.36 mean channel diff) before generating anything.


## 2026-08-27 - Naming an anonymous owner touches ONE field; the slug rename is a different, riskier edit

**Context:** Brandon named the AFL's Reckless (own-0097, slot 0016, 2005-2006)
as Kevin Smith — the ninth of the seeded-anonymous entries to get a name, and
the smallest possible version of this edit. It still had two forks in it that
the registry's own precedent answers inconsistently.

**Insight:** two fields look like they should move with a new `displayName`,
and neither should.

- **`slug` stays frozen.** `docs/plans/owners-feature.md` is explicit — the
  slug is seeded as `kebab(dominantIdentity)-firstYear` and frozen; a nicer URL
  later is a *separate, deliberate* edit that must push the old slug into
  `previousSlugs` so `resolveOwnerDetail` keeps redirecting. The registry reads
  as if renaming is the convention (own-0045 `a-bruin-pegs-me-2007` →
  `ross-lawrence`, own-0060 → `shawn-klezovich`), but both of those are CURRENT
  cross-league owners whose pages get linked by name. The closest analog to a
  former AFL-only owner is own-0099 Mark Fowler, who kept `the-bandwagon-2005`.
  Match Fowler, not Lawrence — a slug rename on a published former-owner page
  buys nothing and costs a redirect you have to remember to add.
- **`seededFrom` is not re-stamped.** It records where the *entry* came from,
  not where the *name* came from. own-0045 and own-0060 are named humans still
  carrying `inferred:identity-split@2026-08-24`, which is correct and is what
  `tests/owners-registry.test.ts` documents ("a human naming a seeded person is
  fine and expected"). own-0099's `human:brandon@` stamp is the odd one out.
  The plan doc settles it in four words: *add a name later — nothing else
  changes*.

**What the edit actually is:** set `displayName`, then run BOTH computes —
`compute-owner-tenures.mjs` and `compute-division-strength.mjs` — and commit
every derived file they touch. The tenures diff should be exactly two lines per
owner, `displayName` and `title`, with `dominantName` unchanged: the person's
name headlines the page while the team identity keeps supplying the crest and
the era art. A third changed line in THAT file means something else moved.

**`owner-tenures.json` is not the only derived file carrying the name.**
`compute-division-strength.mjs` copies `owner.title` onto every owner row it
writes — six rows for one owner here — so naming someone in the registry and
regenerating only the tenures leaves `division-strength.json` holding the old
value.

**Be precise about what that does and does not break, because the obvious
story is wrong.** It is NOT a visible mislabel. Per the `title` entry below,
Strength of Division deliberately labels by team, and
`DivisionStrengthPage.astro` resolves a row as
`latestNameMedium ?? latestName ?? title ?? slug` — `title` is the third
fallback and `latestName` is always populated, so a stale `title` renders
nowhere. Verified on the PR preview: the AFL division page shows "Reckless"
13 times and "Kevin Smith" zero times, which is the CORRECT output both
before and after the fix.

What it actually is, is artifact drift: a committed build artifact that no
longer matches its own generator. That still has to be fixed, because the next
person to run the compute for an unrelated reason picks up somebody else's
six-line diff and has to work out whether it was deliberate. Regenerate both,
commit both, and the diff always belongs to whoever caused it. Note that
`tests/division-strength-data.test.ts` passes with the file stale — nothing
guards derived-vs-generator, so this class is invisible until someone
regenerates.

The same chain has to hold anywhere a name can land. `fetch-owner-names.yml`
recomputed only the tenures and listed only those paths in `add-paths`, so the
bot could commit a name and leave division strength drifted on its own
schedule; it now runs both computes and commits all four derived files.

**Still anonymous (AFL, 6 left):** `chieftans-2003`, `italian-stalions-2003`,
`the-vandalizers-2003` (also held 0004 in 2004), `red-dawn-2004`,
`the-a-team-2004`, `habanero-s-2005`. (`reckless-2005` → Kevin Smith and
`whitman-s-wonders-2011` → Adam Inman were named in this PR; the count moves
every time one lands, so re-derive it rather than trusting this line.)

## 2026-08-25 - Slot-change inference splits ONE owner into two, and a name is what makes it visible

**Context:** `/owners` shipped with 85 tenures MFL had no name for. Filling
them in by hand turned up something the derivation could not have flagged on
its own: thirteen of those "people" were one owner recorded twice. Tom
Flanagan renamed NOSX to Brady's Bastards in 2009 and became two strangers,
one of them holding the 2012 title. Shane Fitch became Level 3 Inception and
lost eight seasons and a ring to his own alter ego. Jomar's Computer Jocks
moved from AFL slot 0018 to 0005 in 2015. Jesse Schuffenhauer played 2003-04,
left, came back in 2023 and was greeted as a new arrival.

**Insight:** ownership is inferred from a franchise SLOT changing hands, so
two events are indistinguishable from a handover and both produce a false
split:

- **a rename in place** — same slot, same person, new team name;
- **a slot move** — same person, same team name, different slot, which the
  league does whenever it restructures divisions.

Neither is rare. Thirteen splits across 128 owner records is ten percent of
the board, and every one of them silently halved somebody's career.

**Why it stayed invisible:** an anonymous owner is rendered by team name, and
two records reading "Blitzkrieg" and "Blitzkrieg" look like two teams that
happened to share a name. It is only when a human puts the SAME PERSON'S NAME
on both that the duplicate becomes obvious. The data was wrong the whole time;
the names are what made it legible. Expect the same class of bug anywhere an
entity is identified by a slot rather than by a person.

**What to do about it:**

- **Exact team-name matches across two owner records are a merge candidate,
  not a coincidence — but it is a CANDIDATE, not proof (see the Baccam
  correction below).** Five of the thirteen were found by normalizing identity
  names and looking for collisions. `tests/owner-tenures-data.test.ts` now runs
  that scan on every build: two owner records sharing a team name fail the
  suite, with an allowlist for the genuine cases (co-owners of one shared team
  are excluded structurally, via `coOwners`, so a new shared team needs no
  entry).
- **Merge into the EARLIER record.** Owner slugs are `<team>-<firstYear>`, so
  the earlier slug stays correct for the merged span. The later slug goes into
  `previousSlugs`, and `resolveOwnerDetail` redirects from it
  (`src/utils/owner-detail.ts`), so no published URL breaks.
- **Seasons must not move.** A merge relocates franchise-seasons between
  HOLDINGS; it never creates or destroys one. TheLeague held at 320 and the
  AFL at 576 across all thirteen — the conservation assertion in
  `tests/owner-tenures-data.test.ts` is what proves it, and the owner-count
  fixture beside it has to be updated by hand each time.
- **Cross-league is NOT a merge.** Five people own teams in both leagues. The
  repo models that as one registry person PER LEAGUE sharing a `displayName`
  (Jomar is the original precedent), because merging would put one league's
  team name in the other league's owner URL. Watch for spelling drift across
  the two — MFL let Jim Shea enter himself as "James Shea" in one of them, and
  two spellings render as two people.

**Regenerating beats rebasing.** Twenty-seven commits of regenerated
`owner-tenures.json` conflict on the first rebase hop. `owners-registry.json`
is the source of truth and the derived files are a build artifact: reset the
branch to `main`, replay the registry, re-run
`scripts/compute-owner-tenures.mjs`, commit once. Same end state, no
hand-merging of machine-written JSON.

## 2026-08-25 - A shared team name is a merge CANDIDATE, and MFL's owner name is not proof

**Context:** the guard test from the entry above earned its keep within the
hour, and then immediately showed why its finding needs a human. It flagged two
AFL records sharing "Avenging Amish" on slot 0007 — Team Murderface / Avenging
Amish (2014-2020) and Avenging Amish (2021-present). Both carried the SAME
name, `Danny Baccam`, straight from `mfl:league-export`. Contiguous years, one
slot, one name from the source of record: I merged them.

Brandon then said Team Murderface is **Garrison Bravo**. The 2014 season was a
real handover — Bravo held the slot for one year, Baccam took it in 2015 and
renamed it — and the merge had swallowed it. Split back out; #615 had already
shipped the wrong version, so it was fixed forward.

**Insight:** MFL's owner name on a historical franchise-season is NOT evidence
of who owned it. The export reports the name attached to the franchise record,
and a handover overwrites that name backwards across years the previous owner
played. So two adjacent records agreeing on a name is exactly what a handover
looks like too — the agreement is an artifact of the same overwrite that lost
the old owner's name in the first place.

That inverts what the collision means. A shared team name says *look here*; it
does not say *merge*. What actually separates the two cases is only knowable
from outside the data:

- **a rename** — one person, and the team name changed because they wanted it
  to;
- **a handover** — two people, and the incoming owner renamed the team on
  arrival, which is the normal thing to do.

Both produce identical rows. Nothing in MFL distinguishes them.

**So: never merge on the guard test's say-so alone.** Take the collision to
somebody who was in the league. Where nobody remembers, leave the records
split — two half-careers are a smaller lie than one career credited to the
wrong person, and the split is reversible while a merge that shipped is not.
The weak signal, for what it is worth: slot 0007's abbrev stayed `FACE` from
2014 into 2015 and only became `AMSH` in 2016, which reads like continuity and
was in fact a new owner who had not gotten around to it.

## 2026-08-23 - An `ownerHistory` boundary is a CLAIM — one year wide and a page hands an owner a season he never played

**Context:** Midwestside's owner read his own franchise page and found 2010 on
it — a 2-16 Witch City Warlocks season from before he joined. `ownerHistory`
for 0011 claimed franchise 0010 from `yearStart: 2010`, but 0010 was still the
Warlocks that whole season; MFL's 2010 `league.json` says so, and the rename to
Midwestside Connection lands in the 2011 feed. Off by exactly one.

**Insight:** Nothing in the pipeline can catch this. `attributeYear` treats an
`ownerHistory` range as authoritative and hands every year inside it to the
claiming franchise, so a boundary that is one year wide reads as data, not as a
bug — the row renders with the correct name for that year (the SOURCE
franchise's `history` resolves it to "Witch City Warlocks"), which makes the
page look meticulous while it is wrong. The claim also propagates well past the
season table: career W-L, `yearsActive`, `matchupHistory`, trades, draft picks,
auction wins, and the award badges all follow it. The 2010 Jerry Jones Award —
worst cost-per-point in the league — was hanging on the wrong owner's page.

Cross-check a boundary against the FEEDS, never against the config alone: the
config's `history` entry for the era (0010's Warlocks ran `yearEnd: 2010`)
already disagreed with the `ownerHistory` claim, and the two live 80 lines
apart in the same file.

**Evidence:** `theleague.config.json` 0011 `ownerHistory[0].yearStart` 2010 →
2011. Recomputed: career 97-133 → 95-117, `yearsActive` 13 → 12, the 2010 Jerry
Jones drops off, and the era card reads "2011–2015 · 5 seasons · 32-56". 2010
returns to being unattributed, exactly like 2007-2009 already were — no current
franchise claims the Warlocks' original owner.

**Recommendation:** When adding or editing an `ownerHistory` entry, confirm both
edges against `data/<league>/mfl-feeds/<year>/league.json` — the franchise NAME
in the year's own feed is the evidence, not the era ranges in the config. And
when an owner disputes a season, check the boundary before the stats.

## 2026-08-23 - Era art copied from the identity it REPLACED reads as a deliberate choice

**Context:** The same page rendered the 2011-2015 Midwestside years under the
Witch City Warlocks' pentagram. `computer_jocks_midwestside_icon_circle.png`
was a near-duplicate of `witch_city_warlocks_icon_circle.png` — the era got a
copy of the crest it replaced, presumably as a placeholder that outlived its
placeholder-ness. The owner's read was not "missing art", it was "that logo
choice for my old team is interesting 🧐".

**Insight:** A placeholder that LOOKS like real art is worse than a visibly
empty one. The banner slot for that same era held
`historical-team-banner-placeholder.svg`, which announces itself; the icon slot
held a real crest belonging to a different team, which does not. Prefer the
obvious placeholder, or track down the real thing.

The real thing is usually still findable. MFL's `league.json` for each year
stores the era's `icon` URL, and the Wayback Machine has the retired
theleague.us / afl-fantasy.com art those URLs point at (note: `web.archive.org`
binaries need `https://` and the `if_` suffix in this sandbox — plain `http://`
is refused by egress policy, while `archive.org/wayback/available` works over
either). Here the recovered 2011 and 2015 snapshots turned out to be the SAME
artwork the team wears today at lower resolution — the identity never changed —
so the fix needed no new asset, just a pointer at the art already in `public/`.

**Evidence:** 0010's 2011-2015 history entry now points at
`history/midwestside_icon_circle.png` + `banners/midwestside.png` with the
era's real gold/black palette (`#bba329` / `#141312`) in place of the inherited
Warlocks purple. The duplicate PNG is deleted and `theleague.assets.json`
re-synced. `THROWBACK_ASSET_CONFLICTS` already excluded this era from the Jocks'
throwback picker, so pointing it at 0011's art does not let 0010 wear it — which
is also why an `eraLabel` on this entry would be dead config: its only consumer
(`throwback-settings.astro`) iterates the ELIGIBLE eras, and a conflicted one
never reaches it.

**Recommendation:** Before shipping a history entry, open its icon next to the
neighbouring era's. If they are the same picture, one of them is a placeholder.
Check the year's MFL feed for the original URL and the Wayback Machine for the
file before drawing something new.

## 2026-08-11 - Owner-scoping silently DELETES league history — awards need a season-keyed ledger too

**Context:** Auditing TheLeague's division titles against MFL's official
standings. The 8 miscredited titles were the expected finding; the surprise was
that 25 of 76 division-seasons had **no recorded winner at all**.

**Insight:** `franchises[].divisionTitles[]` is keyed by *current* franchise id,
and the whole `attributeYear` / `ownerHistory` / `currentOwnerSince` machinery
exists to keep career stats with the **human owner**, not the franchise slot.
That is correct for career records — the present Midwestside Connection owner
should not inherit a prior owner's wins. But applied to *awards* it means a
title won under a previous owner has nowhere to live and vanishes from the site
entirely: nobody's page shows it, and no per-season view can reconstruct it.

The trap is that this looks identical to "defunct franchise" from the outside.
It isn't — franchise ids in TheLeague are stable back to 2007 (0001 = Pacific
Pigskins in 2007, 2011, 2015, 2016), and every historical name resolves to a
current slot via `theleague.config.json`'s `history` array. LBer-DeCleaters is
today's Music City Mafia; Amish Rakefighters is slot 0011. Diagnosing this as
"those teams folded" leads to the wrong fix (inventing defunct-franchise
records) instead of the right one (a season-keyed ledger).

**Evidence:** `scripts/compute-franchise-history.mjs` now emits
`yearSummaries[].divisionWinners = [{ divisionId, divisionName, franchiseId,
name, sourceFranchiseId }]` — a complete 4-per-season record where
`franchiseId` is null when no current franchise can claim it and `name` retains
that season's MFL name. `franchises[].divisionTitles[]` is unchanged, so the
per-franchise counts the three consumer pages read keep working.
`tests/theleague-division-titles.test.ts` asserts the two agree wherever a
claimant exists and that the ledger is complete where one doesn't.

**Recommendation:** Any *award* this script starts tracking (MVP, Jerry Jones,
Brock Osweiler already have the same exposure) needs the season-keyed ledger in
addition to the franchise-keyed array, or it will quietly lose every pre-current-
owner instance. When a historical award count looks low, check
`attributeYear(sourceId, year) === null` before concluding the franchise is gone
— and prefer `yearSummaries` over `franchises` for any "who won X in year Y"
question.

**Confidence: High** — ledger verified complete at 76/76 division-seasons for
2007-2025, cross-checked against the raw feeds.

## 2026-07-04 - Franchise detail pages are owner-scoped; never link to #era- anchors blindly

**Context:** The Former Identities strip on `/theleague/franchises` linked every
identity to `/theleague/franchises/{id}#era-{yearStart}` — all 23 links were
dead-ends.

**Insight:** TheLeague detail pages ([id].astro) build eras from config history
and `ownerHistory`, then **filter out eras with zero seasons in the franchise's
`yearByYear`** (which covers only the current owner's tenure). Identities held
by prior owners of a slot have no anchor. Overlap heuristics don't work either:
ownerHistory-driven eras can have different `yearStart`s than the identity
groups (Amish Rakefighters 2007–2015 overlaps 0011's years, but the rendered
anchor is `era-2010`).

AFL detail pages are different: they render the slot's **complete** name
history — the owner's lineage AND a "Previous owners" list — so
`#name-history` links from the AFL index never dead-end.

**Evidence:** `src/utils/franchise-eras.ts` (shared era builder, extracted from
`src/pages/theleague/franchises/[id].astro`), PR #340.

**Recommendation:** ~~fall back to the Asset Library card~~ **SUPERSEDED
2026-08-25 — the destination is now the owner page.** The diagnosis above still
holds exactly (a prior-owner identity can never have an anchor, so re-keying
the map fixes nothing), but the Asset Library was a consolation prize: it shows
the art, not the seasons. `/owners` now holds those seasons, so the resolution
order is `ownerSlugForIdentity()` (`src/utils/owner-links.ts`) → the era anchor
via `renderedEraStarts()` → the Asset Library. That took TheLeague from 0 of 23
resolving to 23 of 23, and the AFL from 95 blanket `#name-history` links to 95
owner pages. Still never duplicate the era-building logic — the detail page and
any linker must share the utility or they will drift.

## 2026-07-04 - overflow-wrap: anywhere breaks flex-item names mid-word

**Context:** Porting the Former Identities strip (icon + name + years flex
rows) to AFL, where team names are much longer.

**Insight:** `overflow-wrap: anywhere` collapses the flex item's min-content
width to ~one character, so the name column shrinks and splits words
("Maga Natio n", "Deliriu m Tremens"). TheLeague never hit it because its
names are short.

**Recommendation:** In flex rows with `flex: 1; min-width: 0` text, use
`overflow-wrap: break-word` (only breaks genuinely overlong words) instead of
`anywhere`.

## 2026-08-15 - A franchise name is not a unique key — not across slots, not across eras

**Context:** Building former-name callbacks for Schefter ("Dead Cap Walking,
the former Heavy Chevy"). Needed to answer "what did this franchise used to be
called", which looks like a one-line read off `history[]` and is not.

**Insight:** `history[]` is an **appearance log, not a rename log**, and names
are not owned by franchises. Three distinct shapes live in the same array, and
only the first is a rename:

1. **Real renames** — `Heavy Chevy (2020-2025)` under `Dead Cap Walking`.
2. **Re-skins that repeat the CURRENT name** — `Pacific Pigskins (2007-2012)`
   AND `Pacific Pigskins (2013-2024)` under a team still called Pacific
   Pigskins. These rows exist to date icon/banner artwork eras, not names.
   Nearly every TheLeague franchise has at least one; Bring The Pain and Dark
   Magicians of Chaos are pure re-skin histories with no rename at all. Naive
   "most recent history entry" logic yields "the Pigskins, formerly the
   Pigskins."
3. **Names that MIGRATED between franchises** — `Midwestside Connection` is
   `0010`'s former name and **`0011`'s current one**. `Sabertooths` sits in
   both `0002`'s and `0013`'s history. `Maverick` and `Poker in the Rear`
   trade back and forth within `0003`.

Shape 3 is the dangerous one: a name→franchise lookup, a search index, or any
"formerly known as" copy resolves to a **live team that isn't the subject**,
and it looks completely plausible in output. Nothing in the config marks these
— the collision is only visible by cross-referencing every team's current name
forms and `aliases` against every other team's `history[]`.

**Recommendation:** Any feature reading `history[]` needs two filters before
it can treat an entry as a former name: drop entries matching the team's own
current name forms (shape 2), and drop entries matching any name or alias
currently in use league-wide (shape 3). `pickFormerName` in
`scripts/lib/schefter-former-name.mjs` is the reference implementation. Note
this is the same latent hazard behind the `inferCurrentOwnerSince` trap
documented in `afl-team-rename.md` — that one compares the last history name
to the current name and reads a mismatch as an ownership change, which shape 2
suppresses and shape 1 triggers.

## 2026-08-16 - Owner-scoping deletes GAMES too, and matchupHistory keys them in two id spaces

**Context:** Follow-on from the 2026-08-11 entry above, which established that
owner-scoping deletes *awards*. Building an AFL all-time record book surfaced
that it deletes *games* on the same mechanism, and that two further defects sit
on top of the ledger's matchup data.

**Three findings, in the order they bite:**

**1. `matchupHistory` is not a record of what happened — it is a record of what
the current owners did.** `recordMatchup` skips a game when
`attributeYear(id, year)` returns null, so games played under a slot's previous
owner never enter the ledger. For the AFL that is 1,158 of 5,333 games, and the
loss is not spread evenly: 63% of 2004, roughly half of 2005-2011, 0% of
2022-2025. Any league-wide aggregate built on it — biggest blowout, longest
streak, most-played rivalry — therefore means "since the current owners
arrived" while reading as "ever", and skews hard modern. That is why
`scripts/compute-record-book.mjs` walks the committed feeds directly instead.
Use the ledger for "what has THIS franchise done"; never for "what is the
league record".

**2. The same game is filed under two different id spaces, so a pair-keyed
dedup double-counts it.** A meeting is stored on the ATTRIBUTED current
franchise but names its opponent by that season's SOURCE slot. So Harambe's
2018 week-4 win is `0008 → 0021` from one side and `0021 → 0016` from the
other; keys `0008:0021` and `0016:0021` do not match. Deduping on the filed ids
put one game on a leaderboard twice, under two different franchise names.
Canonicalise on `sourceFranchiseId ?? holderId` and `opponentSourceId ??
opponentKey` — and note that merging both entries is the only way to learn who
each slot IS today, because each side names only itself.

**3. `weekly-results-raw.json` is a SECOND pairing source, and it wins.**
`compute-franchise-history.mjs` processes it before `schedule.json` and marks
`(week, franchiseA, franchiseB)` seen. That dedup key is the pairing, so when
the two feeds disagree about who played whom, both survive rather than one
overriding the other. Repairing `schedule.json` for the AFL's fabricated
2012-2015 seasons therefore left 173 phantom meetings in the rivalry records —
the league's hottest rivalry read 18-17 when it was 17-17. `schedule.json` now
wins for any week it covers. Confirmed a no-op for TheLeague first: 3,215 of its
weeklyRaw pairings sit inside schedule-covered weeks and every one agrees.

**Recommendation:** Before trusting any derived aggregate, ask which of the two
questions it answers — franchise-scoped or league-scoped — and check that its
source matches. And when repairing a feed, grep for every other feed that
carries the same facts: `schedule.json` and `weekly-results-raw.json` both hold
matchups, and fixing one is not fixing the data.

**Evidence:** `scripts/compute-record-book.mjs`, `src/utils/record-book.mjs`,
`tests/record-book.test.ts` (pins the committed book above 5,000 games so a
silent rebuild from the ledger fails), and the `scheduleCoveredWeeks` guard in
`compute-franchise-history.mjs`.

**Confidence: High** — the game-loss percentages are measured per season against
the feeds, and every stored AFL season replays to MFL's own standings
(`tests/afl-schedule-integrity.test.ts`).


## 2026-08-25 - A derived field nothing reads is a field that is silently wrong

**Context:** PR 2 of the owners feature replaced the AFL franchise page's
config-driven "Previous owners" list with a component reading
`owner-tenures.json`. The six last-place rebrands the AFL page had always
tagged with 💀 disappeared. The derived file's `identity.punitive` was `false`
for all 141 owners in both leagues, and `identity.rebrandGroup` `null` for
every one.

**Insight:** `buildTenuresFromRows` assembles identities from LEDGER ROWS,
which carry a name, icon and banner but no `rebrand` — so it hardcoded
`rebrandGroup: null, punitive: false`. That shipped in PR 1 and nothing caught
it for a simple reason: **no consumer read either field.** The owner pages
render names, records and trophies; the schema declared the fields; the
conservation tests checked season coverage. A field can be present, typed,
documented, and wrong indefinitely, because a test suite that never reads it
is not testing it. It only surfaced when a page switched its source from the
config to the derived file — which is exactly when a silent gap becomes a
visible regression.

The corollary bit too. Swapping the AFL's list was verified as a "strict
superset" by checking that every NAME the old list rendered still appeared —
which it did. Names were the primary key, and the check passed while an
attribute attached to those names vanished. **Superset verification over
identity keys says nothing about the attributes hanging off them.**

**Recommendation:** When a derived file gains a field, give it a test that
compares it against the SOURCE, not just a shape assertion — here,
`tests/owner-tenures-data.test.ts`'s `REBRANDS` case diffs the config's
punitive entries against the derived identities, and fails when the hardcoded
nulls are restored. And when replacing one rendering source with another,
diff the rendered ATTRIBUTES (tags, badges, flags), not only the row labels:
compare the two pages' output, not the two data structures' keys.

**Evidence:** `src/utils/owner-tenures.mjs` (`rebrandsByName` / `rebrandFor`,
matched by normalized name and year overlap across ALL teams, since a punitive
rebrand can follow an owner onto a different franchise id — which is what
`rebrandGroup` exists to express), and the `REBRANDS` assertion in
`tests/owner-tenures-data.test.ts`.

**Confidence: High** — all six config rebrands verified back in the derived
file with counts unchanged, rendered on their franchise pages (two through the
prior-owner path, four through the untouched name-history path for owners still
holding their slot), and the guard mutation-checked.


## 2026-08-25 - Folding a name run keeps the first row's artwork forever

**Context:** Every current owner's card on `/owners` showed a logo their team
had retired years ago — Da Dangsters as the 2017 wizard, Midwestside as the
old photo circle, the Ninjas as the 2016 sombrero. The ledger was right: rows
2015-2024 carry `history/da_dangsters_2017_icon_circle.png` and rows 2025-2026
carry `icons/da_dangsters.png`. The page never saw the newer one.

**Insight:** `buildTenuresFromRows` groups consecutive same-name seasons into
one identity run. Creating a run copies the row's `icon`/`banner`; folding a
later row into it only extended `yearEnd` and `years`. The grouping key is the
NAME, but artwork is not a function of the name — **a team can restyle without
renaming**, and TheLeague's config makes that the normal case: `history[]`
holds the retired art (`Da Dangsters, 2015-2024`) while the live art lives on
`team.icon`, so the same name spans both. Eight of TheLeague's seventeen
current owners were affected; the AFL had zero, because its config keys icons
by name and never restyles under one. A bug can be structural and still show
up in exactly one league.

`makeIconResolver` did not save it either: the resolver's by-name map does
prefer `team.icon` (the current art) over `history[]`, but it is only consulted
when the identity's own icon is unusable. A *stale but valid local path* is the
worst input here — it looks healthy and wins.

**Recommendation:** When collapsing rows into a run, ask which fields are
constant across the run and which vary with time. Constant-by-construction
(the name, the franchise slot) can come from any row; anything else needs a
rule. For artwork the rule is newest-wins — the run's most recent year is what
the identity looks like today. Note this is the second bug in this exact loop
(see the `punitive`/`rebrandGroup` entry above): identities assembled from
ledger rows keep losing attributes that the rows actually carry. Treat every
new field on an identity as guilty until a test compares it against the source.

**Evidence:** `src/utils/owner-tenures.mjs` (`buildTenuresFromRows`, the fold
branch), guarded by `buildOwnerTenures identity artwork` in
`tests/owner-tenure-derivation.test.ts` — newest wins, a newer year with no
icon does not blank the run, and artwork never leaks across a rename.

**The same symptom had a second, unrelated cause — in the other league.**
Fixing the fold made all 17 of TheLeague's current owners match their config
`team.icon` exactly, and left three AFL owners still on retired art. Those come
from `dominantIdentity`, which picks the identity a tenure is NAMED for by
season count: AFL 0012 spent ten years as "Pubes" and the last eight as "Suh
girls, one cup", and 0016's two names tie at two seasons each so the tie-break
(*earliest* start) chose the older one deliberately. That function is right for
a title and wrong for a face — the owner card answers "what does this team look
like today". `finalizeOwner` now takes the newest non-punitive identity of the
slot an owner holds TODAY, and falls back to dominant for former owners, whose
era is over. The punitive skip is what keeps AFL 0014's card on Thundering Herd
instead of the 2026 last-place rename.

Two things generalize. First, **"all N of league A are now correct" is not
evidence about league B** — the leagues' configs express the same idea
differently (TheLeague restyles under one name; the AFL renames), so one defect
surfaces through two mechanisms and a fix to one mechanism looks complete.
Verify the invariant per league, against the config, rather than inspecting the
diff. Second, `dominantName` and `icon` on an owner now describe different
identities on purpose; that was only safe to do because nothing outside
`src/types/owner-tenures.ts` reads `dominantName`.

**Confidence: High** — all 8 changed TheLeague owners and both changed AFL
owners verified against the config's live `team.icon`; every current owner in
both leagues now matches it except AFL 0014, whose punitive exemption is
asserted by test; no former owner's icon moved; 41 images on TheLeague's page
and 107 on the AFL's all return 200.
## 2026-08-25 - An owner's `title` is a lookup key, not a name — never render it

**Context:** The Strength of Division report groups rows by owner and labelled
each row with `owner.title`. The AFL South rendered `Vit's Brother / Avenging
Amish / Broke Back 'lil Half Dead's Brother` — 68 characters over three lines.

**Insight:** `title` in `owner-tenures.json` is **every identity that owner has
worn, slash-joined** (`docs/plans/owners-feature.md:188` says so, but nothing
warns the consumer). It exists so an owner is findable under any name they used;
it is not a name anyone has ever gone by. 12 owner rows across the two leagues
carried a joined title, so any surface that labels by owner hits this.

The label is `identities[]` reduced to the highest `yearEnd` — and **"latest"
must be scoped to that OWNER's tenure, never the franchise's.** AFL franchise
`0004` has had NINE different owners; a franchise-wide "current name" stamps a
stranger's team onto someone else's seasons. Same trap as the era-anchor and
name-as-key entries above: the franchise outlives the people in it.

Two second-order consequences, both measured rather than assumed:

- **Labelling by team makes an adjacent owner column redundant.** Once the label
  IS the team name, a separate owner column repeated column one on 38 of 41
  rows; the 3 that differed were short-vs-long forms of one name, not renames.
  Dropped it and moved the `/owners/` link onto the team name itself.
- **The same rule is a REGRESSION on per-season rows.** Applying latest-name
  there would relabel ~59 rows, nearly all `"Midwestside"` → `"Midwestside
  Connection"` — the season row already resolved that season's name correctly,
  and lengthening it fights the mobile layout and disagrees with
  `/standings?year=`. Latest-name is for labels that span YEARS, nothing else.

**Recommendation:** Grouping key and display label are different fields; if the
"name" on a record is derived by joining history, it is a key. Convert every
label site at once and add a **source-scan guard test** — converting six sites
here left a seventh (`Built by N owners · …`) that a scan for `o.title` caught
still printing the joined string on the AFL's North panel. Label sites get added
after a sweep, so the guard is the only thing that holds.
