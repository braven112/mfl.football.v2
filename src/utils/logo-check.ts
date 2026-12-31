/**
 * Does a team logo meet the site's size and visibility rules?
 *
 * One set of rules, run twice on the same pixels: in the owner's browser the
 * moment they pick a file (`TeamLogoPage.astro`), and again on the server
 * before a logo is accepted (`/api/team-logo/submit`), so a hand-made request
 * cannot skip them. Everything here is plain arithmetic on RGBA pixels, with
 * no canvas and no image library, which is what lets both sides share it.
 *
 * Whatever can be fixed is fixed instead of refused: a solid or fake
 * "transparent" checkerboard background is cleared, off-center art is
 * centered and scaled into the circle some screens crop to, and a logo that
 * vanishes on a dark or white card gets an outline. Only what an owner has to
 * redraw fails, and each failure carries a sentence to paste back into their
 * AI tool (`ask`).
 *
 * The thresholds were set by measuring the logos the leagues already use
 * (tests/logo-check.test.ts pins those measurements).
 */
import { contrastRatio } from './team-color-contrast';

export interface Pixels {
  /** RGBA, four bytes a pixel. */
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/** A cut-out sits on whatever is behind it; a full logo is a square picture filled to its edges. */
export type LogoGround = 'cutout' | 'full';

/** What becomes of a picture that came with its background, in a league whose logos stand alone. */
export type PhotoShape = 'cutout' | 'circle' | 'shield' | 'square';

/** The stored icon: sharp at the largest size a page paints a team icon on a phone. */
export const ICON_SIDE = 512;
/** The master kept for print and the big screens. A smaller source is kept at its own size. */
export const MASTER_SIDE = 1024;
/** Smallest artwork accepted, measured on the drawing itself, not its empty margin. */
export const MIN_ART_SIDE = 400;
/** Largest source side the browser opens. */
export const MAX_SOURCE_SIDE = 8192;

/** The solid behind a card: `--card-surface` in tokens.css and tokens-dark.css. */
export const LIGHT_CARD = '#FFFFFF';
export const DARK_CARD = '#262626';

const SOLID = 128;
/** WCAG's bar for graphics (1.4.11). */
const MIN_RATIO = 3;
/** Half the logo legible, the same line scripts/measure-crest-contrast.mjs draws. */
const BODY_SHARE = 0.5;
/** Or a clear edge: an outlined logo reads by its silhouette. */
const EDGE_SHARE = 0.6;
/** How much of a logo may fall outside the circle some screens crop to. */
const CIRCLE_SPILL = 0.03;
/** The size detail is judged at: a phone's standings row. */
const SMALL_SIDE = 28;
/** Share of the logo's contrast that may be lost at that size before we say so. */
export const MAX_DETAIL_LOSS = 0.75;

const luminance = (r: number, g: number, b: number) => {
  const f = (c: number) => (c / 255 <= 0.03928 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** The drawing's own box, or null when there is nothing to see. */
export function artBox(img: Pixels): { x: number; y: number; w: number; h: number } | null {
  const { data, width, height } = img;
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < SOLID) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Share of the outermost pixels that are see-through. */
export function clearEdgeShare({ data, width, height }: Pixels): number {
  let clear = 0, n = 0;
  const at = (x: number, y: number) => {
    n++;
    if (data[(y * width + x) * 4 + 3] < SOLID) clear++;
  };
  for (let x = 0; x < width; x++) { at(x, 0); at(x, height - 1); }
  for (let y = 1; y < height - 1; y++) { at(0, y); at(width - 1, y); }
  return clear / n;
}

/**
 * Is the drawing a solid rectangle, corners and all? Then it is a picture with
 * its background still on. Clear edges alone cannot say so, because fitting a
 * full picture inside the circle leaves empty space around it. Rounded corners
 * mean a badge somebody drew, which is fine.
 */
export function fillsItsBox(img: Pixels): boolean {
  const box = artBox(img);
  if (!box) return false;
  const solid = (x: number, y: number) => img.data[(y * img.width + x) * 4 + 3] >= SOLID;
  // A step in from each corner, past the soft edge that resizing leaves.
  const dx = Math.round(box.w * 0.02);
  const dy = Math.round(box.h * 0.02);
  const xs = [box.x + dx, box.x + box.w - 1 - dx];
  const ys = [box.y + dy, box.y + box.h - 1 - dy];
  if (!xs.every((x) => ys.every((y) => solid(x, y)))) return false;
  let n = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) if (solid(x, y)) n++;
  }
  return n / (box.w * box.h) > 0.95;
}

type Rgb = [number, number, number];
const dist = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Distance to the nearest point between two colors, so a checkerboard's blended seams count as background. */
function distToSpan(p: Rgb, a: Rgb, b: Rgb): number {
  const d: Rgb = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
  if (!len) return dist(p, a);
  const t = Math.min(1, Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1] + (p[2] - a[2]) * d[2]) / len));
  return dist(p, [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t]);
}
const isGray = (c: Rgb) => Math.max(...c) - Math.min(...c) < 16;

