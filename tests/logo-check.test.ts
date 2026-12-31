/**
 * The size and visibility rules a team logo has to meet (src/utils/logo-check.ts).
 * Drawn shapes pin each rule; real, approved logos pin the thresholds, so a
 * stricter number cannot start refusing art the leagues already like.
 */
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  canSend, checkLogo, circleSpill, clearBackground, clearEdgeShare, DARK_CARD, detailLoss, fillsItsBox, fitSquare, frameSubject,
  ICON_SIDE, innerContrast, LIGHT_CARD, MAX_DETAIL_LOSS, OUTLINE_ON_DARK, OUTLINE_ON_LIGHT, outlinesReadable,
  visibility, withOutline, type LogoCheck, type LogoGround, type Pixels,
} from '../src/utils/logo-check';
import { cleanMask } from '../src/utils/photo-cutout';

type Rgba = [number, number, number, number];
const CLEAR: Rgba = [0, 0, 0, 0];
const RED: Rgba = [200, 16, 46, 255];
const NAVY: Rgba = [12, 20, 48, 255];
const WHITE: Rgba = [255, 255, 255, 255];

function draw(side: number, at: (x: number, y: number) => Rgba): Pixels {
  const data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) data.set(at(x, y), (y * side + x) * 4);
  return { data, width: side, height: side };
}
const disc = (side: number, share: number, ink: Rgba, ground: Rgba) =>
  draw(side, (x, y) => (Math.hypot(x + 0.5 - side / 2, y + 0.5 - side / 2) < (side * share) / 2 ? ink : ground));
const alphaAt = (p: Pixels, x: number, y: number) => p.data[(y * p.width + x) * 4 + 3];
const status = (checks: LogoCheck[], id: LogoCheck['id']) => checks.find((c) => c.id === id)?.status;
const check = (icon: Pixels, ground: LogoGround = 'cutout', iconDark?: Pixels) => checkLogo({ icon, master: icon, iconDark }, ground);

describe('clearing a painted-in background', () => {
  it('removes one flat color and keeps the same color inside the logo', () => {
    const art = draw(200, (x, y) => {
      const r = Math.hypot(x - 100, y - 100);
      return r < 20 ? WHITE : r < 70 ? RED : WHITE;
    });
    const out = clearBackground(art)!;
    expect(alphaAt(out, 2, 2)).toBe(0);
    expect(alphaAt(out, 100, 100)).toBe(255);
    expect(alphaAt(out, 60, 100)).toBe(255);
  });

  it('removes the gray checkerboard AI tools paint for "transparent"', () => {
    const board = (x: number, y: number): Rgba => (((x >> 4) + (y >> 4)) % 2 ? [204, 204, 204, 255] : WHITE);
    const out = clearBackground(draw(256, (x, y) => (Math.hypot(x - 128, y - 128) < 90 ? RED : board(x, y))))!;
    expect(clearEdgeShare(out)).toBe(1);
    expect(alphaAt(out, 128, 128)).toBe(255);
  });

  it('gives up on a scene instead of tearing holes in it', () => {
    expect(clearBackground(draw(128, (x, y) => [x * 2, y * 2, (x * y) % 255, 255]))).toBeNull();
  });

  // A photo's backdrop passed for a plain background and was cut to ragged pieces.
  it('leaves a photo with a softly fading backdrop alone', () => {
    const backdrop = (x: number, y: number): Rgba => {
      const k = Math.max(0, 1 - Math.hypot(x - 200, y - 150) / 330);
      return [14 + 34 * k, 26 + 70 * k, 28 + 68 * k, 255];
    };
    expect(clearBackground(draw(400, (x, y) => (Math.hypot(x - 200, y - 230) < 90 ? [205, 160, 135, 255] : backdrop(x, y))))).toBeNull();
  });

  it('clears around a white logo with a thin outline', () => {
    const art = draw(1024, (x, y) => {
      const r = Math.hypot(x - 512, y - 512);
      return r > 350 && r < 352 ? NAVY : r < 80 ? RED : WHITE;
    });
    const out = clearBackground(art)!;
    expect([alphaAt(out, 5, 5), alphaAt(out, 512, 700)]).toEqual([0, 255]);
  });

  it('still clears a real logo saved as a JPEG on white', async () => {
    const file = path.join(process.cwd(), 'public/assets/logo-maker/walruses.webp');
    const { data, info } = await sharp(await sharp(file).flatten({ background: '#fff' }).jpeg({ quality: 80 }).toBuffer())
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const out = clearBackground({ data: new Uint8ClampedArray(data), width: info.width, height: info.height });
    expect(out && clearEdgeShare(out)).toBe(1);
  });
});

