# Deterministic Tooling

The skills, agents, hooks and scripts that turn this repo's prose rules into
things a script does the same way every time. Companion to
`docs/claude/rules/README.md` ("a test is checked, prose is skimmed") and to
CLAUDE.md "Prefer the mechanical path".

## 2026-12-30 - The Pattern Catalog Is the Rule

`scripts/lib/ui-patterns.mjs` lists the shared patterns and the tests are
generated from it, so a new pattern needs no new test file
(`docs/claude/rules/ui-patterns.md`). Learned building it:

- Match a copy by shape, not name. A scan for functions called `ordinal`
  missed the ones called something else.
- A repo's own scaffold is a source of copies. `/new-page` wrote an
  `__empty` paragraph, so every page it made would have failed the new rule.
- Removing an export merges cleanly over a new importer on main. After a
  rebase, search for the importers again.

## 2026-09-05 - Rules That Live Only as Prose Are the Non-Determinism

**Context:** An audit of how work actually happens here found 4,400 lines of
rules docs, ~20 hand-rolled scan guards each written AFTER its bug shipped,
five near-identical `*-clientrouter.test.ts` suites written one page at a
time in a single week, a hotfix doc naming sibling-page drift as a recurring
bug class, and an edit-time hook that guarded exactly one domain (Roger). The
pattern: most rules were things an agent was asked to remember, and only some
had a mechanism behind them.

**What was built, and the decision behind each:**

| Thing | Replaces | Load-bearing decision |
|---|---|---|
| `.claude/hooks/path-guard.mjs` + `path-guard.json` | `roger-reminder-test.sh` (one domain) | Domain map is DATA; `tests/path-guard-map.test.ts` fails on a dead glob, a missing test/doc, or a rules doc nothing routes to. Trap lines are read from the CLAUDE.md table, not copied, so they cannot drift. Rules context injects ONCE per domain per session (tmpdir marker) so it does not nag. |
| `/guard-test` + `tests/helpers/scan-guard.ts` | 150-line hand-rolled scanners | Three shapes (forbidden / required / ratchet) cover nearly every rule. Stale allowlist entries FAIL — a guard that silently widens is worse than none. Mutation check is mandatory: a guard never seen red is a guess. |
| `/ratchet` + `scripts/ratchet.mjs` + `scripts/lib/ratchet-measures.mjs` | hand-editing three baseline fixtures | The test and the retightening tool share ONE measurement module; `--write` only ever tightens. |
| `/rebase` + `scripts/resolve-rebase-conflicts.mjs` | the CLAUDE.md prose checklist | Under a rebase `--ours` is MAIN. The old prose said "prefer `--theirs` (incoming main)", which is merge wording and takes the branch's stale feed over the cron's live one. Fixed in CLAUDE.md; the classifier reads generated-file patterns from `.gitattributes` so there is one source of truth and no league-path literal. |
| `/new-page` + `scripts/scaffold-page.mjs` | copying one league's page into the other | The three page rules (shared component, gate in the route, directory entry with 10+ tags) are GENERATED. Refuses <10 tags rather than padding — placeholders pass the test and defeat the registry. |
| `/new-cron` + `scripts/scaffold-workflow.mjs` | reading three docs before writing a workflow | `const ENABLED` instead of `vars.*`; `--season-gated` wires `isSeasonWindowOpen`; writes go through `writeJsonIfChanged`. |
| `/rollover-check` + `scripts/rollover-check.ts` | testing with the system clock | Expected years are IMPORTED from `league-year.ts`; re-porting the formula is how the double-advance shipped in five files. |
| `tests/clientrouter-init-ratchet.test.ts` | the sixth `*-clientrouter.test.ts` | Generic scan for DOMContentLoaded-only init in bundled scripts; 19 pre-existing offenders pinned as a shrink-only baseline. `is:inline` exempt. |
| `tests/workflow-feature-flag-guard.test.ts` | the "Feature flags" paragraph | First `/guard-test` output; legacy Schefter gates pinned to their two files so they cannot spread. |
| `sibling-drift-checker` agent + `scripts/sibling-drift.mjs` | "open the sibling" from memory | The script enumerates every twin (page and league-scoped component) with MISSING / UNCHANGED / ALSO CHANGED; the agent's only job is the judgment per UNCHANGED row, cited by line. |
| `guard-gap-auditor` agent + `scripts/guard-gap.mjs` | re-reading a rules doc to guess coverage | Script lists rule-shaped lines, `Guard:` declarations, and citing tests; agent matches and ranks gaps for `/guard-test`. |
| `clientrouter-lifecycle-auditor` agent | debugging "dead after navigation" from scratch | Four rules, fixed table; explicitly forbids the `{ once: true }` non-fix the insights already documented. |
| `mfl-fixture-recorder` agent + `scripts/record-mfl-fixture.mjs` | pasting a browser response into `tests/fixtures/` | Arrays sorted by a stable key (id → player → franchise → week → name) so re-recording an unchanged league is byte-identical; sorting is for FIXTURES only, never live feeds (standings order is official). |

