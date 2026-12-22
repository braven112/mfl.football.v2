import { createHash } from 'node:crypto';

/** @param {string | undefined} raw */
export const cleanRulebook = (raw) => (raw ?? '').replace(/^<!--[\s\S]*?-->\s*/, '').trim();

const slugOf = (title) =>
  title
    .toLowerCase()
    .replace(/[^\w\- ]/g, '')
    .replace(/ /g, '-');

/**
 * The `##` sections of a rulebook. A section whose link differs from its title
 * is written `<h2 id="…">` in the file.
 * @param {string} rulebook
 * @returns {Array<{ id: string, label: string }>}
 */
export function rulebookSections(rulebook) {
  return [...rulebook.matchAll(/^(?:## (.+)|<h2 id="([\w-]+)">(.+)<\/h2>)$/gm)].map(([, title, id, html]) =>
    title ? { id: slugOf(title), label: title } : { id, label: html.replaceAll('&amp;', '&') },
  );
}

/**
 * What Ask Roger answers from: the rulebook, plus the two things it leaves to
 * other sources (scoring to MFL, division members to the league config).
 * @param {{ constitution: string, mflSettings: string, teams: Array<{ name: string, division?: string }> }} sources
 */
export function rogerRulebook({ constitution, mflSettings, teams }) {
  const scoring = mflSettings.match(/^### Scoring\n[\s\S]*?(?=^### |(?![\s\S]))/m)?.[0].trim();
  const divisions = Map.groupBy(
    teams.filter((team) => team.division),
    (team) => team.division,
  );
  return [
    constitution,
    scoring && `## Scoring values, as set on My Fantasy League\n\n${scoring.replace(/^### Scoring\n+/, '')}`,
    divisions.size > 0 &&
      `## Teams in each division\n\n${[...divisions]
        .map(([division, members]) => `- ${division}: ${members.map((team) => team.name).join(', ')}`)
        .join('\n')}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Changes whenever the rules do, so an answer can say which rules it came from. */
export const rulebookVersion = (/** @type {string} */ text) =>
  createHash('sha256').update(text).digest('hex').slice(0, 12);
