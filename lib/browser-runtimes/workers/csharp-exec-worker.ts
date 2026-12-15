/// <reference lib="webworker" />
// Zero-companion browser C# 14 (.NET 10 Roslyn) compiler/runner Web Worker.

import { normalizeCSharpRelPath } from "@cue2code/dotnet-wasm";
import { ensureDotNetAnalyzer, isDotNetRuntimeReady } from "./csharp-runtime";

const ctx =
  typeof self !== "undefined" ? (self as DedicatedWorkerGlobalScope) : null;

if (ctx) {
  ctx.onmessage = async (event: MessageEvent) => {
    const msg = event.data;
    try {
      if (msg.type === "ping") {
        ctx.postMessage({
          id: msg.id,
          ok: true,
          result: { ready: isDotNetRuntimeReady(), engine: "dotnet-wasm" },
        });
        return;
      }

      if (msg.type === "init") {
        const t0 = performance.now();
        await ensureDotNetAnalyzer();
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

      const analyzer = await ensureDotNetAnalyzer();
      ctx.postMessage({ id: msg.id, type: "stage", stage: "loaded" });

      if (msg.type === "run") {
        const entryPath = normalizeCSharpRelPath(
          typeof msg.entryPath === "string" ? msg.entryPath : "Program.cs",
        );
        const inputFiles: Record<string, string> = {
          ...((msg.files ?? {}) as Record<string, string>),
        };
        if (!(entryPath in inputFiles) && typeof msg.code === "string") {
          inputFiles[entryPath] = msg.code;
        }
        const rawJson = await analyzer.RunJsonAsync(
          JSON.stringify(inputFiles),
          entryPath,
          JSON.stringify(Array.isArray(msg.args) ? msg.args.map(String) : []),
          String(msg.stdinText ?? ""),
          msg.optimization !== "O0",
        );
        const result = JSON.parse(rawJson);
        ctx.postMessage({ id: msg.id, ok: true, result });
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
