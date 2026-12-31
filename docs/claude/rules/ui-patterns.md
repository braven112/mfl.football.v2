# Shared patterns: reuse, never rebuild

The owner's goal (Brandon, 2026-12-30): the least code for the whole project.
A pattern that exists is reused, and an agent never writes it again.

`node scripts/ui-patterns.mjs` prints what exists and what to use. The list
lives in `scripts/lib/ui-patterns.mjs`, and the tests are generated from it:
**adding an entry there is adding its rule.**

| Rule | Test |
|---|---|
| An element that is a badge, card, modal, tab, table or pill wears the kit class | `tests/component-kit.test.ts` |
| A one-copy pattern is not built again; the files that had their own copy only lose them | `tests/ui-patterns.test.ts` |
| A new kit exception is one league's or one page's own version ("Fork: …" in a league folder, a route, or a `…Page` component) | `tests/ui-patterns.test.ts` |
| A player is drawn by `PlayerCell`, stats go in its `meta` slot, and it is always told the NFL team: the team color behind the photo is required (Brandon, 2026-12-30). A `define:vars` script calls `window.buildPlayerCellHTML` from `PlayerPhotoClient.astro` | `player-row` in `tests/ui-patterns.test.ts`, `tests/team-color-backdrop-guard.test.ts` |
| Passages of 12+ lines repeated word for word do not grow (11 lines of room, for one small fix made in two matching pages) | `tests/ui-patterns.test.ts` |

## When you find yourself writing something twice

1. Build the shared version and move both callers onto it.
2. Add it to `ONE_COPY` in `scripts/lib/ui-patterns.mjs`. Match the copy's
   **shape**, not its name: a search for functions called `ordinal` missed
   the private copies under other names.
3. Add a planted copy to `PLANTED` in `tests/ui-patterns.test.ts`; the test
   demands one, and it proves the rule can fail.
4. `node scripts/ratchet.mjs --skip-types --write` records the copies still
   out there. It never raises a number for a pattern already listed.

When the shared version's styles are global, a linked element also needs its
own `:hover` and `:focus` rules. A page's scoped class outranked the layouts'
`a:hover` underline; one global class does not. `TeamRow` nearly shipped that,
and matching before and after screenshots did not show it.

Sharing the data under a pattern is not sharing the pattern. PR #1932 first
moved 29 files to one photo lookup and left MVP and Dead Money drawing their
own rows around it; the owner saw at once that they did not match.

## When a count fails

- **Rose:** use the shared version the message names. Never raise the number.
- **Fell:** progress. Run the ratchet command above and commit the result.

A league's own look stays its own: that is a fork, and it is allowed. See
`theming-and-assets.md` § "Component kit". TheLeague's Rosters and Players
pages are custom by the owner's decision; their old copies are counted, not
condemned.

`node scripts/ui-patterns.mjs --scan` lists the longest repeats and the copies
left. `/release-review` runs it weekly to choose the next pattern.