/** Real logos measure 0 to 0.02 here, photos and glows 0.3 and up (`tests/logo-check.test.ts`). */
const MAX_SOFT_BORDER = 0.12;

/**
 * Did the clearing stop where the background slowly changes color, not where
 * a drawing starts? A photo's backdrop or a glow does that, and the cut would
 * leave ragged pieces of it behind.
 */
function fadesOut(src: ArrayLike<number>, cleared: Uint8Array, width: number, height: number): boolean {
  const step = Math.max(2, Math.round(Math.max(width, height) / 350));
  const jump = (i: number, j: number) =>
    dist([src[i * 4], src[i * 4 + 1], src[i * 4 + 2]], [src[j * 4], src[j * 4 + 1], src[j * 4 + 2]]);
  let border = 0, soft = 0;
  for (let y = step; y < height - step; y++) {
    for (let x = step; x < width - step; x++) {
      const i = y * width + x;
      if (cleared[i]) continue;
      const out = [1, -1, width, -width].find((d) => cleared[i + d]);
      if (!out) continue;
      border++;
      // Every pixel across the edge, so an outline thinner than the step still counts as a drawing.
      let sharpest = 0;
      for (let s = step - 1; s >= -step; s--) sharpest = Math.max(sharpest, jump(i + out * step, i + out * s));
      if (sharpest < 24) soft++;
    }
  }
  return soft > border * MAX_SOFT_BORDER;
}

/**
 * Clears a background the AI tool painted in: one flat color, or the gray
 * checkerboard tools draw when asked for "transparent". Fills inward from the
 * edges, so the same color inside the logo stays. Null when the edges are not
 * one plain background, the background fades, or clearing would take the logo with it.
 */
