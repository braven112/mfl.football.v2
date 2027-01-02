# League accounting

Dues, payments and winnings, in the league's own books.

**Read this before touching anything under `src/utils/books/`,
`src/utils/accounting-*`, or a league's `payouts` table.** Every rule here is a
way to tell someone they owe the wrong amount.

## League books: our own ledger

The league's own books are the only books (the owner's decision, January 2027).
Nothing here writes to MFL's ledger, and nothing should. The commissioner's page
is `/<league>/admin/accounting`; owners have `/<league>/my-balance`.

| | |
|---|---|
| Balances, pay links, prize corrections (pure) | `src/utils/books/ledger.ts` |
| Actions, views, notifications | `src/utils/books/service.ts` |
| Redis | `src/utils/books/store.ts` |
| API | `src/pages/api/books.ts` |
| Daily job | `src/pages/api/cron/dues-reminders.ts` |
| Receipts: reading and matching (pure) | `src/utils/books/receipts.ts` |
| Receipts in and out of the books | `src/utils/books/inbox.ts`, `src/pages/api/books-inbox.ts` |
| Screens | `src/components/shared/books/` |
| Tests | `tests/league-books.test.ts`, `tests/books-receipts.test.ts` |

- **The site never holds or moves money** (the owner's decision). Pay buttons
  open the commissioner's own app, and a payment counts once the commissioner
  confirms it.
- **Nothing is deleted.** Undo voids an entry and the entry keeps its log.
- **One ledger runs across seasons**, so there is no yearly carry-over.
- **Seasons roll on their own** (`booksClock`, `booksSeasons`): a new season
  shows up when the league year turns, or on the registry's `dues.opens` when
  dues are collected before that (TheLeague, January 1). Until then nothing
  names it: the AFL's 2027 stays out of its books before June 1, 2027. The
  books move on to it when the league year turns or its dues are charged.
- **The due date is a month and day, every year**, never earlier than the day
  its season opens, and it is not shown once it has passed.
  A season's view is every entry up to it, and a new entry is filed under the
  season on screen.
- **Several at once** (`parseLines`): the line is its own id, so pasting a list
  twice adds it once, and one wrong line adds nothing.
- **MFL credits a weekly high score for playoff weeks too.** The site pays the
  regular season only, as the rules do, so the two differ by those weeks.
- **Books with no dues charged show no balances**, only the start screen
  (`StartBooks.tsx`): a page of $0s reads as everyone being square.
- **Starting from MFL's books** (`src/utils/books/mfl-start.ts`): last season's
  closing balance, this season's dues, then MFL's entries since. Anything left
  after dues carries over. Ids come from MFL's record ids, so a second run adds
  only what is new; a payment typed into both years counts once; weekly high
  scores are skipped where the site adds its own.
- **Winners keep their dues** (`withKeptDues`, Setup can turn it off): what a
  team owes, plus next season's dues when they are not charged yet, stays in
  the books and the rest is sent. It is worked out on every read, so it moves
  with the books until the prize is marked sent, and is never stored.
- **A prize that is sent is outside the dues balance**, and so is its payout,
  except the part kept for dues.
  Otherwise the champion would look paid up without paying.
- **Winnings wait for final results**: a weekly prize until two days after its
  week ends, the rest until the last bracket week is over. The feeds name a
  leader while games are still being played.
- **Corrections move a prize only if it was not sent**, a prize the
  commissioner undid stays undone, and missing results never remove one.
- **A read that fails throws.** An empty ledger says every team is square.
- **Previews keep separate books** (`preview:` keys), because they share
  production's database.
- **The team comes from the session**, never from the request body.
- **Every owner sees the open books** (`openSeason`, a tab on My Balance; Setup
  can show totals only). A payment is who and how much: its note, app and payer
  name stay with the commissioner. Labels on charges and credits are shown.
- **A winner says a sent prize arrived.** That is stored on the payout, and
  undoing and resending it asks again.

## Matching payments

A receipt is one payment seen in an email or a screenshot. It is kept apart
from the books until it becomes an entry (`receiptId`).

- **No mailbox access on our side** (the owner's decision: no forwarding, no
  email service). The commissioner runs a read-only script in their own Google
  account (`gmail-script.ts`). It sends the sender, subject, preview line and
  Gmail's signature check, and the server does all the reading, so a changed
  format is fixed here without anyone pasting again. Its key opens only
  `books-inbox`, and only its hash is stored.
- **An email counts only if Gmail verified its signature** and the domain is the
  app's own. Zelle comes from the bank, and any bank domain can sign an email,
  so a Zelle payer is trusted only from the domain it was matched from before.
- **Only three things are added without a tap**: a payer matched before, paying
  exactly what the team owes; the same, covering the PayPal fee; or a receipt
  that proves the team's own "I paid". Owner names only suggest. Screenshots
  always wait.
- **One payment counts once**: by receipt id, across an email and a screenshot
  of it (`isMatched`), against a payment already typed in (`sameAs`), and across
  two leagues with one commissioner (`claimReceipt`).
- **An email it can't read is shown in Setup**, never dropped quietly. The
  Venmo, PayPal and Cash App wording has not been checked against real emails;
  the Zelle wording has.
- **Screenshots are read and thrown away.**

## Reading MFL's ledger, once

MFL's ledger is read only to start the books (`src/utils/mfl-accounting.ts`).
Positive is in the team's favor there too, so amounts come across unchanged.

### The response shape — verified, not guessed

MFL returns a **flat `entry` list, every field a string**:

```json
{"version":"1.0","accounting":{"entry":[
  {"id":"59799186","franchise_id":"0015","amount":"825",
   "description":"AFL Champion, NL Champion, ...","timestamp":"1767219728"}]}}
```

This is worth stating loudly because the normalizer was originally written
against three shapes *guessed from MFL's prose docs* — `franchise` with nested
`transaction`, a flat `transaction` list, a summary-only form. **MFL returns
none of them.** All three parsed the real payload to an empty ledger: a league
with 26 transactions reporting zero, no error anywhere, every owner shown
square. `tests/mfl-accounting.test.ts` pins the real payload — don't delete
that test, and don't add a shape you haven't seen a response for.

- **The read needs no cookie**, whatever MFL's docs say, but the api host answers
  with a 302 that has to be followed.
- **An empty body is a failed read, not an empty ledger.** Treating it as "no
  records" would show every team square.

## Winners are derived, never typed in

Nothing in a payout run is hand-entered. The planner reads what each league
already publishes:

| Source kind | Reads |
|---|---|
| `placement` | Placement brackets. Each final decides TWO places — winner takes the bracket's place, loser the one below. |
| `award` | The league's resolved award record (`data/afl-fantasy/awards-history.json`). |
| `playoff-seed` | `seed` on the FIRST round of each conference bracket. |
| `competition-rank` | The all-play tier table, rebuilt with the same helpers the standings page uses. |
| `weekly-high` | Weekly results, through the week the playoffs start. |

Four things that are load-bearing:

- **Seeds are only readable on the opening round.** Later rounds carry
  `winner_of_game` refs instead.
- **The Toilet Bowl and the NIT are title brackets by `isTitleBracket()`** —
  neither name contains "Nth place". Left unfiltered they claim 1st place
  overall. `CONSOLATION_NAME` in the planner is what stops that.
- **A 0-0 final is unplayed, not a tie.** Both are "no winner", but only one
  of them stays that way.
- **Weekly-high ties SPLIT.** Both constitutions say so. A winner-takes-all
  tiebreak quietly underpays an owner every time two teams tie.

- **Premier League / D-League ties SPLIT too**, on all-play rate, across the
  places they cover (constitution § Premier/D-League Tiebreakers; points only
  decide promotion and relegation). `src/utils/prize-split.mjs` is the one copy:
  the books, the standings board, the Prizes tab and the season finale all
  call it. Both tied teams are described by the better place ("3rd").

**A prize that cannot be derived is reported, never skipped.** A run that
silently omits the NIT looks exactly like one where nobody won it.

**The planner is pure** — no fetch, no fs, no clock, no registry lookups.
That is what lets the route, a test and a future CLI produce the same plan,
and why "why did it pay that" is answerable by replaying inputs.

## Prize tables live in the registry, once

`payouts` in `src/config/leagues-data.mjs` is the only prize table. It was not
always: `StandingsTable.astro` hardcoded `TIER_PRIZES` until Aug 2026, so the
badge an owner read and the dollars the commissioner paid were two
independent constants free to disagree. That component now derives from the
registry. **Do not reintroduce a prize amount anywhere else** — put it in the
registry and read it.

`prizePool` is the constitution's stated total. It is **display-and-reconcile
only**: the planner never scales or caps a prize to fit it, and the page shows
the drift so a human decides. Silently correcting a total is how a real prize
disappears.

### The AFL pays FOUR division titles, not six

The AFL has six divisions but each conference sends only four playoff teams —
its two best division winners (seeds 1-2) plus two wild cards (seeds 3-4). A
third division winner who misses the playoffs is **not paid**.

That is why both prizes key off playoff seed rather than a division-title
award slug. Paying all six division slugs totals $2,525 against a stated
$2,220 pool; paying the four seeds totals $2,225, which is the pool within the
same rounding TheLeague's "approximately $712" carries. Confirmed with the
commissioner, Aug 2026 — **do not "fix" this back to six division awards.**

TheLeague's table reconciles exactly: the derived 2025 plan totals $712.
