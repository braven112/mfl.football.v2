/**
 * Turn a finished logo PNG into an SVG: the free logo tracer
 * (`/api/logo-trace`, offered on the public
 * `/team-logo`). It launched as Owner Suite Pro and went
 * free on 2026-11-09 once Brandon saw it costs a fraction of a cent a trace.
 *
 * The owner makes the picture in ChatGPT or Gemini from our prompt; this
 * traces it into vector shapes so it scales to any size. We make no images
 * ourselves (Brandon, 2026-10-27), and asking an LLM to DRAW an SVG was
 * dropped as looking terrible (2026-10-29), so tracing the AI tool's own
 * output is the vector path.
 *
 * The tracer is vtracer (`@neplex/vectorizer`, a native build that runs in the
 * server function). Settings were tuned on real logos made from our prompt:
 * fewer, cleaner color layers and smooth splines, so a mascot comes back as
 * about 100 shapes rather than thousands of specks. In-browser wasm builds of
 * vtracer were tried first and drew a dark ground and broken stacking.
 */

/**
 * Why a fantasy owner would want the SVG, in plain words: shown under the
 * tracer and on the public logo maker (Brandon, 2026-10-29). A PNG is a grid
 * of dots that blurs when blown up; an SVG is shapes that redraw sharp at any
 * size, which is what print shops, engravers and cutters work from.
 */
export const SVG_USES: Array<{ title: string; text: string }> = [
	{ title: 'Shirts and jerseys', text: 'Print shops ask for a vector file. An SVG prints crisp on a shirt, hat or jersey.' },
	{ title: 'Banners and signs', text: 'Blow it up to poster or draft-party banner size with no blurry, blocky edges.' },
	{ title: 'Trophies, mugs and stickers', text: 'Engravers and sticker makers cut along the shapes in an SVG, which a PNG doesn’t have.' },
	{ title: 'Websites', text: 'One small file looks sharp on any screen, from a tiny team icon to a full-screen header.' },
	{ title: 'Color changes', text: 'Each color is its own shape, so a designer can swap one in seconds without redrawing anything.' },
];

/** Largest upload, under Vercel's 4.5 MB request body limit. */
export const LOGO_TRACE_MAX_BYTES = 4 * 1024 * 1024;
/** Largest side we trace; AI tools hand back 1024 to 2048. */
export const LOGO_TRACE_MAX_SIDE = 2048;
/** Traces per owner (or, signed out, per address) per hour. A trace is about a second of CPU. */
export const LOGO_TRACE_PER_HOUR = 20;
/**
 * Signed-out traces per hour through one nearest proxy hop. Behind Cloudflare
 * that is an edge address many real visitors share, so it is a ceiling on
 * abuse rather than a per-person limit (`src/utils/client-ip.ts`).
 */
export const LOGO_TRACE_HOP_PER_HOUR = 300;

/**
 * Alpha at or above this is solid; below, gone. AI tools feather a logo's
 * edge into the transparent ground, and the tracer turns that half-clear
 * ring into a gray halo around the whole mark.
 */
const ALPHA_SOLID = 160;

export type LogoTraceError = 'too-large' | 'not-an-image' | 'too-many-pixels';

/** PNG, JPEG or WebP, by their first bytes. */
export function looksLikeImage(bytes: Uint8Array): boolean {
	const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
	const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
	const webp =
		bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
		bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
	return png || jpeg || webp;
}

/**
 * Width and height as the file declares them, so a huge picture can be refused
 * before it is decoded. A JPEG or WebP gets its largest frame anywhere, found
 * by its bytes rather than by walking the segments: a decoder skips stray bytes
 * and frames it can't read, and opens a frame bigger than the canvas around it.
 */
