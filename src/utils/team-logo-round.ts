/**
 * A league's team-logo drive: the look its commissioner sets, and where each
 * team's logo stands. Types and rules only; storage is `team-logo-store.ts`.
 *
 * Owners make their own logos in their own AI tool (Brandon, 2026-12-30), the
 * commissioner approves each one, and approved logos go live together.
 */
import type { LogoGround } from './logo-check';
import { cleanLogoText, LOGO_STYLES } from './team-logo-prompt';

export interface LogoLook {
  /** A `LOGO_STYLES` id every team uses, or '' to let each owner choose. */
  style: string;
  ground: LogoGround;
  /** The commissioner's own words, added to every owner's prompt. */
  direction: string;
  /** `YYYY-MM-DD`, or '' for no date. */
  due: string;
}

export const DEFAULT_LOOK: LogoLook = { style: '', ground: 'cutout', direction: '', due: '' };
export const DIRECTION_MAX = 200;
export const NOTE_MAX = 200;

export function cleanLook(sent: unknown): LogoLook {
  const v = (sent && typeof sent === 'object' ? sent : {}) as Record<string, unknown>;
  const due = String(v.due ?? '');
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(due) ? new Date(`${due}T00:00:00Z`) : null;
  // A date like February 31 parses to nothing, or to a different day.
  const real = !!parsed && !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(due);
  return {
    style: LOGO_STYLES.some((s) => s.id === v.style) ? String(v.style) : '',
    ground: v.ground === 'full' ? 'full' : 'cutout',
    direction: cleanLogoText(v.direction, DIRECTION_MAX),
    due: real ? due : '',
  };
}

export interface LogoSubmission {
  icon: string;
  iconDark?: string;
  /** The full-size file, for print and the big screens. */
  master: string;
  status: 'submitted' | 'approved' | 'returned';
  /** What the commissioner asked for when sending it back. */
  note?: string;
  /** The check that passed with a warning, if any. */
  warning?: string;
  from: 'owner' | 'commissioner';
  at: string;
  /** Set when it went out with a publish. */
  publishedAt?: string;
  /** The site's icon when it was published. Any third picture there now means someone changed it since. */
  replaced?: string;
}

export type LogoStatus = 'missing' | 'review' | 'returned' | 'approved' | 'publishing' | 'live' | 'changed';

export const STATUS_LABELS: Record<LogoStatus, string> = {
  missing: 'Not sent yet',
  review: 'To review',
  returned: 'Sent back',
  approved: 'Approved',
  publishing: 'Publishing',
  live: 'Live',
  changed: 'Changed since',
};

/** A publish that hasn't landed by now didn't work, so the logo can be published again. */
const PUBLISH_WAIT_MS = 60 * 60 * 1000;

/** `publishedIcon` is the team's icon in the league config: what the site shows now. */
export function logoStatus(sub: LogoSubmission | undefined, publishedIcon: unknown, now = Date.now()): LogoStatus {
  if (!sub) return 'missing';
  if (sub.status === 'returned') return 'returned';
  if (sub.status === 'submitted') return 'review';
  if (sub.icon === publishedIcon) return 'live';
  // A newer picture went up another way. The next publish must not bring this one back.
  if (sub.replaced !== undefined && String(publishedIcon ?? '') !== sub.replaced) return 'changed';
  return sub.publishedAt && now - Date.parse(sub.publishedAt) < PUBLISH_WAIT_MS ? 'publishing' : 'approved';
}

/** The site edit that puts an approved logo live. '' clears an old dark version the new logo doesn't need. */
export function logoPatch(sub: LogoSubmission, current: { [key: string]: unknown; iconDark?: unknown }): Record<string, string> {
  if (sub.iconDark) return { icon: sub.icon, iconDark: sub.iconDark };
  return current.iconDark ? { icon: sub.icon, iconDark: '' } : { icon: sub.icon };
}

/** What we put on MFL for a team, and what was there before, so it can go back. */
export interface MflPicture {
  art: string;
  was: { icon: string; logo: string };
  /** True once MFL was read back showing `art`. */
  landed: boolean;
  /** Until `art` lands, the earlier logo of ours MFL still shows. */
  prior?: string;
}

/** Is the picture MFL shows one we put there? */
export const isOurs = (sent: MflPicture | undefined, icon: string): sent is MflPicture =>
  !!sent && (icon === sent.art || icon === sent.prior);

/**
 * The one picture MFL gets. MFL has no separate dark-mode logo, so it gets the
 * outlined version when there is one: that reads on light and dark pages both.
 */
export const mflArt = (sub: Pick<LogoSubmission, 'icon' | 'iconDark'>) => sub.iconDark ?? sub.icon;

/**
 * Live logos MFL doesn't have yet. Live only: `sync-league-branding.mjs` copies
 * MFL's picture onto any team whose site icon isn't an upload yet.
 */
export function waitingForMfl(
  teams: ReadonlyArray<{ franchiseId: string; icon?: unknown }>,
  submissions: Record<string, LogoSubmission>,
  onMfl: Record<string, MflPicture>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { franchiseId: id, icon } of teams) {
    const sub = submissions[id];
    if (!sub || logoStatus(sub, icon) !== 'live') continue;
    if (onMfl[id]?.landed && onMfl[id].art === mflArt(sub)) continue;
    out[id] = mflArt(sub);
  }
  return out;
}

/** "January 31", from `2027-01-31`. */
export function dueLabel(due: string): string {
  return due ? new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${due}T00:00:00Z`)) : '';
}

/** What the commissioner pastes in the league chat. The link ends the message, so no chat app swallows a period into it. */
export function inviteText(leagueName: string, look: LogoLook, url: string): string {
  const by = look.due ? ` by ${dueLabel(look.due)}` : '';
  return `Time to make your ${leagueName} team logo${by}. Pick a mascot, copy the prompt into ChatGPT or Gemini, then upload what you like. It checks your logo and shows it on our site before you send it: ${url}`;
}

export function reminderText(missing: readonly string[], look: LogoLook, url: string): string {
  const by = look.due ? ` They're due ${dueLabel(look.due)}.` : '';
  return `Still waiting on team logos from: ${missing.join(', ')}.${by} Make yours here: ${url}`;
}
