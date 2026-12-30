#!/usr/bin/env node
/**
 * Re-measure every ratchet baseline and, with --write, retighten it.
 *
 * The repo pins these counts, which may only go DOWN:
 *   - tests/fixtures/typecheck-baseline.json         (`astro check` error total)
 *   - tests/fixtures/page-fork-baseline.json         (forked sibling routes)
 *   - tests/fixtures/clientrouter-init-baseline.json (DOMContentLoaded-only client init)
 *   - tests/fixtures/design-literal-baseline.json    (hand-typed transitions / font sizes / shadows, per file)
 *   - tests/fixtures/ui-pattern-baseline.json        (private copies of shared patterns, kit exceptions, repeated lines)
 *
 * Each has a test that fails when the count moves in EITHER direction, so
 * that progress retightens the baseline instead of leaving slack. Until now
 * "retighten" meant: read the failure, open the fixture, edit a number by
 * hand, remember the recordedAt date. After a rebase both baselines are
 * stale at once and the manual step is done twice under pressure.
 *
 * This is the one command for it. Measurement is the SAME code the tests
 * use (scripts/lib/ratchet-measures.mjs), so a baseline this writes is the
 * number the test will measure.
 *
 *   node scripts/ratchet.mjs               # measure, compare, exit 1 on drift
 *   node scripts/ratchet.mjs --write       # also retighten baselines that fell
 *   node scripts/ratchet.mjs --skip-types  # forks only (astro check takes ~2.5 min)
 *
 * --write only ever tightens. A count that ROSE is a regression and is
 * reported, never written: fix the code. The typecheck baseline's `notes`
 * and `clearedClasses` are preserved untouched — write a fresh `provenance`
 * line yourself if the drop deserves one.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ALL_LEAGUES } from '../src/config/leagues-data.mjs';
import {
  clearedClassRegressions,
  collectClientRouterOffenders,
  collectDesignLiterals,
  collectSiblings,
  decolour,
  describeRoute,
  forkedRoutes,
  inBandRoutes,
  parseDiagnostics,
  parseErrorTotal,
  runAstroCheck,
  totalDesignLiterals,
} from './lib/ratchet-measures.mjs';
import { frozenExceptions, measureCopies, measureRepeats, REPEAT_ALLOWANCE } from './lib/ui-pattern-measures.mjs';

const ROOT = process.cwd();
const TYPECHECK_BASELINE = 'tests/fixtures/typecheck-baseline.json';
const FORK_BASELINE = 'tests/fixtures/page-fork-baseline.json';
const CLIENTROUTER_BASELINE = 'tests/fixtures/clientrouter-init-baseline.json';
const DESIGN_LITERAL_BASELINE = 'tests/fixtures/design-literal-baseline.json';

const UI_PATTERN_BASELINE = 'tests/fixtures/ui-pattern-baseline.json';

const args = new Set(process.argv.slice(2));
const write = args.has('--write');
const skipTypes = args.has('--skip-types');

const today = new Date().toISOString().slice(0, 10);
const readJson = (rel) => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const writeJson = (rel, data) => writeFileSync(join(ROOT, rel), JSON.stringify(data, null, 2) + '\n');

let drift = false;
let regressions = false;

// ---------------------------------------------------------------------------
// Forked sibling pages
// ---------------------------------------------------------------------------
{
  const baseline = readJson(FORK_BASELINE);
  const siblings = collectSiblings(join(ROOT, 'src/pages'), ALL_LEAGUES.map((l) => l.slug));
  const forkedNow = forkedRoutes(siblings, baseline.thinPageMaxLines);
  const recorded = new Set(baseline.forkedRoutes);
  const added = [...forkedNow.keys()].filter((r) => !recorded.has(r)).sort();
  const stale = baseline.forkedRoutes.filter((r) => !forkedNow.has(r));

  console.log(`page forks: ${forkedNow.size} forked route(s) now, ${recorded.size} in baseline`);
  if (added.length) {
    regressions = true;
    console.log(`  NEW forks (a regression — unify them, do not add to the baseline):`);
    for (const r of added) console.log(`    ${describeRoute(r, forkedNow.get(r))}`);
  }
  if (stale.length) {
    drift = true;
    console.log(`  unified since the baseline was recorded (${write ? 'removing' : 'run --write to remove'}):`);
    for (const r of stale) console.log(`    ${r}`);
    if (write) {
      baseline.forkedRoutes = baseline.forkedRoutes.filter((r) => forkedNow.has(r));
      baseline.recordedAt = today;
      writeJson(FORK_BASELINE, baseline);
      console.log(`  wrote ${FORK_BASELINE}`);
    }
  }
  // The test's third assertion: nothing may sit in the empty band around the
  // 80-line threshold. Not writable — the band has to be re-argued in review.
  const inBand = inBandRoutes(siblings, baseline.emptyBand);
  if (inBand.length) {
    regressions = true;
    console.log(`  in the empty band (${baseline.emptyBand.largestThinRoute}–${baseline.emptyBand.smallestForkedRoute} lines) — finish the extraction or re-argue the threshold in the fixture; --write cannot decide this:`);
    for (const r of inBand) console.log(`    ${r}`);
  }
  if (!added.length && !stale.length && !inBand.length) console.log('  at baseline');
}

// ---------------------------------------------------------------------------
// ClientRouter init offenders
// ---------------------------------------------------------------------------
{
  const baseline = readJson(CLIENTROUTER_BASELINE);
  const now = collectClientRouterOffenders(join(ROOT, 'src'));
  const recorded = new Set(baseline.files);
  const added = now.filter((f) => !recorded.has(f));
  const stale = baseline.files.filter((f) => !now.includes(f));
  console.log(`clientrouter init: ${now.length} DOMContentLoaded-only file(s) now, ${recorded.size} in baseline`);
  if (added.length) {
    regressions = true;
    console.log('  NEW offenders (a regression — init on astro:page-load instead):');
    for (const f of added) console.log(`    ${f}`);
  }
  if (stale.length) {
    drift = true;
    console.log(`  fixed since recorded (${write ? 'removing' : 'run --write to remove'}):`);
    for (const f of stale) console.log(`    ${f}`);
    if (write) {
      baseline.files = baseline.files.filter((f) => now.includes(f));
      baseline.recordedAt = today;
      writeJson(CLIENTROUTER_BASELINE, baseline);
      console.log(`  wrote ${CLIENTROUTER_BASELINE}`);
    }
  }
  if (!added.length && !stale.length) console.log('  at baseline');
}

// ---------------------------------------------------------------------------
// Design literals (pinned per kind on the TOTAL; per-file map for diagnosis)
// ---------------------------------------------------------------------------
{
  const KINDS = ['transition', 'fontSize', 'shadow'];
  const baseline = readJson(DESIGN_LITERAL_BASELINE);
  const now = collectDesignLiterals(join(ROOT, 'src'));
  const totals = Object.fromEntries(KINDS.map((k) => [k, totalDesignLiterals(now, k)]));
  const rose = KINDS.filter((k) => totals[k] > baseline.totals[k]);
  const fell = KINDS.filter((k) => totals[k] < baseline.totals[k]);
  console.log(`design literals: ${KINDS.map((k) => `${k} ${totals[k]} (baseline ${baseline.totals[k]})`).join(', ')}`);
  if (rose.length) {
    regressions = true;
    for (const k of rose) {
      console.log(`  ${k} ROSE (a regression — use the tokens instead). Files that grew:`);
      for (const [f, c] of Object.entries(now)) {
        const was = baseline.files[f]?.[k] ?? 0;
        if ((c[k] ?? 0) > was) console.log(`    ${f}: ${was} → ${c[k]}`);
      }
    }
  }
  if (fell.length) {
    drift = true;
    console.log(`  fell since recorded: ${fell.join(', ')} (${write && !rose.length ? 'retightening' : 'run --write to retighten'})`);
    // Only ever tightens: with any kind risen, nothing is written, so --write
    // cannot launder a regression into the baseline.
    if (write && !rose.length) {
      baseline.files = now;
      baseline.totals = totals;
      baseline.recordedAt = today;
      writeJson(DESIGN_LITERAL_BASELINE, baseline);
      console.log(`  wrote ${DESIGN_LITERAL_BASELINE}`);
    }
  }
  if (!rose.length && !fell.length) console.log('  at baseline');
}

// ---------------------------------------------------------------------------
// Shared patterns (scripts/lib/ui-patterns.mjs)
// ---------------------------------------------------------------------------
{
  const baseline = readJson(UI_PATTERN_BASELINE);
  const copies = measureCopies(ROOT);
  const { lines } = measureRepeats(ROOT);
  const exceptions = frozenExceptions(readJson('tests/fixtures/component-kit-forks.json')).length;
  const rose = [];
  let fell = false;
  for (const [id, files] of Object.entries(copies)) {
    // A pattern just added to the catalog: today's copies are its starting list.
    const was = baseline.copies[id];
    if (!was) fell = true;
    for (const file of was ? new Set([...Object.keys(files), ...Object.keys(was)]) : []) {
      const [a, b] = [was[file] ?? 0, files[file] ?? 0];
      if (b > a) rose.push(`${id}: ${file} ${a} → ${b}`);
      if (b < a) fell = true;
    }
  }
  if (exceptions > baseline.frozenExceptions) rose.push(`kit exceptions ${baseline.frozenExceptions} → ${exceptions}`);
  if (lines > baseline.repeatedLines + REPEAT_ALLOWANCE) rose.push(`repeated lines ${baseline.repeatedLines} → ${lines}`);
  if (exceptions < baseline.frozenExceptions || lines < baseline.repeatedLines) fell = true;
  console.log(`shared patterns: ${lines} repeated lines (baseline ${baseline.repeatedLines}), ${exceptions} kit exceptions (baseline ${baseline.frozenExceptions})`);
  if (rose.length) {
    regressions = true;
    console.log('  ROSE (a regression — use the shared version: node scripts/ui-patterns.mjs):');
    for (const r of rose) console.log(`    ${r}`);
  } else if (fell) {
    drift = true;
    console.log(`  fell since recorded, or a new pattern (${write ? 'recording' : 'run --write to record'})`);
    if (write) {
      writeJson(UI_PATTERN_BASELINE, { ...baseline, recordedAt: today, repeatedLines: Math.min(lines, baseline.repeatedLines), frozenExceptions: exceptions, copies });
      console.log(`  wrote ${UI_PATTERN_BASELINE}`);
    }
  } else console.log('  at baseline');
}

// ---------------------------------------------------------------------------
// astro check error total
// ---------------------------------------------------------------------------
if (skipTypes) {
  console.log('type errors: skipped (--skip-types)');
} else {
  const baseline = readJson(TYPECHECK_BASELINE);
  console.log('type errors: running astro check (~2.5 min)…');
  const output = runAstroCheck({ cwd: ROOT });
  const total = parseErrorTotal(output);
  console.log(`type errors: ${total} now, ${baseline.total} in baseline`);
  // Same cleared-class check as pnpm test:types — a lower total can hide a
  // class that was driven to zero coming back, and that is a regression the
  // test rejects even when the ratchet would read it as progress.
  const cleared = clearedClassRegressions(parseDiagnostics(decolour(output)), baseline.clearedClasses);
  if (cleared.length) {
    regressions = true;
    console.log('  cleared error class(es) came back — a regression whatever the total says:');
    for (const c of cleared) console.log(`    ${c.key}: ${c.hits.length}  (${c.fix})`);
  }
  if (cleared.length) {
    console.log('  not writing the baseline while a cleared class is red.');
  } else if (total > baseline.total) {
    regressions = true;
    console.log(`  ROSE by ${total - baseline.total} — a regression. Fix the new errors; never raise the baseline.`);
    console.log('  To see them: NODE_OPTIONS=--max-old-space-size=12288 npx astro check --minimumSeverity error');
  } else if (total < baseline.total) {
    drift = true;
    console.log(`  fell by ${baseline.total - total} (${write ? 'retightening' : 'run --write to retighten'})`);
    if (write) {
      baseline.total = total;
      baseline.recordedAt = today;
      writeJson(TYPECHECK_BASELINE, baseline);
      console.log(`  wrote ${TYPECHECK_BASELINE} — add a provenance note under "notes" saying what removed them.`);
    }
  } else {
    console.log('  at baseline');
  }
}

if (regressions) process.exit(1);
if (drift && !write) process.exit(1);
