"use client";
import {
  isSyntheticJavaLine,
  shiftJavaPosition,
  shiftJavaRange,
  unshiftJavaRange,
  wrapJavaForLsp,
  type JavaWrapResult,
  type SupportContext,
} from "./leetcode-support";

export const DEFAULT_JAVA_DETAIL =
  "Java 25 preview API profile · runtime downloaded on demand";
export const JAVA_SLEEPING_STATE = "Java sleeping";
export const JAVA_SLEEPING_DETAIL =
  "Paused while window was inactive · warms automatically when active";
export const JAVA_CHECKING_STATE = "Checking Java…";

type Waiter = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
export class JavaEngine {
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
  private lastWrap: Pick<JavaWrapResult, "insertLine" | "addedLines"> = {
    insertLine: 0,
    addedLines: 0,
  };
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
      this.update("Warming Java…", "Starting browser JVM worker…");
      const worker = new Worker("/java/worker.js");
      this.worker = worker;
      const timeout = setTimeout(() => {
        if (this.worker !== worker) return;
        const detail = `Timed out after 120s during: ${this.state}`;
        this.lastError = detail;
        console.error("[java-engine] startup timeout:", detail);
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
          console.error("[java-engine] worker error:", message);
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
        console.error("[java-engine] worker load error:", detail);
        this.update("Java worker could not load", detail);
        reject(new Error(detail));
        this.stop();
      };
    });
    this.startup = startup;
    void startup.catch(() => {
      if (this.startup === startup) this.stop();
    });
    return startup;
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
        console.warn("[java-engine] health check failed; restarting worker:", err);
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
  async request(method: string, data: Record<string, unknown> = {}) {
    await this.prepare();
    const worker = this.worker;
    if (!worker) {
      throw new Error(this.lastError || "Java worker is not running");
    }
    const { supportContext, filePath, workspaceFiles, ...rest } = data as Record<
      string,
      unknown
    > & {
      supportContext?: SupportContext;
      filePath?: string;
      workspaceFiles?: Record<string, string>;
    };
    const payload: Record<string, unknown> = {
      ...rest,
      ...(filePath !== undefined ? { filePath } : {}),
      ...(workspaceFiles !== undefined ? { workspaceFiles } : {}),
    };
    let wrap: JavaWrapResult = {
      text: "",
      insertLine: 0,
      addedLines: 0,
      definedTypes: [],
    };
    if (typeof payload.text === "string" && supportContext) {
      wrap = wrapJavaForLsp(payload.text, supportContext);
      payload.text = wrap.text;
      if (method === "completion") {
        this.lastWrap = {
          insertLine: wrap.insertLine,
          addedLines: wrap.addedLines,
        };
      }
      if (wrap.addedLines > 0) {
        if (
          payload.position &&
          typeof payload.position === "object" &&
          "line" in payload.position
        ) {
          payload.position = shiftJavaPosition(
            payload.position as any,
            wrap.insertLine,
            wrap.addedLines,
          );
        }
        if (
          payload.range &&
          typeof payload.range === "object" &&
          "start" in payload.range
        ) {
          payload.range = shiftJavaRange(
            payload.range as any,
            wrap.insertLine,
            wrap.addedLines,
          );
        }
        if (Array.isArray(payload.diagnostics)) {
          payload.diagnostics = payload.diagnostics.map((d: any) =>
            d?.range
              ? {
                  ...d,
                  range: shiftJavaRange(d.range, wrap.insertLine, wrap.addedLines),
                }
              : d,
          );
        }
      }
    }
    const activeWrap =
      method === "resolve"
        ? this.lastWrap
        : { insertLine: wrap.insertLine, addedLines: wrap.addedLines };
    const result = await new Promise<any>((resolve, reject) => {
      const id = ++this.next;
      const timer = setTimeout(
        () => {
          if (this.worker !== worker || !this.pending.has(id)) return;
          const detail = `Java ${method} request timed out`;
          this.lastError = detail;
          console.error("[java-engine]", detail);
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
    return mapJavaResponse(method, result, activeWrap);
  }
}

function unshiftCompletionItem(
  item: any,
  insertLine: number,
  addedLines: number,
) {
  if (!item || typeof item !== "object" || addedLines <= 0) return item;
  const out = { ...item };
  if (out.textEdit && typeof out.textEdit === "object") {
    const te = { ...out.textEdit };
    if (te.range) te.range = unshiftJavaRange(te.range, insertLine, addedLines);
    if (te.insert) te.insert = unshiftJavaRange(te.insert, insertLine, addedLines);
    if (te.replace) {
      te.replace = unshiftJavaRange(te.replace, insertLine, addedLines);
    }
    out.textEdit = te;
  }
  if (Array.isArray(out.additionalTextEdits)) {
    out.additionalTextEdits = out.additionalTextEdits
      .filter(
        (e: any) =>
          !e?.range?.start ||
          !isSyntheticJavaLine(e.range.start.line, insertLine, addedLines),
      )
      .map((e: any) =>
        e?.range
          ? { ...e, range: unshiftJavaRange(e.range, insertLine, addedLines) }
          : e,
      );
  }
  return out;
}

function mapJavaResponse(
  method: string,
  result: any,
  wrap: { insertLine: number; addedLines: number },
) {
  const { insertLine, addedLines } = wrap;
  if (addedLines <= 0 || result == null) return result;
  if (method === "diagnostics" && Array.isArray(result)) {
    return result
      .filter(
        (d: any) =>
          d?.range?.start?.line === undefined ||
          !isSyntheticJavaLine(d.range.start.line, insertLine, addedLines),
      )
      .map((d: any) =>
        d?.range
          ? { ...d, range: unshiftJavaRange(d.range, insertLine, addedLines) }
          : d,
      );
  }
  if (method === "completion") {
    if (Array.isArray(result)) {
      return result.map((item) =>
        unshiftCompletionItem(item, insertLine, addedLines),
      );
    }
    if (Array.isArray(result?.items)) {
      return {
        ...result,
        items: result.items.map((item: any) =>
          unshiftCompletionItem(item, insertLine, addedLines),
        ),
      };
    }
  }
  if (method === "resolve") {
    return unshiftCompletionItem(result, insertLine, addedLines);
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
              e?.range
                ? { ...e, range: unshiftJavaRange(e.range, insertLine, addedLines) }
                : e,
            ),
          },
        },
      };
    });
  }
  if (method === "inspect" && typeof result === "object") {
    const out = { ...result };
    if (out.hover?.range) {
      out.hover = isSyntheticJavaLine(
        out.hover.range.start.line,
        insertLine,
        addedLines,
      )
        ? { ...out.hover, range: undefined }
        : {
            ...out.hover,
            range: unshiftJavaRange(out.hover.range, insertLine, addedLines),
          };
    }
    const mapDef = (loc: any) => {
      if (!loc || typeof loc !== "object" || !loc.range?.start) return loc;
      if (isSyntheticJavaLine(loc.range.start.line, insertLine, addedLines)) {
        return {
          ...loc,
          range: {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 0 },
          },
        };
      }
      return {
        ...loc,
        range: unshiftJavaRange(loc.range, insertLine, addedLines),
      };
    };
    if (Array.isArray(out.definition)) {
      out.definition = out.definition.map(mapDef);
    } else if (out.definition) {
      out.definition = mapDef(out.definition);
    }
    return out;
  }
  return result;
}
let engine: JavaEngine | undefined;
export function java() {
  return (engine ??= new JavaEngine());
}
