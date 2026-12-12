# Buck in the group chat

## 2026-12-12 — built, trial mode (drafts for approval)

**Ask (Brandon):** when someone in a league's GroupMe asks a history question or
makes a checkable claim ("this has to be the first time 4 teams have done XYZ"),
Buck Archives looks it up and Schefter posts the answer — nobody tags a bot.
When Buck lacks the data, a Claude session builds the ability.

**His rulings:** Schefter's bot speaks, quoting Buck word for word (Buck is a
byline, never rewritten by a persona). Max 3 posts per league per Pacific day.
Both leagues from the start. Claims get answered whether they hold or not.
Trial first: every answer is a draft he approves; the trial exists to TUNE the
detector and judge before it runs on its own.

**Shape:**
- `scripts/buck-chat-listen.ts` — a step of `groupme-sync.yml` (every Vercel
  cron tick, no commit). Runs under **vite-node, not tsx**: Buck's engine reads
  league data through `src/utils/league-data.ts`, which uses
  `import.meta.glob`, and tsx dies on it.
- Haiku detector (one batched call per run, prefiltered locally) →
  `askHistory` (same engine, same team-name masker as the Ask endpoint) →
  Haiku judge (`answered` / `no-data` / `unclear`).
- Rows in Redis only (`src/utils/buck-chat/store.ts`) — they hold chat text and
  GroupMe names, and the repo is public. Near misses and unclear lookups are
  kept for tuning.
- `/live/buck-chat` — Approve posts as a threaded GroupMe reply through
  `src/utils/buck-chat/post.ts`; Skip records a reason, tallied at the top.
- Mode is the registry lane `schefter.lanes.buckChat`: `'approve'` | `'auto'` | false.
- Posts use kind `buck-answer`, in `OWN_BUDGET_KINDS` (its 3/day budget is
  enforced in post.ts), so it never takes the league's one calendar slot.

**Data gaps:** a `no-data` verdict files a `buck-data-gap` issue (rewritten
question + what was missing only — never chat text or names, the repo is
public) and dispatches `buck-data-gap.yml`, where claude-code-action builds it
on a branch from staging and opens a PR. One a day across leagues, each
distinct gap once (fingerprint, 90 days).

**Traps:**
- First run per league only sets the watermark; it never answers the backlog.
- The detector's watermark only advances after the batch is handled, so a
  model outage retries rather than drops messages.
- Rules questions are "none" by prompt: they belong to Roger and the
  Constitution, never Buck.
