/**
 * TheLeague Rosters starts its independent network and Redis reads side by
 * side, then awaits each one where its result is first used.
 *
 * Awaited one after another they were about nine round trips in series. That
 * included MFL trade bait on every visit, plus the roster and transaction
 * caches, each of which is a live MFL fetch once it is stale. Together they
 * were most of the page's server wait. A new `await someRead(...)` inlined
 * further down puts one back in series, so this pins the reads to the kickoff
 * block.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const page = fs.readFileSync(path.join(process.cwd(), 'src/pages/theleague/rosters.astro'), 'utf-8');
const frontmatter = page.slice(0, page.indexOf('\n---', 4));

const READS = [
  'loadLiveOddsData',
  'loadTradeBaitIds',
  'getCachedRosters',
  'loadLiveInjuryMap',
  'getDeclarations',
  'resolveThrowbackRequestState',
  'resolveOwnerPresence',
];

describe('TheLeague Rosters runs its reads side by side', () => {
  it.each(READS)('%s starts in the kickoff block, never as an inline await', (fn) => {
    expect(frontmatter).toMatch(new RegExp(`settle\\(${fn}\\(`));
    expect(frontmatter).not.toMatch(new RegExp(`await ${fn}\\(`));
  });

  it('reads the recent-transactions cache once for the league year', () => {
    expect(frontmatter).toMatch(/const recentTransactionsPromise = settle\(getCachedRecentTransactions\(/);
    expect(frontmatter).not.toMatch(/await getCachedRecentTransactions\(/);
  });

  it('a read that fails early is caught until its await, not left unhandled', () => {
    expect(frontmatter).toMatch(/const settle = <T,>\(p: Promise<T>\): Promise<T> => \{ p\.catch\(\(\) => \{\}\); return p; \};/);
  });

  it('trade bait stays a live MFL read, never a cached copy (accuracy over speed)', () => {
    expect(frontmatter).toMatch(/function loadTradeBaitIds\(yr: string\): Promise<string\[\] \| null> \{\s*return fetchLiveTradeBait\(yr\);/);
    expect(frontmatter).not.toMatch(/getCachedTradeBait\(/);
  });
});
