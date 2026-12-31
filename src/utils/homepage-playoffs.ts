/**
 * The homepage's playoff surfaces (Dec 2026, both leagues): the viewer's own
 * playoff game for the My Team card, and the league's title odds. Built from
 * the SAME season brackets and outlook the Playoffs page renders
 * (theleague-playoff-brackets.ts / afl-playoff-brackets.ts →
 * playoff-outlook.ts), so the homepage and the bracket can never disagree.
 *
 * Shown only once the playoffs are under way — the last regular-season week
 * is in the committed weekly results — and only while a game is left. Before
 * that the bracket's seeds are projections, which belong on the Playoffs page
 * (and the Playoff Odds page), not the homepage.
 */
import { buildOutlookSpec, computeOutlook, roundName, projByTeam, winByTeam, type Outlook, type OutlookSpec } from './playoff-outlook';
import { readOutlookLive } from './playoff-live-read';
import type { BracketView, MatchupView } from './playoff-bracket-views';
import { loadTheLeagueSeasonBrackets } from './theleague-playoff-brackets';
import { loadAflSeasonBrackets } from './afl-playoff-brackets';
import { getLeagueBySlug } from '../config/leagues';
import { summaryFromBracketViews } from './hero-data/playoff-round-data';
import type { PlayoffBracketSummaryGame } from '../types/hero-state';

export interface HomepagePlayoffGame {
  /** The viewer's franchise. */
  myTeamId: string;
  game: MatchupView;
  gameKey: string;
  bracketId: string;
  bracketName: string;
  roundName: string;
  homeWin: number | null;
  /** The viewer's odds of winning this bracket. */
  titleOdds?: number;
  /** One line on what this bracket is for, for a team out of the title race. */
  stakes?: string;
}

/**
 * The odds the homepage HERO carries (Brandon, 2026-12-11: the playoff race
 * lives in the hero, not in a card under it). Refreshed in place by
 * PlayoffOutlookLive, like the bracket page and the My Team card.
 */
export interface PlayoffHeroOdds {
  /** Franchise id → chance to win THIS week's game (current-week games only). */
  win: Record<string, number>;
  /** Franchise id → projected final, Live Scoring's number; empty when MFL could not be read. */
  proj: Record<string, number>;
  /** The title race: the bracket's name and the teams still alive, best first. */
  title: { bracketId: string; name: string; rows: Array<{ id: string; name: string; icon?: string; p: number }> } | null;
  /** Title bracket seed → franchise id, for a hero whose own bracket feed still says "Seed N". */
  seeds: Record<number, string>;
}

export interface HomepagePlayoffs {
  leagueId: string;
  year: number;
  spec: OutlookSpec;
  initial: Outlook;
  /** The league title bracket and its odds. */
  title: { bracketId: string; name: string; odds: Record<string, number> } | null;
  teams: Record<string, { name: string; icon?: string }>;
  /** The viewer's game this week, when they have one. */
  mine: HomepagePlayoffGame | null;
  /** Link to the bracket page (league-relative). */
  bracketPath: string;
  /** What the hero shows. */
  heroOdds: PlayoffHeroOdds;
  /**
   * A side event's games this week (the AFL's NIT): a slim strip under the
   * hero, never in it (Brandon, 2026-12-11). Null when it is not being played.
   */
  side: HomepageSideStrip | null;
  /** The title path's games (AFL: AL, NL and the title game), for a round hero built from these views. */
  titlePath: PlayoffBracketSummaryGame[];
}

export interface HomepageSideStrip {
  name: string;
  week: number;
  /** Tab on the Playoffs page that holds it, e.g. `toilet`. */
  view: string;
  games: Array<{
    key: string;
    status: string;
    home: { id: string; name: string; icon?: string; score?: number };
    away: { id: string; name: string; icon?: string; score?: number };
  }>;
}

function teamsOf(views: BracketView[]) {
  const out: Record<string, { name: string; icon?: string }> = {};
  for (const b of views)
    for (const round of b.roundsView)
      for (const g of round)
        for (const side of [g.home, g.away])
          if (side.team?.id && !out[side.team.id]) out[side.team.id] = { name: side.label, icon: side.icon };
  return out;
}

function lastRegularWeekPlayed(weeklyResultsFeed: any, firstBracketWeek: number): boolean {
  const weeks = ((weeklyResultsFeed?.default ?? weeklyResultsFeed)?.weeks ?? []) as Array<{ week: number; scores?: Record<string, number> }>;
  const last = weeks.find((w) => w.week === firstBracketWeek - 1);
  return Boolean(last?.scores && Object.values(last.scores).some((s) => Number(s) > 0));
}

