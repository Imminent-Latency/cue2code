/// <reference lib="webworker" />
import { fetchCachedRuntimeAsset, workerRuntimeAssetUrl } from "../asset-cache";

const ctx = self as DedicatedWorkerGlobalScope;

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

let modPromise: Promise<{ module: any; tsc: any }> | null = null;

function ensureTsrs() {
  if (!modPromise) {
    modPromise = (async () => {
      const wasmUrl = workerRuntimeAssetUrl("/runtimes/ts/tsrs/tsrs.wasm");
      const [api, wasmRes] = await Promise.all([
        dynamicImport(workerRuntimeAssetUrl("/runtimes/ts/tsrs/browser.js")),
        fetchCachedRuntimeAsset(wasmUrl),
      ]);
      if (!wasmRes.ok) {
        throw new Error(`tsrs-wasm: fetching ${wasmUrl} failed with ${wasmRes.status}`);
      }
      const module =
        typeof WebAssembly.compileStreaming === "function" &&
        (wasmRes.headers.get("content-type") ?? "").startsWith("application/wasm")
          ? await WebAssembly.compileStreaming(wasmRes.clone()).catch(async () =>
              WebAssembly.compile(await wasmRes.arrayBuffer()),
            )
          : await WebAssembly.compile(await wasmRes.arrayBuffer());
      return { module, tsc: api.tsc };
    })();
  }
  return modPromise;
}

ctx.onmessage = async (event: MessageEvent) => {
  const msg = event.data;
  try {
    const { module, tsc } = await ensureTsrs();

    if (msg.type === "init" || msg.type === "ping") {
      const ver = await tsc(["--version"], { module });
      ctx.postMessage({
        id: msg.id,
        ok: true,
        result: { ready: ver.exitCode === 0, version: ver.stdout.trim() },
      });
      return;
    }

    if (msg.type === "check") {
      const files: Record<string, string> = {};
      for (const [k, v] of Object.entries((msg.files ?? {}) as Record<string, string>)) {
        files[`/${k.replace(/^\/+/, "")}`] = v;
      }
      const entry = `/${String(msg.entryPath || "solution.ts").replace(/^\/+/, "")}`;
      const args = [
        "--noEmit",
        "--target",
        "ES2024",
        "--strict",
        "false",
        "--alwaysStrict",
        "--strictBindCallApply",
        "--strictFunctionTypes",
        "--allowJs",
        ...(files["/types/leetcode.d.ts"] ? ["/types/leetcode.d.ts"] : []),
        entry,
      ];

      const res = await tsc(args, {
        module,
        cwd: "/",
        files,
        diagnostics: "json",
      });

      const entryNoSlash = entry.replace(/^\/+/, "");
      const diagnostics = (Array.isArray(res.diagnostics) ? res.diagnostics : [])
        .filter((d: any) => !d.file || d.file === entry || d.file === entryNoSlash)
        .map((d: any) => ({
          code: d.code,
          severity: d.category === "warning" ? 2 : 1,
          message: String(d.message ?? ""),
          range: {
            start: {
              line: Math.max(0, Number(d.line ?? 1) - 1),
              character: Math.max(0, Number(d.column ?? 1) - 1),
            },
            end: {
              line: Math.max(0, Number(d.endLine ?? d.line ?? 1) - 1),
              character: Math.max(0, Number(d.endColumn ?? d.column ?? 1) - 1),
            },
          },
        }));

      ctx.postMessage({
        id: msg.id,
        ok: true,
        result: {
          exitCode: res.exitCode,
          diagnostics,
          memoryMB: Number(((res.memoryBytes || 0) / 1048576).toFixed(2)),
        },
      });
      return;
    }

    ctx.postMessage({ id: msg.id, ok: false, error: `Unknown ts-check message: ${msg.type}` });
  } catch (err) {
    ctx.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export {};
