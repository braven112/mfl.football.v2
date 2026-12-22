/**
 * Every PR into `main` is a production release, and every release runs /live's
 * steps (or /hotfix's). This pins the three pieces that make that mechanical
 * rather than remembered: the marker check, the workflow that runs it on every
 * PR into main, and the two commands that write the marker.
 * See scripts/release-steps-check.mjs.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkReleaseSteps, releaseMarker, RELEASE_LANES } from '../scripts/release-steps-check.mjs';

const ROOT = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf-8');

describe('checkReleaseSteps', () => {
  it('passes a PR that a release command marked', () => {
    for (const lane of RELEASE_LANES) {
      const res = checkReleaseSteps(`## Summary\n\nStuff.\n\n${releaseMarker(lane)}\n`);
      expect(res.ok).toBe(true);
      expect(res.lane).toBe(lane);
    }
  });

  it('fails a PR with no marker, an empty body, or a lookalike', () => {
    for (const body of [null, undefined, '', 'release-steps: live', '<!-- release-steps: promote -->']) {
      const res = checkReleaseSteps(body as string | null | undefined);
      expect(res.ok, String(body)).toBe(false);
      expect(res.reason).toMatch(/\/live/);
    }
  });

  it('refuses to mint a marker for a lane that does not exist', () => {
    expect(() => releaseMarker('promote')).toThrow();
  });
});

describe('the Release steps workflow', () => {
  const wf = read('.github/workflows/release-steps.yml');

  it('runs on every PR into main, including a body edit', () => {
    expect(wf).toMatch(/pull_request:\s*\n\s*branches:\s*\[main\]/);
    expect(wf).toMatch(/types:\s*\[[^\]]*edited[^\]]*\]/);
  });

  it('keeps the job name main\'s ruleset requires', () => {
    expect(wf).toMatch(/name:\s*Release steps\s*\n\s*runs-on/);
  });

  it('passes the body through env, never interpolated into the script', () => {
    expect(wf).toMatch(/PR_BODY:\s*\$\{\{\s*github\.event\.pull_request\.body\s*\}\}/);
    expect(wf).not.toMatch(/run:[^\n]*github\.event\.pull_request\.body/);
  });
});

describe('the release commands write the marker', () => {
  for (const lane of RELEASE_LANES) {
    it(`/${lane} writes ${releaseMarker(lane)}`, () => {
      expect(read(`.claude/commands/${lane}.md`)).toContain(releaseMarker(lane));
    });
  }
});
