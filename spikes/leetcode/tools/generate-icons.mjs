#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ICONS_DIR = path.join(ROOT, "extension/icons");
const WEB_ICONS_DIR = fileURLToPath(new URL("../../../public/brand/", import.meta.url));
const SVG_PATH = path.join(ROOT, "tools/extension-icon.svg");
const EXTENSION_SIZES = [16, 32, 48, 128];
const WEB_SIZES = [32, 48, 180, 192, 512];

// Normalized coordinate space: 0..100
const BADGE_INSET = 5.0;
const BADGE_HALF = 50.0 - BADGE_INSET; // 45.0
const BADGE_RADIUS = 22.0;
const BORDER_WIDTH = 2.0;

// Prompt glyph geometry (in 0..100 space)
const CHEVRON_TOP = { x: 25.0, y: 31.0 };
const CHEVRON_TIP = { x: 48.0, y: 49.0 };
const CHEVRON_BOT = { x: 25.0, y: 67.0 };
const CHEVRON_STROKE_R = 4.6;

const CURSOR_LEFT = { x: 52.0, y: 67.0 };
const CURSOR_RIGHT = { x: 75.0, y: 67.0 };
const CURSOR_STROKE_R = 4.6;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function sdRoundedRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return out + inside - r;
}

function distSegment(px, py, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const wx = px - a.x;
  const wy = py - a.y;
  const denom = vx * vx + vy * vy;
  const t = denom > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy) / denom)) : 0;
  const dx = wx - t * vx;
  const dy = wy - t * vy;
  return Math.hypot(dx, dy);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function sampleColor(nx, ny, size) {
  // Subtle enlargement of stroke thickness at small icon sizes so 16x16 stays crisp.
  const strokeBoost = size <= 16 ? 1.18 : size <= 32 ? 1.07 : 1.0;
  const aa = 100 / (size * 2.5);

  const badgeSd = sdRoundedRect(nx, ny, 50, 50, BADGE_HALF, BADGE_HALF, BADGE_RADIUS);
  if (badgeSd > aa) {
    return [0, 0, 0, 0];
  }

  // Badge vertical gradient #262b2f -> #1b1f22
  const gradT = clamp01((ny - BADGE_INSET) / (BADGE_HALF * 2));
  let r = lerp(0x26, 0x1b, gradT);
  let g = lerp(0x2b, 0x1f, gradT);
  let b = lerp(0x2f, 0x22, gradT);

  // Subtle inner rim border #353c42
  const borderWidth = Math.max(BORDER_WIDTH, 100 / size);
  const innerSd = badgeSd + borderWidth;
  if (innerSd > -aa) {
    const borderMask = clamp01((innerSd + aa) / (2 * aa));
    r = lerp(r, 0x35, borderMask);
    g = lerp(g, 0x3c, borderMask);
    b = lerp(b, 0x42, borderMask);
  }

  // Prompt chevron `>` (#eef1f3)
  const chevDist = Math.min(
    distSegment(nx, ny, CHEVRON_TOP, CHEVRON_TIP),
    distSegment(nx, ny, CHEVRON_TIP, CHEVRON_BOT),
  );
  const chevR = CHEVRON_STROKE_R * strokeBoost;
  if (chevDist < chevR + aa) {
    const mask = clamp01((chevR + aa - chevDist) / (2 * aa));
    r = lerp(r, 0xee, mask);
    g = lerp(g, 0xf1, mask);
    b = lerp(b, 0xf3, mask);
  }

  // Terminal cursor bar `_` (#b8eacb)
  const curDist = distSegment(nx, ny, CURSOR_LEFT, CURSOR_RIGHT);
  const curR = CURSOR_STROKE_R * strokeBoost;
  if (curDist < curR + aa) {
    const mask = clamp01((curR + aa - curDist) / (2 * aa));
    r = lerp(r, 0xb8, mask);
    g = lerp(g, 0xea, mask);
    b = lerp(b, 0xcb, mask);
  }

  const alpha = clamp01((aa - badgeSd) / (2 * aa));
  return [r, g, b, alpha];
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const sub = 8;
  const invSub = 1 / sub;
  const invSamples = 1 / (sub * sub);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;

      for (let sy = 0; sy < sub; sy++) {
        const ny = ((y + (sy + 0.5) * invSub) / size) * 100;
        for (let sx = 0; sx < sub; sx++) {
          const nx = ((x + (sx + 0.5) * invSub) / size) * 100;
          const [sr, sg, sb, sa] = sampleColor(nx, ny, size);
          accR += sr * sa;
          accG += sg * sa;
          accB += sb * sa;
          accA += sa;
        }
      }

      const avgA = accA * invSamples;
      const offset = (y * size + x) * 4;
      if (avgA <= 0) {
        rgba[offset] = 0;
        rgba[offset + 1] = 0;
        rgba[offset + 2] = 0;
        rgba[offset + 3] = 0;
      } else {
        rgba[offset] = Math.round(accR / accA);
        rgba[offset + 1] = Math.round(accG / accA);
        rgba[offset + 2] = Math.round(accB / accA);
        rgba[offset + 3] = Math.round(avgA * 255);
      }
    }
  }
  return encodePng(size, size, rgba);
}

function renderSvg() {
  const rectPos = BADGE_INSET;
  const rectSize = BADGE_HALF * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none">
  <defs>
    <linearGradient id="c2c-bg" x1="0" y1="${rectPos}" x2="0" y2="${rectPos + rectSize}" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#262b2f" />
      <stop offset="100%" stop-color="#1b1f22" />
    </linearGradient>
  </defs>
  <rect x="${rectPos}" y="${rectPos}" width="${rectSize}" height="${rectSize}" rx="${BADGE_RADIUS}" fill="url(#c2c-bg)" stroke="#353c42" stroke-width="${BORDER_WIDTH}" />
  <polyline points="${CHEVRON_TOP.x},${CHEVRON_TOP.y} ${CHEVRON_TIP.x},${CHEVRON_TIP.y} ${CHEVRON_BOT.x},${CHEVRON_BOT.y}" stroke="#eef1f3" stroke-width="${CHEVRON_STROKE_R * 2}" stroke-linecap="round" stroke-linejoin="round" />
  <line x1="${CURSOR_LEFT.x}" y1="${CURSOR_LEFT.y}" x2="${CURSOR_RIGHT.x}" y2="${CURSOR_RIGHT.y}" stroke="#b8eacb" stroke-width="${CURSOR_STROKE_R * 2}" stroke-linecap="round" />
</svg>
`;
}

await writeFile(SVG_PATH, renderSvg(), "utf8");
for (const [directory, sizes] of [
  [ICONS_DIR, EXTENSION_SIZES],
  [WEB_ICONS_DIR, WEB_SIZES],
]) {
  await mkdir(directory, { recursive: true });
  for (const size of sizes) {
    await writeFile(path.join(directory, `icon-${size}.png`), renderIcon(size));
  }
}
console.log("Generated the Cue2Code web and extension icons.");
