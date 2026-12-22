import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEAGUES } from '../../src/config/leagues-data.mjs';
import { cleanRulebook, rogerRulebook, rulebookSections } from '../../src/utils/rulebook-text.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), 'utf8') : '');

/** A league's rulebook, for scripts and tests. The site reads it through src/utils/league-rulebook.ts. */
export function readRulebook(slug) {
  const { dataPath, configPath } = LEAGUES[slug];
  const constitution = cleanRulebook(read(`${dataPath}/constitution.md`));
  return {
    constitution,
    rogerText: rogerRulebook({
      constitution,
      mflSettings: cleanRulebook(read(`${dataPath}/derived/rules-from-mfl.md`)),
      teams: JSON.parse(read(configPath)).teams ?? [],
    }),
    anchors: rulebookSections(constitution).map((section) => `#${section.id}`),
  };
}
