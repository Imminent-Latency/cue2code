"use client";

import { runtimeWorkerUrl } from "./asset-urls";
import type { RunRequest, RunResponse } from "./types";

type WorkerHost = {
  worker: Worker;
  busy: boolean;
};

export type WorkerRunOptions = {
  workerUrl: string;
  hostKey: string;
  engineLabel: string;
  extraTimeoutSlackMs?: number;
  coldBootTimeoutMs?: number;
  extraPayload?: Record<string, unknown>;
};

export class WorkerPoolRunner {
  private readonly hosts = new Map<string, WorkerHost>();
  private readonly warmedHosts = new Set<string>();

  private getOrSpawnHost(key: string, workerUrl: string): WorkerHost {
    const existing = this.hosts.get(key);
    if (existing && !existing.busy) return existing;
    if (existing) {
      existing.worker.terminate();
      this.hosts.delete(key);
    }
    const worker = new Worker(runtimeWorkerUrl(workerUrl), { type: "module" });
    const host: WorkerHost = { worker, busy: false };
    this.hosts.set(key, host);
    return host;
  }

  run(req: RunRequest, opts: WorkerRunOptions): Promise<RunResponse> {
    if (req.signal?.aborted) {
      return Promise.resolve({
        ok: false,
        status: "timeout",
        exitCode: null,
        stdout: "",
        stderr: "Run aborted.",
        compileMs: 0,
        runMs: 0,
        engine: opts.engineLabel,
      });
    }

    if (typeof Worker === "undefined") {
      return Promise.resolve({
        ok: false,
        status: "runtime-error",
        exitCode: 1,
        stdout: "",
        stderr: "Web Workers are unavailable in this environment.",
        compileMs: 0,
        runMs: 0,
        engine: opts.engineLabel,
      });
    }

    const host = this.getOrSpawnHost(opts.hostKey, opts.workerUrl);
    host.busy = true;
    const timeoutMs = Math.max(1000, req.timeoutMs ?? 15_000);
    const warmTimeoutMs = timeoutMs + Math.max(0, opts.extraTimeoutSlackMs ?? 0);
    const isCold = !this.warmedHosts.has(opts.hostKey) && Boolean(opts.coldBootTimeoutMs);
    const hardTimeoutMs = isCold
      ? Math.max(warmTimeoutMs, opts.coldBootTimeoutMs ?? 0)
      : warmTimeoutMs;
    const callId = Date.now() + Math.random();

    return new Promise<RunResponse>((resolve) => {
      let settled = false;
      const t0 = performance.now();

      const finish = (res: RunResponse, terminate = false) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        host.busy = false;
        host.worker.onmessage = null;
        host.worker.onerror = null;
        if (terminate) {
          host.worker.terminate();
          this.hosts.delete(opts.hostKey);
        }
        resolve(res);
      };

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
            engine: opts.engineLabel,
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
                engine: opts.engineLabel,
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
          this.warmedHosts.add(opts.hostKey);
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
                engine: opts.engineLabel,
              },
              true,
            );
          }, warmTimeoutMs);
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
              engine: opts.engineLabel,
            },
            true,
          );
          return;
        }

        const r = msg.result ?? {};
        this.warmedHosts.add(opts.hostKey);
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
          engine: opts.engineLabel,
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
            engine: opts.engineLabel,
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
        timeoutMs,
        optimization: req.optimization ?? "O2",
        ...(opts.extraPayload ?? {}),
      });
    });
  }

  terminate(hostKey: string) {
    const existing = this.hosts.get(hostKey);
    if (!existing) return;
    existing.worker.terminate();
    this.hosts.delete(hostKey);
  }

  disposeAll() {
    for (const host of this.hosts.values()) {
      host.worker.terminate();
    }
    this.hosts.clear();
  }
}

export const defaultWorkerPoolRunner = new WorkerPoolRunner();
