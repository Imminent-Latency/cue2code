import type {
  ElementSourceLocation,
  FrameworkInspectorHooks,
} from "@cue2code/page-tools";
import {
  ASYNC_PROBE_EVENT,
  ASYNC_PROBE_REQ_ATTR,
  ASYNC_PROBE_RES_ATTR,
  ASYNC_PROBE_RES_EVENT,
  SYNC_PROBE_EVENT,
  SYNC_PROBE_RES_ATTR,
  type AsyncProbeResponse,
  type SyncProbeResult,
} from "./protocol";

const SYNC_CACHE_TTL_MS = 1500;
const ASYNC_TIMEOUT_MS = 4000;

type SyncCacheEntry = {
  result: SyncProbeResult;
  ts: number;
};

type PendingAsyncProbe = {
  resolve: (loc: ElementSourceLocation | undefined) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type MainWorldProbeHooks = FrameworkInspectorHooks & {
  dispose: () => void;
};

function parseSyncProbeResult(raw: string | null): SyncProbeResult {
  if (!raw) return { componentPath: [] };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return { componentPath: [] };
    }
    const rec = parsed as Record<string, unknown>;
    const componentName =
      typeof rec.componentName === "string" && rec.componentName
        ? rec.componentName
        : undefined;
    const componentPath = Array.isArray(rec.componentPath)
      ? rec.componentPath.filter((v): v is string => typeof v === "string")
      : [];
    const rawLoc = rec.sourceLocation;
    let sourceLocation: ElementSourceLocation | undefined;
    if (rawLoc && typeof rawLoc === "object") {
      const locRec = rawLoc as Record<string, unknown>;
      if (typeof locRec.filePath === "string" && locRec.filePath) {
        sourceLocation = {
          filePath: locRec.filePath,
          ...(typeof locRec.line === "number" ? { line: locRec.line } : {}),
          ...(typeof locRec.column === "number" ? { column: locRec.column } : {}),
          ...(typeof locRec.componentName === "string"
            ? { componentName: locRec.componentName }
            : {}),
        };
      }
    }
    return {
      ...(componentName ? { componentName } : {}),
      componentPath,
      ...(sourceLocation ? { sourceLocation } : {}),
    };
  } catch {
    return { componentPath: [] };
  }
}

export function createMainWorldProbeHooks(
  doc: Document = document,
): MainWorldProbeHooks {
  const syncCache = new WeakMap<Element, SyncCacheEntry>();
  const pendingAsync = new Map<string, PendingAsyncProbe>();
  let seq = 0;

  const onAsyncResponse = () => {
    const root = doc.documentElement;
    if (!root) return;
    const raw = root.getAttribute(ASYNC_PROBE_RES_ATTR);
    root.removeAttribute(ASYNC_PROBE_RES_ATTR);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as AsyncProbeResponse;
      if (!parsed?.reqId) return;
      const pending = pendingAsync.get(parsed.reqId);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingAsync.delete(parsed.reqId);
      pending.resolve(parsed.sourceLocation);
    } catch {
      /* Ignore malformed async probe responses. */
    }
  };

  doc.addEventListener(ASYNC_PROBE_RES_EVENT, onAsyncResponse, true);

  const probeSync = (element: Element): SyncProbeResult => {
    const now = Date.now();
    const cached = syncCache.get(element);
    if (cached && now - cached.ts < SYNC_CACHE_TTL_MS) {
      return cached.result;
    }

    const root = doc.documentElement;
    if (!root || typeof element.dispatchEvent !== "function") {
      return { componentPath: [] };
    }

    root.removeAttribute(SYNC_PROBE_RES_ATTR);
    try {
      element.dispatchEvent(
        new Event(SYNC_PROBE_EVENT, { bubbles: true, composed: true }),
      );
    } catch {
      return { componentPath: [] };
    }
    const raw = root.getAttribute(SYNC_PROBE_RES_ATTR);
    root.removeAttribute(SYNC_PROBE_RES_ATTR);
    const result = parseSyncProbeResult(raw);
    syncCache.set(element, { result, ts: now });
    return result;
  };

  return {
    detectComponentName: (element) => probeSync(element).componentName,
    extractComponentPath: (element) => probeSync(element).componentPath,
    extractSyncSourceLocation: (element) => probeSync(element).sourceLocation,
    resolveSourceLocation: (element) => {
      const syncLoc = probeSync(element).sourceLocation;
      if (syncLoc && syncLoc.line !== undefined) {
        return Promise.resolve(syncLoc);
      }
      const root = doc.documentElement;
      if (!root || typeof element.dispatchEvent !== "function") {
        return Promise.resolve(syncLoc);
      }

      const reqId = `pt-probe-${Date.now()}-${++seq}`;
      return new Promise<ElementSourceLocation | undefined>((resolve) => {
        const timer = setTimeout(() => {
          pendingAsync.delete(reqId);
          resolve(syncLoc);
        }, ASYNC_TIMEOUT_MS);
        pendingAsync.set(reqId, {
          resolve: (resolved) => resolve(resolved ?? syncLoc),
          timer,
        });
        root.setAttribute(ASYNC_PROBE_REQ_ATTR, reqId);
        try {
          element.dispatchEvent(
            new Event(ASYNC_PROBE_EVENT, { bubbles: true, composed: true }),
          );
        } catch {
          clearTimeout(timer);
          pendingAsync.delete(reqId);
          resolve(syncLoc);
        }
      });
    },
    dispose: () => {
      doc.removeEventListener(ASYNC_PROBE_RES_EVENT, onAsyncResponse, true);
      for (const pending of pendingAsync.values()) {
        clearTimeout(pending.timer);
        pending.resolve(undefined);
      }
      pendingAsync.clear();
    },
  };
}
