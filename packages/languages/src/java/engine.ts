"use client";

import {
  identityCoordinateMap,
  type CoordinateMap,
  type DocumentTransform,
  type FallbackLspTransport,
  type LanguageLspEngine,
} from "@cue2code/intellisense";
import { runtimeWorkerUrl } from "@cue2code/runtimes";

export const DEFAULT_JAVA_DETAIL =
  "Java 25 · OpenJDK 25 javac WasmGC LSP (offline-capable)";
export const JAVA_SLEEPING_STATE = "Java sleeping";
export const JAVA_SLEEPING_DETAIL =
  "Paused while window was inactive · warms automatically when active";
export const JAVA_CHECKING_STATE = "Checking Java…";

type Waiter = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type JavaEngineOptions = {
  workerUrl?: string;
  documentTransform?: DocumentTransform;
  fallbackTransport?: FallbackLspTransport;
};

export class JavaEngine implements LanguageLspEngine {
  worker?: Worker;
  state = "Not loaded";
  detail = DEFAULT_JAVA_DETAIL;
  lastError = "";
  ready = false;
  lastVerifiedAt = 0;
  startup?: Promise<void>;
  private verifying?: Promise<void>;
  private generation = 0;
  next = 0;
  pending = new Map<number, Waiter>();
  listeners = new Set<() => void>();
  private cancelStartup?: (error: Error) => void;
  private lastMap: CoordinateMap = identityCoordinateMap();
  private readonly workerUrl: string;
  private readonly documentTransform?: DocumentTransform;
  private readonly fallbackTransport?: FallbackLspTransport;
  private fallbackActive = false;

  constructor(opts: JavaEngineOptions = {}) {
    this.workerUrl =
      opts.workerUrl ?? runtimeWorkerUrl("/runtimes/java/lsp-worker.js");
    this.documentTransform = opts.documentTransform;
    this.fallbackTransport = opts.fallbackTransport;
  }

  update(state: string, detail?: string) {
    this.state = state;
    if (detail !== undefined) this.detail = detail;
    for (const listener of this.listeners) listener();
  }

  isError = () => /unavailable|could not load|too long|failed/i.test(this.state);
  isIdle = () => this.state === "Not loaded" || this.state === JAVA_SLEEPING_STATE;

  prepare() {
    if (this.verifying) return this.verifying;
    if (this.startup) return this.startup;
    const startup = new Promise<void>((resolve, reject) => {
      this.lastError = "";
      this.fallbackActive = false;
      this.update("Warming Java…", "Starting OpenJDK 25 WasmGC language worker…");
      const worker = new Worker(this.workerUrl, { type: "module" });
      this.worker = worker;
      const timeout = setTimeout(() => {
        if (this.worker !== worker) return;
        const detail = `Timed out after 120s during: ${this.state}`;
        this.lastError = detail;
        this.update("Java took too long to start", detail);
        reject(new Error(detail));
        this.stop();
      }, 120000);
      this.cancelStartup = (error) => {
        clearTimeout(timeout);
        reject(error);
      };
      worker.onmessage = ({ data }) => {
        if (this.worker !== worker) return;
        if (data.type === "status") this.update(data.message, data.message);
        if (data.type === "ready") {
          clearTimeout(timeout);
          this.ready = true;
          this.lastVerifiedAt = Date.now();
          this.cancelStartup = undefined;
          this.lastError = "";
          this.update("Java ready", DEFAULT_JAVA_DETAIL);
          resolve();
        }
        if (data.type === "error") {
          clearTimeout(timeout);
          const message =
            typeof data.message === "string" && data.message.trim()
              ? data.message.trim()
              : "Unknown Java worker error";
          this.lastError = message;
          this.update("Java unavailable", message);
          reject(new Error(message));
          for (const p of this.pending.values()) {
            clearTimeout(p.timer);
            p.reject(new Error(message));
          }
          this.pending.clear();
          this.stop();
        }
        if (data.id) {
          const p = this.pending.get(data.id);
          if (p) {
            clearTimeout(p.timer);
            this.pending.delete(data.id);
            data.error
              ? p.reject(new Error(data.error))
              : p.resolve(data.result);
          }
        }
      };
      worker.onerror = (event?: ErrorEvent | Event) => {
        if (this.worker !== worker) return;
        clearTimeout(timeout);
        const detail =
          event &&
          "message" in event &&
          typeof event.message === "string" &&
          event.message.trim()
            ? event.message.trim()
            : "Java worker script failed to load";
        this.lastError = detail;
        this.update("Java worker could not load", detail);
        reject(new Error(detail));
        this.stop();
      };
    });
    this.startup = startup;
    const withFallback = startup.catch(async (err) => {
      if (this.startup === startup && this.fallbackTransport) {
        try {
          const probe = (await this.fallbackTransport("prepare", {})) as
            | { status?: { ready?: boolean; available?: boolean } }
            | undefined;
          if (probe?.status?.available && probe?.status?.ready) {
            this.fallbackActive = true;
            this.ready = true;
            this.lastVerifiedAt = Date.now();
            this.lastError = "";
            this.update("Java ready", "Local JDK javacs LSP active (fallback)");
            return;
          }
        } catch {
          /* Preserve browser error when no local fallback is available. */
        }
      }
      if (this.startup === startup) this.stop();
      throw err;
    });
    void withFallback.catch(() => {});
    return withFallback;
  }

