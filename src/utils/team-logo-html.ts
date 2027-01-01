import { escapeHtml } from './escape-html.mjs';
import { teamInitials } from './team-initials';

/**
 * TeamLogo.astro's markup, for rows built in the browser. The component that
 * holds the rows imports src/styles/team-logo.css.
 */
export function teamLogoHtml({ icon, name, size, attributes = '' }: {
  icon?: string;
  name: string;
  size: number;
  /** More attributes for the image, already safe HTML (e.g. an onerror/onload pair). */
  attributes?: string;
}): string {
  const style = `style="--team-logo-size: ${size / 16}rem"`;
  return icon
    ? `<img class="team-logo" ${style} src="${escapeHtml(icon)}" alt="" width="${size}" height="${size}" loading="lazy" ${attributes}>`
    : `<span class="team-logo team-logo--initials team-logo--on-page" ${style} aria-hidden="true">${escapeHtml(teamInitials(name))}</span>`;
}
