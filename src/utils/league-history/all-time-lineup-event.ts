/**
 * The All-Time Tournament as the Set Lineup page's data (Brandon, 2026-12-25:
 * "use the existing lineup and playoffs pages and populate them with the all
 * time tournament"). Same slots, roster, game strip and submit bar; the week
 * picker lists rounds, and a "player" is one of his seasons.
 *
 * Null whenever the page should show the NFL lineup: the league does not play
 * the tournament, it is not running, or the viewer has no team in it.
 */
import type { AstroCookies } from 'astro';
import type { LeagueDefinition } from '../../config/leagues';
import type { LineupPlayer } from '../../types/lineups';
import { franchiseIdForLeague, type AuthUser } from '../auth';
import { getTestDateFromSearchParams } from '../league-year';
import { eligibleSlotsFor, type LineupSlotLayout } from '../lineup-slots';
import type { MatchupCard, MatchupCardBrand } from '../lineup-matchup-cards';
import { normalizeTeamCode } from '../nfl-logo';
import { formatForViewer } from '../viewer-clock';
import { readViewerClock } from '../viewer-preferences-page';
import { isCompositable } from '../hero-casting';
import { positionLabel } from './all-time-team.mjs';
import { TOURNAMENT, tournamentIsOn } from './all-time-tournament.mjs';
import { loadTournament, pairsFor, readTournament, savedLineupProblem, type DrawnPlayer, type Lineup, type PoolPlayer } from './all-time-tournament-store';

export type LineupEvent = NonNullable<Awaited<ReturnType<typeof loadLineupEvent>>>;

interface Input {
  league: LeagueDefinition;
  user: AuthUser;
  url: URL;
  cookies: AstroCookies;
  slotLayout: LineupSlotLayout;
}