describe('photos', () => {
  it('frames the whole subject when it fits, and keeps the head of a tall one', () => {
    expect(frameSubject(1600, 1200, { x: 900, y: 300, w: 400, h: 600 })).toEqual({ x: 755, y: 255, side: 690 });
    const tall = frameSubject(1000, 1500, { x: 200, y: 200, w: 600, h: 1300 });
    expect(tall).toEqual({ x: 0, y: 120, side: 1000 });
    expect(frameSubject(1000, 1400, null)).toEqual({ x: 0, y: 200, side: 1000 });
  });

  const mask = (at: (x: number, y: number) => number) => Float32Array.from({ length: 100 * 100 }, (_, i) => at(i % 100, Math.floor(i / 100)));
  it('keeps the subject solid and drops specks away from it', () => {
    const out = cleanMask(mask((x, y) => (Math.hypot(x - 50, y - 50) < 25 ? 0.95 : x > 95 && y > 95 ? 0.9 : 0.02)), 100)!;
    expect([out[50 * 100 + 50], out[98 * 100 + 98], out[0]]).toEqual([255, 0, 0]);
  });
  it('finds nothing rather than guess', () => {
    expect(cleanMask(mask(() => 0.1), 100)).toBeNull();
    expect(cleanMask(mask((x) => x / 100), 100)).toBeNull();
  });
});

describe('fitting', () => {
  it('centers off-center art and pulls it inside the circle crop', () => {
    const side = 400;
    const art = draw(side, (x, y) => (x > 200 && x < 380 && y > 20 && y < 200 ? RED : CLEAR));
    const sq = fitSquare(art, 'cutout')!;
    expect(sq.x + sq.side / 2).toBeCloseTo(290.5, 0);
    expect(sq.y + sq.side / 2).toBeCloseTo(110.5, 0);
    const fitted = draw(256, (x, y) => {
      const sx = Math.floor(sq.x + ((x + 0.5) / 256) * sq.side);
      const sy = Math.floor(sq.y + ((y + 0.5) / 256) * sq.side);
      return sx > 200 && sx < 380 && sy > 20 && sy < 200 ? RED : CLEAR;
    });
    expect(circleSpill(fitted)).toBeLessThanOrEqual(0.03);
  });

  it('a full logo keeps its middle square', () => {
    expect(fitSquare({ data: new Uint8ClampedArray(300 * 200 * 4), width: 300, height: 200 }, 'full')).toEqual({ x: 50, y: 0, side: 200 });
  });
});

