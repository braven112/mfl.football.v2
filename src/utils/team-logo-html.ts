import { escapeHtml } from './escape-html.mjs';
import { teamInitials } from './team-initials';

/**
 * TeamLogo.astro's markup, for rows built in the browser. The component that
 * holds the rows imports src/styles/team-logo.css.
 */
export function teamLogoHtml({ icon, name, size }: { icon?: string; name: string; size: number }): string {
  const style = `style="--team-logo-size: ${size / 16}rem"`;
  return icon
    ? `<img class="team-logo" ${style} src="${escapeHtml(icon)}" alt="" width="${size}" height="${size}" loading="lazy">`
    : `<span class="team-logo team-logo--initials team-logo--on-page" ${style} aria-hidden="true">${escapeHtml(teamInitials(name))}</span>`;
}
