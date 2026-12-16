import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  findLastResult,
  findLastPlayedWeek,
  findNextGame,
  findNextWeek,
  franchiseSchedule,
  opponentsByWeek,
  parseWeeklySchedule,
} from '../src/utils/schedule-data.mjs';
import { LEAGUES } from '../src/config/leagues-data.mjs';

const ROOT = join(__dirname, '..');

function feedFor(slug: string, year: number) {
  return JSON.parse(
    readFileSync(join(ROOT, 'data', slug, 'mfl-feeds', String(year), 'schedule.json'), 'utf8'),
  );
}

/**
 * The whole reason this module exists. MFL stamps `result: "T"` on a matchup
 * that has not kicked off yet, so anything reading `result` without checking
 * for a score reports the rest of the season as ties.
 */
describe('an unplayed game is not a tie', () => {
  const unplayed = {
    schedule: {
      weeklySchedule: [
        {
          week: '5',
          matchup: [
            {
              franchise: [
                { id: '0001', isHome: '1', result: 'T', spread: '0' },
                { id: '0002', isHome: '0', result: 'T', spread: '0' },
              ],
            },
          ],
        },
      ],
    },
  };

  it('marks it unplayed and leaves the outcome null', () => {
    const [{ games }] = franchiseSchedule(parseWeeklySchedule(unplayed), '0001');
    expect(games).toHaveLength(1);
    expect(games[0].played).toBe(false);
    expect(games[0].outcome).toBeNull();
  });

  it('is still the next game to play', () => {
    const next = findNextGame(franchiseSchedule(parseWeeklySchedule(unplayed), '0001'), 1);
    expect(next).toMatchObject({ week: 5, played: false });
  });
});

describe('doubleheaders stay plural', () => {
  const doubleheader = {
    schedule: {
      weeklySchedule: [
        {
          week: '1',
          matchup: [
            {
              franchise: [
                { id: '0001', isHome: '1', result: 'W', score: '120.5' },
                { id: '0002', isHome: '0', result: 'L', score: '99.0' },
              ],
            },
            {
              franchise: [
                { id: '0003', isHome: '1', result: 'W', score: '130.0' },
                { id: '0001', isHome: '0', result: 'L', score: '110.25' },
              ],
            },
          ],
        },
      ],
    },
  };
  const weeks = parseWeeklySchedule(doubleheader);

  it('returns both of a franchise’s games for the week', () => {
    const schedule = franchiseSchedule(weeks, '0001');
    expect(schedule).toHaveLength(1);
    expect(schedule[0].games.map((g) => g.opponentId)).toEqual(['0002', '0003']);
  });

  it('keeps both outcomes and both scores', () => {
    const [{ games }] = franchiseSchedule(weeks, '0001');
    expect(games.map((g: any) => g.outcome)).toEqual(['W', 'L']);
    expect(games.map((g: any) => g.score)).toEqual([120.5, 110.25]);
  });

  it('reports both opponents in the grid cell', () => {
    const cell = opponentsByWeek(weeks).get('0001')?.get(1);
    expect(cell?.map((entry) => entry.opponentId)).toEqual(['0002', '0003']);
  });

  it('reports the week once, with both games under it', () => {
    expect(weeks.map((w: any) => w.week)).toEqual([1]);
    expect(franchiseSchedule(weeks, '0001')[0].games).toHaveLength(2);
  });
});

describe('findNextGame', () => {
  const weeks = parseWeeklySchedule({
    schedule: {
      weeklySchedule: [
        {
          week: '1',
          matchup: {
            franchise: [
              { id: '0001', isHome: '1', result: 'W', score: '120.5' },
              { id: '0002', isHome: '0', result: 'L', score: '99.0' },
            ],
          },
        },
        {
          week: '2',
          matchup: {
            franchise: [
              { id: '0001', isHome: '0', result: 'T' },
              { id: '0003', isHome: '1', result: 'T' },
            ],
          },
        },
      ],
    },
  });

  it('skips played weeks and returns the first pending game', () => {
    const next = findNextGame(franchiseSchedule(weeks, '0001'), 1);
    expect(next).toMatchObject({ week: 2, opponentId: '0003', played: false });
  });

  it('returns null once nothing is left', () => {
    expect(findNextGame(franchiseSchedule(weeks, '0001'), 3)).toBeNull();
  });

  it('accepts MFL’s single-object matchup shape', () => {
    expect(weeks[0].matchups).toHaveLength(1);
  });
});

