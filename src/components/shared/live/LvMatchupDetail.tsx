/**
 * The drill-in screen: one matchup, both lineups, and a way back.
 *
 * ── IT REPLACES THE BOARD, AND THAT IS THE DECISION ───────────────────────
 * Drill-in on every surface (decided). The board's SHELL stays mounted around
 * this — the NFL games rail and the red-zone banner live outside the
 * `selected ? detail : board` branch — because red zone is a persistent STATE
 * and a live drive must not vanish because somebody opened a matchup.
 *
 * ── THE TOP ROW ───────────────────────────────────────────────────────────
 * The back control only. There is NO freshness pill here: the board header
 * (Week picker + pill) stays on screen while a matchup is open, and a second
 * copy in this row printed "Tracking · updated Ns ago" twice, one line apart.
 * The row's inline inset lives on the ROW, not on the button, so anything
 * added to it and wrapped on a phone starts at the same x as the button.
 */
import { useRef, useState, type JSX } from 'react';
import type { LiveMatchup, LiveMoment, LiveTeam } from '../../../types/live';
import type { LivePlayerRow, NflGame, PlayerBoxScore, PlayerMeta } from '../../../types/live-scoring';
import { originalProjection, renderOrder, winProbabilityFor } from '../../../utils/live/model';
import LvWinProbBar from './LvWinProbBar';
import LvLineup from './LvLineup';
import LvBench from './LvBench';
import LvMomentTicker from './LvMomentTicker';
import LvStatSheet from './LvStatSheet';
import LvMark from './LvMark';
import { useScoreFormat } from './score-format';

export interface LvMatchupDetailProps {
  matchup: LiveMatchup;
  meta: Record<string, PlayerMeta>;
  gamesByTeam?: Record<string, NflGame>;
  boxScore?: Record<string, PlayerBoxScore>;
  detailStatus?: 'ok' | 'error' | 'pending';
  /** This matchup's scoring plays, already selected and deduped. */
  moments?: LiveMoment[];
  /**
   * How the play feed is doing. 'error' is NOT "no plays" — an empty ticker
   * during an ESPN outage lets an owner believe his starters did nothing.
   */
  momentStatus?: 'idle' | 'ok' | 'error';
  /** Some games could not be expanded. Normal, and said out loud. */
  momentPartial?: boolean;
  viewerFirst?: boolean;
  isFinal?: boolean;
  /**
   * The MFL league this matchup belongs to, and the season — what the stat
   * sheet needs to fetch the right scoring rules. Without a league id the rows
   * stay inert (a story, a static render).
   */
  leagueId?: string;
  year?: number;
  onBack: () => void;
}

