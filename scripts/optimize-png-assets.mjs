#!/usr/bin/env node
/**
 * Re-encode the site's PNG art in place: same path, same pixel size, a
 * fraction of the bytes.
 *
 * WHY. The team crests and banners were exported as full-color PNGs: the
 * 400x400 dark crest cuts ran 55-175 KB each, and Standings loads a dozen of
 * them (0.9 MB of images in TheLeague, 1.4 MB in the AFL; measured on prod
 * 2026-12-13). A 256-color palette PNG with dithering draws the same logo at
 * about a quarter of the size.
 *
 * WHY IN PLACE. Every consumer (league configs, the Brand Book, the CSS dark
 * swap that matches an <img> by its exact `src`, GroupMe avatars, the service
 * worker) keeps working untouched, because no path changes.
 *
 * THE QUALITY GATE. A file is rewritten only when the new encoding is at
 * least MIN_SAVING smaller AND, composited over both a white and a near-black
 * ground (alpha-only differences are invisible and must not count), its PSNR
 * is at least MIN_PSNR. Anything that fails keeps its original bytes, so a
 * photo-like crest that palettes badly is simply left alone. The worst file
 * accepted on the first run (suh_dark.png) measured 39.1 dB and was checked
 * by eye at 3x zoom on both grounds.
 *
 * Usage:
 *   node scripts/optimize-png-assets.mjs            # rewrite the default dirs
 *   node scripts/optimize-png-assets.mjs --dry-run  # report only
 *   node scripts/optimize-png-assets.mjs public/assets/afl/icons
 *
 * Re-running it is safe: a file that is already a palette PNG is skipped, so
 * nothing is ever quantized twice. Run it after adding new crest art (see /publish-assets).
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export const MIN_PSNR = 38;
export const MIN_SAVING = 0.1;

const DEFAULT_DIRS = [
  'public/assets/theleague/icons',
  'public/assets/theleague/group-me',
  'public/assets/theleague/banners',
  'public/assets/afl/icons',
  'public/assets/afl/group-me',
  'public/assets/afl/banners',
];

const GROUNDS = [
  { r: 255, g: 255, b: 255 },
  { r: 24, g: 24, b: 24 },
];

/** PSNR of `candidate` against `original`, composited over each ground. */
export async function compositePsnr(original, candidate) {
  let squared = 0;
  let count = 0;
  for (const background of GROUNDS) {
    const a = await sharp(original).flatten({ background }).raw().toBuffer();
    const b = await sharp(candidate).flatten({ background }).raw().toBuffer();
    if (a.length !== b.length) return 0;
    for (let i = 0; i < a.length; i++) {
      const d = a[i] - b[i];
      squared += d * d;
    }
    count += a.length;
  }
  if (squared === 0) return Infinity;
  return 10 * Math.log10((255 * 255) / (squared / count));
}

export async function optimizePng(buf) {
  const meta = await sharp(buf).metadata();
  // Already a palette PNG: leave it. Re-quantizing would measure PSNR against
  // an already-lossy copy, so repeated runs could compound the loss unseen.
  if (meta.paletteBitDepth) return { keep: true, reason: 'saving too small (already palette)' };
  const candidate = await sharp(buf)
    .png({ palette: true, quality: 95, effort: 10, dither: 1.0, compressionLevel: 9 })
    .toBuffer();
  const out = await sharp(candidate).metadata();
  if (out.width !== meta.width || out.height !== meta.height) return { keep: true, reason: 'size changed' };
  if (candidate.length > buf.length * (1 - MIN_SAVING)) return { keep: true, reason: 'saving too small' };
  const psnr = await compositePsnr(buf, candidate);
  if (psnr < MIN_PSNR) return { keep: true, reason: `psnr ${psnr.toFixed(1)}` };
  return { keep: false, buffer: candidate, psnr };
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const dirs = args.filter((a) => !a.startsWith('--'));
  let before = 0;
  let after = 0;
  let rewritten = 0;
  const kept = [];
  for (const dir of dirs.length ? dirs : DEFAULT_DIRS) {
    if (!fs.existsSync(dir)) continue;
    // Dirent type comes with the listing, so there is no separate stat to go
    // stale between the check and the read/write (CodeQL js/file-system-race).
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.png'))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      const buf = fs.readFileSync(file);
      before += buf.length;
      const result = await optimizePng(buf);
      if (result.keep) {
        after += buf.length;
        if (!result.reason.startsWith('saving')) kept.push(`${file} (${result.reason})`);
        continue;
      }
      after += result.buffer.length;
      rewritten++;
      if (!dryRun) fs.writeFileSync(file, result.buffer);
    }
  }
  const kb = (n) => `${Math.round(n / 1024)} KB`;
  console.log(`${dryRun ? '[dry run] ' : ''}${rewritten} file(s) re-encoded: ${kb(before)} -> ${kb(after)}`);
  for (const k of kept) console.log(`  kept original: ${k}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