/**
 * @param stakesFor  a league's one-liner for a bracket outside the title race
 *   (the AFL's NIT note, TheLeague's Toilet Bowl pick), or undefined.
 */
export async function homepagePlayoffsFrom(args: {
  leagueSlug: string;
  year: number;
  views: BracketView[];
  weeklyResultsFeed: any;
  myTeamId?: string | null;
  titleBracketId: string;
  stakesFor?: (bracket: BracketView) => string | undefined;
  /** Brackets that make up the side strip (e.g. every NIT bracket), with its name and tab. */
  side?: { is: (b: BracketView) => boolean; name: string; view: string };
  /** The brackets on the title path (the round hero's games). */
  titlePath?: (b: BracketView) => boolean;
  /** Ignore the "playoffs under way" gate (tests, `?testDate`). */
  force?: boolean;
}): Promise<HomepagePlayoffs | null> {
  const { leagueSlug, year, views, weeklyResultsFeed, myTeamId, titleBracketId, stakesFor, force, side, titlePath } = args;
  const league = getLeagueBySlug(leagueSlug);
  if (!league || views.every((b) => b.rounds.length === 0)) return null;
  const spec = buildOutlookSpec(views, weeklyResultsFeed);
  if (spec.currentWeek === null) return null;
  const firstWeek = Math.min(...views.flatMap((b) => b.rounds.map((r) => r.week)).filter(Boolean));
  if (!force && !lastRegularWeekPlayed(weeklyResultsFeed, firstWeek)) return null;

  const live = await readOutlookLive(league, year, spec.currentWeek);
  const initial = computeOutlook(spec, live);
  const titleBracket = views.find((b) => b.id === titleBracketId);
  const odds = initial.titleOdds[titleBracketId];

  let mine: HomepagePlayoffGame | null = null;
  if (myTeamId) {
    outer: for (const b of views) {
      for (let r = 0; r < b.roundsView.length; r++) {
        for (const g of b.roundsView[r]) {
          if (g.week !== spec.currentWeek) continue;
          if (g.home.team?.id !== myTeamId && g.away.team?.id !== myTeamId) continue;
          const key = `${b.id}-${g.id}`;
          mine = {
            myTeamId,
            game: g,
            gameKey: key,
            bracketId: b.id,
            bracketName: b.name || `Bracket ${b.id}`,
            roundName: roundName(b, r),
            homeWin: initial.games[key]?.homeWin ?? null,
            titleOdds: initial.titleOdds[b.id]?.[myTeamId],
            stakes: stakesFor?.(b),
          };
          break outer;
        }
      }
    }
  }

  const teams = teamsOf(views);
  const win = winByTeam(spec, initial);
  const seeds: Record<number, string> = {};
  for (const b of views) {
    if (b.id !== titleBracketId) continue;
    for (const round of b.roundsView)
      for (const g of round)
        for (const side of [g.home, g.away]) {
          const t = side.team as { id?: string; originalSeed?: number } | undefined;
          if (t?.id && t.originalSeed && !seeds[t.originalSeed]) seeds[t.originalSeed] = t.id;
        }
  }
  const heroOdds: PlayoffHeroOdds = {
    win,
    proj: projByTeam(live),
    seeds,
    title: titleBracket && odds
      ? {
          bracketId: titleBracketId,
          name: titleBracket.name || 'Championship',
          rows: Object.entries(odds)
            .filter(([id, p]) => teams[id] && p > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([id, p]) => ({ id, name: teams[id].name, icon: teams[id].icon, p })),
        }
      : null,
  };

  let sideStrip: HomepageSideStrip | null = null;
  if (side) {
    const games: HomepageSideStrip['games'] = [];
    for (const b of views.filter(side.is)) {
      for (const round of b.roundsView) {
        for (const g of round) {
          const h = g.home.team?.id;
          const a = g.away.team?.id;
          if (g.week !== spec.currentWeek || !h || !a) continue;
          games.push({
            key: `${b.id}-${g.id}`,
            status: g.status,
            home: { id: h, name: g.home.label, icon: g.home.icon, score: typeof g.scores.home === 'number' ? g.scores.home : undefined },
            away: { id: a, name: g.away.label, icon: g.away.icon, score: typeof g.scores.away === 'number' ? g.scores.away : undefined },
          });
        }
      }
    }
    if (games.length) sideStrip = { name: side.name, week: spec.currentWeek, view: side.view, games };
  }

  return {
    titlePath: titlePath ? summaryFromBracketViews(views.filter(titlePath)) : [],
    side: sideStrip,
    heroOdds,
    leagueId: league.id,
    year,
    spec,
    initial,
    title: titleBracket && odds ? { bracketId: titleBracketId, name: titleBracket.name || 'Championship', odds } : null,
    teams,
    mine,
    bracketPath: '/playoffs',
  };
}

