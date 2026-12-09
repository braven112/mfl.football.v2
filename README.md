# MFL.football

**A multi-league fantasy football platform with AI agents in production, built almost entirely through agentic engineering with Claude Code.**

[mfl.football](https://mfl.football) · [TheLeague](https://theleague.us) · [AFL Fantasy](https://afl-fantasy.com) · [How the evals work](docs/evals-explained.md)

MFL.football turns a MyFantasyLeague league into a premium, branded website with its own AI staff: a beat reporter who breaks the league's news, a historian who answers questions about decades of league data, and a rules expert who knows the constitution cold. It runs in production for real leagues across several formats, and every surface works in light and dark themes.

> **See it live at [theleague.us](https://theleague.us)**, a 16-team dynasty league that has run on this platform all season. Start with [the AI beat reporter's feed](https://theleague.us/news), [this week's Matchup Preview](https://theleague.us/news/sf_2026_matchup_preview_w13), [Ask Roger](https://theleague.us/rules-chat) and [League History](https://theleague.us/history). [mfl.football](https://mfl.football) is the product site.

| | |
|---|---|
| **1,500+** merged pull requests | **860+** test suites, including dozens of guard tests that enforce a rule |
| **13** Claude Code subagents, **10** skills, **11** slash-command pipelines | **4** AI agents in production, on **3** Claude model tiers |
| **58** GitHub Actions workflows, bridged to Vercel Cron | **7** leagues on one codebase: dynasty, keeper, best ball, history-only |

---

## AI agents in the product

### Buck Archives, the league historian (tool-using agent)

<img src="public/assets/whats-new/buck-live-chat-theleague.webp" alt="Buck Archives answering follow-up questions about league titles and playoff appearances" width="300" align="right">

Owners ask questions like *"Has a team ever started 9-1 with fewer total points?"* or *"What if this trade never happened?"* and get an answer computed from 20+ years of real league data.

- **An agent loop with typed tools:** `run_query` (a purpose-built query engine over seasons, games, players and transactions), `record_book`, `record_watch`, `calc` and `what_if`, ending in a structured `answer` call. Code: [`src/utils/league-history/ask.ts`](src/utils/league-history/ask.ts).
- **Grounded by construction:** the model never does arithmetic and never writes the table it shows. Every number comes from the engine's output, so an answer can't invent a stat.
- **Multi-turn live chat:** follow-ups read as one conversation, and each answer can be shared as a link or a picture with its chart.
- **Counterfactuals:** "best lineup started" and "this trade never happened" simulations replay a season with each team keeping its own players.

<br clear="right">

### Claude Schefter, the AI beat reporter (autonomous agent)

<img src="public/assets/whats-new/schefter-report-dark.webp" alt="The Schefter Report feed with AI-written league news next to real NFL news" width="100%">

An always-on newsroom that watches the league and writes about it with no human in the loop.

- **Event-driven:** scheduled scans read new MFL transactions, classify them by news value, and write posts, columns, trade grades, waiver recaps and a Saturday matchup preview with predicted scores. They post to the site, push notifications and the league's GroupMe chat.
- **Guardrails written as code, not prompt hopes:** name redaction covers every name a team has ever used, team attribution is verified against rosters, and daily caps count *topics* (not just posts) so one story can't take over the feed. Each guardrail exists because something real went wrong, and a test pins it.
- **A persona per league:** each league can have its own reporter voice. Leagues without one get the house reporter, Max Insider. Prompts are kept in a private repository and pulled in at build time.
- **Anonymous tips:** owners can tip the reporter, who works the tip into a rumor without revealing the source.

#### Example: the Saturday Matchup Preview

<img src="docs/readme/matchup-preview-article.webp" alt="Week 13 Matchup Preview: playoff odds chart, then the Game of the Week card with a map of the two teams' hometowns, the live score so far and the reporter's write-up" width="480" align="right">

Every Saturday the reporter publishes a preview of the week's games, built from data first and words second:

- **Playoff odds** from 10,000 simulated seasons, showing how much each team's odds swing on this week's result.
- **Every game ranked by stakes**, each with a map of the two teams' hometowns, the score so far for games already played, and the key NFL game for both lineups.
- **A short write-up per game** that ends with a pick and a predicted score. The featured game gets about ten sentences, the rest get two to five.
- The model writes the prose only. The odds, the maps and the scores are computed in code and rendered around it.

Read the full article: [Week 13 Preview: Gridiron Geeks and Pigskins Collide](https://theleague.us/news/sf_2026_matchup_preview_w13).

<br clear="right">

### Roger, the rules expert (an evaluated LLM feature)

<img src="public/assets/whats-new/ask-roger-dark.webp" alt="Ask Roger answering salary cap and roster questions from the league constitution" width="100%">

Roger answers rules questions from the league constitution, in the chat and on the site. He's also the project's reference implementation for **evals**:

- **A golden dataset** of behavioral contracts: factual accuracy, refusing to answer what the constitution doesn't cover, scope discipline, a strict format contract, date handling and prompt-injection resistance. See [`tests/eval/roger.eval.ts`](tests/eval/roger.eval.ts).
- **Hybrid grading:** deterministic graders for anything a regex can check, plus a rubric-driven **Claude Opus judge** for judgment calls.
- **An improvement flywheel** ([`scripts/roger-improvement-loop.ts`](scripts/roger-improvement-loop.ts)): real owner questions are audited, failures are drafted into proposed eval cases, a human approves the ground truth, and the cases are promoted into the dataset. The eval set grows from production traffic.
- The full write-up: **[Evals: How You Know Your LLM Feature Actually Works](docs/evals-explained.md).**

### League Launcher (AI-assisted onboarding)

Onboarding a new league reads its public MFL settings, sets every feature it can by rule, and asks Claude to review only the decisions the rules can't make ([`src/utils/league-launcher.ts`](src/utils/league-launcher.ts)). The rules engine decides wherever it can, and the model only handles the gaps.

### Production practices across every AI feature

- **Model choice is pricing:** Haiku for the $49/yr products, Sonnet for full custom sites, Opus as the eval judge. One line of league config sets it.
- **Every LLM endpoint** requires a session and a per-owner rate limit (`src/utils/rate-limit.ts`). Any user-supplied URL goes through an SSRF guard before the server fetches it.
- **Prompt changes are treated like code changes.** A moved prompt gets a byte-for-byte diff check, because one changed character changes behavior and breaks the prompt cache without failing any test.

---

## Agentic engineering: how this repo is built

Nearly all of this codebase was written by Claude Code agents working from a single owner's direction. The interesting engineering is the system that keeps a fleet of agents correct on a large codebase with a lot of hard-won rules.

### Context engineering

- **[`CLAUDE.md`](CLAUDE.md) is a router, not an encyclopedia.** It carries only rules that apply everywhere and a table that maps each area of the code to its rules doc and its trap, in one line. Domain knowledge lives in [`docs/claude/rules/`](docs/claude/rules/) and dated insight journals in [`docs/claude/insights/`](docs/claude/insights/).
- **An edit-time hook** ([`.claude/hooks/path-guard.mjs`](.claude/hooks/path-guard.mjs)) maps every file an agent edits to its domain. It runs that domain's guard tests on the spot and injects the governing rules doc the first time an agent touches that area. The router fires on its own instead of depending on an agent remembering it.
- **Long-context work is offloaded.** Questions that mean reading a whole corpus to say a little go to a second model ([`scripts/gemini-ask.mjs`](scripts/gemini-ask.mjs)), so context cost scales with the answer, not the corpus.

### Guard tests are the memory

When a bug ships, the fix includes a **guard test** that scans the codebase and fails the build if the pattern comes back. Examples: a hardcoded league ID, an unscoped Redis key, a page forked into a second league, a reminder sent before checking who already got the push. **Ratchet baselines** (type errors, forked pages) can only shrink. Agents can't regress what they don't remember, because the test remembers for them.

### Subagents, skills and pipelines

| Kind | Examples |
|---|---|
| **Subagents** ([`.claude/agents/`](.claude/agents/)) | `sibling-drift-checker` (does the other league's copy of this file need the same fix?), `guard-gap-auditor` (which rules exist only as prose?), `clientrouter-lifecycle-auditor`, `mfl-api-expert`, `qa-investigator`, `code-reviewer` |
| **Skills** ([`.claude/skills/`](.claude/skills/)) | `/guard-test` (turn a rule into a test), `/ratchet`, `/rebase` (resolves conflicts by file class), `/new-page` and `/new-cron` (scaffolds with the rules built in), `/rollover-check`, `/launch-check` |
| **Pipelines** ([`.claude/commands/`](.claude/commands/)) | `/feature` (story, design, build, QA, parallel review, ship, retro), `/live`, `/hotfix`, `/release-review`, `/promote` |

Where a script can do the work, it does, and the agent only makes the judgment calls. Each of these agents runs a deterministic script first and judges second. The reasoning is in [`deterministic-tooling.md`](docs/claude/insights/features/deterministic-tooling.md).

### Cross-model review

Pull requests can get an independent review from a second model provider ([`scripts/pr-review-external.mjs`](scripts/pr-review-external.mjs)). Its parser treats an unreadable review as a failure rather than a clean pass. That lesson came from a real review that had found a real bug and was being scored as "no findings" ([`pr-review-pipeline.md`](docs/claude/insights/features/pr-review-pipeline.md)).

---

## The platform

- **One codebase, many leagues.** Every league constant (IDs, domains, clocks, features, salary rules) lives in one registry ([`src/config/leagues-data.mjs`](src/config/leagues-data.mjs)), and a test fails the build if one is hardcoded anywhere else. Adding a league is a single registry entry.
- **Every surface is themed.** Each league has its own brand, light and dark mode, seasonal and throwback skins, and site-wide styles, all through design tokens.
- **Live scoring** ([mfl.football/live](https://mfl.football/live)) blends MFL and ESPN data, with a broadcast-style board and a React Native companion app ([`apps/mobile`](apps/mobile)).
- **Stack:** Astro 7 (SSR + static), React islands, TypeScript, Vercel (functions, Blob, Cron), Upstash Redis, the Anthropic SDK, PartyKit for live draft rooms, Storybook and vitest.

---

## For contributors

```bash
pnpm install          # pnpm only; npm ignores the lockfile
pnpm dev              # local dev server
pnpm test:unit        # vitest unit and guard tests
pnpm test:types       # type-error ratchet (about 2.5 min)
pnpm eval:roger       # live Roger eval (paid API calls, never in CI)
```

Read [`CLAUDE.md`](CLAUDE.md) before changing anything. It applies to people as much as to agents.

Built by [Brandon](https://github.com/braven112) with [Claude Code](https://claude.com/claude-code).
