import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * MFL integration-test: it REPORTS a failure, it never undoes a change.
 *
 * `.github/workflows/mfl-integration-test.yml` used to `git revert` the pushed
 * commit on main when the contract-write test against the test league failed.
 * That test also fails when MFL is down, so the revert removed good work —
 * the breadcrumb hotfix (#1867) was reverted that way on 2026-12-13. Brandon
 * (2026-12-16): never undo a change because MFL is down. The job now opens an
 * issue and has no write access to the code; this test keeps it that way.
 *
 * A string scan, deliberately: parsing YAML to reach the job would only add a
 * dependency to get the same text back.
 */

const WORKFLOW = '.github/workflows/mfl-integration-test.yml';

function job(name: string): string {
  const text = readFileSync(WORKFLOW, 'utf8');
  const start = text.indexOf(`\n  ${name}:`);
  expect(start, `${WORKFLOW} has no ${name} job`).toBeGreaterThan(-1);
  const rest = text.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z][\w-]*:\n/);
  return next === -1 ? rest : rest.slice(0, next + 1);
}

describe('mfl-integration-test never undoes a change', () => {
  const text = readFileSync(WORKFLOW, 'utf8');

  it('no step reverts, resets or pushes', () => {
    expect(text).not.toMatch(/git\s+revert/);
    expect(text).not.toMatch(/git\s+reset/);
    expect(text).not.toMatch(/git\s+push/);
  });

  it('the failure job can open an issue but cannot write code', () => {
    const report = job('report');
    expect(report).toMatch(/contents:\s*read/);
    expect(report).not.toMatch(/contents:\s*write/);
    expect(report).not.toContain('DEPLOY_KEY');
    expect(report).toContain('issues.create');
  });

  it('stays quiet when the stored MFL cookie is dead (every commit fails then)', () => {
    expect(job('report').replace(/\s+/g, ' ')).toContain("needs.integration-test.outputs.cookie_ok == 'true'");
    expect(text).toMatch(/cookie_ok:\s*\$\{\{\s*steps\.cookie\.outcome == 'success'\s*\}\}/);
  });
});

/**
 * The job mints its own cookie from MFL_USERNAME/MFL_PASSWORD (which do not
 * expire) and exports it via $GITHUB_ENV. A later step that re-declares
 * `MFL_USER_ID: ${{ secrets.MFL_USER_ID }}` in its own env: silently wins
 * over $GITHUB_ENV and puts the stale stored cookie back — so the stored
 * secret may be read in exactly one place: the mint step's fallback input.
 */
describe('mfl-integration-test fresh-session step', () => {
  const text = readFileSync(WORKFLOW, 'utf8');

  it('mints a session from the username/password secrets before the tests run', () => {
    const mint = text.indexOf('run: node scripts/mint-mfl-session.mjs');
    const test = text.indexOf('run: pnpm test:mfl-integration');
    expect(mint, 'no mint-mfl-session step').toBeGreaterThan(-1);
    expect(mint).toBeLessThan(test);
    expect(text).toContain('MFL_USERNAME: ${{ secrets.MFL_USERNAME }}');
    expect(text).toContain('MFL_PASSWORD: ${{ secrets.MFL_PASSWORD }}');
  });

  it('the stored cookie secret is read by exactly two steps, for opposite reasons', () => {
    // The mint step uses it as its FALLBACK. The replay canary uses it as its
    // SUBJECT — under a distinct name, because $GITHUB_ENV carries the minted
    // session and reading that would make the canary pass for a reason that
    // says nothing about the stored secret it guards.
    //
    // Any THIRD read is the original trap: a step-level env that shadows
    // $GITHUB_ENV and quietly puts the stale cookie back in front of the tests.
    const reads = text.match(/secrets\.MFL_USER_ID/g) ?? [];
    expect(reads, 'an unexpected step reads the stored cookie secret').toHaveLength(2);

    const mintStep = text.indexOf('- name: Mint a fresh MFL session');
    const nextStep = text.indexOf('- name:', mintStep + 1);
    const fallback = text.indexOf('secrets.MFL_USER_ID');
    expect(fallback).toBeGreaterThan(mintStep);
    expect(fallback).toBeLessThan(nextStep);

    const canaryStep = text.indexOf('- name: Owner cookie replay check');
    const subject = text.indexOf('MFL_STORED_USER_ID: ${{ secrets.MFL_USER_ID }}');
    expect(subject, 'the canary does not read the stored secret under its own name').toBeGreaterThan(canaryStep);
  });
});

