import type { RuntimeAssetSpec } from "./types";

export const DEFAULT_RUNTIME_ASSETS: Record<string, RuntimeAssetSpec> = {
  java: {
    languageId: "java",
    runtimeDir: "/runtimes/java",
    licenseNoticePath: "/runtimes/java/THIRD-PARTY-NOTICES.md",
    offlinePrecacheUrls: [
      "/runtimes/java/lsp-worker.js",
      "/runtimes/java/lsp/java-lsp.wasm-runtime.js",
      "/runtimes/java/lsp/java-lsp.wasm",
      "/runtimes/java/lsp/jdk25-api-stubs.bin",
      "/runtimes/java/lsp/jdk25-class-index.json",
      "/runtimes/java/exec-worker.js",
      "/runtimes/java/dist/teavm/compiler.wasm",
      "/runtimes/java/dist/teavm/compiler.wasm-runtime.js",
      "/runtimes/java/dist/teavm/compiler.wasm-deobfuscator.wasm",
      "/runtimes/java/dist/teavm/compile-classlib-teavm.bin",
      "/runtimes/java/dist/teavm/runtime-classlib-teavm.bin",
    ],
    description: "Java 25 OpenJDK 25 TeaVM WasmGC LSP + TeaVM OpenJDK 25 browser runner",
  },
  cpp: {
    languageId: "cpp",
    runtimeDir: "/runtimes/cpp",
    licenseNoticePath: "/runtimes/cpp/LICENSES.md",
    offlinePrecacheUrls: [
      "/runtimes/cpp/exec-worker.js",
      "/runtimes/cpp/clangd/browser.mjs",
      "/runtimes/cpp/clangd/clangd.shared-worker.js",
    ],
    description: "C++23 YoWASP Clang compiler + clangd-wasm SharedWorker",
  },
  python: {
    languageId: "python",
    runtimeDir: "/runtimes/python",
    licenseNoticePath: "/runtimes/THIRD-PARTY-NOTICES.md",
    offlinePrecacheUrls: [
      "/runtimes/python/lsp-worker.js",
      "/runtimes/python/exec-worker.js",
      "/runtimes/python/ty/ty_wasm.js",
      "/runtimes/python/ty/ty_wasm_bg.wasm",
      "/runtimes/python/ruff/ruff_wasm.js",
      "/runtimes/python/ruff/ruff_wasm_bg.wasm",
      "/runtimes/python/sortedcontainers-files.json",
    ],
    description: "Python 3.14 ty_wasm + ruff-wasm LSP and Pyodide WASM runner",
  },
  javascript: {
    languageId: "javascript",
    runtimeDir: "/runtimes/js",
    licenseNoticePath: "/runtimes/THIRD-PARTY-NOTICES.md",
    offlinePrecacheUrls: [
      "/runtimes/js/exec-worker.js",
      "/runtimes/js/quickjs-ng.mjs",
      "/runtimes/js/emscripten-module.wasm",
      "/runtimes/js/leetcode-js-libs.mjs",
    ],
    description: "JavaScript ES2024 QuickJS-NG WASM runner",
  },
  typescript: {
    languageId: "typescript",
    runtimeDir: "/runtimes/ts",
    licenseNoticePath: "/runtimes/THIRD-PARTY-NOTICES.md",
    offlinePrecacheUrls: [
      "/runtimes/ts/check-worker.js",
      "/runtimes/ts/tsrs/browser.js",
      "/runtimes/ts/tsrs/core.js",
      "/runtimes/ts/tsrs/tsrs.wasm",
      "/runtimes/js/sucrase.mjs",
    ],
    description: "TypeScript 7 @tsrs/wasm checker + Sucrase/QuickJS-NG runner",
  },
  rust: {
    languageId: "rust",
    runtimeDir: "/runtimes/rust",
    licenseNoticePath: "/runtimes/rust/LICENSES.md",
    offlinePrecacheUrls: [
      "/runtimes/rust/lsp-worker.js",
      "/runtimes/rust/exec-worker.js",
      "/runtimes/rust/rustc.wasm",
      "/runtimes/rust/sysroot-wasip1.bundle",
      "/runtimes/rust/artifacts-meta.json",
    ],
    description:
      "Rust 2024 browser WASM compiler/runner (@cue2code/rustc-wasm) + clean-room LSP",
  },
};

export function selectRuntimeAssets(languageIds?: string[]): RuntimeAssetSpec[] {
  if (!languageIds || languageIds.length === 0) {
    return Object.values(DEFAULT_RUNTIME_ASSETS);
  }
  return languageIds
    .map((id) => DEFAULT_RUNTIME_ASSETS[id])
    .filter((entry): entry is RuntimeAssetSpec => Boolean(entry));
}
