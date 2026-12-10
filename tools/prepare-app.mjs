import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { generateThirdPartyNotices } from "./generate-third-party-notices.mjs";
import { stageRustWasmArtifacts } from "../toolchains/rustc-wasm/scripts/stage-artifacts.mjs";

const rootDir = process.cwd();

async function ensureDir(dir) {
  await mkdir(dir, { recursive: true });
}

// 1. Existing spellchecker & editor & CheerpJ assets
await ensureDir("public/spell");
for (const file of ["index.aff", "index.dic", "license"]) {
  await cp(`node_modules/dictionary-en/${file}`, `public/spell/${file}`);
}
await build({
  entryPoints: ["lib/spelling-worker.ts"],
  outfile: "public/spell/worker.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  minify: true,
  legalComments: "linked",
});
await ensureDir("public/java");
for (const file of [
  "browser-javacs.jar",
  "java-language-server.jar",
  "gson-2.8.9.jar",
  "protobuf-java-3.25.5.jar",
  "lsp-client.js",
  "jar-transport.js",
]) {
  await cp(`spikes/java-browser/public/${file}`, `public/java/${file}`);
}
await cp("node_modules/monaco-editor/min/vs", "public/monaco/vs", {
  recursive: true,
});

// 2. Unified 6-language browser runtimes under public/runtimes/
const rtDir = path.join(rootDir, "public/runtimes");
await ensureDir(path.join(rtDir, "python/pyodide"));
await ensureDir(path.join(rtDir, "python/ty"));
await ensureDir(path.join(rtDir, "python/ruff"));
await ensureDir(path.join(rtDir, "js/esbuild-wasm"));
await ensureDir(path.join(rtDir, "ts/tsrs"));
await ensureDir(path.join(rtDir, "cpp/clangd"));
await ensureDir(path.join(rtDir, "cpp/assets"));
await ensureDir(path.join(rtDir, "cpp/yowasp"));
await ensureDir(path.join(rtDir, "java/dist"));
await ensureDir(path.join(rtDir, "rust"));

// 2a. Python: Pyodide 314.0.8 core + sortedcontainers + ty_wasm + ruff-wasm-web
for (const file of [
  "pyodide.asm.wasm",
  "pyodide.asm.mjs",
  "python_stdlib.zip",
  "pyodide.mjs",
  "pyodide-lock.json",
]) {
  await cp(
    path.join(rootDir, "node_modules/pyodide", file),
    path.join(rtDir, "python/pyodide", file),
  );
}
for (const file of ["ty_wasm.js", "ty_wasm_bg.wasm"]) {
  await cp(
    path.join(rootDir, "node_modules/ty_wasm", file),
    path.join(rtDir, "python/ty", file),
  );
}
for (const file of ["ruff_wasm.js", "ruff_wasm_bg.wasm"]) {
  await cp(
    path.join(rootDir, "node_modules/@astral-sh/ruff-wasm-web", file),
    path.join(rtDir, "python/ruff", file),
  );
}
const sortedCachePath = path.join(
  rootDir,
  "spikes/browser-runtimes/build/f1/sortedcontainers-files.json",
);
const sortedLocalCache = path.join(
  rootDir,
  ".local/runtime-cache/python/sortedcontainers-files.json",
);
const sortedDestPath = path.join(rtDir, "python/sortedcontainers-files.json");
if (existsSync(sortedDestPath)) {
  // Already staged in public/runtimes/python.
} else if (existsSync(sortedLocalCache)) {
  await cp(sortedLocalCache, sortedDestPath);
} else if (existsSync(sortedCachePath)) {
  await cp(sortedCachePath, sortedDestPath);
} else {
  const { execFileSync } = await import("node:child_process");
  await ensureDir(path.dirname(sortedLocalCache));
  execFileSync(
    "python3",
    [
      "-c",
      `import io, json, urllib.request, zipfile
meta = json.loads(urllib.request.urlopen("https://pypi.org/pypi/sortedcontainers/2.4.0/json", timeout=30).read())
url = next(u["url"] for u in meta["urls"] if u["filename"].endswith(".whl"))
data = urllib.request.urlopen(url, timeout=30).read()
z = zipfile.ZipFile(io.BytesIO(data))
out = {n: z.read(n).decode("utf-8") for n in z.namelist() if n.startswith("sortedcontainers/") and n.endswith(".py")}
payload = json.dumps(out)
open("${sortedDestPath}", "w").write(payload)
open("${sortedLocalCache}", "w").write(payload)
`,
    ],
    { stdio: "inherit" },
  );
}

