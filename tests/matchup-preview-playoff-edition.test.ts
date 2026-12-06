/**
 * The Saturday Matchup Preview's AFL playoff edition (Brandon, 2026-12-05):
 * the bracket feed says which tournament, round and seeds each game is, and
 * one stakes line per game; the NIT's draft angle is never overstated; a
 * playoff game never touches the draft.
 *
 * The fixture is the AFL's real 2025 bracket feed, every round played, so the
 * whole postseason (weeks 15-18) is pinned against one season MFL actually ran.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  playoffWeekSlate,
  editionLabel,
  bracketStrip,
  buckNote,
  nitDraftNote,
} from '../src/utils/playoff-preview.mjs';
import { guardSeason, playoffSlateFor, playoffPromo } from '../scripts/article-types/matchup-preview.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';

const feed = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'afl-fantasy', 'mfl-feeds', '2025', 'playoff-brackets.json'), 'utf8'),
);
const prizes = { nit: 50, 'afl-championship': 300, 'al-champion': 150, 'nl-champion': 150 };

describe('playoffWeekSlate', () => {
  it('reads the conference semifinal week: four title games first, then all eight NIT games', () => {
    const s = playoffWeekSlate(feed, 15, { prizes });
    expect(s.complete).toBe(true);
    expect(s.games.map((g) => g.section)).toEqual([...Array(4).fill('title'), ...Array(8).fill('nit')]);
    expect(s.games.slice(0, 4).map((g) => g.round)).toEqual(['AL Semifinal', 'AL Semifinal', 'NL Semifinal', 'NL Semifinal']);
    // The better seed leads every card.
    expect(s.games[0].a.seed).toBe(1);
    expect(s.games[0].b.seed).toBe(4);
    expect(s.games[0].stakes).toBe('Winner plays for the AL title.');
    expect(editionLabel(s)).toBe('Conference Semifinals');
  });

  it('wires NIT stakes from the bracket: where the loser goes comes from the feed', () => {
    const first = playoffWeekSlate(feed, 15, { prizes }).games.find((g) => g.section === 'nit')!;
    expect(first.round).toBe('NIT First Round');
    expect(first.stakes).toBe('Winner moves on in the NIT. Loser drops to the NIT 5th-place bracket.');
    const semi = playoffWeekSlate(feed, 17, { prizes }).games.find((g) => g.round === 'NIT Semifinal')!;
    expect(semi.stakes).toBe('Winner plays for the NIT title ($50). Loser plays in the NIT 3rd-place game.');
  });

  it('names the conference title and the AFL title with their prizes', () => {
    const w16 = playoffWeekSlate(feed, 16, { prizes });
    expect(editionLabel(w16)).toBe('Conference Championships');
    expect(w16.games[0].stakes).toBe('Winner is the AL champion ($150) and plays for the AFL title.');
    expect(w16.games.filter((g) => g.section === 'pride').map((g) => g.round)).toEqual(['AFL 5th-place semifinal', 'AFL 5th-place semifinal']);
    const w17 = playoffWeekSlate(feed, 17, { prizes });
    expect(editionLabel(w17)).toBe('AFL Championship Week');
    expect(w17.games[0]).toMatchObject({ round: 'AFL Championship', stakes: 'Winner is the AFL champion ($300).' });
  });

  it('covers the NIT finals in Week 18, with no title games left', () => {
    const w18 = playoffWeekSlate(feed, 18, { prizes });
    expect(w18.games.every((g) => g.section === 'nit')).toBe(true);
    expect(w18.games[0]).toMatchObject({ round: 'NIT Championship', stakes: 'Winner is the NIT champion ($50).' });
    expect(editionLabel(w18)).toBe('NIT Championship Week');
  });

  it('never writes a draft pick into any stakes line', () => {
    for (const w of [15, 16, 17, 18]) {
      for (const g of playoffWeekSlate(feed, w, { prizes }).games) expect(g.stakes).not.toMatch(/draft|pick/i);
    }
  });

  it('is incomplete when MFL has not filled a round in yet', () => {
    const unfilled = JSON.parse(JSON.stringify(feed));
    const round = unfilled.brackets['2'].playoffBracket.playoffRound[0];
    for (const g of round.playoffGame) for (const side of [g.home, g.away]) delete side.franchise_id;
    expect(playoffWeekSlate(unfilled, 15).complete).toBe(false);
  });

  it('resolves a later round from the earlier scores when MFL leaves the ids off', () => {
    const unfilled = JSON.parse(JSON.stringify(feed));
    const final = unfilled.brackets['2'].playoffBracket.playoffRound[1].playoffGame;
    delete final.home.franchise_id;
    delete final.away.franchise_id;
    const al = playoffWeekSlate(unfilled, 16).games[0];
    expect([al.a.franchiseId, al.b.franchiseId].sort()).toEqual(['0005', '0007']);
  });
});

describe('bracketStrip', () => {
  it('marks the finished semifinals and puts the AL champion first in the final', () => {
    const strip: any = bracketStrip(feed, 17);
    expect(strip.conferences.map((c: any) => c.label)).toEqual(['AL', 'NL']);
    expect(strip.conferences[0].rounds[0].games.every((g: any) => g.winner)).toBe(true);
    expect(strip.final.current).toBe(true);
    expect(strip.final.a.from).toBe('al');
  });
});

describe('the NIT note', () => {
  // Brandon: "be very careful that we don't overstate what's happening in the NIT".
  it('says one spot at most, round 1 only, and no guarantee', () => {
    const note = nitDraftNote({ ...LEAGUES['afl-fantasy'].playoffPreview.nit, prize: 50 });
    expect(note).toContain('The NIT champion wins $50.');
    expect(note).toContain('top 5 NIT finishers each add 1.5 points');
    expect(note).toContain('up one spot in round 1 at most');
    expect(note).toContain('only if the math works out');
  });
});

describe("Buck's note", () => {
  const nameOf = (id: string) => ({ a: 'Smokane FC', b: 'Jewpacabra' })[id] ?? id;
  const resume = (over = {}) => ({ franchiseId: 'x', since: 2010, seasons: 15, trips: 5, lastTrip: 2024, wins: 4, losses: 3, finals: 1, titles: [], ...over });

  it('leads with the playoff meetings when they have met', () => {
    const note = buckNote({ a: 'a', b: 'b', meetings: [{ year: 2019, week: 15, score: 121.5, opp: 98 }], resumeA: resume(), resumeB: resume(), year: 2026 }, nameOf);
    expect(note).toBe('A playoff rematch: Smokane FC won their only postseason meeting, 121.5-98 in 2019.');
  });

  it('falls back to their own playoff past when they never have', () => {
    const note = buckNote({ a: 'a', b: 'b', meetings: [], resumeA: resume({ titles: [2013] }), resumeB: resume({ lastTrip: 2016 }), year: 2026 }, nameOf);
    expect(note).toMatch(/^First playoff meeting between these two\. /);
  });
});

describe('the column', () => {
  it('previews Week 18 only in a league with a playoff edition', () => {
    expect(guardSeason(18, 2026, new Date(), { currentWeek: 18, league: 'afl-fantasy' })).toBe(true);
    expect(guardSeason(18, 2026, new Date(), { currentWeek: 18, league: 'theleague' })).toBe(false);
  });

  it('runs the playoff edition for the AFL only, and only past the regular season', () => {
    const data = { league: { league: { lastRegularSeasonWeek: '14' } }, playoffBrackets: feed };
    expect(playoffSlateFor(data, 15, 'afl-fantasy')?.games.length).toBe(12);
    expect(playoffSlateFor(data, 14, 'afl-fantasy')).toBeNull();
    expect(playoffSlateFor(data, 15, 'theleague')).toBeNull();
  });

  it('writes a playoff chat line with the URL last', () => {
    const line = playoffPromo(
      {
        week: 16,
        playoffEdition: { label: 'Conference Championships' },
        matchups: [
          { a: { franchiseId: '1' }, b: { franchiseId: '2' }, playoff: { section: 'title', round: 'AL Championship' } },
          { a: { franchiseId: '3' }, b: { franchiseId: '4' }, playoff: { section: 'title', round: 'NL Championship' } },
          { a: { franchiseId: '5' }, b: { franchiseId: '6' }, playoff: { section: 'nit', round: 'NIT Quarterfinal' } },
        ],
      },
      (id: string) => `Team ${id}`,
      'https://afl-fantasy.com/afl-fantasy/news/x',
    );
    expect(line).toBe('🏆 Week 16 Playoff Edition, Conference Championships: Team 1 vs Team 2 for the AL title, Team 3 vs Team 4 for the NL title, plus every NIT game ▸ https://afl-fantasy.com/afl-fantasy/news/x');
  });
});
