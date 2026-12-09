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
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.opts.name} request '${type}' timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        worker.postMessage({ id, type, ...data });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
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
        this.stop(new Error(msg));
      };

      await this.callWorker(
        worker,
        "init",
        {},
        this.opts.initTimeoutMs ?? 45_000,
      );
      if (this.generation !== gen || this.worker !== worker) return;
      this.ready = true;
      this.lastVerifiedAt = Date.now();
      this.update(this.opts.readyState, this.opts.readyDetail);
    })().catch((err) => {
      if (this.generation === gen) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastError = msg;
        this.ready = false;
        this.update(this.opts.unavailableState, msg);
        this.stop(err instanceof Error ? err : new Error(msg));
      }
      throw err;
    });

    this.startup = startup;
    void startup.finally(() => {
      if (this.startup === startup) this.startup = undefined;
    });
    return startup;
  }

  stop(error = new Error(`${this.opts.name} restarted`)) {
    this.generation++;
    this.verifying = undefined;
    this.lastVerifiedAt = 0;
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
    this.startup = undefined;
    for (const waiter of this.pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
    this.pending.clear();
  }

  cooldown() {
    if (!this.worker && !this.startup && !this.ready && !this.verifying) return;
    this.stop(new Error(`${this.opts.name} paused while inactive`));
    this.lastError = "";
    this.update(this.opts.sleepingState, this.opts.sleepingDetail);
  }

  verify(opts: { force?: boolean; maxAgeMs?: number } = {}): Promise<void> {
    if (this.verifying) return this.verifying;
    if (!this.ready || !this.worker) return this.prepare();
    if (
      !opts.force &&
      opts.maxAgeMs !== undefined &&
      this.lastVerifiedAt > 0 &&
      Date.now() - this.lastVerifiedAt < opts.maxAgeMs
    ) {
      return Promise.resolve();
    }
    const worker = this.worker;
    const gen = this.generation;
    this.ready = false;
    this.update(this.opts.checkingState, `Verifying ${this.opts.name} worker…`);
    const job = (async () => {
      try {
        await this.callWorker(worker, "ping", {}, 6500);
        if (this.generation !== gen || this.worker !== worker) return;
        this.ready = true;
        this.lastVerifiedAt = Date.now();
        this.update(this.opts.readyState, this.opts.readyDetail);
      } catch (err) {
        if (this.generation !== gen) throw err;
        this.stop(new Error(`${this.opts.name} health check failed`));
        await this.prepare();
      }
    })();
    this.verifying = job;
    void job.finally(() => {
      if (this.verifying === job) this.verifying = undefined;
    });
    return job;
  }

  async request(method: string, data: Record<string, unknown> = {}): Promise<any> {
    if (method === "restart") {
      this.stop();
      await this.prepare();
      return { ready: this.ready };
    }
    await this.prepare();
    if (!this.worker) {
      throw new Error(this.lastError || `${this.opts.name} worker not running`);
    }
    const transformed = this.opts.transformRequest
      ? this.opts.transformRequest(method, data)
      : { payload: data };
    const result = await this.callWorker(this.worker, method, transformed.payload);
    this.lastVerifiedAt = Date.now();
    return transformed.unshift ? transformed.unshift(result) : result;
  }
}
