**Retired 2026-12-22.** There is no staging branch to promote any more: `main`
is production, and **`/live` is the release** — it reviews the PR, checks the
game-day blackout, records the release steps, merges into `main` and verifies
production. Run `/live` instead, and say so in one line.

Why it went: in the week before, features reached production a median of 8
minutes after staging, so the train gave no soak time while staging doubled
the builds (84 of 257 in a week). See docs/claude/staging-sites.md for how the
staging addresses now serve PR previews, and § Release steps for what makes
`/live` mandatory.
