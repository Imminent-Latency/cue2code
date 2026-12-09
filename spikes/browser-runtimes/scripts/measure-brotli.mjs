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
    id: "b1-yowasp-clang",
    label: "YoWASP/clang (@yowasp/clang)",
    paths: ["node_modules/@yowasp/clang/gen"],
    includeExt: [".wasm", ".tar", ".js", ".mjs"],
  },
  {
    id: "a1-algoproclub-clangd",
    label: "@algoproclub/clangd-wasm assets + worker",
    paths: ["node_modules/@algoproclub/clangd-wasm/assets", "build/a1"],
    includeExt: [".wasm", ".data", ".index", ".mjs", ".js", ".json"],
  },
  {
    id: "a2-clangd-in-browser",
    label: "guyutongxue/clangd-in-browser",
    paths: ["build/a2"],
    includeExt: [".wasm", ".js"],
  },
  {
    id: "a3-libclang-wasm",
    label: "TheComputerM/libclang-wasm",
    paths: ["build/a3/libclang.wasm", "build/a3/libclang.mjs"],
    includeExt: [".wasm", ".mjs"],
  },
  {
    id: "c1-teavm-javac",
    label: "@live-codes/java-wasm (TeaVM javac)",
    paths: ["node_modules/@live-codes/java-wasm/dist"],
    includeExt: [".wasm", ".js", ".bin", ".zip", ".teavmlib"],
    allFiles: true,
  },
  {
    id: "c2-graalvm-hello",
    label: "GraalVM 25 EA Web Image (HelloWasm)",
    paths: ["build/c2/hello-wasm.js", "build/c2/hello-wasm.js.wasm"],
    allFiles: true,
  },
  {
    id: "c2-graalvm-javac-probe",
    label: "GraalVM 25 EA Web Image (JavacProbe)",
    paths: ["build/c2/javac-probe.js", "build/c2/javac-probe.js.wasm"],
    allFiles: true,
  },
  {
    id: "c2-graalvm-javacs",
    label: "GraalVM 25 EA Web Image (javacs-wasm)",
    paths: ["build/c2/javacs-wasm.js", "build/c2/javacs-wasm.js.wasm"],
    allFiles: true,
  },
  {
    id: "d1-rust-analyzer",
    label: "rust-analyzer-wasm (ra-monaco-astro)",
    paths: [
      "vendor/ra-monaco-astro/src/lib/wasm_demo",
      "vendor/ra-monaco-astro/src/lib/fake_std.rs",
      "vendor/ra-monaco-astro/src/lib/fake_core.rs",
      "vendor/ra-monaco-astro/src/lib/fake_alloc.rs",
    ],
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
  let brotliBytes = 0;
  const largest = [];
  for (const f of files) {
    const buf = await readFile(f);
    const gz = gzipSync(buf, { level: 6 });
    const br = brotliCompressSync(buf, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 },
    });
    rawBytes += buf.byteLength;
    gzipBytes += gz.byteLength;
    brotliBytes += br.byteLength;
    largest.push({
      file: path.relative(rootDir, f),
      rawMB: Number((buf.byteLength / 1048576).toFixed(2)),
      gzipMB: Number((gz.byteLength / 1048576).toFixed(2)),
      brotliMB: Number((br.byteLength / 1048576).toFixed(2)),
    });
  }
  largest.sort((a, b) => b.rawMB - a.rawMB);
  results.push({
    id: g.id,
    label: g.label,
    fileCount: files.length,
    rawMB: Number((rawBytes / 1048576).toFixed(2)),
    gzipMB: Number((gzipBytes / 1048576).toFixed(2)),
    brotliQ6MB: Number((brotliBytes / 1048576).toFixed(2)),
    topFiles: largest.slice(0, 6),
  });
}

await writeFile(
  path.join(rootDir, "results/brotli-sizes.json"),
  `${JSON.stringify({ measuredAt: new Date().toISOString(), groups: results }, null, 2)}\n`,
);
for (const r of results) {
  console.log(`${r.id}: raw=${r.rawMB}MB gzip=${r.gzipMB}MB brotli-q6=${r.brotliQ6MB}MB (${r.fileCount} files)`);
}
