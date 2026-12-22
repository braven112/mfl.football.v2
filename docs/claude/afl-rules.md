# AFL Fantasy developer notes

The rules are in `data/afl-fantasy/constitution.md`, shown at
[afl-fantasy.com/rules](https://www.afl-fantasy.com/rules) and read by Ask Roger.
Scoring is in `data/afl-fantasy/derived/rules-from-mfl.md`, and teams, divisions
and conferences are in `data/afl-fantasy/afl.config.json`. Never repeat any of
them here. This file holds only how the code and MFL carry the rules out.

---

## Free Agents (Waivers)

> **Read the processing time from MFL's calendar.** This doc said 9:00 PM until 2026-09-01; the AFL actually
> runs at **8:00 PM PT** and TheLeague at **7:00 PM PT**, so a shared "9pm"
> constant would have been wrong in both leagues. The times also differ
> **before the season** — preseason waiver runs are not on the in-season
> cadence. Nothing in the API states the live mode either
> (`currentWaiverType` is the league's SYSTEM, `WAIVERS_FCFS`, not its current
> state), so `resolveWaiverWindow` (`src/utils/waiver-window.ts`) derives
> WAIVER vs FCFS from the synced `calendar` feed and returns `unknown` rather
> than guessing when the calendar is missing. The calendar export is
> **owner-gated** — an unauthenticated read returns an error that once looked
> like an empty calendar. `tests/waiver-window.test.ts` asserts the cadence
> against the real synced feed and deliberately pins only the SHAPE
> (in-season processing lands Wednesday evening PT), never the hour.

### Setting the waiver order — MFL does not carry it across the rollover

MFL stores waiver priority as a per-franchise `waiverSortOrder` (1–24), readable
on `export?TYPE=league` and **writable by no API at all** (see below). **It is
not copied into the new league year.** Every June rollover the AFL starts at MFL's
default — reverse franchise id, `0024` first and `0001` last — which has
nothing to do with the constitution. Because the AFL is `WAIVERS_FCFS` (rolling
priority, not blind bidding), that value **is** the waiver order, not a
tiebreaker: the 2026 league was found on 2026-08-31 with the 2025 #1 seed at
waiver 10 and a 17th-place team at waiver 1, days before Week 1.

**There is no API that sets it.** `waiverSortOrder` is readable on
`export?TYPE=league` but `import?TYPE=franchises` does NOT carry it — proven
2026-08-31 against throwaway league 36189: MFL answers the correct payload with
`<status>OK</status>` and changes nothing (see the mfl-api insights entry). None
of the other 78 import types covers waiver order. Do not re-derive "the field is
on the export, so the import must take it" — that inference is what cost a live
run against the AFL.

**The write path is MFL's own form**, replayed the way
`src/pages/api/cut-player.ts` replays `add_drop`: POST to
`csetup?L=<id>&C=WAIVORD` with `WAIVER_ORDER_CONFERENCE<CC>_<rank>=<franchiseId>`
(ranks 1..12 within EACH conference, plus `_COUNT` and `_SHOW_INDEX=1`), and an
`input_expires` nonce. **The nonce is load-bearing:** it is valid for a few tens
of minutes and MFL drops an expired POST *silently* — HTTP 200, no error,
nothing changes. It must be harvested by a GET immediately before each POST and
never cached. A stale browser tab hit exactly this on 2026-08-31, and the
expiry is the only reason a default-ordered payload did not overwrite the real
order. `tests/afl-waiver-order.test.ts` pins the body byte-for-byte against a
capture of a real successful save.

`scripts/set-afl-waiver-order.ts` computes the order and writes it through that
form (`--dry-run` by default; success is judged by RE-READING the live order,
never by MFL's response, because a silent no-op is this endpoint's real failure
mode). **`scripts/check-afl-waiver-order.ts` (weekly, `AFL Waiver Order
Check`) is the safety net**: it recomputes the order and compares it to the live
league, pushing an `ops-league-setup` alert to the league's admins on drift
(it posted to GroupMe until Sep 2026 — re-entering the order is a hand edit
exactly one person can make, so it was noise for everyone else). It goes quiet once the season's first waiver
transaction lands, because a rolling order is *supposed* to move after that —
forgetting to set the order, not mistyping it, is what actually went wrong in
2026. Unblocking it means replacing the transport with a replay of MFL's
own commissioner waiver-order form POST (under `options?L=<id>&O=<number>`),
the way `src/pages/api/cut-player.ts` replays `add_drop` for exactly this
reason. Until then the order is set by hand in MFL's UI, once per league year,
after the NIT wraps and before Week 1 waivers process.

Three things about it are load-bearing:

- **The base order is round 2 of the draft, not round 1.** The NIT bonus is a
  round-1-only adjustment, so rounds 2–9 are the true reverse-standings order
  with each conference champion forced last — which is what "base draft order"
  means. Reading round 1 would bake three NIT swaps into the waiver order.
- **The order is PER-CONFERENCE, and so is MFL's page.** `csetup?C=WAIVORD`
  shows two separate conference sections and serializes them into the single
  `waiverSortOrder` field as one block after the other — American 1-12,
  National 13-24. There is no way to interleave them, and no reason to want to:
  the AFL is a duplicate-player league scoped by conference (`rostersPerPlayer:
  1`, `playerLimitUnit: CONFERENCE`, `duplicatePlayers: true` in the registry),
  so the same player can be rostered by one team in EACH conference and teams in
  different conferences never contend for the same claim. **Only rank within a
  conference affects an outcome.** An earlier revision of this doc specified
  strict alternation to stop one conference sitting "systematically ahead" —
  that solved a non-problem and MFL cannot express it. Do not reintroduce it.
  Anything comparing orders must compare WITHIN a conference, never the flat
  1-24 list, or it breaks the moment MFL renumbers the blocks.
  `tests/afl-waiver-order.test.ts` pins this against the live 2026 order.
- **Any franchises-import write MUST carry `OVERLAY=1`.** MFL's franchises
  import erases every field absent from the payload, and a waiver payload
  carries only `id` and `waiverSortOrder` — a non-overlay write would blank
  every team name, logo, icon, abbreviation and division in the league.
  `setAflWaiverOrderUrl()` welds it on and there is no parameter that turns it
  off. This still matters even though the field is ignored: the erasure is a
  property of the endpoint, not of the attribute.
- **The DATA payload needs its `<franchises>` root.** MFL documents it as "the
  contents of the `<franchises>` element", which reads as the children alone,
  but sending bare `<franchise/>` elements returns `<error>XML Parsing
  Error…</error>`. Wrapped is correct.

The order is **rolling**, so MFL mutates it all season as claims are awarded.
Re-running mid-season refunds priority that teams have already spent; the script
refuses once any waiver transaction exists for the year unless `--force`.

#### Showing the order to an owner

Owners read the live order from the **Waiver priority** button on the AFL Free
Agents page (`WaiverPriorityModal` + `/api/waiver-order`). Three rules, all of
them consequences of the two bullets above:

- **Read it LIVE, never from the synced `league.json` feed.** The order is
  rolling, so the cron-synced copy is stale exactly when an owner cares — the
  morning after waivers processed. `/api/waiver-order` fetches
  `export?TYPE=league` (public, ~12 KB) with a 60s in-process cache, and serves
  the last known-good order rather than an error if MFL blips.
- **Never show MFL's raw `waiverSortOrder`.** It is a flat 1-24 across two
  serialized conference blocks, so the National team holding 13 is FIRST in
  line. `rankWithinConference` (`src/utils/waiver-order.ts`) renumbers the
  viewer's conference from 1 and is the only thing that should reach a UI.
  `tests/waiver-order-display.test.ts` pins that a wholesale shift of one
  block changes nothing.
- **Scope to the owner's OWN conference, not the one they're browsing.** The
  Free Agents page has a conference switcher; the waiver order does not follow
  it, because an American owner peeking at the National pool can still only
  ever file with their American team.

---

## Draft order

> **Implementation:** `src/utils/afl-draft-utils.ts` (`calculateAFLDraftOrder`) +
> `src/pages/afl-fantasy/draft/order.astro`. The base order uses
> `sortByRecordReverse`, which applies the standings-tiebreaker chain below.
> Head-to-head is derived from `weekly-results-raw.json`
> (`buildHeadToHeadFromRaw`) because the standings feed's `h2h*` fields only
> echo the overall record.

---

## Schedule

### Cross-conference game (Week 1)

Verified against the feeds: the rule reproduces **12 of 12** Week 1
cross-conference pairings in 2022, 2023 and 2024.

> **Protected rivalry (lapsed).** Computer Jocks vs Jewpacabra was scheduled
> off-formula in six straight seasons, 2015-2020. It has not been protected
> since; 2022-2024 are purely positional with no exceptions. It is the only
> pair that was ever protected across multiple seasons.

### Doubleheader weeks by season

| Season | Bye-free late week | AFL doubleheaders | |
|---|---|---|---|
| 2022 | 12 | 1, 2, 3 | ok |
| 2023 | 12 | 1, 2, **12** | ok |
| 2024 | 13 | 1, 2, **13** | ok |
| 2025 | 13 | 1, 2, **13** | ok |
| 2026 | **12** | 1, 2, **13** | **wrong - Week 13 has 4 teams on bye** |

### Division games and byes

Division games should also avoid NFL bye weeks whenever possible. With six-team
divisions this **cannot** be fully satisfied: a team has only 8 game slots in
the bye-free weeks but plays 10 division games, so **at least 24 of the 120
division games leaguewide must land on a bye week**. The goal is to maximize
the bye-free count (ceiling **96**), not to reach zero.

---

## Premier League / D-League Competition

**New owners:** anyone joining the league **starts in the D-League**, regardless of which tier the franchise slot they take over competed in — in a turnover year, correspondingly fewer Premier League teams are relegated.

**History:** the competition began in **2017** as the final running of the **AFL Cup** — the league kept the Cup's name through a format change from knockout (2015-2016) to one combined 24-team all-play table, and that table is what the tier split grew out of. It carried no Premier League branding, ended at **week 16** (2017 only — every other season runs to week 17; this is a recorded fact about that season, not a rule derived from when its title game fell), and was won by Smokane FC, confirmed against the season's payout records; its top 12 formed the 2018 Premier League and the bottom 12 the D-League. Split tiers ran from **2018**; per-season membership for every split season comes from the league skin's `premierleague-YYYY.js` grouping scripts (the source of truth for who was in which league), recorded in `data/afl-fantasy/competition-history.json`.

---

## MFL API & Platform Notes

| Endpoint | Purpose |
|----------|---------|
| `TYPE=league` | Full league configuration |
| `TYPE=rules` | Scoring rules by position |
| `TYPE=rosters` | Current team rosters |

**Base URL:** `https://api.myfantasyleague.com/{year}/export?TYPE={type}&L=19621&JSON=1`

### Feature flags (`afl.config.json`)

| Feature | Enabled |
|---------|---------|
| Salary Averages | No |
| Toilet Bowl | No |
| Draft Predictor | Yes |
| Contract Management | No |

### Weeks

MFL has `lastRegularSeasonWeek = 14` and `endWeek = 18`. If a feature depends on
week boundaries, read them from the MFL feed rather than typing week numbers.