export function clearBackground(img: Pixels): Pixels | null {
  const { width, height } = img;
  const src = img.data;
  const rgb = (i: number): Rgb => [src[i * 4], src[i * 4 + 1], src[i * 4 + 2]];
  const edge: number[] = [];
  for (let x = 0; x < width; x++) edge.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) edge.push(y * width, y * width + width - 1);

  // Group the edge's colors; the biggest group (or two grays) is the background.
  const groups: { c: Rgb; n: number }[] = [];
  for (const i of edge) {
    const c = rgb(i);
    const g = groups.find((x) => dist(x.c, c) < 26);
    if (g) g.n++;
    else groups.push({ c, n: 1 });
  }
  groups.sort((a, b) => b.n - a.n);
  const [a, b] = groups;
  let far: Rgb;
  if (a.n >= edge.length * 0.8) far = a.c;
  else if (b && isGray(a.c) && isGray(b.c) && a.n + b.n >= edge.length * 0.8) far = b.c;
  else return null;
  const off = (i: number) => distToSpan(rgb(i), a.c, far);

  const TOL = 30;
  const cleared = new Uint8Array(width * height);
  const queue: number[] = [];
  const push = (i: number) => {
    if (!cleared[i] && (src[i * 4 + 3] < SOLID || off(i) < TOL)) {
      cleared[i] = 1;
      queue.push(i);
    }
  };
  edge.forEach(push);
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    const x = i % width;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (i >= width) push(i - width);
    if (i < width * (height - 1)) push(i + width);
  }
  const share = queue.length / (width * height);
  if (share < 0.03 || share > 0.97) return null;
  if (fadesOut(src, cleared, width, height)) return null;

  const out = new Uint8ClampedArray(src);
  for (const i of queue) out[i * 4 + 3] = 0;
  // The blended ring left around the art would show as a pale halo on a dark
  // card, so its background share becomes transparency.
  const HALO = 110;
  for (let i = 0; i < cleared.length; i++) {
    if (cleared[i]) continue;
    const x = i % width;
    const touching =
      (x > 0 && cleared[i - 1]) || (x < width - 1 && cleared[i + 1]) ||
      (i >= width && cleared[i - width]) || (i < width * (height - 1) && cleared[i + width]);
    if (touching) out[i * 4 + 3] = Math.min(out[i * 4 + 3], Math.round(Math.min(1, off(i) / HALO) * 255));
  }
  return { data: out, width, height };
}

/**
 * The square to cut from the source so the logo fills its icon. A cut-out is
 * centered on its drawing and pulled in until it clears the circle crop; a
 * full logo is its center square. The square may reach past the source: that
 * part is empty.
 */
export function fitSquare(img: Pixels, ground: LogoGround): { x: number; y: number; side: number } | null {
  const { width, height, data } = img;
  if (ground === 'full') {
    const side = Math.min(width, height);
    return { x: (width - side) / 2, y: (height - side) / 2, side };
  }
  const box = artBox(img);
  if (!box) return null;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  // How far out the drawing reaches, ignoring the last sliver of corner tips.
  const bins = new Uint32Array(Math.ceil(Math.hypot(box.w, box.h) / 2) + 2);
  let n = 0;
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      if (data[(y * width + x) * 4 + 3] < SOLID) continue;
      bins[Math.floor(Math.hypot(x + 0.5 - cx, y + 0.5 - cy))]++;
      n++;
    }
  }
  let reach = bins.length - 1;
  for (let beyond = 0; reach > 0 && beyond + bins[reach] <= n * (CIRCLE_SPILL / 2); reach--) beyond += bins[reach];
  const half = Math.max(Math.max(box.w, box.h) / 2 / 0.93, (reach + 1) / 0.96);
  return { x: cx - half, y: cy - half, side: half * 2 };
}

/** Share of the logo that falls outside the circle some screens crop to. */
export function circleSpill({ data, width, height }: Pixels): number {
  const r = Math.min(width, height) / 2;
  let out = 0, n = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < SOLID) continue;
      n++;
      if (Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2) > r) out++;
    }
  }
  return n ? out / n : 0;
}

/** Every solid pixel within `r` of the logo's outside edge. */
function edgeMask({ data, width, height }: Pixels, r: number): Uint8Array {
  const solid = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] >= SOLID;
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!solid(x, y) || (solid(x - 1, y) && solid(x + 1, y) && solid(x, y - 1) && solid(x, y + 1))) continue;
      for (let j = Math.max(0, y - r); j <= Math.min(height - 1, y + r); j++) {
        for (let i = Math.max(0, x - r); i <= Math.min(width - 1, x + r); i++) {
          if (solid(i, j)) mask[j * width + i] = 1;
        }
      }
    }
  }
  return mask;
}