describe('the checks', () => {
  const good = disc(ICON_SIDE, 0.9, RED, CLEAR);

  it('passes a clean cut-out that reads on both cards', () => {
    // Red clears white on its own; the dark card gets the outlined cut.
    const checks = check(good, 'cutout', withOutline(disc(ICON_SIDE, 0.85, RED, CLEAR), OUTLINE_ON_DARK));
    expect(checks.map((c) => c.id)).toEqual(['size', 'background', 'fit', 'light', 'dark', 'small']);
    expect(canSend(checks)).toBe(true);
  });

  it('refuses small art, a file that is not our icon size, and an empty file', () => {
    expect(status(check(disc(ICON_SIDE, 0.5, RED, CLEAR)), 'size')).toBe('fail');
    expect(status(check(disc(300, 0.9, RED, CLEAR)), 'size')).toBe('fail');
    expect(canSend(check(disc(ICON_SIDE, 0, RED, CLEAR)))).toBe(false);
  });

  it('refuses a background, even one shrunk to sit inside clear edges', () => {
    expect(status(check(disc(ICON_SIDE, 0.7, RED, NAVY)), 'background')).toBe('fail');
    const picture = draw(ICON_SIDE, (x, y) => (Math.min(x, y) > 75 && Math.max(x, y) < 437 ? [x & 255, y & 255, 90, 255] : CLEAR));
    expect(clearEdgeShare(picture)).toBe(1);
    expect(fillsItsBox(picture)).toBe(true);
    // A solid badge with rounded corners covers as much of its box, and is a finished logo.
    const badge = draw(300, (x, y) => {
      const dx = Math.max(30 - x, x - 269, 0), dy = Math.max(30 - y, y - 269, 0);
      return Math.hypot(dx, dy) <= 30 ? WHITE : CLEAR;
    });
    expect(fillsItsBox(badge)).toBe(false);
    expect(status(check(picture), 'background')).toBe('fail');
  });

  it('refuses a logo that vanishes on either card, and an outline rescues it', () => {
    const pale = disc(ICON_SIDE, 0.85, [250, 250, 240, 255], CLEAR);
    expect(status(check(pale), 'light')).toBe('fail');
    expect(status(check(withOutline(pale, OUTLINE_ON_LIGHT)), 'light')).toBe('pass');
    const navy = disc(ICON_SIDE, 0.85, NAVY, CLEAR);
    expect(status(check(navy), 'dark')).toBe('fail');
    expect(status(check(navy, 'cutout', withOutline(navy, OUTLINE_ON_DARK)), 'dark')).toBe('fixed');
    expect(outlinesReadable()).toBe(true);
  });

  it('refuses corners the circle crop would cut', () => {
    const square = draw(ICON_SIDE, (x, y) => (Math.min(x, y) > 4 && Math.max(x, y) < 507 && (x + y) % 9 ? RED : CLEAR));
    expect(status(check(square), 'fit')).toBe('fail');
  });

  it('a full-square league wants color to every edge and a mascot that stands out', () => {
    expect(canSend(check(disc(ICON_SIDE, 0.8, WHITE, NAVY), 'full'))).toBe(true);
    expect(status(check(disc(ICON_SIDE, 0.8, WHITE, CLEAR), 'full'), 'background')).toBe('fail');
    expect(status(check(disc(ICON_SIDE, 0.8, [22, 30, 58, 255], NAVY), 'full'), 'light')).toBe('fail');
  });

  it('only warns about fine detail', () => {
    const noise = draw(ICON_SIDE, (x, y) => ((x + y) % 2 ? WHITE : NAVY));
    expect(status(check(noise, 'full'), 'small')).toBe('warn');
    expect(canSend(check(noise, 'full'))).toBe(true);
  });

  it('every failure says what to ask the AI tool for', () => {
    for (const ground of ['cutout', 'full'] as const) {
      for (const c of [...check(disc(ICON_SIDE, 0.4, NAVY, CLEAR), ground), ...check(disc(ICON_SIDE, 0.4, NAVY, NAVY), ground)]) {
        if (c.status === 'fail') expect(c.ask, c.id).toBeTruthy();
      }
    }
  });
});

describe('thresholds hold for logos the leagues already use', () => {
  const load = async (file: string): Promise<Pixels> => {
    const { data, info } = await sharp(file).resize(ICON_SIDE, ICON_SIDE, { fit: 'contain', background: CLEAR_BG })
      .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  };
  const CLEAR_BG = { r: 0, g: 0, b: 0, alpha: 0 };

  it('real AI-made logos are not called too detailed', async () => {
    for (const f of ['maryville', 'walruses']) {
      expect(detailLoss(await load(`public/assets/logo-maker/${f}.webp`)), f).toBeLessThanOrEqual(MAX_DETAIL_LOSS);
    }
  });

  it("Archie's full-square logos pass", async () => {
    // Kept copies: the branding sync replaces the live icons whenever an owner
    // changes a logo, and a new cutout logo is not a broken threshold.
    for (const id of ['0001', '0005', '0022', '0050', '0098']) {
      const icon = await load(`tests/fixtures/full-square-logos/${id}.webp`);
      expect(innerContrast(icon), id).toBeGreaterThan(3);
      expect(clearEdgeShare(icon), id).toBeLessThan(0.02);
      expect(detailLoss(icon), id).toBeLessThanOrEqual(MAX_DETAIL_LOSS);
    }
  });

  it('the cards are the ones the site paints', () => {
    expect([LIGHT_CARD, DARK_CARD]).toEqual(['#FFFFFF', '#262626']);
    expect(visibility(disc(64, 0.8, WHITE, CLEAR), DARK_CARD).ok).toBe(true);
  });
});