describe.each(['theleague', 'afl-fantasy'])('the committed %s feed parses', (slug) => {
  const league = LEAGUES[slug as keyof typeof LEAGUES];
  const year = 2025; // a completed season, so the played branch is exercised
  const weeks = parseWeeklySchedule(feedFor(league.dataPath.replace('data/', ''), year));

  it('has ascending weeks, each with two franchises per matchup', () => {
    expect(weeks.length).toBeGreaterThan(10);
    expect(weeks.map((w) => w.week)).toEqual([...weeks.map((w) => w.week)].sort((a, b) => a - b));
    for (const { matchups } of weeks) {
      expect(matchups.length).toBeGreaterThan(0);
      for (const matchup of matchups) expect(matchup.franchises).toHaveLength(2);
    }
  });

  it('gives franchise 0001 a full season of played games with outcomes', () => {
    const games = franchiseSchedule(weeks, '0001').flatMap((entry: any) => entry.games);
    const played = games.filter((g: any) => g.played);
    expect(played.length).toBeGreaterThan(10);
    for (const game of played) {
      expect(['W', 'L', 'T']).toContain(game.outcome);
      expect(game.score).toBeGreaterThan(0);
    }
  });
});

/**
 * MFL creates the playoff weeks before it draws them: the live 2026 feeds
 * carry `{"week":"15"}` with no `matchup` for TheLeague 15-17 and the AFL
 * 15-18. Rendering those weeks puts a column in the grid where every club
 * shows the bye dash, which reads as a real bye.
 */
describe('a week with no matchups is not a scheduled week', () => {
  it('drops the undrawn week', () => {
    const weeks = parseWeeklySchedule({
      schedule: {
        weeklySchedule: [
          {
            week: '14',
            matchup: {
              franchise: [
                { id: '0001', isHome: '1', result: 'T' },
                { id: '0002', isHome: '0', result: 'T' },
              ],
            },
          },
          { week: '15' },
        ],
      },
    });
    expect(weeks.map((w) => w.week)).toEqual([14]);
  });

  it('drops them in the committed 2026 feeds too', () => {
    // Asked of the feed itself, not of a fixed week number: MFL draws each
    // playoff week as the bracket advances (Week 15 was drawn 2026-12-15), so
    // "no week >= 15" was true only until the sync committed the draw.
    for (const slug of ['theleague', 'afl-fantasy']) {
      const feed = feedFor(slug, 2026);
      const raw: { week: string; matchup?: unknown }[] = [].concat(
        feed.schedule?.weeklySchedule ?? [],
      );
      const undrawn = raw.filter((w) => !w.matchup).map((w) => Number(w.week));
      const weeks = parseWeeklySchedule(feed);
      expect(weeks.every((w) => w.matchups.length > 0)).toBe(true);
      expect(weeks.filter((w) => undrawn.includes(w.week))).toEqual([]);
      expect(undrawn.length + weeks.length).toBe(raw.length);
    }
  });
});

describe('a played game MFL left unlabelled falls back to the score', () => {
  it('resolves W/L from the scores when result is missing', () => {
    const weeks = parseWeeklySchedule({
      schedule: {
        weeklySchedule: [
          {
            week: '3',
            matchup: {
              franchise: [
                { id: '0001', isHome: '1', score: '101.0' },
                { id: '0002', isHome: '0', score: '99.5' },
              ],
            },
          },
        ],
      },
    });
    expect(franchiseSchedule(weeks, '0001')[0].games[0].outcome).toBe('W');
    expect(franchiseSchedule(weeks, '0002')[0].games[0].outcome).toBe('L');
  });
});

/**
 * The league grid prints the final score inside each cell, and a cell belongs
 * to a ROW — so `score` must be that row's club, not whichever side MFL
 * happened to list first. Printing the pair the wrong way round shows every
 * club its opponent's score as its own, which reads as plausible right up
 * until someone checks a game they remember.
 */
