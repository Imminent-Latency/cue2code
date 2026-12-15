"use client";

import { runtimeWorkerUrl } from "@cue2code/runtimes";
import type { LanguageId } from "../languages";

export type BrowserRunRequest = {
  language: LanguageId;
  code: string;
  entryPath?: string;
  files?: Record<string, string>;
  stdin?: string;
  args?: string[];
  timeoutMs?: number;
  optimization?: "O2" | "O0";
  signal?: AbortSignal;
};

export type BrowserRunResponse = {
  ok: boolean;
  status: "ok" | "compile-error" | "runtime-error" | "timeout";
  exitCode: number | null;
  stdout: string;
  stderr: string;
  compileError?: string;
  compileMs: number;
  runMs: number;
  engine: string;
};

type WorkerHost = {
  worker: Worker;
  busy: boolean;
};

const hosts = new Map<string, WorkerHost>();
const warmedHosts = new Set<string>();

function workerUrlFor(language: LanguageId): string | null {
  switch (language) {
    case "python":
      return runtimeWorkerUrl("/runtimes/python/exec-worker.js");
    case "javascript":
    case "typescript":
      return runtimeWorkerUrl("/runtimes/js/exec-worker.js");
    case "cpp":
      return runtimeWorkerUrl("/runtimes/cpp/exec-worker.js");
    case "rust":
      return runtimeWorkerUrl("/runtimes/rust/exec-worker.js");
    case "csharp":
      return runtimeWorkerUrl("/runtimes/csharp/exec-worker.js");
    case "java":
      return runtimeWorkerUrl("/runtimes/java/exec-worker.js");
    default:
      return null;
  }
}

function engineLabelFor(language: LanguageId): string {
  switch (language) {
    case "python":
      return "pyodide@314.0.8 (CPython 3.14.2)";
    case "javascript":
      return "quickjs-ng WASM (ES2024 + @datastructures-js + lodash)";
    case "typescript":
      return "sucrase + quickjs-ng WASM (@datastructures-js + lodash)";
    case "cpp":
      return "@yowasp/clang (Clang 22 -std=c++23 -fno-exceptions)";
    case "java":
      return "@live-codes/java-wasm (TeaVM OpenJDK 25)";
    case "rust":
      return "@cue2code/rustc-wasm (Rust 2024, Cranelift + WASI)";
    case "csharp":
      return "@cue2code/dotnet-wasm (C# 14 / .NET 10 WASM)";
  }
}

function getOrSpawnHost(key: string, workerUrl: string): WorkerHost {
  const existing = hosts.get(key);
  if (existing && !existing.busy) return existing;
  if (existing) {
    existing.worker.terminate();
    hosts.delete(key);
  }
  const worker = new Worker(workerUrl, { type: "module" });
  const host: WorkerHost = { worker, busy: false };
  hosts.set(key, host);
  return host;
}

