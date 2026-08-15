// SeekCode — app icon generator (pure Node, zero dependencies).
//
// Draws a 1024x1024 RGBA PNG: a rounded-square blue gradient with a
// terminal-prompt glyph (❯_ chevron + cursor), anti-aliased via per-pixel
// distance tests. Writes build/icon.png; `npm run icon` then feeds it to
// `tauri icon` which generates src-tauri/icons (including .icns).
//
//   node scripts/make-icon.js [size]

import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const SIZE = Number(process.argv[2] ?? 1024);

// ── tiny PNG encoder ────────────────────────────────────────────────────────

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	CRC_TABLE[n] = c;
}
function crc32(buffer) {
	let crc = 0xffffffff;
	for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
	const out = Buffer.alloc(12 + data.length);
	out.writeUInt32BE(data.length, 0);
	out.write(type, 4, "ascii");
	data.copy(out, 8);
	out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
	return out;
}
function encodePng(width, height, rgba) {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(width, 0);
	ihdr.writeUInt32BE(height, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 6; // color type RGBA
	const raw = Buffer.alloc(height * (1 + width * 4));
	for (let y = 0; y < height; y++) {
		const rowStart = y * (1 + width * 4);
		raw[rowStart] = 0; // filter: none
		rgba.copy(raw, rowStart + 1, y * width * 4, (y + 1) * width * 4);
	}
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk("IHDR", ihdr),
		chunk("IDAT", deflateSync(raw, { level: 9 })),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

// ── drawing helpers ─────────────────────────────────────────────────────────

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;

/** Distance from point (x,y) to segment (ax,ay)-(bx,by). */
function segDist(x, y, ax, ay, bx, by) {
	const dx = bx - ax;
	const dy = by - ay;
	const len2 = dx * dx + dy * dy;
	let t = len2 === 0 ? 0 : ((x - ax) * dx + (y - ay) * dy) / len2;
	t = clamp(t, 0, 1);
	const px = ax + t * dx;
	const py = ay + t * dy;
	return Math.hypot(x - px, y - py);
}

/** Signed distance to a rounded rectangle centered at (cx,cy). */
function roundedRectSdf(x, y, cx, cy, halfW, halfH, radius) {
	const qx = Math.abs(x - cx) - (halfW - radius);
	const qy = Math.abs(y - cy) - (halfH - radius);
	const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
	const inside = Math.min(Math.max(qx, qy), 0);
	return outside + inside - radius;
}

// ── the icon ────────────────────────────────────────────────────────────────

const S = SIZE;
const scale = S / 1024;

// palette (DeepSeek blue family)
const TOP = [91, 120, 254]; // #5B78FE
const BOTTOM = [34, 56, 186]; // #2238BA

const radius = 200 * scale;
const cx = S / 2;
const cy = S / 2;
const half = (S / 2) * 0.96;

// glyph geometry (design space, scaled)
const strokeHalf = 44 * scale;
const legs = [
	[430, 372, 560, 512], // top leg of the chevron
	[430, 652, 560, 512], // bottom leg
	[618, 512, 690, 512], // cursor underscore
].map(([ax, ay, bx, by]) => [ax * scale, ay * scale, bx * scale, by * scale]);

const pixels = Buffer.alloc(S * S * 4);
for (let y = 0; y < S; y++) {
	for (let x = 0; x < S; x++) {
		// rounded-rect background with a 1px anti-aliased edge
		const bgDist = roundedRectSdf(x + 0.5, y + 0.5, cx, cy, half, half, radius);
		const bgCoverage = clamp(0.5 - bgDist, 0, 1);

		let color = [0, 0, 0, 0];
		if (bgCoverage > 0) {
			const t = (x + y) / (2 * (S - 1));
			const r = lerp(TOP[0], BOTTOM[0], t);
			const g = lerp(TOP[1], BOTTOM[1], t);
			const b = lerp(TOP[2], BOTTOM[2], t);
			color = [r, g, b, 255 * bgCoverage];
		}

		// glyph: white thick segments, anti-aliased
		let minDist = Infinity;
		for (const [ax, ay, bx, by] of legs) {
			const d = segDist(x + 0.5, y + 0.5, ax, ay, bx, by);
			if (d < minDist) minDist = d;
		}
		const glyphCoverage = clamp(strokeHalf + 0.5 - minDist, 0, 1);
		if (glyphCoverage > 0) {
			const a = clamp(color[3] + 255 * glyphCoverage, 0, 255);
			color = [255, 255, 255, a];
		}

		const offset = (y * S + x) * 4;
		pixels[offset] = color[0];
		pixels[offset + 1] = color[1];
		pixels[offset + 2] = color[2];
		pixels[offset + 3] = color[3];
	}
}

const outDir = join(__dirname, "..", "build");
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, "icon.png");
writeFileSync(outPath, encodePng(S, S, pixels));
console.log(`wrote ${outPath} (${S}x${S})`);