/** How much of the logo, and of its edge, stands out from a background color. */
export function visibility(img: Pixels, background: string): { body: number; edge: number; ok: boolean } {
  const { data, width, height } = img;
  const v = parseInt(background.slice(1), 16);
  const bg = luminance(v >> 16, (v >> 8) & 255, v & 255);
  const mask = edgeMask(img, Math.max(1, Math.round(width * 0.015)));
  let n = 0, ok = 0, en = 0, eok = 0;
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3] < SOLID) continue;
    const clear = ratio(luminance(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]), bg) >= MIN_RATIO;
    n++;
    if (clear) ok++;
    if (mask[i]) {
      en++;
      if (clear) eok++;
    }
  }
  const body = n ? ok / n : 0;
  const edge = en ? eok / en : 0;
  return { body, edge, ok: body >= BODY_SHARE || edge >= EDGE_SHARE };
}

/** The same logo with an even outline drawn around it, behind the art. */
export function withOutline(img: Pixels, color: string): Pixels {
  const { data, width, height } = img;
  const r = Math.round(width * 0.025);
  const v = parseInt(color.slice(1), 16);
  const ink: Rgb = [v >> 16, (v >> 8) & 255, v & 255];
  const alpha = new Uint8Array(width * height);
  const solid = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] >= SOLID;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!solid(x, y) || (solid(x - 1, y) && solid(x + 1, y) && solid(x, y - 1) && solid(x, y + 1))) continue;
      for (let j = Math.max(0, y - r); j <= Math.min(height - 1, y + r); j++) {
        for (let i = Math.max(0, x - r); i <= Math.min(width - 1, x + r); i++) {
          const a = Math.min(1, Math.max(0, r + 0.5 - Math.hypot(i - x, j - y))) * 255;
          if (a > alpha[j * width + i]) alpha[j * width + i] = a;
        }
      }
    }
  }
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < alpha.length; i++) {
    const top = data[i * 4 + 3] / 255;
    const under = (alpha[i] / 255) * (1 - top);
    const a = top + under;
    for (let c = 0; c < 3; c++) out[i * 4 + c] = a ? (data[i * 4 + c] * top + ink[c] * under) / a : 0;
    out[i * 4 + 3] = a * 255;
  }
  return { data: out, width, height };
}

/**
 * The square of a photo to show inside a shape: around the whole subject where
 * it fits, else from just above its top, so a tall photo keeps the head.
 */
export function frameSubject(width: number, height: number, subject: { x: number; y: number; w: number; h: number } | null) {
  const most = Math.min(width, height);
  if (!subject) return { x: (width - most) / 2, y: (height - most) / 2, side: most };
  const side = Math.min(most, Math.max(MIN_ART_SIDE * 1.25, Math.max(subject.w, subject.h) * 1.15));
  const within = (v: number, max: number) => Math.min(Math.max(0, v), max - side);
  const y = subject.h <= side ? subject.y + subject.h / 2 - side / 2 : subject.y - side * 0.08;
  return { x: within(subject.x + subject.w / 2 - side / 2, width), y: within(y, height), side };
}

/**
 * How much of the logo's light-and-dark structure is gone at a phone row's
 * size: 0 keeps everything, 1 is mud. Each small cell is averaged and compared
 * with the pixels it replaced, against how much the whole logo varies.
 */
export function detailLoss({ data, width, height }: Pixels): number {
  const cell = Math.max(1, Math.floor(width / SMALL_SIDE));
  let within = 0, total = 0, n = 0;
  let sum = 0, sq = 0;
  for (let cy = 0; cy + cell <= height; cy += cell) {
    for (let cx = 0; cx + cell <= width; cx += cell) {
      let s = 0, q = 0, k = 0;
      for (let y = cy; y < cy + cell; y++) {
        for (let x = cx; x < cx + cell; x++) {
          const i = (y * width + x) * 4;
          if (data[i + 3] < SOLID) continue;
          const l = Math.sqrt(luminance(data[i], data[i + 1], data[i + 2]));
          s += l; q += l * l; k++;
        }
      }
      if (!k) continue;
      within += q - (s * s) / k;
      sum += s; sq += q; n += k;
    }
  }
  total = n ? sq - (sum * sum) / n : 0;
  return total / Math.max(1, n) < 1e-3 ? 0 : within / total;
}