describe('mint-mfl-session', () => {
  it('prefers a fresh login, falls back to the stored pair, then to nothing', async () => {
    const { pickMflSession } = await import('../scripts/mint-mfl-session.mjs');
    const stored = { userId: 'old', isCommish: 'old-c' };
    expect(pickMflSession({ mflUserId: 'new', mflIsCommish: 'new-c' }, stored)).toEqual({
      source: 'login',
      userId: 'new',
      isCommish: 'new-c',
    });
    expect(pickMflSession(null, stored)).toEqual({ source: 'stored', userId: 'old', isCommish: 'old-c' });
    expect(pickMflSession(null, {})).toEqual({ source: 'none' });
  });

  // THE REGRESSION THIS FILE NOW EXISTS FOR.
  //
  // This case used to assert the opposite — a login without a commissioner
  // cookie lost to the stored pair. That looked like conservatism and was
  // actually an unreachable login: no MFL request issues MFL_IS_COMMISH (the
  // 2026-09-05 probe walked every candidate), so `login.mflIsCommish` is
  // always undefined, and the stored secret is always set. The script logged
  // in on every run, discarded the result, and exported the expiring pair it
  // was written to stop depending on. It expired on 2026-09-08 and every
  // contract write failed until the cookies were rotated by hand.
  it('uses a fresh login even when it carries NO commissioner flag', async () => {
    const { pickMflSession } = await import('../scripts/mint-mfl-session.mjs');
    const stored = { userId: 'old', isCommish: 'old-c' };
    expect(pickMflSession({ mflUserId: 'new' }, stored)).toEqual({
      source: 'login',
      userId: 'new',
      isCommish: undefined,
    });
    // …and with no stored flag either, unchanged.
    expect(pickMflSession({ mflUserId: 'new' }, { userId: 'old' })).toEqual({
      source: 'login',
      userId: 'new',
      isCommish: undefined,
    });
  });

  it('never pairs a fresh identity with the STORED commissioner flag (MFL refuses the mismatch)', async () => {
    const { pickMflSession } = await import('../scripts/mint-mfl-session.mjs');
    // The rule that survives: each source is used WHOLE. Whatever comes back,
    // it is never {login identity + stored flag}.
    for (const [login, stored] of [
      [{ mflUserId: 'new' }, { userId: 'old', isCommish: 'old-c' }],
      [{ mflUserId: 'new', mflIsCommish: 'new-c' }, { userId: 'old', isCommish: 'old-c' }],
      [null, { userId: 'old', isCommish: 'old-c' }],
    ] as const) {
      const picked = pickMflSession(login, stored);
      const mixed = picked.userId === 'new' && picked.isCommish === 'old-c';
      expect(mixed, `mixed a fresh identity with the stored flag: ${JSON.stringify(picked)}`).toBe(false);
    }
  });

  it('reads both cookies from one response, taking MFL_USER_ID from the body when only the flag is a header', async () => {
    const { parseSessionCookies } = await import('../scripts/mint-mfl-session.mjs');
    expect(
      parseSessionCookies(['MFL_USER_ID=u1; Path=/', 'MFL_IS_COMMISH=c1; Path=/'], ''),
    ).toEqual({ mflUserId: 'u1', mflIsCommish: 'c1' });
    expect(
      parseSessionCookies(['MFL_IS_COMMISH=c1; Path=/'], '<?xml version="1.0"?><status MFL_USER_ID="u2"/>'),
    ).toEqual({ mflUserId: 'u2', mflIsCommish: 'c1' });
  });

  it('logs into the LEAGUE on the write host with L=, credentials in the body, and never follows a redirect off MFL', async () => {
    const { loginToLeague } = await import('../scripts/mint-mfl-session.mjs');
    const calls: { url: string; body: string }[] = [];
    const fetchImpl = async (url: string, init: { body: string }) => {
      calls.push({ url, body: init.body });
      if (calls.length === 1) {
        return new Response('', {
          status: 302,
          headers: new Headers({ location: 'https://evil.example/collect' }),
        });
      }
      return new Response('', { status: 200 });
    };
    const result = await loginToLeague({
      username: 'u',
      password: 'p',
      leagueId: '36189',
      year: 2026,
      host: 'https://www49.myfantasyleague.com',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://www49.myfantasyleague.com/2026/login?L=36189');
    expect(calls[0].body).toContain('PASSWORD=p');
    expect(calls[0].url).not.toContain('PASSWORD');
    expect(result).toEqual({});
  });
});
