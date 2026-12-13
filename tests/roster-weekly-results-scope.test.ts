/**
 * `#weekly-player-results` is scoped to the page that ships it.
 *
 * The island feeds the player modal's Season Results table, and the loader
 * that builds it covers the WHOLE league — ~490 players. The AFL rosters page
 * shipped it whole: 849 KB of a 1.48 MB document, 57% of the page, downloaded
 * and re-parsed on every team switch, to serve a modal that shows ONE player.
 * Scoped to the franchise on screen it is 30 KB, and the page is 659 KB.
 *
 * The reachable set is not a guess. The modal opens only from
 * `[data-player-modal]`, bound to this page's own root, and all three views
 * (roster, planner, analytics) render those for this franchise's roster and
 * nothing else — measured, not assumed. A player outside the set degrades to a
 * hidden Season Results section rather than an error.
 *
 * TheLeague's page switches team IN PLACE, so its reachable set is every
 * club's players; it ships NO island and the sheet asks the per-player API.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf-8');
const AFL = read('src/components/shared/rosters/RostersPage.astro');
const TL = read('src/pages/theleague/rosters.astro');

describe('the AFL rosters page ships only its own players’ weekly results', () => {
  it('filters the league-wide payload down to the rendered roster', () => {
    expect(AFL, 'the loader still supplies the whole league')
      .toMatch(/const weeklyPlayerResultsAll = /);
    // The filter keys on `roster`, which IS the rendered set.
    expect(AFL).toMatch(/for \(const entry of roster\) \{[\s\S]{0,400}weeklyPlayerResults\[entry\.id\] = weeks;/);
  });

  it('never emits the unfiltered payload into the island', () => {
    const island = AFL.slice(AFL.indexOf('id="weekly-player-results"'));
    const tag = island.slice(0, island.indexOf('</script>'));
    expect(tag, 'the island must carry the SCOPED object').toContain('JSON.stringify(weeklyPlayerResults)');
    expect(tag, 'shipping the league-wide payload is the 849 KB regression')
      .not.toContain('weeklyPlayerResultsAll');
  });

  it('copies rather than trimming the loader’s cached payload', () => {
    // loadWeeklyPlayerResults caches per league-season, so mutating what it
    // returns would trim it for every later render in the same process.
    expect(AFL).not.toMatch(/delete weeklyPlayerResultsAll\[/);
    expect(AFL).toMatch(/const weeklyPlayerResults: typeof weeklyPlayerResultsAll = \{\};/);
  });
});

describe('TheLeague’s rosters page ships no island at all', () => {
  // Its page switches team IN PLACE from a payload holding all sixteen
  // rosters, so a scoped island would blank the sheet for every club but the
  // one the server rendered, and the league-wide one was 1.2 MB of a 5.5 MB
  // page. With no island the player sheet fetches the one player it shows
  // from /api/player-season-results, which works for any club.
  it('does not emit #weekly-player-results', () => {
    expect(TL).not.toContain('id="weekly-player-results"');
    expect(TL).not.toMatch(/buildWeeklyPlayerResults\(/);
  });

  it('the player sheet falls back to the per-player API when no island exists', () => {
    const modal = read('src/components/shared/PlayerDetailsModal.astro');
    expect(modal).toMatch(/if \(!weeklyDataEl && playerData\.id\)/);
    expect(modal).toContain('/api/player-season-results?league=');
  });
});
