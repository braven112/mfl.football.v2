# Articles: nothing made up, each better than the last

The owner's goal (Brandon, 2026-12-30): an article never makes anything up, it
always uses our data, it writes its own rule when it notices it is not
following the data, and each one is better than the one before.

Every column a model writes passes `reviewDraft`
(`scripts/article-utils/fact-check.mjs`) before it publishes.

| Step | What happens |
|---|---|
| Code checks | Scores, records, weeks, days, players, positions and teams the fact sheet does not print (`draft-facts.mjs`) |
| Learned rules | Patterns written from earlier mistakes (`article-rules.mjs`) |
| Second model | Names the fact-sheet line behind each factual sentence. Code checks the line exists; a skipped sentence counts as unproven |
| Repair | Only the wrong sentences go back to the writer, twice at most. Still wrong, they are cut |
| Learn | Each miss becomes a lesson every later writer and checker reads, and a pattern code runs when it passes `vetPattern` |
| Score | The share of the first draft that was right, against that column's last edition |

- **A check that breaks repairs itself, and the column still publishes**
  (Brandon, 2026-12-30: "if it breaks it needs to fix itself and release not
  simply fail"). `reviewDraft` and `recordReview` never throw. In order: a busy
  API is tried again, the other model answers, the check is asked in smaller
  pieces, and last the code checks run alone and cut what they can prove wrong.
  That edition is not scored, and the line says how many sentences only code
  checked. The workflow also
  runs a failed column a second time (`each_league`).
- **A new column is checked by construction** when it goes through
  `schefter-weekly-articles.mjs`. One with its own generator calls
  `reviewDraft` last, after any other rewrite.
- **The checker knows only the fact sheet.** When it flags something true, the
  fix is a line on the sheet, not a softer checker.
- **Opinions stay.** A pick and its predicted score, a joke, praise and
  criticism are the writer's. Superlatives are facts.
- **No invented sources.** "I'm told" and "league sources" are banned in columns,
  because the source is our own data. Schefter's tip and rumor posts have real
  tips and keep them.
- **Rules are data, never code.** They switch on with nobody watching, so a
  rule is a sentence plus an optional regular expression in
  `data/article-facts/rules.json`. Delete an entry to retire a rule.
- `data/article-facts/` is written by the article job and read by no page. A
  commit of only those files does not build the site
  (`scripts/vercel-ignore-build.mjs`).
- The older check for repeated wording inside one Pecking Order, and for how a
  team reached a game, still runs first: `schefter.md` § "Every recap is about
  its team".

**Try a column without publishing:** run the `Schefter Articles` workflow with
`dry_run`. The log shows each caught sentence, the score, the rules it would
add and the finished column.

Guards: `tests/article-fact-check.test.ts`, `tests/article-rules.test.ts`.