export async function loadLineupEvent({ league, user, url, cookies, slotLayout }: Input) {
  const testDate = getTestDateFromSearchParams(url.searchParams);
  const now = testDate ?? new Date();
  if (!tournamentIsOn(league, now)) return null;
  const me = franchiseIdForLeague(user, league.id);
  const t = await loadTournament(league.slug);
  if (!t || !me || !t.teams.some((x) => x.franchiseId === me)) return null;

  const [clock, state] = await Promise.all([
    readViewerClock(cookies, user, league.slug),
    readTournament(t, { now, practice: Boolean(testDate), viewer: me }),
  ]);
  const { results, open } = state;
  const rounds = TOURNAMENT.rounds;
  /** The viewer's game in a round, or undefined when he has none (or it is not known yet). */
  const gameOf = (i: number) => pairsFor(t, results, i)?.find((pair) => pair.includes(me));
  // Out of the bracket: the round before the open one was drawn, and this one has no game for him.
  const out = open >= 0 && results.length >= open && !gameOf(open);

  // A round can be looked at once it is drawn; only the open one can be set.
  const played = results.map((_, i) => i).filter((i) => results[i].lineups[me]);
  const shown = [...played, ...(open >= 0 && !out ? [open] : [])];
  const asked = Number(url.searchParams.get('week')) - 1;
  const at = shown.includes(asked) ? asked : (shown.at(-1) ?? 0);
  const past = at !== open || out;
  const round = rounds[at];

  const best = t.defaultOf(me);
  const mine = state.mine && !savedLineupProblem(t, me, state.mine) ? state.mine : null;
  const lineup: Lineup = mine ?? best;
  const drawn = past ? (results[at]?.lineups[me]?.players ?? []) : null;

  const other = gameOf(at)?.find((f) => f !== me) ?? null;
  /** The other side's players: what he drew, or before the lock his best lineup, because his real picks stay hidden. */
  const lineupOf = (f: string): Array<PoolPlayer | DrawnPlayer> => {
    if (past) return results[at]?.lineups[f]?.players ?? [];
    const byKey = new Map(t.poolOf(f).map((p) => [p.key, p]));
    return (f === me ? lineup : t.defaultOf(f)).picks.map((k) => byKey.get(k)!);
  };
  const worth = (p: PoolPlayer | DrawnPlayer) => ('score' in p ? p.score : p.avg);

  const pool = t.poolOf(me);
  const cast = other ? [...lineupOf(me), ...lineupOf(other)] : [];
  const identities = t.identitiesFor([[...pool, ...cast].map((p) => ({ player: { pid: p.key.split('|')[0] } }))]);
  /** The club he played for that season, never today's (Brandon, 2026-12-25). */
  const clubOf = (p: PoolPlayer | DrawnPlayer) => normalizeTeamCode(t.nflTeamOf(p.key.split('|')[0], p.year) ?? '');
  const toPlayer = (p: PoolPlayer | DrawnPlayer): LineupPlayer => {
    const pid = p.key.split('|')[0];
    const id = identities[pid];
    const base = pool.find((x) => x.key === p.key);
    return {
      id: p.key,
      rosterStatus: 'ROSTER',
      name: p.name,
      headshot: id?.headshot ?? '',
      position: p.position,
      nflTeam: clubOf(p),
      eligibleSlots: eligibleSlotsFor(p.position, slotLayout),
      projection: worth(p),
      last3Avg: null,
      seasonAvg: null,
      injury: null,
      gameLocked: past,
      gameIndex: null,
      isBye: false,
      espnId: id?.nflEspnId ?? undefined,
      customRank: null,
      streak: null,
      recentScores: [],
      season: {
        pid,
        year: p.year,
        games: base?.games ?? [],
        spread: base?.spread ?? 0,
        low: base?.low ?? 0,
        high: base?.high ?? 0,
        ...('score' in p ? { week: p.week } : {}),
      },
    };
  };

  const seated = drawn ? drawn.map((p) => p.key) : lineup.picks;
  const slots = t.slots.map((s, index) => ({
    position: s.flex ? 'FLEX' : s.positions[0],
    index,
    playerId: seated[index] ?? null,
    locked: past,
  }));

  /** This round's game for the strip above the slots. */
  const cards = (brandFor: (franchiseId: string) => MatchupCardBrand): MatchupCard[] => {
    if (!other) return [];
    const [away, home] = gameOf(at)!.map((f) => {
      const players = lineupOf(f);
      const brand = brandFor(f);
      const star = [...players]
        .sort((a, b) => worth(b) - worth(a))
        .map((p) => ({ p, id: identities[p.key.split('|')[0]] }))
        .find(({ p, id }) => id?.headshot && isCompositable({ position: p.position, headshot: id.headshot } as any));
      return {
        brand,
        // To the cent before rounding, so the strip and the bracket agree.
        total: Math.round(players.reduce((n, p) => n + worth(p), 0) * 100) / 100,
        side: star && {
          model: { mflId: star.p.key, name: star.p.name, position: star.p.position, nflTeam: clubOf(star.p), headshot: star.id!.headshot!, descriptor: '' },
          chip: brand.name,
          color: brand.color,
          watermark: brand.watermark,
          watermarkFilter: brand.watermarkFilter,
          positionLabel: positionLabel(star.p.position),
          stat: String(star.p.year),
        },
      };
    });
    return [
      {
        opponentFranchiseId: other,
        faceoff: away.side && home.side ? { away: away.side, home: home.side, statSource: past ? 'actual' : 'projected' } : null,
        awayChip: away.brand.name,
        homeChip: home.brand.name,
        awayShort: away.brand.shortName ?? away.brand.name,
        homeShort: home.brand.shortName ?? home.brand.name,
        title: `${away.brand.name} at ${home.brand.name}`,
        userScoreSide: gameOf(at)![0] === me ? 'away' : 'home',
        awayProjTotal: away.total,
        homeProjTotal: home.total,
        hasProjTotals: true,
      } as MatchupCard,
    ];
  };

  const locks = open >= 0 ? formatForViewer(new Date(rounds[open].locksAt), clock, { weekday: true, date: true }) : '';
  const saving = !testDate && state.storage;
  const note = past
    ? out && at === shown.at(-1)
      ? 'Your team is out of the bracket. This is the last lineup you played.'
      : 'This round is over. Each score is the real game that player drew.'
    : `${round.label} locks ${locks}. ${
        testDate
          ? 'This is a practice view, so saving is off.'
          : !state.storage
            ? 'Saved lineups are not loading right now, so saving is off. Try again in a few minutes.'
            : mine
              ? 'Your saved lineup plays every round until you change it.'
              : 'You have not picked yet, so this best lineup plays for you.'
      }`;

  return {
    week: at + 1,
    roundLabel: round.label,
    totalsLabel: past ? 'Final' : 'Avg',
    past,
    note,
    warn: !state.storage,
    rounds: shown.map((i) => ({ week: i + 1, label: rounds[i].label, isCurrent: i === open, isPast: i !== open })),
    roster: drawn ? drawn.map(toPlayer) : pool.map(toPlayer),
    slots,
    cards,
    onFile: Boolean(mine),
    canSubmit: saving && !past,
    /** The player whose second game counted or not; shown on his row. */
    second: drawn ? (drawn.find((p) => p.other != null)?.key ?? null) : lineup.second,
    best,
    top: Math.max(1, ...pool.map((p) => p.high)),
    /** Kept on the round picker's links, so a practice view stays one. */
    query: testDate ? `&testDate=${encodeURIComponent(url.searchParams.get('testDate')!)}` : '',
  };
}