/** TheLeague's homepage playoffs. */
export async function loadTheLeagueHomepagePlayoffs(year: number, myTeamId?: string | null, force = false) {
  const season = await loadTheLeagueSeasonBrackets(year);
  if (!season) return null;
  return homepagePlayoffsFrom({
    leagueSlug: 'theleague',
    year,
    views: season.bracketViews,
    weeklyResultsFeed: season.weeklyResultsFeed,
    myTeamId,
    titleBracketId: '1',
    force,
  });
}

/**
 * The NIT in one line, stated the careful way (owner's rule: never overstate
 * it; the long form is playoff-preview.mjs#nitDraftNote).
 */
export function nitStakesLine(nit: { topFinishers: number }): string {
  return `A top-${nit.topFinishers} NIT finish can move a team up one spot in round 1 at most, and may not move it at all.`;
}

/** The AFL's homepage playoffs. */
export async function loadAflHomepagePlayoffs(year: number, myTeamId?: string | null, force = false) {
  const season = await loadAflSeasonBrackets(year);
  if (!season) return null;
  const nit = (getLeagueBySlug('afl-fantasy') as any)?.playoffPreview?.nit;
  const titleBracketId = season.bracketViews.find((b) => season.bracketKind(b.id) === 'championship')?.id ?? '1';
  return homepagePlayoffsFrom({
    leagueSlug: 'afl-fantasy',
    year,
    views: season.bracketViews,
    weeklyResultsFeed: season.weeklyResultsFeed,
    myTeamId,
    titleBracketId,
    stakesFor: (b) => (season.bracketKind(b.id) === 'nit' && nit ? nitStakesLine(nit) : undefined),
    side: { is: (b) => season.bracketKind(b.id) === 'nit', name: 'The NIT', view: 'toilet' },
    // By id, not kind: 'championship' also covers the 3rd/5th place games, and
    // counting those made title week read as a three-game "Conference Playoffs".
    titlePath: (b) => b.id === titleBracketId || ['al', 'nl'].includes(season.bracketKind(b.id)),
    force,
  });
}

/** A title decided: who won it, over whom, and the final score. */
export interface HomepageChampion {
  year: number;
  /** The title's name, e.g. "AFL Championship". */
  title: string;
  winner: { id: string; name: string; icon?: string };
  loser: { id: string; name: string; icon?: string };
  winnerScore: number;
  loserScore: number;
}

/**
 * The champion, only once the title bracket's last game is FINAL with a
 * winner (a pennant is for a title won — championship-mark rule). Null
 * otherwise.
 */
export function championFrom(views: BracketView[], titleBracketId: string, year: number): HomepageChampion | null {
  const title = views.find((b) => b.id === titleBracketId);
  const last = title?.roundsView[title.roundsView.length - 1];
  const game = last?.length === 1 ? last[0] : undefined;
  if (!title || !game || game.status !== 'final') return null;
  const { home: h, away: a } = game.scores;
  if (typeof h !== 'number' || typeof a !== 'number' || h === a) return null;
  const [w, l, ws, ls] = h > a ? [game.home, game.away, h, a] : [game.away, game.home, a, h];
  if (!w.team?.id || !l.team?.id) return null;
  return {
    year,
    title: title.name || 'Champion',
    winner: { id: w.team.id, name: w.label, icon: w.icon },
    loser: { id: l.team.id, name: l.label, icon: l.icon },
    winnerScore: ws,
    loserScore: ls,
  };
}

/** The AFL's champion for `year`, once its World Championship is final. */
export async function loadAflChampion(year: number): Promise<HomepageChampion | null> {
  const season = await loadAflSeasonBrackets(year);
  if (!season) return null;
  const titleId = season.bracketViews.find((b) => season.bracketKind(b.id) === 'championship')?.id ?? '1';
  return championFrom(season.bracketViews, titleId, year);
}

/** TheLeague's champion for `year`, once its title game is final. */
export async function loadTheLeagueChampion(year: number): Promise<HomepageChampion | null> {
  const season = await loadTheLeagueSeasonBrackets(year);
  if (!season) return null;
  return championFrom(season.bracketViews, '1', year);
}