  stop(error = new Error("Java checks restarted")) {
    this.generation++;
    this.verifying = undefined;
    this.lastVerifiedAt = 0;
    this.cancelStartup?.(error);
    this.cancelStartup = undefined;
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
    this.startup = undefined;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  cooldown() {
    if (!this.worker && !this.startup && !this.ready && !this.verifying) return;
    this.stop(new Error("Java paused while tab was inactive"));
    this.lastError = "";
    this.update(JAVA_SLEEPING_STATE, JAVA_SLEEPING_DETAIL);
  }

  private pingWorker(worker: Worker, timeoutMs = 6500): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const id = ++this.next;
      const timer = setTimeout(() => {
        if (this.worker !== worker || !this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error("Java health check timed out"));
      }, timeoutMs);
      this.pending.set(id, { resolve: () => resolve(), reject, timer });
      try {
        worker.postMessage({ id, method: "ping" });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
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
    this.update(JAVA_CHECKING_STATE, "Verifying browser Java engine…");
    let job!: Promise<void>;
    job = (async () => {
      try {
        await this.pingWorker(worker, 6500);
        if (this.generation !== gen || this.worker !== worker) return;
        this.ready = true;
        this.lastVerifiedAt = Date.now();
        this.lastError = "";
        this.update("Java ready", DEFAULT_JAVA_DETAIL);
      } catch (err) {
        if (this.generation !== gen) throw err;
        this.stop(new Error("Java engine unresponsive; restarting"));
        if (this.verifying === job) this.verifying = undefined;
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

  async request(
    method: string,
    data: Record<string, unknown> = {},
    signal?: AbortSignal,
  ) {
    if (signal?.aborted) throw new Error("Java request aborted");
    if (method === "restart") {
      this.stop();
      await this.prepare();
      return { ready: this.ready };
    }
    await this.prepare();
    if (signal?.aborted) throw new Error("Java request aborted");
    if (this.fallbackActive && this.fallbackTransport) {
      const { supportContext, filePath, workspaceFiles, ...rest } = data as Record<
        string,
        unknown
      > & {
        supportContext?: unknown;
        filePath?: string;
        workspaceFiles?: Record<string, string>;
      };
      const payload: Record<string, unknown> = {
        ...rest,
        ...(filePath !== undefined ? { filePath } : {}),
        ...(workspaceFiles !== undefined ? { workspaceFiles } : {}),
      };
      let map = identityCoordinateMap();
      if (typeof payload.text === "string" && supportContext !== undefined && this.documentTransform) {
        const transformed = this.documentTransform.transform({
          text: payload.text,
          filePath,
          workspaceFiles,
          hostContext: supportContext,
        });
        payload.text = transformed.text;
        map = transformed.map;
        if (payload.position && typeof payload.position === "object" && "line" in payload.position) {
          payload.position = map.toEnginePosition(payload.position as any);
        }
      }
      const res = (await this.fallbackTransport(method, payload)) as { result?: any } | undefined;
      return mapJavaResponse(method, res?.result ?? null, map);
    }
    const worker = this.worker;
    if (!worker) {
      throw new Error(this.lastError || "Java worker is not running");
    }
    const { supportContext, filePath, workspaceFiles, ...rest } = data as Record<
      string,
      unknown
    > & {
      supportContext?: unknown;
      filePath?: string;
      workspaceFiles?: Record<string, string>;
    };
    const payload: Record<string, unknown> = {
      ...rest,
      ...(filePath !== undefined ? { filePath } : {}),
      ...(workspaceFiles !== undefined ? { workspaceFiles } : {}),
    };

    let map = identityCoordinateMap();
    if (
      typeof payload.text === "string" &&
      supportContext !== undefined &&
      this.documentTransform
    ) {
      const transformed = this.documentTransform.transform({
        text: payload.text,
        filePath,
        workspaceFiles,
        hostContext: supportContext,
      });
      payload.text = transformed.text;
      map = transformed.map;
      if (method === "completion") {
        this.lastMap = map;
      }
      if (
        payload.position &&
        typeof payload.position === "object" &&
        "line" in payload.position
      ) {
        payload.position = map.toEnginePosition(payload.position as any);
      }
      if (
        payload.range &&
        typeof payload.range === "object" &&
        "start" in payload.range
      ) {
        payload.range = map.toEngineRange(payload.range as any);
      }
      if (Array.isArray(payload.diagnostics)) {
        payload.diagnostics = payload.diagnostics.map((d: any) =>
          d?.range ? { ...d, range: map.toEngineRange(d.range) } : d,
        );
      }
    }

    const activeMap = method === "resolve" ? this.lastMap : map;
    const result = await new Promise<any>((resolve, reject) => {
      const id = ++this.next;
      const timer = setTimeout(
        () => {
          if (this.worker !== worker || !this.pending.has(id)) return;
          const detail = `Java ${method} request timed out`;
          this.lastError = detail;
          this.update("Java request timed out", detail);
          this.stop(new Error(this.state));
        },
        method === "inspect" ? 50000 : method === "diagnostics" ? 30000 : 20000,
      );
      this.pending.set(id, { resolve, reject, timer });
      try {
        worker.postMessage({ id, method, ...payload });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    this.lastVerifiedAt = Date.now();
    return mapJavaResponse(method, result, activeMap);
  }
}

function unshiftCompletionItem(item: any, map: CoordinateMap) {
  if (!item || typeof item !== "object") return item;
  const out = { ...item };
  if (out.textEdit && typeof out.textEdit === "object") {
    const te = { ...out.textEdit };
    if (te.range) te.range = map.toUserRange(te.range);
    if (te.insert) te.insert = map.toUserRange(te.insert);
    if (te.replace) te.replace = map.toUserRange(te.replace);
    out.textEdit = te;
  }
  if (Array.isArray(out.additionalTextEdits)) {
    out.additionalTextEdits = out.additionalTextEdits
      .filter(
        (e: any) => !e?.range?.start || !map.isSyntheticLine(e.range.start.line),
      )
      .map((e: any) =>
        e?.range ? { ...e, range: map.toUserRange(e.range) } : e,
      );
  }
  return out;
}

function mapJavaResponse(method: string, result: any, map: CoordinateMap) {
  if (result == null) return result;
  if (method === "diagnostics" && Array.isArray(result)) {
    return result
      .filter(
        (d: any) =>
          d?.range?.start?.line === undefined ||
          !map.isSyntheticLine(d.range.start.line),
      )
      .map((d: any) => (d?.range ? { ...d, range: map.toUserRange(d.range) } : d));
  }
  if (method === "completion") {
    if (Array.isArray(result)) {
      return result.map((item) => unshiftCompletionItem(item, map));
    }
    if (Array.isArray(result?.items)) {
      return {
        ...result,
        items: result.items.map((item: any) => unshiftCompletionItem(item, map)),
      };
    }
  }
  if (method === "resolve") {
    return unshiftCompletionItem(result, map);
  }
  if (method === "codeActions" && Array.isArray(result)) {
    const uri = "file:///files/project/Solution.java";
    return result.map((action: any) => {
      const edits = action?.edit?.changes?.[uri];
      if (!Array.isArray(edits)) return action;
      return {
        ...action,
        edit: {
          ...action.edit,
          changes: {
            ...action.edit.changes,
            [uri]: edits.map((e: any) =>
              e?.range ? { ...e, range: map.toUserRange(e.range) } : e,
            ),
          },
        },
      };
    });
  }
  const mapLoc = (loc: any) => {
    if (!loc || typeof loc !== "object") return loc;
    const range = loc.range ?? loc.targetSelectionRange;
    if (!range?.start) return loc;
    if (map.isSyntheticLine(range.start.line)) {
      return {
        ...loc,
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      };
    }
    return { ...loc, range: map.toUserRange(range) };
  };
  if (method === "hover") {
    if (result?.range) {
      return map.isSyntheticLine(result.range.start.line)
        ? { ...result, range: undefined }
        : { ...result, range: map.toUserRange(result.range) };
    }
    return result;
  }
  if (method === "definition" || method === "references") {
    if (Array.isArray(result)) {
      return result
        .filter((l: any) => !l?.range?.start || !map.isSyntheticLine(l.range.start.line))
        .map(mapLoc);
    }
    return mapLoc(result);
  }
  if (method === "documentSymbols" && Array.isArray(result)) {
    const mapSym = (sym: any): any => {
      if (!sym) return null;
      const range = sym.range ?? sym.location?.range;
      if (range?.start && map.isSyntheticLine(range.start.line)) return null;
      return {
        ...sym,
        ...(sym.range ? { range: map.toUserRange(sym.range) } : {}),
        ...(sym.selectionRange
          ? { selectionRange: map.toUserRange(sym.selectionRange) }
          : {}),
        ...(Array.isArray(sym.children)
          ? { children: sym.children.map(mapSym).filter(Boolean) }
          : {}),
      };
    };
    return result.map(mapSym).filter(Boolean);
  }
  if (method === "format" && Array.isArray(result)) {
    return result
      .filter((e: any) => !e?.range?.start || !map.isSyntheticLine(e.range.start.line))
      .map((e: any) => (e?.range ? { ...e, range: map.toUserRange(e.range) } : e));
  }
  if (method === "inspect" && typeof result === "object") {
    const out = { ...result };
    if (out.hover?.range) {
      out.hover = map.isSyntheticLine(out.hover.range.start.line)
        ? { ...out.hover, range: undefined }
        : { ...out.hover, range: map.toUserRange(out.hover.range) };
    }
    if (Array.isArray(out.definition)) {
      out.definition = out.definition.map(mapLoc);
    } else if (out.definition) {
      out.definition = mapLoc(out.definition);
    }
    return out;
  }
  return result;
}