/** Contrast between the logo's darkest and lightest parts (5th and 95th percentile). */
export function innerContrast({ data }: Pixels): number {
  const bins = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < SOLID) continue;
    bins[Math.round(luminance(data[i], data[i + 1], data[i + 2]) * 255)]++;
    n++;
  }
  const at = (p: number) => {
    let seen = 0;
    for (let i = 0; i < 256; i++) if ((seen += bins[i]) >= n * p) return i / 255;
    return 1;
  };
  return n ? ratio(at(0.95), at(0.05)) : 1;
}

export interface LogoCheck {
  id: 'size' | 'background' | 'fit' | 'light' | 'dark' | 'small';
  label: string;
  /** `fixed`: it needed work and we did it. `warn`: allowed, worth another try. `fail`: cannot be sent. */
  status: 'pass' | 'fixed' | 'warn' | 'fail';
  detail: string;
  /** What to paste back into the AI tool. */
  ask?: string;
}

/** The finished files, as the site would store them. */
export interface LogoFiles {
  master: Pixels;
  icon: Pixels;
  /** The cut for dark cards; absent when the icon already reads there. */
  iconDark?: Pixels | null;
}

export interface LogoFixes {
  backgroundCleared?: boolean;
  /** A photo we cut the subject out of, or put in a shape. */
  photo?: PhotoShape;
  lightOutline?: boolean;
  /** Width and height of the file the owner picked, when it was not square. */
  cropped?: boolean;
}

/**
 * The checks, on the finished files. `fixes` only changes the wording (what we
 * did for the owner); it never turns a failure into a pass.
 */
