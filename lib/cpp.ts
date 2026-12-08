"use client";
import { api } from "./browser";

export const CPP_SLEEPING_STATE = "C++26 sleeping";
export const CPP_SLEEPING_DETAIL =
  "Paused while window was inactive · warms automatically when active";
export const CPP_CHECKING_STATE = "Checking C++26…";

export class CppEngine {
  state = "Not loaded";
  detail = "C++26 · local clangd LSP";
  ready = false;
  lastVerifiedAt = 0;
  startup?: Promise<void>;
  private verifying?: Promise<void>;
  private generation = 0;
  listeners = new Set<() => void>();

  update(state: string, detail?: string) {
    this.state = state;
    if (detail !== undefined) this.detail = detail;
    for (const listener of this.listeners) listener();
  }

  prepare() {
    if (this.verifying) return this.verifying;
    if (this.ready) return Promise.resolve();
    if (this.startup) return this.startup;
    const startup = (async () => {
      this.update("Warming C++26…", "Starting local clangd (-std=c++26)…");
      try {
        const res = await api("/api/cpp/lsp", { method: "prepare" });
        const status = res?.status;
        if (status?.ready) {
          this.ready = true;
          this.lastVerifiedAt = Date.now();
          this.update(status.state || "C++26 ready", status.detail);
        } else {
          this.ready = false;
          this.update(status?.state || "C++26 unavailable", status?.detail);
          throw new Error(status?.detail || "C++26 language server unavailable");
        }
      } catch (e) {
        this.ready = false;
        const msg = e instanceof Error ? e.message : String(e);
        this.update("C++26 unavailable", msg);
        throw e;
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

  stop() {
    this.generation++;
    this.verifying = undefined;
    this.lastVerifiedAt = 0;
    this.ready = false;
    this.startup = undefined;
    this.update("Not loaded");
  }

  verify(opts: { force?: boolean; maxAgeMs?: number } = {}): Promise<void> {
    if (this.verifying) return this.verifying;
    if (this.startup) return this.startup;
    if (!this.ready) return this.prepare();
    if (
      !opts.force &&
      opts.maxAgeMs !== undefined &&
      this.lastVerifiedAt > 0 &&
      Date.now() - this.lastVerifiedAt < opts.maxAgeMs
    ) {
      return Promise.resolve();
    }
    const gen = this.generation;
    this.ready = false;
    this.update(CPP_CHECKING_STATE, "Verifying local clangd process…");
    const job = (async () => {
      try {
        const res = await api("/api/cpp/lsp", { method: "ping" });
        if (this.generation !== gen) return;
        const status = res?.status;
        if (status?.ready) {
          this.ready = true;
          this.lastVerifiedAt = Date.now();
          this.update(status.state || "C++26 ready", status.detail);
        } else {
          this.ready = false;
          this.update(status?.state || "C++26 unavailable", status?.detail);
          throw new Error(status?.detail || "C++26 language server unavailable");
        }
      } catch (e) {
        if (this.generation === gen) {
          this.ready = false;
          const msg = e instanceof Error ? e.message : String(e);
          this.update("C++26 unavailable", msg);
        }
        throw e;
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

  async cooldown(minIdleMs = 0): Promise<void> {
    if (!this.ready && !this.startup && !this.verifying) return;
    this.generation++;
    this.verifying = undefined;
    try {
      const res = await api("/api/cpp/lsp", { method: "cooldown", minIdleMs });
      const status = res?.status;
      const isReady = Boolean(status?.ready);
      this.ready = isReady;
      if (!isReady) {
        this.startup = undefined;
        this.lastVerifiedAt = 0;
      }
      this.update(
        status?.state || CPP_SLEEPING_STATE,
        status?.detail || CPP_SLEEPING_DETAIL,
      );
    } catch {
      this.ready = false;
      this.startup = undefined;
      this.lastVerifiedAt = 0;
      this.update(CPP_SLEEPING_STATE, CPP_SLEEPING_DETAIL);
    }
  }

  async request(method: string, data: Record<string, unknown> = {}) {
    if (method !== "prepare" && method !== "restart") {
      await this.prepare();
    }
    const res = await api("/api/cpp/lsp", { method, ...data });
    if (method === "restart" && res?.status) {
      this.ready = Boolean(res.status.ready);
      if (this.ready) this.lastVerifiedAt = Date.now();
      this.update(res.status.state || "C++26 ready", res.status.detail);
    } else if (res !== undefined) {
      this.lastVerifiedAt = Date.now();
    }
    return res?.result;
  }
}

let engine: CppEngine | undefined;
export function cpp() {
  return (engine ??= new CppEngine());
}