describe('opponentsByWeek carries the score from the row club\'s side', () => {
  const weeks = parseWeeklySchedule({
    schedule: {
      weeklySchedule: [
        {
          week: '1',
          matchup: {
            // 0002 is listed FIRST here on purpose.
            franchise: [
              { id: '0002', isHome: '1', result: 'L', score: '99.0' },
              { id: '0001', isHome: '0', result: 'W', score: '120.5' },
            ],
          },
        },
        {
          week: '2',
          matchup: { franchise: [{ id: '0001', isHome: '1' }, { id: '0002', isHome: '0' }] },
        },
      ],
    },
  });
  const grid = opponentsByWeek(weeks);

  it('gives each club its own score, not the first-listed one', () => {
    expect(grid.get('0001')?.get(1)?.[0]).toMatchObject({ score: 120.5, opponentScore: 99.0, outcome: 'W' });
    expect(grid.get('0002')?.get(1)?.[0]).toMatchObject({ score: 99.0, opponentScore: 120.5, outcome: 'L' });
  });

  it('leaves both scores null for a game that has not been played', () => {
    expect(grid.get('0001')?.get(2)?.[0]).toMatchObject({
      played: false,
      score: null,
      opponentScore: null,
      outcome: null,
    });
  });

  /**
   * MFL publishes a half-filled matchup mid-scoring. `played` is already false
   * for one, but passing the one score it DOES carry through would let a grid
   * cell print a partial result as a final score.
   */
  it('hides the one score a half-filled matchup carries', () => {
    const half = parseWeeklySchedule({
      schedule: {
        weeklySchedule: [
          {
            week: '1',
            matchup: {
              franchise: [
                { id: '0001', isHome: '1', result: 'T', score: '61.4' },
                { id: '0002', isHome: '0', result: 'T' },
              ],
            },
          },
        ],
      },
    });
    const cell = opponentsByWeek(half);
    expect(cell.get('0001')?.get(1)?.[0]).toMatchObject({
      played: false,
      score: null,
      opponentScore: null,
      outcome: null,
    });
    expect(cell.get('0002')?.get(1)?.[0]).toMatchObject({ played: false, score: null, opponentScore: null });
  });
});


/**
 * `findLastResult` is the mirror of `findNextGame` and the other half of what
 * the roster header shows. The cases that matter are the ones where "most
 * recent" is ambiguous: an unplayed game must never count as a result, and a
 * doubleheader week holds two.
 */
describe('findLastResult', () => {
  const season = {
    schedule: {
      weeklySchedule: [
        {
          week: '1',
          matchup: [
            {
              franchise: [
                { id: '0001', isHome: '1', result: 'W', score: '120.5' },
                { id: '0002', isHome: '0', result: 'L', score: '99.0' },
              ],
            },
          ],
        },
        {
          week: '2',
          matchup: [
            // A doubleheader: the LATER game is the more recent result.
            {
              franchise: [
                { id: '0001', isHome: '0', result: 'L', score: '88.0' },
                { id: '0003', isHome: '1', result: 'W', score: '101.0' },
              ],
            },
            {
              franchise: [
                { id: '0001', isHome: '1', result: 'W', score: '140.0' },
                { id: '0004', isHome: '0', result: 'L', score: '112.0' },
              ],
            },
          ],
        },
        {
          // Not kicked off — MFL stamps `result: "T"` with no score.
          week: '3',
          matchup: [
            {
              franchise: [
                { id: '0001', isHome: '1', result: 'T' },
                { id: '0002', isHome: '0', result: 'T' },
              ],
            },
          ],
        },
      ],
    },
  };
  const schedule = franchiseSchedule(parseWeeklySchedule(season), '0001');

  it('skips the unplayed week and returns the last real result', () => {
    expect(findLastResult(schedule)).toMatchObject({ week: 2, played: true, outcome: 'W' });
  });

  it('takes the later game of a doubleheader week', () => {
    expect(findLastResult(schedule)).toMatchObject({ opponentId: '0004', score: 140 });
  });

  it('respects the beforeWeek bound', () => {
    expect(findLastResult(schedule, 1)).toMatchObject({ week: 1, opponentId: '0002' });
  });

  it('is null before a club has played at all', () => {
    const unplayedOnly = franchiseSchedule(
      parseWeeklySchedule({
        schedule: {
          weeklySchedule: [
            {
              week: '1',
              matchup: [
                {
                  franchise: [
                    { id: '0001', isHome: '1', result: 'T' },
                    { id: '0002', isHome: '0', result: 'T' },
                  ],
                },
              ],
            },
          ],
        },
      }),
      '0001',
    );
    expect(findLastResult(unplayedOnly)).toBeNull();
  });
});