// 2b. JS / TS runtime libs (lodash + all 10 @datastructures-js/* packages), quickjs-ng, sucrase, esbuild-wasm
const jsLibsEntry = `
import _ from "lodash";
export * from "@datastructures-js/priority-queue";
export * from "@datastructures-js/heap";
export * from "@datastructures-js/queue";
export * from "@datastructures-js/deque";
export * from "@datastructures-js/stack";
export * from "@datastructures-js/linked-list";
export * from "@datastructures-js/set";
export * from "@datastructures-js/binary-search-tree";
export * from "@datastructures-js/trie";
export * from "@datastructures-js/graph";
export { _ };
`;
await build({
  stdin: { contents: jsLibsEntry, resolveDir: rootDir, loader: "js" },
  outfile: "public/runtimes/js/leetcode-js-libs.mjs",
  bundle: true,
  platform: "browser",
  format: "esm",
  minify: true,
});
await build({
  stdin: { contents: jsLibsEntry, resolveDir: rootDir, loader: "js" },
  outfile: "public/runtimes/js/leetcode-js-libs.global.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "__LCLibs",
  minify: true,
});
await build({
  stdin: {
    contents: `
      import { newQuickJSWASMModuleFromVariant, newVariant } from "quickjs-emscripten";
      import quickjsNgVariant from "@jitl/quickjs-ng-wasmfile-release-sync";
      export { newQuickJSWASMModuleFromVariant, newVariant, quickjsNgVariant };
    `,
    resolveDir: rootDir,
    loader: "js",
  },
  outfile: "public/runtimes/js/quickjs-ng.mjs",
  bundle: true,
  platform: "browser",
  format: "esm",
  minify: true,
});
await cp(
  path.join(rootDir, "node_modules/@jitl/quickjs-ng-wasmfile-release-sync/dist/emscripten-module.wasm"),
  path.join(rtDir, "js/emscripten-module.wasm"),
);
await build({
  stdin: {
    contents: `export { transform } from "sucrase";`,
    resolveDir: rootDir,
    loader: "js",
  },
  outfile: "public/runtimes/js/sucrase.mjs",
  bundle: true,
  platform: "browser",
  format: "esm",
  minify: true,
});
await cp(
  path.join(rootDir, "node_modules/esbuild-wasm/esbuild.wasm"),
  path.join(rtDir, "js/esbuild-wasm/esbuild.wasm"),
);
await cp(
  path.join(rootDir, "node_modules/esbuild-wasm/esm/browser.min.js"),
  path.join(rtDir, "js/esbuild-wasm/browser.min.js"),
);

// 2c. TypeScript 7 checker (@tsrs/wasm)
for (const file of ["browser.js", "core.js", "tsrs.wasm"]) {
  await cp(
    path.join(rootDir, "node_modules/@tsrs/wasm", file),
    path.join(rtDir, "ts/tsrs", file),
  );
}

// 2d. C++23 LSP (@algoproclub/clangd-wasm) + C++23 Exec (@yowasp/clang)
await build({
  stdin: {
    contents: `
      export { openClangdSession } from "@algoproclub/clangd-wasm/browser";
      export { isClangdWasmSupported } from "@algoproclub/clangd-wasm/support";
    `,
    resolveDir: rootDir,
    loader: "js",
  },
  outfile: "public/runtimes/cpp/clangd/browser.mjs",
  bundle: true,
  platform: "browser",
  format: "esm",
  minify: true,
});
await build({
  entryPoints: ["node_modules/@algoproclub/clangd-wasm/lib/clangd.shared-worker.js"],
  outfile: "public/runtimes/cpp/clangd/clangd.shared-worker.js",
  bundle: true,
  platform: "browser",
  format: "esm",
  minify: true,
});
await cp(
  path.join(rootDir, "node_modules/@algoproclub/clangd-wasm/assets"),
  path.join(rtDir, "cpp/assets"),
  { recursive: true },
);
await cp(
  path.join(rootDir, "node_modules/@yowasp/clang/gen"),
  path.join(rtDir, "cpp/yowasp"),
  { recursive: true },
);

// 2e. Java 25 Open-Source Exec (@live-codes/java-wasm)
await cp(
  path.join(rootDir, "node_modules/@live-codes/java-wasm/dist"),
  path.join(rtDir, "java/dist"),
  { recursive: true },
);

// 2e2. Rust 2024 Browser WASM Compiler & Sysroot (@cue2code/rustc-wasm)
await stageRustWasmArtifacts(rootDir);

// 2f. Bundle all Web Workers for Python, JS, TS, C++, Rust
const workerBuilds = [
  ["lib/browser-runtimes/workers/java-exec-worker.ts", "public/runtimes/java/exec-worker.js"],
  ["lib/browser-runtimes/workers/python-lsp-worker.ts", "public/runtimes/python/lsp-worker.js"],
  ["lib/browser-runtimes/workers/python-exec-worker.ts", "public/runtimes/python/exec-worker.js"],
  ["lib/browser-runtimes/workers/js-exec-worker.ts", "public/runtimes/js/exec-worker.js"],
  ["lib/browser-runtimes/workers/ts-check-worker.ts", "public/runtimes/ts/check-worker.js"],
  ["lib/browser-runtimes/workers/cpp-exec-worker.ts", "public/runtimes/cpp/exec-worker.js"],
  ["lib/browser-runtimes/workers/rust-lsp-worker.ts", "public/runtimes/rust/lsp-worker.js"],
  ["lib/browser-runtimes/workers/rust-exec-worker.ts", "public/runtimes/rust/exec-worker.js"],
];
for (const [entry, outfile] of workerBuilds) {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: "browser",
    format: "esm",
    minify: true,
    legalComments: "linked",
  });
}

// 3. Generate THIRD-PARTY-NOTICES.md + /runtimes/THIRD-PARTY-NOTICES.md + C++ / Java notices
await generateThirdPartyNotices(rootDir);
