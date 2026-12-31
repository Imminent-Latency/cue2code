import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { deflateSync } from "node:zlib";
import * as esbuild from "esbuild";
import {
  buildExtensionManifest,
  EXTENSION_ID,
  EXTENSION_NAME,
  EXTENSION_PUBLIC_KEY,
  SETTINGS_PAGE,
} from "../src/manifest-data.mjs";

export function deriveExtensionId(base64PublicKey = EXTENSION_PUBLIC_KEY) {
  return createHash("sha256")
    .update(Buffer.from(base64PublicKey, "base64"))
    .digest("hex")
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (digit) =>
      String.fromCharCode(97 + parseInt(digit, 16)),
    );
}

const PKG_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const REPO_ROOT = path.resolve(PKG_ROOT, "..", "..");
const DIST_DIR = path.join(PKG_ROOT, "dist");
const PAGE_TOOLS_ENTRY = path.join(REPO_ROOT, "packages/page-tools/src/index.ts");

// CRC32 table for pure-Node PNG icon generation (no external image binaries needed)
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function renderIconPng(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const radius = size * 0.22;
  const ringR = size * 0.28;
  const ringThick = Math.max(1.25, size * 0.085);
  const tickInner = size * 0.19;
  const tickOuter = size * 0.39;
  const tickHalf = Math.max(0.75, size * 0.042);
  const dotR = Math.max(1.3, size * 0.095);

  const setPixel = (x, y, r, g, b, a) => {
    const idx = y * stride + 1 + x * 4;
    raw[idx] = r;
    raw[idx + 1] = g;
    raw[idx + 2] = b;
    raw[idx + 3] = a;
  };

  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < size; x++) {
      // Rounded square mask
      const dxCorner = Math.max(0, Math.abs(x - cx) - (cx - radius));
      const dyCorner = Math.max(0, Math.abs(y - cy) - (cy - radius));
      const cornerDist = Math.hypot(dxCorner, dyCorner);
      if (cornerDist > radius + 0.5) {
        setPixel(x, y, 0, 0, 0, 0);
        continue;
      }

      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);
      const onBorder =
        Math.abs(x - cx) > cx - Math.max(1, size * 0.05) ||
        Math.abs(y - cy) > cy - Math.max(1, size * 0.05) ||
        cornerDist > radius - Math.max(1, size * 0.05);

      const onRing = Math.abs(dist - ringR) <= ringThick / 2;
      const onVertTick =
        Math.abs(dx) <= tickHalf &&
        Math.abs(dy) >= tickInner &&
        Math.abs(dy) <= tickOuter;
      const onHorizTick =
        Math.abs(dy) <= tickHalf &&
        Math.abs(dx) >= tickInner &&
        Math.abs(dx) <= tickOuter;
      const onDot = dist <= dotR;

      if (onDot || onRing || onVertTick || onHorizTick) {
        // Accent mint (#72e3b4)
        setPixel(x, y, 114, 227, 180, 255);
      } else if (onBorder) {
        // Subtle border (#2d373b)
        setPixel(x, y, 45, 55, 59, 255);
      } else {
        // Deep slate surface (#131719)
        setPixel(x, y, 19, 23, 25, 255);
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

const OPTIONS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${EXTENSION_NAME} — Settings</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="./options.js"></script>
  </body>
</html>
`;

const FIELD_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Text box</title>
    <style>
      html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
      /* Chrome gives the pages of extensions a font of their own. */
      body { font: inherit; }
      input, textarea {
        display: block; box-sizing: border-box; width: 100%; height: 100%; margin: 0; padding: 0;
        border: 0; outline: 0; background: transparent; color: inherit; font: inherit; resize: none;
      }
      ::placeholder { color: var(--hint); opacity: 1; font-weight: 400; }
    </style>
  </head>
  <body>
    <script type="module" src="./field.js"></script>
  </body>
</html>
`;

export async function buildExtension({ outDir = DIST_DIR } = {}) {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(path.join(outDir, "icons"), { recursive: true });

  const common = {
    bundle: true,
    platform: "browser",
    target: "chrome120",
    jsx: "automatic",
    sourcemap: false,
    minify: false,
    logLevel: "silent",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    alias: {
      "@cue2code/page-tools": PAGE_TOOLS_ENTRY,
    },
  };

  await Promise.all([
    esbuild.build({
      ...common,
      entryPoints: [path.join(PKG_ROOT, "src/background.ts")],
      format: "esm",
      outfile: path.join(outDir, "background.js"),
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(PKG_ROOT, "src/content.tsx")],
      format: "iife",
      outfile: path.join(outDir, "content.js"),
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(PKG_ROOT, "src/main-probe.ts")],
      format: "iife",
      outfile: path.join(outDir, "main-probe.js"),
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(PKG_ROOT, "src/options.tsx")],
      format: "esm",
      outfile: path.join(outDir, "options.js"),
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(PKG_ROOT, "src/field-page.ts")],
      format: "esm",
      outfile: path.join(outDir, "field.js"),
    }),
  ]);

  const manifest = buildExtensionManifest();
  await writeFile(
    path.join(outDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  await writeFile(path.join(outDir, SETTINGS_PAGE), OPTIONS_HTML);
  await writeFile(path.join(outDir, "field.html"), FIELD_HTML);

  for (const size of [16, 32, 48, 128]) {
    await writeFile(
      path.join(outDir, "icons", `icon-${size}.png`),
      renderIconPng(size),
    );
  }

  return {
    outDir,
    extensionId: EXTENSION_ID,
    name: EXTENSION_NAME,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  const result = await buildExtension();
  console.log(
    `Built ${result.name} (${result.extensionId}) -> ${path.relative(REPO_ROOT, result.outDir)}`,
  );
}