/**
 * The WEEK-level pair, and the reason they exist.
 *
 * `findLastResult` answers "who did we just play". A roster header asks a
 * different question — "how did last week go" — and in a doubleheader week
 * those have different answers. The Pigskins split 2026 week 1 (lost by 21,
 * won by 7); the header read the later game, printed a W, and sat directly
 * under a nameplate reading 1-1.
 */
describe('findLastPlayedWeek / findNextWeek', () => {
  const season = parseWeeklySchedule({
    schedule: {
      weeklySchedule: [
        {
          week: '1',
          matchup: [
            {
              franchise: [
                { id: '0001', isHome: '1', result: 'L', score: '99.11' },
                { id: '0002', isHome: '0', result: 'W', score: '120.54' },
              ],
            },
            {
              franchise: [
                { id: '0001', isHome: '1', result: 'W', score: '99.11' },
                { id: '0008', isHome: '0', result: 'L', score: '91.74' },
              ],
            },
          ],
        },
        {
          // Also a doubleheader, and not kicked off: MFL stamps `result: "T"`
          // with no score on every future matchup.
          week: '2',
          matchup: [
            {
              franchise: [
                { id: '0001', isHome: '1', result: 'T' },
                { id: '0010', isHome: '0', result: 'T' },
              ],
            },
            {
              franchise: [
                { id: '0001', isHome: '0', result: 'T' },
                { id: '0006', isHome: '1', result: 'T' },
              ],
            },
          ],
        },
      ],
    },
  });
  const schedule = franchiseSchedule(season, '0001');

  it('returns EVERY game of the last played week, not the later one', () => {
    const last = findLastPlayedWeek(schedule)!;
    expect(last.week).toBe(1);
    expect(last.games.map((g) => g.outcome)).toEqual(['L', 'W']);
    // The single-game accessor still answers its own question, and this is
    // exactly the disagreement that shipped.
    expect(findLastResult(schedule)).toMatchObject({ outcome: 'W', opponentId: '0008' });
  });

  it('returns EVERY unplayed game of the next week', () => {
    const next = findNextWeek(schedule)!;
    expect(next.week).toBe(2);
    expect(next.games.map((g) => g.opponentId)).toEqual(['0010', '0006']);
  });

  it('drops the scored half of a half-scored doubleheader from next week', () => {
    // MFL publishes one side of a week mid-scoring; the game with a score is
    // no longer "up next" even though its week still holds an unplayed game.
    const halfScored = franchiseSchedule(
      parseWeeklySchedule({
        schedule: {
          weeklySchedule: [
            {
              week: '5',
              matchup: [
                {
                  franchise: [
                    { id: '0001', isHome: '1', result: 'W', score: '110.0' },
                    { id: '0002', isHome: '0', result: 'L', score: '90.0' },
                  ],
                },
                {
                  franchise: [
                    { id: '0001', isHome: '0', result: 'T' },
                    { id: '0003', isHome: '1', result: 'T' },
                  ],
                },
              ],
            },
          ],
        },
      }),
      '0001',
    );
    expect(findNextWeek(halfScored)!.games.map((g) => g.opponentId)).toEqual(['0003']);
    expect(findLastPlayedWeek(halfScored)!.games.map((g) => g.opponentId)).toEqual(['0002']);
  });

  it('respects its bounds, and is null outside them', () => {
    expect(findLastPlayedWeek(schedule, 0)).toBeNull();
    expect(findNextWeek(schedule, 3)).toBeNull();
  });
});
