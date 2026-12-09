import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";

const rootDir = fileURLToPath(new URL("../", import.meta.url));

async function collectFiles(targetPath) {
  const s = await stat(targetPath).catch(() => null);
  if (!s) return [];
  if (s.isFile()) return [targetPath];
  const out = [];
  const entries = await readdir(targetPath, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(targetPath, e.name);
    if (e.isDirectory()) {
      out.push(...(await collectFiles(full)));
    } else if (e.isFile()) {
      out.push(full);
    }
  }
  return out;
}

const GROUPS = [
  {
    id: "f1-pyodide",
    label: "Pyodide 314.0.8 (CPython 3.14.2 core runtime)",
    paths: [
      "node_modules/pyodide/pyodide.asm.wasm",
      "node_modules/pyodide/pyodide.asm.mjs",
      "node_modules/pyodide/python_stdlib.zip",
      "node_modules/pyodide/pyodide.mjs",
      "node_modules/pyodide/pyodide-lock.json",
    ],
    allFiles: true,
  },
  {
    id: "f1-sortedcontainers",
    label: "sortedcontainers@2.4.0 bundle",
    paths: ["build/f1/sortedcontainers-files.json"],
    allFiles: true,
  },
  {
    id: "g1-ty-wasm",
    label: "Astral ty_wasm@0.0.0",
    paths: ["node_modules/ty_wasm"],
    includeExt: [".wasm", ".js"],
  },
  {
    id: "g4-ruff-wasm",
    label: "@astral-sh/ruff-wasm-web@0.17.6",
    paths: ["node_modules/@astral-sh/ruff-wasm-web"],
    includeExt: [".wasm", ".js"],
  },
  {
    id: "h1a-leetcode-js-libs",
    label: "LeetCode JS runtime libs (lodash + @datastructures-js/*)",
    paths: ["build/h/leetcode-js-libs.mjs"],
    allFiles: true,
  },
  {
    id: "h1a-sucrase",
    label: "Sucrase bundled browser TS stripper",
    paths: ["build/h/sucrase.mjs"],
    allFiles: true,
  },
  {
    id: "h1a-esbuild-wasm",
    label: "esbuild-wasm@0.28.0 browser runtime",
    paths: ["node_modules/esbuild-wasm/esbuild.wasm", "node_modules/esbuild-wasm/esm/browser.min.js"],
    allFiles: true,
  },
  {
    id: "h1b-quickjs-ng",
    label: "quickjs-ng WASM (@jitl/quickjs-ng-wasmfile-release-sync)",
    paths: ["build/h/quickjs-ng.mjs", "build/h/emscripten-module.wasm"],
    allFiles: true,
  },
  {
    id: "h3a-monaco-ts",
    label: "Monaco built-in TypeScript 5.9.3 LanguageService",
    paths: ["build/h/monaco-ts.mjs"],
    allFiles: true,
  },
  {
    id: "h3b-tsrs-wasm",
    label: "@tsrs/wasm@7.1.0-rc.2",
    paths: [
      "node_modules/@tsrs/wasm/tsrs.wasm",
      "node_modules/@tsrs/wasm/browser.js",
      "node_modules/@tsrs/wasm/core.js",
    ],
    allFiles: true,
  },
  {
    id: "h3c-ts-wasip1-wasm",
    label: "@typescript/typescript-wasip1-wasm@7.1.0-dev.20261030.1 + TS 7 libs",
    paths: [
      "node_modules/@typescript/typescript-wasip1-wasm/lib/tsc.wasm",
      "build/h/ts7-lib-files.json",
    ],
    allFiles: true,
  },
  {
    id: "h3c-tsgo-wasm-deprecated",
    label: "tsgo-wasm@7.0.2 (deprecated GOOS=js)",
    paths: ["node_modules/tsgo-wasm/tsgo.wasm"],
    allFiles: true,
  },
];

const results = [];
for (const g of GROUPS) {
  const fileSet = new Set();
  for (const rel of g.paths) {
    for (const f of await collectFiles(path.join(rootDir, rel))) {
      const ext = path.extname(f).toLowerCase();
      if (g.allFiles || !g.includeExt || g.includeExt.includes(ext)) {
        fileSet.add(f);
      }
    }
  }
  const files = [...fileSet].sort();
  let rawBytes = 0;
  let gzipBytes = 0;
  let br6Bytes = 0;
  for (const f of files) {
    const buf = await readFile(f);
    rawBytes += buf.length;
    gzipBytes += gzipSync(buf, { level: 6 }).length;
    br6Bytes += brotliCompressSync(buf, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 },
    }).length;
  }
  results.push({
    id: g.id,
    label: g.label,
    fileCount: files.length,
    rawMB: Number((rawBytes / (1024 * 1024)).toFixed(2)),
    gzipMB: Number((gzipBytes / (1024 * 1024)).toFixed(2)),
    br6MB: Number((br6Bytes / (1024 * 1024)).toFixed(2)),
    rawKB: Number((rawBytes / 1024).toFixed(1)),
    gzipKB: Number((gzipBytes / 1024).toFixed(1)),
    br6KB: Number((br6Bytes / 1024).toFixed(1)),
    savingsVsRawPct: rawBytes ? Number(((1 - br6Bytes / rawBytes) * 100).toFixed(1)) : 0,
  });
}

await writeFile(
  path.join(rootDir, "results/brotli-sizes-fgh.json"),
  `${JSON.stringify({ measuredAt: new Date().toISOString(), groups: results }, null, 2)}\n`,
);
console.log(JSON.stringify(results, null, 2));