export default function LvMatchupDetail({
  matchup,
  meta,
  gamesByTeam,
  boxScore,
  detailStatus,
  moments,
  momentStatus,
  momentPartial,
  viewerFirst = false,
  isFinal = false,
  leagueId,
  year,
  onBack,
}: LvMatchupDetailProps): JSX.Element {
  // The league's own MFL setting, so every number matches MFL's.
  const fmt = useScoreFormat();
  const [first, second] = renderOrder(matchup, viewerFirst);
  const a: LiveTeam = matchup.sides[first];
  const b: LiveTeam = matchup.sides[second];
  const pFirst = winProbabilityFor(matchup, first);
  // No projections (a Sleeper league): no win-probability bar, no "proj".
  const noProj = matchup.noProjections === true;
  // The header is top-aligned, so the "today's name" line is all-or-nothing:
  // when only one side's Throwback era renamed its club, the other side holds
  // an empty placeholder line or its score sits one line higher.
  const holdsCurrentLine = Boolean(a.currentName || b.currentName);

  /**
   * Under each score: the ORIGINAL projection (the starters' full-game
   * numbers, which never move) once the matchup's first game has kicked off,
   * and, while games are still being played, the live projected final. After the final the live one equals the score, so
   * only the original stays, which is what shows how far off the forecast was.
   * Both sides render the lines or neither does, so the scores stay level.
   */
  const origA = noProj ? null : originalProjection(a, meta);
  const origB = noProj ? null : originalProjection(b, meta);
  // Before the matchup's first kickoff the original and the live projection
  // are the same number, so only the live one shows; the moment either side's
  // live projection moves off its original, both appear. Asked from the
  // numbers, not the clock: a starter on bye or an empty slot reads as
  // "final" on MFL's clock before anything has kicked off. Both sides switch
  // together so the scores stay level.
  const moved = (t: LiveTeam, orig: number | null) =>
    orig !== null && Math.abs(t.projectedFinal - orig) >= 0.005;
  const showOrig = (origA !== null || origB !== null) && (isFinal || moved(a, origA) || moved(b, origB));
  const showLiveProj = !noProj && !isFinal;
  const projLines = (t: LiveTeam, orig: number | null) =>
    (showOrig || showLiveProj) && (
      <dl className="lv-scorehead__proj">
        {showOrig && (
          <div>
            <dt>Orig proj</dt>
            <dd>{orig === null ? '–' : fmt(orig)}</dd>
          </div>
        )}
        {showLiveProj && (
          <div>
            <dt>Proj</dt>
            <dd>{fmt(t.projectedFinal)}</dd>
          </div>
        )}
      </dl>
    );
  const currentLine = (t: LiveTeam) =>
    t.currentName ? (
      <div className="lv-scorehead__current">{t.currentName}</div>
    ) : (
      holdsCurrentLine && (
        <div className="lv-scorehead__current lv-scorehead__current--empty" aria-hidden="true">
          {'\u00a0'}
        </div>
      )
    );

  // Each club's mark on the outer edge of its side, the same identity ladder
  // the board's cards use (crest, NFL club mark, uploaded art, initials). The
  // name sits right beside it, so the mark is decorative.
  const mark = (t: LiveTeam) => (
    <LvMark
      icon={t.icon}
      alt={t.iconAlt}
      initials={t.initials}
      crop={t.rung === 'mfl'}
      decorative
      classes={{ wrap: 'lv-scorehead__crest', crop: 'lv-scorehead__crest--crop', text: 'lv-scorehead__initials' }}
    />
  );

  /**
   * The open stat sheet, as an IDENTITY — matchup side + player id — and the
   * row re-found in the current `matchup` every render, so the sheet moves
   * with each poll instead of freezing at the moment it was tapped. The side
   * is the MATCHUP side, not the render position: `renderOrder` can swap the
   * pair, and in the AFL the same player can start for both franchises.
   */
  const [sheet, setSheet] = useState<{ side: 0 | 1; id: string } | null>(null);
  const lastSheetRow = useRef<{ row: LivePlayerRow; team: LiveTeam } | null>(null);
  let sheetRow: { row: LivePlayerRow; team: LiveTeam } | null = null;
  if (sheet) {
    const team = matchup.sides[sheet.side];
    const row = [...team.players, ...team.bench].find((r) => r.id === sheet.id);
    // A poll that briefly drops the row holds the last good one rather than
    // slamming the sheet shut mid-read.
    sheetRow = row ? { row, team } : lastSheetRow.current;
    lastSheetRow.current = sheetRow;
  }
  const onOpenPlayer =
    leagueId && year
      ? (row: LivePlayerRow, rendered: 0 | 1) =>
          setSheet({ side: rendered === 0 ? first : second, id: row.id })
      : undefined;

  /**
   * NO LINEUP SUBMITTED: a side with no starters at all.
   *
   * MFL lists a franchise that has not submitted a lineup with every player
   * as a non-starter, so its starter list is empty and the pair below would
   * print one side blank with no reason given. Brandon's rule (2026-12-17):
   * show the lineup that was submitted, and when nothing was, show what MFL
   * shows — so say so in words and open the bench, which is that roster.
   * Not while final: a finished week with no starters scored 0, and the score
   * already says it.
   */
  const noLineup = (t: LiveTeam) => !isFinal && t.players.length === 0;
  const noLineupNames = [a, b].filter(noLineup).map((t) => t.nameShort || t.name);

  return (
    <div className="lv-detail lv-matchup" style={matchup.colorVars}>
      <div className="lv-detail__top">
        <button type="button" className="lv-back" onClick={onBack}>
          ← All matchups
        </button>
      </div>

      {/* The scores take the INK pair, not the fill pair: `--t0`/`--t1` only
          clear ΔE against the card and are unreadable as text for some
          franchises. See `resolveMatchupColorVars`. */}
      <div className="lv-scorehead">
        <div className="lv-scorehead__side">
          {mark(a)}
          <div className="lv-scorehead__text">
            <div className="lv-scorehead__name">{a.nameShort || a.name}</div>
            {currentLine(a)}
            <div className="lv-scorehead__score" style={{ color: `var(--t${first}-ink)` }}>
              {fmt(a.live)}
            </div>
            {projLines(a, origA)}
          </div>
        </div>
        <span className="lv-scorehead__at">@</span>
        <div className="lv-scorehead__side lv-scorehead__side--right">
          {mark(b)}
          <div className="lv-scorehead__text">
            <div className="lv-scorehead__name">{b.nameShort || b.name}</div>
            {currentLine(b)}
            <div className="lv-scorehead__score" style={{ color: `var(--t${second}-ink)` }}>
              {fmt(b.live)}
            </div>
            {projLines(b, origB)}
          </div>
        </div>
      </div>

      {!isFinal && !noProj && (
        <div className="lv-detail__wp">
          <LvWinProbBar
            p0={pFirst}
            side0Tone={first}
            side0Name={a.name}
            side1Name={b.name}
            side0YetToPlay={a.yetToPlay}
            side1YetToPlay={b.yetToPlay}
          />
        </div>
      )}

      <div className="lv-mx-body">
        {noLineupNames.length > 0 && (
          <p className="lv-detail__nolineup">
            {noLineupNames.length === 2
              ? 'Neither team has submitted a lineup yet.'
              : `${noLineupNames[0]} hasn't submitted a lineup yet.`}
          </p>
        )}
        <LvLineup
          side0={a.players}
          side1={b.players}
          meta={meta}
          gamesByTeam={gamesByTeam}
          boxScore={boxScore}
          detailStatus={detailStatus}
          onOpenPlayer={onOpenPlayer}
          hideProjection={noProj}
        />
        <LvBench
          side0={a.bench}
          side1={b.bench}
          side0Name={a.nameShort || a.name}
          side1Name={b.nameShort || b.name}
          meta={meta}
          gamesByTeam={gamesByTeam}
          boxScore={boxScore}
          detailStatus={detailStatus}
          onOpenPlayer={onOpenPlayer}
          hideProjection={noProj}
          defaultOpen={noLineupNames.length > 0}
        />
      </div>

      <LvMomentTicker
        moments={moments ?? []}
        status={momentStatus}
        partial={momentPartial}
      />

      {sheet && sheetRow && leagueId && year && (
        <LvStatSheet
          row={sheetRow.row}
          meta={meta[sheetRow.row.id]}
          box={boxScore?.[sheetRow.row.id]}
          detailStatus={detailStatus}
          leagueId={leagueId}
          year={year}
          franchiseName={sheetRow.team.nameShort || sheetRow.team.name}
          onClose={() => setSheet(null)}
        />
      )}
    </div>
  );
}
