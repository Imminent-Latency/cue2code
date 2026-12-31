import {
  detectReactComponentName,
  extractReactComponentPath,
  extractSyncSourceLocation,
  resolveElementSourceLocation,
  type LoadedSourceMap,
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

const INSTALLED_MARKER = "__pageToolsExtMainProbeInstalled__";

function resolveEventElement(event: Event): Element | null {
  if (typeof event.composedPath === "function") {
    const first = event.composedPath()[0];
    if (first && typeof first === "object" && "tagName" in first) {
      return first as Element;
    }
  }
  const target = event.target;
  if (target && typeof target === "object" && "tagName" in target) {
    return target as Element;
  }
  return null;
}

export function installMainProbe(
  doc: Document = document,
  options: { fetchImpl?: typeof fetch } = {},
): () => void {
  const host = doc as unknown as Record<string, unknown>;
  if (host[INSTALLED_MARKER]) {
    return () => {};
  }
  host[INSTALLED_MARKER] = true;

  const sourceMapCache = new Map<string, Promise<LoadedSourceMap | null>>();

  const onSyncProbe = (event: Event) => {
    const root = doc.documentElement;
    if (!root) return;
    const target = resolveEventElement(event);
    if (!target) {
      root.setAttribute(
        SYNC_PROBE_RES_ATTR,
        JSON.stringify({ componentPath: [] } satisfies SyncProbeResult),
      );
      return;
    }

    const componentName = detectReactComponentName(target);
    const componentPath = extractReactComponentPath(target);
    const sourceLocation = extractSyncSourceLocation(target);
    const payload: SyncProbeResult = {
      ...(componentName ? { componentName } : {}),
      componentPath,
      ...(sourceLocation ? { sourceLocation } : {}),
    };
    try {
      root.setAttribute(SYNC_PROBE_RES_ATTR, JSON.stringify(payload));
    } catch {
      /* Ignore serialization errors on exotic host objects. */
    }
  };

  const onAsyncProbe = (event: Event) => {
    const root = doc.documentElement;
    if (!root) return;
    const reqId = root.getAttribute(ASYNC_PROBE_REQ_ATTR);
    root.removeAttribute(ASYNC_PROBE_REQ_ATTR);
    if (!reqId) return;

    const target = resolveEventElement(event);
    if (!target) {
      const emptyRes: AsyncProbeResponse = { reqId };
      root.setAttribute(ASYNC_PROBE_RES_ATTR, JSON.stringify(emptyRes));
      doc.dispatchEvent(new Event(ASYNC_PROBE_RES_EVENT));
      return;
    }

    void resolveElementSourceLocation(target, {
      fetchImpl: options.fetchImpl,
      cache: sourceMapCache,
    })
      .then((sourceLocation) => {
        const res: AsyncProbeResponse = {
          reqId,
          ...(sourceLocation ? { sourceLocation } : {}),
        };
        root.setAttribute(ASYNC_PROBE_RES_ATTR, JSON.stringify(res));
        doc.dispatchEvent(new Event(ASYNC_PROBE_RES_EVENT));
      })
      .catch(() => {
        const res: AsyncProbeResponse = { reqId };
        root.setAttribute(ASYNC_PROBE_RES_ATTR, JSON.stringify(res));
        doc.dispatchEvent(new Event(ASYNC_PROBE_RES_EVENT));
      });
  };

  doc.addEventListener(SYNC_PROBE_EVENT, onSyncProbe, true);
  doc.addEventListener(ASYNC_PROBE_EVENT, onAsyncProbe, true);

  return () => {
    doc.removeEventListener(SYNC_PROBE_EVENT, onSyncProbe, true);
    doc.removeEventListener(ASYNC_PROBE_EVENT, onAsyncProbe, true);
    delete host[INSTALLED_MARKER];
  };
}

if (typeof document !== "undefined") {
  installMainProbe(document);
}
