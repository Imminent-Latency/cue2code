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

type Waiter = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
export class JavaEngine {
  worker?: Worker;
  state = "Not loaded";
  ready = false;
  startup?: Promise<void>;
  next = 0;
  pending = new Map<number, Waiter>();
  listeners = new Set<() => void>();
  private cancelStartup?: (error: Error) => void;
  private lastWrap: Pick<JavaWrapResult, "insertLine" | "addedLines"> = {
    insertLine: 0,
    addedLines: 0,
  };
  update(state: string) {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
  prepare() {
    if (this.startup) return this.startup;
    const startup = new Promise<void>((resolve, reject) => {
      this.update("Warming Java…");
      this.worker = new Worker("/java/worker.js");
      const timeout = setTimeout(() => {
        this.update("Java took too long to start");
        reject(new Error(this.state));
        this.stop();
      }, 90000);
      this.cancelStartup = (error) => {
        clearTimeout(timeout);
        reject(error);
      };
      this.worker.onmessage = ({ data }) => {
        if (data.type === "status") this.update(data.message);
        if (data.type === "ready") {
          clearTimeout(timeout);
          this.ready = true;
          this.cancelStartup = undefined;
          this.update("Java ready");
          resolve();
        }
        if (data.type === "error") {
          clearTimeout(timeout);
          this.update("Java unavailable");
          reject(new Error(data.message));
          for (const p of this.pending.values()) {
            clearTimeout(p.timer);
            p.reject(new Error(data.message));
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
      this.worker.onerror = () => {
        clearTimeout(timeout);
        this.update("Java worker could not load");
        reject(new Error(this.state));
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
  async request(method: string, data: Record<string, unknown>) {
    await this.prepare();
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
          this.update("Java request timed out");
          this.stop(new Error(this.state));
        },
        method === "inspect" ? 50000 : 20000,
      );
      this.pending.set(id, { resolve, reject, timer });
      this.worker!.postMessage({ id, method, ...payload });
    });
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