export async function runInBrowser(req: BrowserRunRequest): Promise<BrowserRunResponse> {
  const url = workerUrlFor(req.language);
  const engine = engineLabelFor(req.language);
  if (req.signal?.aborted) {
    return {
      ok: false,
      status: "timeout",
      exitCode: null,
      stdout: "",
      stderr: "Run aborted.",
      compileMs: 0,
      runMs: 0,
      engine,
    };
  }
  if (!url) {
    return {
      ok: false,
      status: "compile-error",
      exitCode: 1,
      stdout: "",
      stderr: "",
      compileError: `Unsupported browser runner language: ${req.language}`,
      compileMs: 0,
      runMs: 0,
      engine,
    };
  }

  const hostKey = req.language === "typescript" ? "javascript" : req.language;
  const host = getOrSpawnHost(hostKey, url);
  host.busy = true;
  const timeoutMs = Math.max(1000, req.timeoutMs ?? 15_000);
  const callId = Date.now() + Math.random();

  return new Promise<BrowserRunResponse>((resolve) => {
    let settled = false;
    const t0 = performance.now();

    const finish = (res: BrowserRunResponse, terminate = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      host.busy = false;
      host.worker.onmessage = null;
      host.worker.onerror = null;
      if (terminate) {
        host.worker.terminate();
        hosts.delete(hostKey);
      }
      resolve(res);
    };

    // QuickJS-NG interrupts internally at timeoutMs; allow +1500ms slack before hard Worker.terminate.
    // Cold rustc.wasm / .NET 10 WASM also get generous cold download slack until "loaded".
    const isColdHeavyRuntime =
      (req.language === "rust" || req.language === "csharp") &&
      !warmedHosts.has(hostKey);
    const hardTimeoutMs = isColdHeavyRuntime
      ? Math.max(timeoutMs + 1500, 90_000)
      : req.language === "javascript" || req.language === "typescript"
        ? timeoutMs + 1500
        : timeoutMs;

    let timer = setTimeout(() => {
      finish(
        {
          ok: false,
          status: "timeout",
          exitCode: null,
          stdout: "",
          stderr: `Timed out after ${timeoutMs}ms in browser runtime.`,
          compileMs: 0,
          runMs: Math.round(performance.now() - t0),
          engine,
        },
        true,
      );
    }, hardTimeoutMs);

    if (req.signal) {
      req.signal.addEventListener(
        "abort",
        () =>
          finish(
            {
              ok: false,
              status: "timeout",
              exitCode: null,
              stdout: "",
              stderr: "Run stopped by user.",
              compileMs: 0,
              runMs: Math.round(performance.now() - t0),
              engine,
            },
            true,
          ),
        { once: true },
      );
    }

    host.worker.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg || msg.id !== callId) return;
      if (msg.type === "stage" && msg.stage === "loaded") {
        warmedHosts.add(hostKey);
        clearTimeout(timer);
        timer = setTimeout(() => {
          finish(
            {
              ok: false,
              status: "timeout",
              exitCode: null,
              stdout: "",
              stderr: `Timed out after ${timeoutMs}ms in browser runtime.`,
              compileMs: 0,
              runMs: Math.round(performance.now() - t0),
              engine,
            },
            true,
          );
        }, timeoutMs + 500);
        return;
      }
      if (!msg.ok) {
        finish(
          {
            ok: false,
            status: "runtime-error",
            exitCode: 1,
            stdout: "",
            stderr: String(msg.error ?? "Worker execution error"),
            compileMs: 0,
            runMs: Math.round(performance.now() - t0),
            engine,
          },
          true,
        );
        return;
      }

      const r = msg.result ?? {};
      warmedHosts.add(hostKey);
      const ok = Boolean(r.ok);
      const isTimeout = Boolean(r.timedOut);
      const hasCompileErr = Boolean(r.compileError);
      finish({
        ok,
        status: ok
          ? "ok"
          : isTimeout
            ? "timeout"
            : hasCompileErr
              ? "compile-error"
              : "runtime-error",
        exitCode: typeof r.exitCode === "number" ? r.exitCode : ok ? 0 : 1,
        stdout: String(r.stdout ?? ""),
        stderr: String(r.stderr ?? ""),
        ...(r.compileError ? { compileError: String(r.compileError) } : {}),
        compileMs: Number(r.compileMs ?? 0),
        runMs: Number(r.runMs ?? Math.round(performance.now() - t0)),
        engine,
      });
    };

    host.worker.onerror = (ev) => {
      finish(
        {
          ok: false,
          status: "runtime-error",
          exitCode: 1,
          stdout: "",
          stderr: ev instanceof ErrorEvent && ev.message ? ev.message : "Worker crashed",
          compileMs: 0,
          runMs: Math.round(performance.now() - t0),
          engine,
        },
        true,
      );
    };

    host.worker.postMessage({
      id: callId,
      type: "run",
      code: req.code,
      entryPath: req.entryPath,
      files: req.files ?? {},
      stdinText: req.stdin ?? "",
      args: req.args ?? [],
      isTs: req.language === "typescript",
      timeoutMs,
      optimization: req.optimization ?? "O2",
    });
  });
}

const RUST_LOCAL_FALLBACK_RE =
  /wasm emission failed:.*unimplemented|clif2wasm.*unimplemented|not staged \(HTTP 404\)|fetch failed|Failed to fetch/i;

/**
 * Returns true when a browser `rustc.wasm` failure stems from an unimplemented
 * Cranelift WASM lowering or missing browser artifacts rather than user syntax/borrow errors.
 */
export function shouldFallbackToLocalRust(compileError?: string): boolean {
  return Boolean(compileError && RUST_LOCAL_FALLBACK_RE.test(compileError));
}