export function declaredSize(b: Uint8Array): { width: number; height: number } | null {
	const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let width = 0;
	let height = 0;
	const see = (w: number, h: number) => {
		width = Math.max(width, w);
		height = Math.max(height, h);
	};
	if (b[0] === 0x89) {
		if (b.length >= 24) see(v.getUint32(16), v.getUint32(20));
	} else if (b[0] === 0xff) {
		for (let i = 2; i + 9 < b.length; i++) {
			const m = b[i + 1];
			// 0xc4, 0xc8 and 0xcc sit in the frame range but mark tables.
			if (b[i] !== 0xff || m < 0xc0 || m > 0xcf || m === 0xc4 || m === 0xc8 || m === 0xcc) continue;
			if (v.getUint16(i + 2) === 8 + 3 * b[i + 9]) see(v.getUint16(i + 7), v.getUint16(i + 5));
		}
	} else {
		const u24 = (at: number) => v.getUint16(at, true) | (b[at + 2] << 16);
		for (let i = 12; i + 18 <= b.length; i++) {
			if (b[i] !== 0x56 || b[i + 1] !== 0x50 || b[i + 2] !== 0x38) continue; // "VP8"
			const kind = String.fromCharCode(b[i + 3]);
			if (kind === 'X') see(u24(i + 12) + 1, u24(i + 15) + 1);
			if (kind === ' ' && u24(i + 11) === 0x2a019d) see(v.getUint16(i + 14, true) & 0x3fff, v.getUint16(i + 16, true) & 0x3fff);
			if (kind === 'L' && b[i + 8] === 0x2f) {
				const bits = v.getUint32(i + 9, true);
				see((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
			}
		}
	}
	return width && height ? { width, height } : null;
}

/** Every pixel fully solid or fully clear, in place. */
export function snapAlpha(rgba: Uint8Array): void {
	for (let i = 3; i < rgba.length; i += 4) rgba[i] = rgba[i] >= ALPHA_SOLID ? 255 : 0;
}

/**
 * vtracer writes a fixed `width`/`height` and no `viewBox`, so the file
 * cannot be scaled by CSS or a design tool. Add one matching its size.
 */
export function withViewBox(svg: string): string {
	if (/<svg[^>]*\sviewBox=/.test(svg)) return svg;
	return svg.replace(/<svg([^>]*?)\swidth="(\d+(?:\.\d+)?)"\s+height="(\d+(?:\.\d+)?)"/, (_m, before, w, h) => `<svg${before} viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"`);
}

/** The traced SVG, or why the upload could not be traced. */
export async function traceLogo(bytes: Uint8Array): Promise<{ ok: true; svg: string } | { ok: false; error: LogoTraceError }> {
	if (bytes.length > LOGO_TRACE_MAX_BYTES) return { ok: false, error: 'too-large' };
	if (!looksLikeImage(bytes)) return { ok: false, error: 'not-an-image' };
	// Before decoding: a tiny file can declare a picture big enough to run the server out of memory.
	const size = declaredSize(bytes);
	if (!size) return { ok: false, error: 'not-an-image' };
	if (size.width > LOGO_TRACE_MAX_SIDE || size.height > LOGO_TRACE_MAX_SIDE) return { ok: false, error: 'too-many-pixels' };

	// Loaded on first use, so the native module only starts in the one
	// function that traces.
	const { readImage, vectorizeRaw, optimize, ColorMode, Hierarchical, PathSimplifyMode } = await import('@neplex/vectorizer');

	let image: { width: number; height: number; pixels: Buffer };
	try {
		image = await readImage(Buffer.from(bytes));
	} catch {
		return { ok: false, error: 'not-an-image' };
	}
	if (image.width > LOGO_TRACE_MAX_SIDE || image.height > LOGO_TRACE_MAX_SIDE) return { ok: false, error: 'too-many-pixels' };

	snapAlpha(image.pixels);
	const raw = await vectorizeRaw(image.pixels, { width: image.width, height: image.height }, {
		colorMode: ColorMode.Color,
		colorPrecision: 5,
		filterSpeckle: 10,
		layerDifference: 32,
		cornerThreshold: 60,
		lengthThreshold: 6,
		spliceThreshold: 45,
		maxIterations: 10,
		pathPrecision: 2,
		hierarchical: Hierarchical.Stacked,
		mode: PathSimplifyMode.Spline,
	});
	return { ok: true, svg: withViewBox(await optimize(raw, {})) };
}
