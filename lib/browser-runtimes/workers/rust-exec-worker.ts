/// <reference lib="webworker" />
// Zero-companion browser Rust 2024 compiler/runner Web Worker powered by @cue2code/rustc-wasm (MIT).

import {
  compileAndRunRustWasm,
  checkRustWasm,
  parseRiwb1Bundle,
} from "@cue2code/rustc-wasm";
import {
  fetchCachedRuntimeAsset,
  workerRuntimeAssetUrl,
} from "../asset-cache";

const ctx =
  typeof self !== "undefined" ? (self as DedicatedWorkerGlobalScope) : null;

const RUSTC_WASM_URL = workerRuntimeAssetUrl("/runtimes/rust/rustc.wasm");
const SYSROOT_BUNDLE_URL = workerRuntimeAssetUrl(
  "/runtimes/rust/sysroot-wasip1.bundle",
);

let loadPromise: Promise<{
  rustcModule: WebAssembly.Module;
  sysrootFiles: Map<string, Uint8Array>;
}> | null = null;

async function ensureToolchain(): Promise<{
  rustcModule: WebAssembly.Module;
  sysrootFiles: Map<string, Uint8Array>;
}> {
  if (!loadPromise) {
    loadPromise = (async () => {
      const [wasmRes, bundleRes] = await Promise.all([
        fetchCachedRuntimeAsset(RUSTC_WASM_URL),
        fetchCachedRuntimeAsset(SYSROOT_BUNDLE_URL),
      ]);
      if (!wasmRes.ok) {
        throw new Error(
          `Browser Rust compiler (${RUSTC_WASM_URL}) not staged (HTTP ${wasmRes.status}). Run npm run build or switch to Local (rustc).`,
        );
      }
      if (!bundleRes.ok) {
        throw new Error(
          `Browser Rust sysroot (${SYSROOT_BUNDLE_URL}) not staged (HTTP ${bundleRes.status}). Run npm run build or switch to Local (rustc).`,
        );
      }

      const [wasmBytes, bundleBytes] = await Promise.all([
        wasmRes.arrayBuffer(),
        bundleRes.arrayBuffer(),
      ]);
      const rustcModule = await WebAssembly.compile(wasmBytes);
      const sysrootFiles = parseRiwb1Bundle(new Uint8Array(bundleBytes));
      return { rustcModule, sysrootFiles };
    })().catch((err) => {
      loadPromise = null;
      throw err;
    });
  }
  return loadPromise;
}

if (ctx) {
  ctx.onmessage = async (event: MessageEvent) => {
    const msg = event.data;
    try {
      if (msg.type === "ping") {
        ctx.postMessage({
          id: msg.id,
          ok: true,
          result: { ready: Boolean(loadPromise), engine: "rustc-wasm" },
        });
        return;
      }

      if (msg.type === "init") {
        const t0 = performance.now();
        await ensureToolchain();
        ctx.postMessage({
          id: msg.id,
          ok: true,
          result: {
            ready: true,
            loadMs: Math.round(performance.now() - t0),
            localBinaryFallback: false,
          },
        });
        return;
      }

      const { rustcModule, sysrootFiles } = await ensureToolchain();
      ctx.postMessage({ id: msg.id, type: "stage", stage: "loaded" });

      if (msg.type === "check") {
        const checked = await checkRustWasm({
          rustcModule,
          sysrootFiles,
          code: String(msg.code ?? ""),
          entryPath: typeof msg.entryPath === "string" ? msg.entryPath : "main.rs",
          files: (msg.files ?? {}) as Record<string, string>,
        });
        ctx.postMessage({ id: msg.id, ok: true, result: checked });
        return;
      }

      if (msg.type === "run") {
        const res = await compileAndRunRustWasm({
          rustcModule,
          sysrootFiles,
          code: String(msg.code ?? ""),
          entryPath: typeof msg.entryPath === "string" ? msg.entryPath : "main.rs",
          files: (msg.files ?? {}) as Record<string, string>,
          stdinText: String(msg.stdinText ?? ""),
          args: Array.isArray(msg.args) ? msg.args.map(String) : [],
          optimization: msg.optimization === "O0" ? "O0" : "O2",
        });
        ctx.postMessage({ id: msg.id, ok: true, result: res });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (msg.type === "run") {
        ctx.postMessage({
          id: msg.id,
          ok: true,
          result: {
            ok: false,
            exitCode: 1,
            compileMs: 0,
            runMs: 0,
            stdout: "",
            stderr: "",
            compileError: message,
          },
        });
        return;
      }
      ctx.postMessage({
        id: msg.id,
        ok: false,
        error: message,
      });
    }
  };
}

export {};
