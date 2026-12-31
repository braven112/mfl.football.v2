/**
 * TradeDeadlineHero — React island for the 24-hour trade deadline countdown.
 *
 * SHARED by both leagues' homepages on their own deadline day (TheLeague's
 * Nov 13, the AFL's own date from its event feed). It lived under theleague/
 * while the AFL imported it across directories, which is how the CTA below
 * came to send AFL owners to TheLeague's trade builder.
 *
 * Displays a live countdown to the league's cutoff (TheLeague: 8:45 PM PT) with urgency messaging.
 *
 * Hydration is the CALLER's choice, not this file's — AflHero mounts it
 * `client:idle`, SeasonDailyHero `client:load`. This comment used to assert
 * `client:idle` as though the component decided, which was merely stale when
 * it lived under one league and is actively wrong now that two call sites
 * disagree.
 */

import { useState, useEffect, useRef, type ReactNode } from 'react';

interface TradeDeadlineHeroProps {
  /** The instant trading closes, ISO with its PT offset (TheLeague: 8:45 PM PT). */
  deadlineMidnightPT: string;
  /** How owners read the cutoff in copy, e.g. "8:45 PM PT" or "midnight PT". */
  deadlineLabel?: string;
  /**
   * Test-mode reference instant — the page's ?testDate= clock. Callers pass
   * this ONLY when the page was rendered in test mode; when present, the
   * countdown ticks against this clock instead of Date.now(). Never pass it
   * in production: the real deadline must be measured on the real clock.
   */
  referenceNowISO?: string;
  /**
   * Where "Open Trade Builder" goes, resolved by the CALLER.
   *
   * REQUIRED, not optional with a default. This was hardcoded to
   * `/theleague/trade-builder`, so the AFL's deadline hero — the one card in
   * the league whose whole job is "go make a trade, now" — sent AFL owners
   * into another league's trade builder. A default would have preserved that
   * bug for the next league; a required prop makes omitting it a type error.
   */
  tradeBuilderHref: string;
  /** The picture over the countdown — `TradeDeadlineArt`, from the caller. */
  children?: ReactNode;
}

/**
 * Returns ms remaining, or null before mount. The countdown is deliberately
 * client-only: SSR computes time from the page's reference date while the
 * client uses Date.now(), so any time-derived text in the server HTML would
 * intermittently mismatch at hydration (wildly so under ?testDate=).
 */
function useCountdown(targetISO: string, referenceNowISO?: string) {
  const [remaining, setRemaining] = useState<number | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const targetMs = new Date(targetISO).getTime();
    const refMs = referenceNowISO ? new Date(referenceNowISO).getTime() : NaN;
    const clockOffset = Number.isFinite(refMs) ? Date.now() - refMs : 0;

    const tick = () => {
      const diff = targetMs - (Date.now() - clockOffset);
      setRemaining(Math.max(0, diff));
      if (diff <= 0 && intervalRef.current) {
        clearInterval(intervalRef.current);
      }
    };

    tick();
    intervalRef.current = setInterval(tick, 1000);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [targetISO, referenceNowISO]);

  return remaining;
}

function formatCountdown(ms: number | null): { hours: string; minutes: string; seconds: string } {
  if (ms === null) return { hours: '--', minutes: '--', seconds: '--' };
  const totalSec = Math.floor(ms / 1000);
  const hours = String(Math.floor(totalSec / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((totalSec % 3600) / 60)).padStart(2, '0');
  const seconds = String(totalSec % 60).padStart(2, '0');
  return { hours, minutes, seconds };
}

export default function TradeDeadlineHero({ deadlineMidnightPT, deadlineLabel = 'midnight PT', referenceNowISO, tradeBuilderHref, children }: TradeDeadlineHeroProps) {
  const remaining = useCountdown(deadlineMidnightPT, referenceNowISO);
  // Pre-mount (remaining === null) renders the not-expired layout with
  // placeholder digits — identical on server and client, so hydration is stable.
  const isExpired = remaining !== null && remaining <= 0;
  const { hours, minutes, seconds } = formatCountdown(remaining);

  // Check for reduced motion preference
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  return (
    <div className="tdhero" aria-label="Trade deadline countdown">
      {children && <div className="tdhero__art">{children}</div>}
      <div className="tdhero__body">
      <div className="tdhero__header">
        <span className="tdhero__eyebrow">
          {!isExpired && !prefersReducedMotion && (
            <span className="tdhero__pulse" aria-hidden="true" />
          )}
          Trade deadline day
        </span>
      </div>

      <h3 className="tdhero__title">Last call for trades</h3>

      {!isExpired && (
        <div className="tdhero__countdown" aria-live="polite" aria-atomic="true">
          {prefersReducedMotion ? (
            <p className="tdhero__static-time">Ends at {deadlineLabel}</p>
          ) : (
            <div className="tdhero__digits" role="timer">
              <div className="tdhero__digit-group">
                <span className="tdhero__digit">{hours}</span>
                <span className="tdhero__digit-label">Hours</span>
              </div>
              <span className="tdhero__separator" aria-hidden="true">:</span>
              <div className="tdhero__digit-group">
                <span className="tdhero__digit">{minutes}</span>
                <span className="tdhero__digit-label">Min</span>
              </div>
              <span className="tdhero__separator" aria-hidden="true">:</span>
              <div className="tdhero__digit-group">
                <span className="tdhero__digit">{seconds}</span>
                <span className="tdhero__digit-label">Sec</span>
              </div>
            </div>
          )}
        </div>
      )}

      {isExpired ? (
        <p className="tdhero__expired">
          The trade deadline has passed. Rosters are now locked for trades.
        </p>
      ) : (
        <p className="tdhero__message">
          Make your moves before {deadlineLabel}. After that, rosters are locked for trades.
        </p>
      )}

      {!isExpired && (
        <a href={tradeBuilderHref} className="cta cta--primary tdhero__cta">
          Open Trade Builder
        </a>
      )}
      </div>
    </div>
  );
}
