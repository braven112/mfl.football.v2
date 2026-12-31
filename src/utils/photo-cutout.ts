/**
 * Finds the main subject of a photo (a person, a trophy, a dog) in the owner's
 * own browser: nothing to pay per photo, and the photo stays on their device
 * until they send the finished logo. The model is `src/assets/models/`.
 */
import type { Pixels } from './logo-check';

/** The side the model was trained on. */
export const MASK_SIDE = 320;
const MEAN = [0.485, 0.456, 0.406];
const SPREAD = [0.229, 0.224, 0.225];
const GIVE_UP_MS = 60_000;

/** A picture already stretched to MASK_SIDE square, as the numbers the model reads. */
export function modelInput({ data }: Pixels): Float32Array {
  const n = MASK_SIDE * MASK_SIDE;
  const out = new Float32Array(n * 3);
  let top = 1;
  for (let i = 0; i < n * 4; i++) if (i % 4 !== 3 && data[i] > top) top = data[i];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) out[c * n + i] = (data[i * 4 + c] / top - MEAN[c]) / SPREAD[c];
  }
  return out;
}

/**
 * The model's answer as clean opacity (0 to 255), or null when it found no
 * clear subject. Half-sure areas are pushed to solid or gone, and specks away
 * from the subject are dropped.
 */
export function cleanMask(raw: ArrayLike<number>, side = MASK_SIDE): Uint8ClampedArray | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] < lo) lo = raw[i];
    if (raw[i] > hi) hi = raw[i];
  }
  // Sure of nothing: stretching this to full range would invent a subject.
  if (!(hi > 0.5)) return null;
  const out = new Uint8ClampedArray(raw.length);
  let unsure = 0, solid = 0;
  for (let i = 0; i < raw.length; i++) {
    const v = (raw[i] - lo) / (hi - lo);
    if (v > 0.25 && v < 0.75) unsure++;
    out[i] = ((v - 0.35) / 0.3) * 255;
    if (out[i] >= 128) solid++;
  }
  if (solid < raw.length * 0.02 || solid > raw.length * 0.97 || unsure > solid * 0.35) return null;

  const piece = new Int32Array(raw.length);
  const sizes = [0];
  for (let s = 0; s < raw.length; s++) {
    if (piece[s] || !out[s]) continue;
    const id = sizes.length;
    const queue = [s];
    piece[s] = id;
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      const x = i % side;
      for (const j of [x > 0 ? i - 1 : -1, x < side - 1 ? i + 1 : -1, i - side, i + side]) {
        if (j < 0 || j >= raw.length || piece[j] || !out[j]) continue;
        piece[j] = id;
        queue.push(j);
      }
    }
    sizes.push(queue.length);
  }
  const keep = sizes.reduce((a, b) => Math.max(a, b)) * 0.1;
  for (let i = 0; i < out.length; i++) if (sizes[piece[i]] < keep) out[i] = 0;
  return out;
}

let worker: Worker | null = null;
let last: Promise<unknown> = Promise.resolve();

/**
 * The subject's opacity on a MASK_SIDE square, or null when there is no clear
 * subject. Throws when the model can't run. One photo at a time: the worker is
 * shared, and an answer does not say which photo it is for.
 */
export function findSubject(small: Pixels): Promise<Uint8ClampedArray | null> {
  const mine = last.then(() => ask(small));
  last = mine.catch(() => {});
  return mine;
}

async function ask(small: Pixels): Promise<Uint8ClampedArray | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const w = (worker ??= new Worker(new URL('./photo-cutout.worker.ts', import.meta.url), { type: 'module' }));
    const raw = await new Promise<Float32Array>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), GIVE_UP_MS);
      w.onmessage = ({ data }) => (data.mask ? resolve(data.mask) : reject(new Error(data.error)));
      w.onerror = (e) => reject(new Error(e.message));
      w.postMessage({ input: modelInput(small), side: MASK_SIDE });
    });
    return cleanMask(raw);
  } catch (err) {
    worker?.terminate();
    worker = null;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