**Insight 1 — the hook found real mistakes during its own build.** Three
times while writing these files the reference guard (`claude-md-references`)
fired through the new hook on a placeholder citation or a nonexistent doc
path. Each would have shipped silently under the old one-domain hook. That
is the argument for edit-time guards in one sentence.

**Insight 2 — make the shared thing pure and test it; make the CLI thin.**
Every script here has a pure core (`classifyConflict`, `newPageWarnings`,
`canonicalizeForFixture`, `collectClientRouterOffenders`) with a test, and a
CLI that only does I/O. The agents are told to run the CLI first and judge
second. That split is what makes the "agent" outputs repeatable: the
enumeration cannot vary, only the verdict per row can.

**Insight 3 — a ratchet is the right shape for a rule with pre-existing
debt.** Nineteen files init on DOMContentLoaded today. A hard-fail guard would
have needed a 19-entry allowlist that reads as permission; a shrink-only
baseline reads as a to-do list and fails the moment the twentieth appears.

**Watch for:** the per-domain hook suites must stay fast (1–4 s each today).
A slow suite added to `path-guard.json` taxes every edit in that domain; put
it in CI and keep the edit-time set to scan guards and pure-function tests.
And `path.matchesGlob` is what the map uses — a glob that matches nothing is
caught by the validator, but a glob that matches too MUCH (`src/**`) just
makes every edit slow, which nothing catches except noticing.

Guard: `tests/path-guard-map.test.ts`, `tests/scan-guard-helper.test.ts`,
`tests/rebase-conflict-classifier.test.ts`, `tests/clientrouter-init-ratchet.test.ts`,
`tests/mfl-fixture-canonicalize.test.ts`, `tests/workflow-feature-flag-guard.test.ts`.

## 2026-09-11 - A Guard Test Can Stop Asserting Anything, Years After It Was Proved Red

**Context:** `tests/redact-trade-offer-attribution.test.ts` was written against
a shipped bug (a Schefter post naming a team beside a player it did not own),
mutation-checked, and green ever since. On 2026-09-10 the same class of bug
shipped again through a different mechanism, and the guard was green
throughout — not because it missed the new mechanism, which would be fair, but
because **it had stopped asserting anything at all.**

Its cases ran at `exposureCount: 1` → signal 2. Some time later
`plannedPlayerCount` halved the disclosure cadence to name a player every
*other* signal, which makes `exposure.players` empty at signal 2. Every
assertion in the suite sat behind `if (exposure.players.length > 0)`. The guard
had been a no-op for as long as the cadence had been halved, and nothing said
so: it passed, quickly, in the right file, with a correct-sounding name.

**The mechanism:** `/guard-test`'s mutation check ("a guard never seen red is a
guess") runs ONCE, when the guard is written. Nothing re-checks it afterwards.
So a guard is proved against the constants of the day it was authored, and any
later change to a constant it reads — a cadence, a threshold, a default — can
move its fixtures into a branch where the assertions are unreachable. The test
does not fail. It evaporates.

