"use client";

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

function workerUrlFor(language: LanguageId): string | null {
  switch (language) {
    case "python":
      return "/runtimes/python/exec-worker.js";
    case "javascript":
    case "typescript":
      return "/runtimes/js/exec-worker.js";
    case "cpp":
      return "/runtimes/cpp/exec-worker.js";
    case "rust":
      return "/runtimes/rust/exec-worker.js";
    case "java":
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
      return "wasm-rustc WASI fallback";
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

async function runTeaVmJava(req: BrowserRunRequest): Promise<BrowserRunResponse> {
  const timeoutMs = Math.max(1000, req.timeoutMs ?? 15_000);
  const res = await fetch("/runtimes/java/dist/worker-java.js");
  if (!res.ok) {
    throw new Error(`Failed to fetch Java WASM worker: ${res.status}`);
  }
  const blob = new Blob([await res.text()], { type: "text/javascript" });
  const blobUrl = URL.createObjectURL(blob);
  const worker = new Worker(blobUrl);

  return new Promise<BrowserRunResponse>((resolve) => {
    let settled = false;
    const t0 = performance.now();
    const finish = (payload: BrowserRunResponse) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(blobUrl);
      resolve(payload);
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        status: "timeout",
        exitCode: null,
        stdout: "",
        stderr: `Timed out after ${timeoutMs}ms in browser TeaVM runtime.`,
        compileMs: 0,
        runMs: Math.round(performance.now() - t0),
        engine: engineLabelFor("java"),
      });
    }, timeoutMs);

    if (req.signal) {
      if (req.signal.aborted) {
        finish({
          ok: false,
          status: "timeout",
          exitCode: null,
          stdout: "",
          stderr: "Run aborted.",
          compileMs: 0,
          runMs: 0,
          engine: engineLabelFor("java"),
        });
        return;
      }
      req.signal.addEventListener(
        "abort",
        () =>
          finish({
            ok: false,
            status: "timeout",
            exitCode: null,
            stdout: "",
            stderr: "Run stopped by user.",
            compileMs: 0,
            runMs: Math.round(performance.now() - t0),
            engine: engineLabelFor("java"),
          }),
        { once: true },
      );
    }

    worker.onmessage = ({ data }) => {
      if (data?.type === "initialized") {
        worker.postMessage({
          cmd: "run",
          source: req.code,
          input: req.stdin ?? "",
          platform: "posix",
        });
      } else if (data?.type === "init-error") {
        finish({
          ok: false,
          status: "runtime-error",
          exitCode: 1,
          stdout: "",
          stderr: String(data.error ?? "Java browser runtime initialization failed"),
          compileMs: 0,
          runMs: Math.round(performance.now() - t0),
          engine: engineLabelFor("java"),
        });
      } else if (data?.type === "result") {
        const ok = Boolean(data.ok) && Number(data.exitCode ?? 1) === 0;
        const stderr = String(data.stderr || data.error || "");
        const isCompileErr = !ok && /error:/i.test(stderr) && Number(data.runMs ?? 0) === 0;
        finish({
          ok,
          status: ok ? "ok" : isCompileErr ? "compile-error" : "runtime-error",
          exitCode: Number(data.exitCode ?? (ok ? 0 : 1)),
          stdout: String(data.stdout ?? ""),
          stderr: isCompileErr ? "" : stderr,
          ...(isCompileErr ? { compileError: stderr } : {}),
          compileMs: Number(data.compileMs ?? 0) + Number(data.generateMs ?? 0),
          runMs: Number(data.runMs ?? Math.round(performance.now() - t0)),
          engine: engineLabelFor("java"),
        });
      }
    };

    worker.onerror = (ev) => {
      finish({
        ok: false,
        status: "runtime-error",
        exitCode: 1,
        stdout: "",
        stderr: ev instanceof ErrorEvent && ev.message ? ev.message : "Java worker failed",
        compileMs: 0,
        runMs: Math.round(performance.now() - t0),
        engine: engineLabelFor("java"),
      });
    };

    worker.postMessage({
      cmd: "init",
      baseUrl: new URL("/runtimes/java/dist/teavm/", window.location.origin).href,
      persistFiles: false,
    });
  });
}

export async function runInBrowser(req: BrowserRunRequest): Promise<BrowserRunResponse> {
  if (req.language === "java") {
    return runTeaVmJava(req);
  }
  const url = workerUrlFor(req.language);
  const engine = engineLabelFor(req.language);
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
    const hardTimeoutMs =
      req.language === "javascript" || req.language === "typescript"
        ? timeoutMs + 1500
        : timeoutMs;

    const timer = setTimeout(() => {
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
