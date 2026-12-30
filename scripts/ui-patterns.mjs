#!/usr/bin/env node
/**
 * The pattern catalog, from the command line.
 *
 *   node scripts/ui-patterns.mjs          what already exists, and what to use
 *   node scripts/ui-patterns.mjs --scan   passages repeated word for word, and
 *                                         old private copies: what to unify next
 *
 * The catalog is scripts/lib/ui-patterns.mjs; the rule is docs/claude/rules/ui-patterns.md.
 */
import { GUARDED, KITS, ONE_COPY } from './lib/ui-patterns.mjs';
import { measureCopies, measureRepeats } from './lib/ui-pattern-measures.mjs';

const row = (use, reach) => console.log(`  ${use.padEnd(56)} ${reach}`);

if (!process.argv.includes('--scan')) {
  console.log('Already built. Use these; a new copy fails the tests.\n');
  for (const k of KITS) row(k.use, `${k.cls} (${k.stylesheet})`);
  for (const p of [...ONE_COPY, ...GUARDED]) row(p.use, p.reach);
} else {
  console.log('Private copies left to move:');
  for (const [id, files] of Object.entries(measureCopies())) {
    const n = Object.values(files).reduce((a, b) => a + b, 0);
    row(`${id}: ${n} in ${Object.keys(files).length} file(s)`, ONE_COPY.find((p) => p.id === id).reach);
  }
  const { lines, repeats } = measureRepeats();
  console.log(`\nRepeated passages: ${lines} lines. The longest:`);
  for (const r of repeats.slice(0, 20)) console.log(`  ${String(r.lines).padStart(4)} lines  ${r.file}:${r.line}  repeats  ${r.first}`);
  console.log('\nBuild the shared version, then add it to scripts/lib/ui-patterns.mjs: the entry is the rule.');
}
