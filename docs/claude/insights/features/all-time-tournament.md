# All-Time Teams and the All-Time Tournament

## 2026-12-25 — first build (PR #1920)

- **A side competition borrows the pages owners already use.** The tournament
  was built as its own page first; Brandon asked for the existing Set Lineup
  and Playoffs pages instead. One value switches each page
  (`loadLineupEvent` / `tournamentIsOn`), and null means the NFL page.
  Announce it in February: before then the changelog would point at nothing.
- **Turning on another league** takes `allTimeTournament: true` in the registry
  AND the `showTournament` branch in that league's `playoffs.astro` route.
- **MFL's player file is the season as it ENDED.** Someone cut or retired by
  then has no club (Hunt 2018, Olsen 2020, Folk 2026), so the clubs they played
  for are listed in `RELEASED_FROM` (all-time-tournament-store.ts). A player cut
  after this was written shows the NFL shield until he is added.
- **A per-game board needs a rule for a spot nobody qualifies at.** Taking the
  best average put a team first on one 29.5-point start by a streamed defense;
  it takes the most-used player.