export function checkLogo(files: LogoFiles, ground: LogoGround, fixes: LogoFixes = {}): LogoCheck[] {
  const { master, icon, iconDark } = files;
  const box = artBox(master);
  const art = box ? Math.max(box.w, box.h) : 0;
  const checks: LogoCheck[] = [];

  const square = icon.width === ICON_SIDE && icon.height === ICON_SIDE && master.width === master.height;
  checks.push(
    square && art >= MIN_ART_SIDE
      ? { id: 'size', label: 'Big enough', status: 'pass', detail: 'Sharp everywhere, from a phone row to the big screen.' }
      : {
          id: 'size', label: 'Big enough', status: 'fail',
          detail: `The drawing is only ${art} pixels across. It needs at least ${MIN_ART_SIDE}.`,
          ask: 'Make the same logo again at 1024 × 1024 pixels, with the artwork filling most of the square.',
        },
  );

  const clear = clearEdgeShare(icon);
  if (ground === 'cutout') {
    checks.push(
      clear < 0.9 || fillsItsBox(icon)
        ? {
            id: 'background', label: 'No background', status: 'fail',
            detail: 'There is a background here that we couldn’t remove cleanly. Try a circle, shield or square instead, or ask your AI tool to turn it into a logo.',
            ask: 'Make this a clean sports logo with the background removed completely. I need a PNG with a truly transparent background: no color, no scene, no shadow and no checkerboard pattern behind the logo.',
          }
        : fixes.photo
          ? {
              id: 'background', label: 'No background', status: 'fixed',
              detail: fixes.photo === 'cutout'
                ? 'We cut it out of your picture. Check the edges in the previews.'
                : `We put your picture in a ${fixes.photo}.`,
            }
        : fixes.backgroundCleared
          ? { id: 'background', label: 'No background', status: 'fixed', detail: 'We removed the background. Look for leftover spots in the previews.' }
          : { id: 'background', label: 'No background', status: 'pass', detail: 'It sits cleanly on any color.' },
    );
    const spill = circleSpill(icon);
    checks.push(
      spill <= CIRCLE_SPILL
        ? { id: 'fit', label: 'Fits every shape', status: 'pass', detail: 'Centered, and nothing is cut off where logos are shown in a circle.' }
        : {
            id: 'fit', label: 'Fits every shape', status: 'fail',
            detail: 'Parts of the logo are cut off where logos are shown in a circle.',
            ask: 'Redraw the logo more compactly, so everything fits inside a circle centered on the square.',
          },
    );
  } else {
    checks.push(
      clear > 0.02
        ? {
            id: 'background', label: 'Fills the square', status: 'fail',
            detail: 'Your league uses full square logos, and this one has see-through edges.',
            ask: 'Fill the whole square with a solid background color, edge to edge, with no transparent areas, no border and no rounded corners.',
          }
        : fixes.cropped
          ? { id: 'background', label: 'Fills the square', status: 'fixed', detail: 'It wasn’t square, so we kept the middle. Check that nothing important was cut.' }
          : { id: 'background', label: 'Fills the square', status: 'pass', detail: 'Color reaches every edge.' },
    );
  }

  const inner = innerContrast(icon);
  if (ground === 'full') {
    checks.push(
      inner >= MIN_RATIO
        ? { id: 'light', label: 'Stands out', status: 'pass', detail: 'The mascot stands out from its background.' }
        : {
            id: 'light', label: 'Stands out', status: 'fail',
            detail: 'The mascot and its background are too close in brightness to tell apart when small.',
            ask: 'Make the background much darker or much lighter than the mascot, so the mascot stands out clearly.',
          },
    );
  } else {
    checks.push(
      visibility(icon, LIGHT_CARD).ok
        ? fixes.lightOutline
          ? { id: 'light', label: 'Shows on white', status: 'fixed', detail: 'It faded into white pages, so we added a dark outline.' }
          : { id: 'light', label: 'Shows on white', status: 'pass', detail: 'Easy to see in light mode.' }
        : {
            id: 'light', label: 'Shows on white', status: 'fail',
            detail: 'It fades into white pages.',
            ask: 'Add a thick dark outline around the whole logo so it stands out on a white background.',
          },
    );
    checks.push(
      visibility(iconDark ?? icon, DARK_CARD).ok
        ? iconDark
          ? { id: 'dark', label: 'Shows in dark mode', status: 'fixed', detail: 'It faded into dark pages, so we made a second version with a white outline just for dark mode.' }
          : { id: 'dark', label: 'Shows in dark mode', status: 'pass', detail: 'Easy to see in dark mode.' }
        : {
            id: 'dark', label: 'Shows in dark mode', status: 'fail',
            detail: 'It fades into dark pages.',
            ask: 'Add a thick white outline around the whole logo so it stands out on a black background.',
          },
    );
  }

  checks.push(
    detailLoss(icon) <= MAX_DETAIL_LOSS
      ? { id: 'small', label: 'Reads when tiny', status: 'pass', detail: 'The shapes hold up in a phone’s standings row.' }
      : {
          id: 'small', label: 'Reads when tiny', status: 'warn',
          detail: 'There is a lot of fine detail that turns to mud in a phone’s standings row. You can send it, but a simpler version will look better.',
          ask: 'Simplify the logo: fewer, bigger shapes, thicker outlines, and no fine lines, texture or shading. It must read clearly at 28 pixels wide.',
        },
  );
  return checks;
}

export const canSend = (checks: readonly LogoCheck[]) => checks.length > 0 && !checks.some((c) => c.status === 'fail');

/** White against the light card is invisible by definition; exported for the outline colors' own test. */
export const OUTLINE_ON_LIGHT = '#1F1F1F';
export const OUTLINE_ON_DARK = '#FFFFFF';
export const outlinesReadable = () =>
  contrastRatio(OUTLINE_ON_LIGHT, LIGHT_CARD) >= MIN_RATIO && contrastRatio(OUTLINE_ON_DARK, DARK_CARD) >= MIN_RATIO;