**What makes a guard vulnerable:** it derives its fixture from a tunable rather
than pinning one. `exposureCount: 1` is a coordinate in a cadence that is
allowed to change; the *behaviour* being guarded (a named player belongs to the
named team) is not. A guard should sit at a fixture chosen so the assertion is
reachable by construction, and say why in a comment, so the next person moving
the constant sees what depends on it.

**Two cheap detections, both used here:**

- **Assert the precondition, not just the conclusion.** The repaired cases run
  at signal 3 and assert `expect(exposure.players.length).toBeGreaterThan(0)`
  BEFORE checking who those players belong to. The assertion that the guard has
  something to check is itself an assertion, so the guard now fails loudly if a
  cadence change empties it again instead of going quiet.
- **Never guard behind an `if`.** A conditional around the assertions is the
  signature: it converts "this case did not apply" into "this case passed".
  Prefer a fixture where the branch cannot be taken, or split the case in two.

**It happens to new guards too, immediately.** Writing
`tests/schefter-trade-budget.test.ts` for the new one-a-week speculation
ceiling, the natural fixture was `resolveCadence({ events: [] })` — which falls
through to the 1-every-14-days offseason tier, *already under* the ceiling
being tested. The clamp would never have engaged and the test would have been
born vacuous. Its cases now use real deadline and in-season calendars so the
2/day and 1/5 tiers are the ones actually being clamped.

**Related, from the same branch:** a scan-style guard that asserts WHERE code
lives (`tests/league-url-prefix.test.ts` matched `const publicUrl = (p) =>`
inside `schefter-rumor-scan.mjs`) correctly goes red when that code is
extracted to a shared module. That red is the guard working, and the fix is to
follow the code and widen the rule — here, "one prefix-aware builder, used by
every lane", asserted against the new module AND against each lane importing
it. Inlining the code back to satisfy the guard would be the guard steering the
architecture, which is the failure mode the "read the test before working
around it" line in CLAUDE.md is pointing at.

## 2026-09-22 - Commit Before You Mutation-Check, and Budget the Route's Comments

Two costs paid while writing `tests/preferred-team-resolution-guard.test.ts`,
neither of which the `/guard-test` procedure warns about.

**The revert step in a mutation check eats uncommitted work.** Step 4 says:
plant a violation, watch the guard go red, revert. The natural revert is
`git checkout -- <that file>` — and that discards *every* uncommitted change in
the file, not just the one line you planted. The resolver rewrite under test
was itself uncommitted, so the second mutation check silently reverted it to the
pre-fix version, and the next run reported `resolveFranchiseSelection is not a
function` alongside four stale `'0001'` failures. Two minutes to spot, but the
failure output looks like the guard is broken rather than like the tree is.

Commit the change first, then mutation-check against the commit
(`git checkout HEAD -- <file>`), or plant the violation in a file the change
does not touch. Mutation checks are the one procedure that deliberately breaks
the tree, so they are the one that must not be run on an uncommitted one.

**A thin route wrapper has a comment budget, and it is smaller than it looks.**
`tests/page-fork-ratchet.test.ts` fails a sibling route whose largest copy lands
between 75 and 98 lines — the empty band the 80-line threshold sits in — and
`tests/front-office-shared-analytics.test.ts` independently caps the two
front-office routes under 75. TheLeague's `draft/room.astro` and
`draft/mock/[sessionId].astro` start at 73 and 74. So an eight-line JSX comment
explaining *why* a resolver call has no default — exactly the comment that feels
responsible to leave — forks the page.

That is the ratchet working, not fighting you. The reasoning belongs in the
domain rules doc, where it is read before the file is opened; the route keeps a
one-line pointer (`{/* No default franchise; cookie id, not the object. See
docs/claude/rules/preferred-team.md */}`). Write the doc first and the route
stays thin by construction. Budget: check `grep -c '' <route>` against 74 before
committing a comment to one of these files.

Guard: `tests/page-fork-ratchet.test.ts`, `tests/front-office-shared-analytics.test.ts`.
