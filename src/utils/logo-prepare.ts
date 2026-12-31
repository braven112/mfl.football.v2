/**
 * Browser half of the team-logo upload: opens the file the AI tool made,
 * fixes what can be fixed, and hands back the files the site would store with
 * their checks. The rules are `logo-check.ts`; this only moves pixels through
 * a canvas.
 */
import {
  artBox,
  checkLogo,
  clearBackground,
  clearEdgeShare,
  DARK_CARD,
  fillsItsBox,
  fitSquare,
  frameSubject,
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
  type PhotoShape,
  type Pixels,
} from './logo-check';
import { findSubject, MASK_SIDE } from './photo-cutout';

/** The side sources are worked on at: plenty for a 1024 master, and quick on a phone. */
const WORK_SIDE = 2048;

export interface PreparedLogo {
  icon: Blob;
  iconDark: Blob | null;
  master: Blob;
  checks: LogoCheck[];
  /** It came with a background, so the owner may choose how it is shown. */
  hadBackground: boolean;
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

/** The subject of a picture, as opacity the picture's own size. Kept per file, so trying each shape is quick. */
const subjects = new WeakMap<Blob, Promise<HTMLCanvasElement | null>>();
function subjectOf(file: Blob, work: HTMLCanvasElement): Promise<HTMLCanvasElement | null> {
  const found = subjects.get(file) ?? (async () => {
    const small = canvas(MASK_SIDE, MASK_SIDE);
    small.ctx.drawImage(work, 0, 0, MASK_SIDE, MASK_SIDE);
    const mask = await findSubject(read(small));
    if (!mask) return null;
    const rgba = new Uint8ClampedArray(mask.length * 4);
    mask.forEach((v, i) => (rgba[i * 4 + 3] = v));
    const full = canvas(work.width, work.height);
    full.ctx.drawImage(toCanvas({ data: rgba, width: MASK_SIDE, height: MASK_SIDE }).el, 0, 0, work.width, work.height);
    return full.el;
  })();
  subjects.set(file, found);
  // A model that didn't load is not "no subject": forget it, so the next tap tries again.
  return found.catch((err) => {
    console.warn('[team-logo] cut-out unavailable', err);
    subjects.delete(file);
    return null;
  });
}

/** Each shape on a 100-unit square. */
const SHAPES: Record<Exclude<PhotoShape, 'cutout'>, string> = {
  circle: 'M50 1a49 49 0 1 1 0 98a49 49 0 1 1 0-98Z',
  shield: 'M50 1C62 9 78 12 93 12V50C93 77 73 92 50 99C27 92 7 77 7 50V12C22 12 38 9 50 1Z',
  square: 'M19 1H81A18 18 0 0 1 99 19V81A18 18 0 0 1 81 99H19A18 18 0 0 1 1 81V19A18 18 0 0 1 19 1Z',
};

function inShape(work: HTMLCanvasElement, subject: HTMLCanvasElement | null, shape: Exclude<PhotoShape, 'cutout'>) {
  const box = subject && artBox(subject.getContext('2d')!.getImageData(0, 0, subject.width, subject.height));
  const from = frameSubject(work.width, work.height, box);
  const out = canvas(Math.round(from.side), Math.round(from.side));
  out.ctx.drawImage(work, -from.x, -from.y);
  out.ctx.globalCompositeOperation = 'destination-in';
  out.ctx.scale(out.el.width / 100, out.el.width / 100);
  out.ctx.fill(new Path2D(SHAPES[shape]));
  return out;
}

export class LogoFileError extends Error {}

export async function prepareLogo(file: Blob, ground: LogoGround, shape: PhotoShape = 'cutout'): Promise<PreparedLogo> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) throw new LogoFileError('We couldn’t open that file. Save the picture as a PNG and try again.');
  if (Math.max(bmp.width, bmp.height) > MAX_SOURCE_SIDE) {
    throw new LogoFileError(`That picture is over ${MAX_SOURCE_SIDE} pixels wide. Make it smaller and try again.`);
  }
  const scale = Math.min(1, WORK_SIDE / Math.max(bmp.width, bmp.height));
  let work = canvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
  work.ctx.drawImage(bmp, 0, 0, work.el.width, work.el.height);
  let px = read(work);

  const fixes: LogoFixes = {};
  let hadBackground = false;
  if (ground === 'cutout') {
    // A picture with empty space around it is still a picture.
    const box = fillsItsBox(px) && artBox(px);
    if (box && (box.w < px.width || box.h < px.height)) {
      const trimmed = canvas(box.w, box.h);
      trimmed.ctx.drawImage(work.el, -box.x, -box.y);
      work = trimmed;
      px = read(work);
    }
    hadBackground = fillsItsBox(px);
  }
  // Art that already has clear space may just touch its edges: never sent to the photo model.
  if (ground === 'cutout' && clearEdgeShare(px) < 0.9) {
    const cleared = shape === 'cutout' ? clearBackground(px) : null;
    if (cleared) {
      work = toCanvas(cleared);
      fixes.backgroundCleared = true;
    } else if (hadBackground) {
      const subject = await subjectOf(file, work.el);
      if (shape !== 'cutout') {
        work = inShape(work.el, subject, shape);
        fixes.photo = shape;
      } else if (subject) {
        work.ctx.globalCompositeOperation = 'destination-in';
        work.ctx.drawImage(subject, 0, 0);
        fixes.photo = 'cutout';
      }
    }
    px = read(work);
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
  return { master: masterBlob, icon: iconBlob, iconDark: darkBlob, hadBackground, checks: checkLogo({ master: m, icon: i, iconDark: d }, ground, fixes) };
}
