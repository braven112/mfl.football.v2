#!/usr/bin/env node
/**
 * Did this PR into `main` go through the release steps?
 *
 * `main` IS production: since the staging branch was retired (2026-12-22),
 * a merge is a release. Brandon's rule is that every release runs `/live`'s
 * steps — or `/hotfix`'s when production is broken right now, or
 * `/publish-assets`' for a diff its gate proves is artwork only — whether or
 * not anyone typed the command. Each of those commands writes a marker into the PR
 * body once its steps are done, and the "Release steps" check
 * (.github/workflows/release-steps.yml) fails any PR into `main` that lacks
 * one.
 *
 * The check is enforced by GitHub, not by a Claude Code hook, on purpose: a
 * repo hook loads only when a session STARTS inside the repo folder, and most
 * project threads do not, so a hook would be skipped exactly when it mattered.
 * `main`'s ruleset requires this check with no bypass except the bots' deploy
 * key (docs/claude/staging-sites.md § Release steps), so neither Brandon's
 * account nor a Claude session acting as him can merge past it.
 *
 *   PR_BODY="$(gh pr view 12 --json body -q .body)" node scripts/release-steps-check.mjs
 *
 * Exit 0 = marked. Exit 1 = not marked (reason on stdout).
 */

import { realpathSync } from 'fs';
import { pathToFileURL } from 'url';

/** The lanes that may release, and the marker each writes. */
export const RELEASE_LANES = ['live', 'hotfix', 'publish-assets'];

/** The exact marker a lane writes into the PR body. */
export function releaseMarker(lane) {
  if (!RELEASE_LANES.includes(lane)) throw new Error(`unknown release lane: ${lane}`);
  return `<!-- release-steps: ${lane} -->`;
}

/**
 * @param {string | null | undefined} body The PR body.
 * @returns {{ ok: boolean, lane: string | null, reason: string }}
 */
export function checkReleaseSteps(body) {
  const text = body ?? '';
  for (const lane of RELEASE_LANES) {
    if (text.includes(releaseMarker(lane))) {
      return { ok: true, lane, reason: `/${lane} steps recorded on this PR` };
    }
  }
  return {
    ok: false,
    lane: null,
    reason:
      'No release-steps marker. A PR into main is a production release: run /live ' +
      '(or /hotfix if production is broken right now) on it. The command adds ' +
      `${releaseMarker('live')} to the PR body when its steps are done.`,
  };
}

const isMain = (() => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1] ?? '')).href;
  } catch {
    return false;
  }
})();

if (isMain) {
  const result = checkReleaseSteps(process.env.PR_BODY);
  console.log(result.reason);
  process.exit(result.ok ? 0 : 1);
}
