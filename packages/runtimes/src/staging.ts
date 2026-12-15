import { runtimeAssetUrl } from "./asset-urls";
import type { RuntimeAssetSpec } from "./types";

const WORKER_SCRIPT_RE =
  /^\/runtimes\/(?:[^/]+\/(?:lsp|exec|check)-worker\.js|cpp\/clangd\/(?:browser\.mjs|clangd\.shared-worker\.js))$/;

/**
 * Resolve an offline-precache asset URL consistently with how workers fetch it:
 * worker entry scripts remain same-origin, while WASM/data assets honor an
 * external `NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL` when configured.
 */
export function resolveOfflineAssetUrl(url: string, baseUrl?: string): string {
  if (WORKER_SCRIPT_RE.test(url)) return url;
  return runtimeAssetUrl(url, baseUrl);
}

export const DEFAULT_RUNTIME_ASSETS: Record<string, RuntimeAssetSpec> = {
  java: {
    languageId: "java",
    runtimeDir: "/runtimes/java",
    licenseNoticePath: "/runtimes/java/THIRD-PARTY-NOTICES.md",
    approxSizeMb: 15,
    offlinePrecacheUrls: [
      "/runtimes/java/lsp-worker.js",
      "/runtimes/java/lsp/java-lsp.wasm-runtime.js",
      "/runtimes/java/lsp/java-lsp.wasm",
      "/runtimes/java/lsp/jdk25-api-stubs.bin",
      "/runtimes/java/lsp/jdk25-class-index.json",
      "/runtimes/java/lsp/artifacts-meta.json",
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
    approxSizeMb: 162,
    offlinePrecacheUrls: [
      "/runtimes/cpp/exec-worker.js",
      "/runtimes/cpp/clangd/browser.mjs",
      "/runtimes/cpp/clangd/clangd.shared-worker.js",
      "/runtimes/cpp/assets/clangd-compile-config.json",
      "/runtimes/cpp/assets/clangd-runtime.mjs",
      "/runtimes/cpp/assets/clangd.wasm",
      "/runtimes/cpp/assets/headers.data",
      "/runtimes/cpp/assets/system.index",
      "/runtimes/cpp/yowasp/bundle.js",
      "/runtimes/cpp/yowasp/llvm.core.wasm",
      "/runtimes/cpp/yowasp/llvm.core2.wasm",
      "/runtimes/cpp/yowasp/llvm.core3.wasm",
      "/runtimes/cpp/yowasp/llvm.core4.wasm",
      "/runtimes/cpp/yowasp/llvm-resources.tar",
    ],
    description: "C++23 YoWASP Clang compiler + clangd-wasm SharedWorker",
  },
  python: {
    languageId: "python",
    runtimeDir: "/runtimes/python",
    licenseNoticePath: "/runtimes/THIRD-PARTY-NOTICES.md",
    approxSizeMb: 37,
    offlinePrecacheUrls: [
      "/runtimes/python/lsp-worker.js",
      "/runtimes/python/exec-worker.js",
      "/runtimes/python/ty/ty_wasm.js",
      "/runtimes/python/ty/ty_wasm_bg.wasm",
      "/runtimes/python/ruff/ruff_wasm.js",
      "/runtimes/python/ruff/ruff_wasm_bg.wasm",
      "/runtimes/python/sortedcontainers-files.json",
      "/runtimes/python/pyodide/pyodide.mjs",
      "/runtimes/python/pyodide/pyodide.asm.mjs",
      "/runtimes/python/pyodide/pyodide.asm.wasm",
      "/runtimes/python/pyodide/python_stdlib.zip",
      "/runtimes/python/pyodide/pyodide-lock.json",
    ],
    description: "Python 3.14 ty_wasm + ruff-wasm LSP and Pyodide WASM runner",
  },
  javascript: {
    languageId: "javascript",
    runtimeDir: "/runtimes/js",
    licenseNoticePath: "/runtimes/THIRD-PARTY-NOTICES.md",
    approxSizeMb: 1,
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
    approxSizeMb: 11,
    sharedRuntimeDeps: ["javascript"],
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
    approxSizeMb: 152,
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
  csharp: {
    languageId: "csharp",
    runtimeDir: "/runtimes/csharp",
    licenseNoticePath: "/runtimes/csharp/LICENSES.md",
    approxSizeMb: 13,
    offlinePrecacheUrls: [
      "/runtimes/csharp/lsp-worker.js",
      "/runtimes/csharp/exec-worker.js",
      "/runtimes/csharp/dotnet/dotnet.js",
      "/runtimes/csharp/dotnet/dotnet.runtime.js",
      "/runtimes/csharp/dotnet/dotnet.native.js",
      "/runtimes/csharp/dotnet/dotnet.native.wasm",
      "/runtimes/csharp/dotnet/assemblies.zip",
      "/runtimes/csharp/dotnet/bcl-refs.zip",
      "/runtimes/csharp/dotnet/boot-manifest.json",
      "/runtimes/csharp/dotnet/artifacts-meta.json",
    ],
    description:
      "C# 14 (.NET 10) single-threaded browser WASM compiler/runner & Roslyn LSP (@cue2code/dotnet-wasm)",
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
