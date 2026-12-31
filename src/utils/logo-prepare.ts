/**
 * Browser half of the team-logo upload: opens the file the AI tool made,
 * fixes what can be fixed, and hands back the files the site would store with
 * their checks. The rules are `logo-check.ts`; this only moves pixels through
 * a canvas.
 */
import {
  checkLogo,
  clearBackground,
  clearEdgeShare,
  DARK_CARD,
  fitSquare,
  ICON_SIDE,
  LIGHT_CARD,
  MASTER_SIDE,
  MAX_SOURCE_SIDE,
  OUTLINE_ON_DARK,
  OUTLINE_ON_LIGHT,
  visibility,
  withOutline,
  type LogoCheck,
  type LogoFixes,
  type LogoGround,
  type Pixels,
} from './logo-check';

/** The side sources are worked on at: plenty for a 1024 master, and quick on a phone. */
const WORK_SIDE = 2048;

export interface PreparedLogo {
  icon: Blob;
  iconDark: Blob | null;
  master: Blob;
  checks: LogoCheck[];
}

function canvas(width: number, height: number) {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  const ctx = el.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  return { el, ctx };
}

const read = (c: ReturnType<typeof canvas>): Pixels => c.ctx.getImageData(0, 0, c.el.width, c.el.height);

function toCanvas(p: Pixels) {
  const c = canvas(p.width, p.height);
  c.ctx.putImageData(new ImageData(new Uint8ClampedArray(p.data), p.width, p.height), 0, 0);
  return c;
}

/** Halves as it goes: one big step down skips pixels and leaves jagged edges. */
function resize(source: HTMLCanvasElement, side: number): HTMLCanvasElement {
  let from = source;
  while (from.width > side * 2) {
    const half = canvas(Math.ceil(from.width / 2), Math.ceil(from.height / 2));
    half.ctx.drawImage(from, 0, 0, half.el.width, half.el.height);
    from = half.el;
  }
  const out = canvas(side, side);
  out.ctx.drawImage(from, 0, 0, side, side);
  return out.el;
}

/** WebP where the browser can write it; Safari hands back a PNG, which is fine too. */
const encode = (el: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    el.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/webp', 0.92),
  );

async function decode(blob: Blob): Promise<Pixels> {
  const bmp = await createImageBitmap(blob);
  const c = canvas(bmp.width, bmp.height);
  c.ctx.drawImage(bmp, 0, 0);
  return read(c);
}

export class LogoFileError extends Error {}

export async function prepareLogo(file: Blob, ground: LogoGround): Promise<PreparedLogo> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new LogoFileError('We couldn’t open that file. Save the picture as a PNG and try again.');
  if (Math.max(bmp.width, bmp.height) > MAX_SOURCE_SIDE) {
    throw new LogoFileError(`That picture is over ${MAX_SOURCE_SIDE} pixels wide. Ask your AI tool for 1024 × 1024.`);
  }
  const scale = Math.min(1, WORK_SIDE / Math.max(bmp.width, bmp.height));
  let work = canvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
  work.ctx.drawImage(bmp, 0, 0, work.el.width, work.el.height);
  let px = read(work);

  const fixes: LogoFixes = {};
  if (ground === 'cutout' && clearEdgeShare(px) < 0.9) {
    const cleared = clearBackground(px);
    if (cleared) {
      px = cleared;
      work = toCanvas(cleared);
      fixes.backgroundCleared = true;
    }
  }
  if (ground === 'full') fixes.cropped = Math.abs(px.width - px.height) > px.width * 0.02;

  const cut = fitSquare(px, ground);
  if (!cut) throw new LogoFileError('That picture looks empty. Choose the finished logo.');
  const square = canvas(Math.round(cut.side), Math.round(cut.side));
  square.ctx.drawImage(work.el, -cut.x, -cut.y);
  // Never blown up: a small source stays small, so the size check sees it.
  let master = resize(square.el, Math.min(MASTER_SIDE, square.el.width));
  let icon = resize(master, ICON_SIDE);

  let dark: HTMLCanvasElement | null = null;
  if (ground === 'cutout') {
    const masterPixels = () => master.getContext('2d')!.getImageData(0, 0, master.width, master.height);
    const iconPixels = () => icon.getContext('2d')!.getImageData(0, 0, ICON_SIDE, ICON_SIDE);
    if (!visibility(iconPixels(), LIGHT_CARD).ok) {
      master = toCanvas(withOutline(masterPixels(), OUTLINE_ON_LIGHT)).el;
      icon = resize(master, ICON_SIDE);
      fixes.lightOutline = true;
    }
    if (!visibility(iconPixels(), DARK_CARD).ok) dark = toCanvas(withOutline(iconPixels(), OUTLINE_ON_DARK)).el;
  }

  const [masterBlob, iconBlob, darkBlob] = await Promise.all([encode(master), encode(icon), dark && encode(dark)]);
  // Checked on the finished files, so the answer here is the server's answer.
  const [m, i, d] = await Promise.all([decode(masterBlob), decode(iconBlob), darkBlob && decode(darkBlob)]);
  return { master: masterBlob, icon: iconBlob, iconDark: darkBlob, checks: checkLogo({ master: m, icon: i, iconDark: d }, ground, fixes) };
}
