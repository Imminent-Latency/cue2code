"use client";

import type { LanguageLspEngine } from "./types";

type Waiter = {
  resolve: (val: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type WorkerLspOptions = {
  name: string;
  workerUrl: string;
  readyState: string;
  readyDetail: string;
  warmingState: string;
  warmingDetail: string;
  checkingState: string;
  sleepingState: string;
  sleepingDetail: string;
  unavailableState: string;
  idleDetail: string;
  initTimeoutMs?: number;
  diagnosticsTimeoutMs?: number;
  transformRequest?: (
    method: string,
    data: Record<string, unknown>,
  ) => { payload: Record<string, unknown>; unshift?: (res: any) => any };
};

export class WorkerLspEngine implements LanguageLspEngine {
  state = "Not loaded";
  detail: string;
  lastError = "";
  ready = false;
  lastVerifiedAt = 0;
  listeners = new Set<() => void>();

  private worker?: Worker;
  private startup?: Promise<void>;
  private verifying?: Promise<void>;
  private generation = 0;
  private nextId = 0;
  private pending = new Map<number, Waiter>();
  private readonly opts: WorkerLspOptions;

  constructor(opts: WorkerLspOptions) {
    this.opts = opts;
    this.detail = opts.idleDetail;
  }

  private update(state: string, detail?: string) {
    this.state = state;
    if (detail !== undefined) this.detail = detail;
    for (const listener of this.listeners) listener();
  }

  isError = () =>
    this.state === this.opts.unavailableState || /unavailable|failed/i.test(this.state);

  isIdle = () =>
    this.state === "Not loaded" || this.state === this.opts.sleepingState;

  private callWorker(
    worker: Worker,
    type: string,
    data: Record<string, unknown> = {},
    timeoutMs = 20_000,
    signal?: AbortSignal,
  ): Promise<any> {
    if (signal?.aborted) {
      return Promise.reject(new Error(`${this.opts.name} request '${type}' aborted`));
    }
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const cleanupAbort = () => {
        if (signal && onAbort) {
          signal.removeEventListener("abort", onAbort);
        }
      };
      const timer = setTimeout(() => {
        this.pending.delete(id);
        cleanupAbort();
        reject(new Error(`${this.opts.name} request '${type}' timed out`));
      }, timeoutMs);
      const onAbort = signal
        ? () => {
            if (!this.pending.has(id)) return;
            this.pending.delete(id);
            clearTimeout(timer);
            reject(new Error(`${this.opts.name} request '${type}' aborted`));
          }
        : null;
      if (signal && onAbort) {
        signal.addEventListener("abort", onAbort, { once: true });
      }
      this.pending.set(id, {
        resolve: (v) => {
          cleanupAbort();
          resolve(v);
        },
        reject: (e) => {
          cleanupAbort();
          reject(e);
        },
        timer,
      });
      try {
        worker.postMessage({ id, type, ...data });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        cleanupAbort();
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  prepare(): Promise<void> {
    if (this.verifying) return this.verifying;
    if (this.ready && this.worker) return Promise.resolve();
    if (this.startup) return this.startup;

    const gen = this.generation;
    this.lastError = "";
    this.update(this.opts.warmingState, this.opts.warmingDetail);

    const startup = (async () => {
      if (typeof Worker === "undefined") {
        throw new Error("Web Workers are unavailable in this environment");
      }
      const worker = new Worker(this.opts.workerUrl, { type: "module" });
      this.worker = worker;

      worker.onmessage = ({ data }) => {
        if (this.worker !== worker || !data?.id) return;
        const waiter = this.pending.get(data.id);
        if (!waiter) return;
        clearTimeout(waiter.timer);
        this.pending.delete(data.id);
        if (data.ok) waiter.resolve(data.result);
        else waiter.reject(new Error(String(data.error || `${this.opts.name} error`)));
      };

      worker.onerror = (ev) => {
        if (this.worker !== worker) return;
        const msg =
          ev instanceof ErrorEvent && ev.message
            ? ev.message
            : `${this.opts.name} worker failed to load`;
        this.lastError = msg;
        this.ready = false;
        this.update(this.opts.unavailableState, msg);
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error(msg));
        }
        this.pending.clear();
      };

      try {
        await this.callWorker(
          worker,
          "init",
          {},
          this.opts.initTimeoutMs ?? 45_000,
        );
        if (this.generation !== gen || this.worker !== worker) return;
        this.ready = true;
        this.lastVerifiedAt = Date.now();
        this.lastError = "";
        this.update(this.opts.readyState, this.opts.readyDetail);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (this.generation === gen) {
          this.lastError = msg;
          this.ready = false;
          this.update(this.opts.unavailableState, msg);
          this.stop(new Error(msg));
        }
        throw err;
      }
    })();

    this.startup = startup;
    void startup.then(
      () => {
        if (this.startup === startup) this.startup = undefined;
      },
      () => {
        if (this.startup === startup) this.startup = undefined;
      },
    );
    return startup;
  }

  stop(error = new Error(`${this.opts.name} restarted`)) {
    this.generation++;
    this.verifying = undefined;
    this.lastVerifiedAt = 0;
    this.ready = false;
    this.startup = undefined;
    const worker = this.worker;
    this.worker = undefined;
    worker?.terminate();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
    if (!this.isError()) this.update("Not loaded", this.opts.idleDetail);
  }

  verify(opts: { force?: boolean; maxAgeMs?: number } = {}): Promise<void> {
    if (this.verifying) return this.verifying;
    if (this.startup) return this.startup;
    if (!this.ready || !this.worker) return this.prepare();
    if (
      !opts.force &&
      opts.maxAgeMs !== undefined &&
      this.lastVerifiedAt > 0 &&
      Date.now() - this.lastVerifiedAt < opts.maxAgeMs
    ) {
      return Promise.resolve();
    }

    const gen = this.generation;
    const worker = this.worker;
    this.update(this.opts.checkingState);
    const job = (async () => {
      try {
        await this.callWorker(worker, "ping", {}, 8_000);
        if (this.generation !== gen || this.worker !== worker) return;
        this.ready = true;
        this.lastVerifiedAt = Date.now();
        this.update(this.opts.readyState, this.opts.readyDetail);
      } catch (err) {
        if (this.generation !== gen) return;
        this.stop(err instanceof Error ? err : new Error(String(err)));
        await this.prepare();
      }
    })();

    this.verifying = job;
    void job.then(
      () => {
        if (this.verifying === job) this.verifying = undefined;
      },
      () => {
        if (this.verifying === job) this.verifying = undefined;
      },
    );
    return job;
  }

  cooldown() {
    if (!this.ready && !this.startup && !this.verifying && !this.worker) return;
    const keepError = this.isError();
    this.generation++;
    this.verifying = undefined;
    this.lastVerifiedAt = 0;
    this.ready = false;
    this.startup = undefined;
    const worker = this.worker;
    this.worker = undefined;
    worker?.terminate();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(`${this.opts.name} entered sleep state`));
    }
    this.pending.clear();
    if (!keepError) this.update(this.opts.sleepingState, this.opts.sleepingDetail);
  }

  async request(
    method: string,
    data: Record<string, unknown> = {},
    signal?: AbortSignal,
  ) {
    if (method === "restart") {
      this.stop();
      await this.prepare();
      return { ready: this.ready };
    }
    await this.prepare();
    const worker = this.worker;
    if (!worker) throw new Error(`${this.opts.name} worker is not running`);
    const transformed = this.opts.transformRequest
      ? this.opts.transformRequest(method, data)
      : { payload: data };
    const res = await this.callWorker(
      worker,
      method,
      transformed.payload,
      method === "diagnostics" || method === "check"
        ? (this.opts.diagnosticsTimeoutMs ?? 30_000)
        : 20_000,
      signal,
    );
    this.lastVerifiedAt = Date.now();
    return transformed.unshift ? transformed.unshift(res) : res;
  }
}
