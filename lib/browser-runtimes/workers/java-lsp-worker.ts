/// <reference lib="webworker" />
// Open-source OpenJDK 25 javac WasmGC Java LSP Web Worker (TeaVM 0.14.1, zero proprietary runtime).

import { JAVA_LSP_ASSET_URLS, normalizeJavaRelPath } from "@cue2code/java-lsp-wasm";
import {
  fetchCachedRuntimeAsset,
  workerRuntimeAssetUrl,
} from "../asset-cache";

export type JavaWasmAnalyzer = {
  setSdk(bytes: Int8Array): void;
  setClassIndex(json: string): void;
  setFile(path: string, content: string): void;
  deleteFile(path: string): void;
  clearFiles(): void;
  diagnosticsJson(path: string): string;
  completionJson(path: string, line: number, character: number): string;
  codeActionsJson(
    path: string,
    startLine: number,
    startChar: number,
    endLine: number,
    endChar: number,
    diagnosticsJson: string,
  ): string;
  hoverJson(path: string, line: number, character: number): string;
  signatureHelpJson(path: string, line: number, character: number): string;
  definitionJson(path: string, line: number, character: number): string;
  referencesJson(
    path: string,
    line: number,
    character: number,
    includeDeclaration: boolean,
  ): string;
  documentSymbolsJson(path: string): string;
  formatJson(path: string, tabSize: number, insertSpaces: boolean): string;
};

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

const ctx =
  typeof self !== "undefined" ? (self as DedicatedWorkerGlobalScope) : null;

const DEFAULT_PATH = "Solution.java";

function jsonOr<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Stateful request dispatcher around `JavaLspAnalyzer` (separated for unit testing without Web Workers).
 */
export function createJavaWorkerHandler(analyzer: JavaWasmAnalyzer) {
  let version = 0;
  let workspaceMode = false;
  const openDocs = new Map<string, string>();

  const syncWorkspace = (nextFilesObj: Record<string, string>, activeRel: string) => {
    const nextMap = new Map<string, string>();
    for (const [p, content] of Object.entries(nextFilesObj ?? {})) {
      if (typeof p === "string" && p.toLowerCase().endsWith(".java") && typeof content === "string") {
        nextMap.set(normalizeJavaRelPath(p), content);
      }
    }
    workspaceMode = true;
    for (const oldRel of [...openDocs.keys()]) {
      if (!nextMap.has(oldRel)) {
        openDocs.delete(oldRel);
        analyzer.deleteFile(oldRel);
      }
    }
    for (const [rel, body] of nextMap.entries()) {
      if (rel !== activeRel && openDocs.get(rel) !== body) {
        openDocs.set(rel, body);
        analyzer.setFile(rel, body);
        version++;
      }
    }
  };

  const resetWorkspaceToDefault = (text?: string) => {
    workspaceMode = false;
    for (const oldRel of [...openDocs.keys()]) {
      if (oldRel !== DEFAULT_PATH) {
        openDocs.delete(oldRel);
        analyzer.deleteFile(oldRel);
      }
    }
    const nextText = typeof text === "string" ? text : openDocs.get(DEFAULT_PATH) ?? "class Solution {}";
    if (openDocs.get(DEFAULT_PATH) !== nextText) {
      openDocs.set(DEFAULT_PATH, nextText);
      analyzer.setFile(DEFAULT_PATH, nextText);
      version++;
    }
  };

  const ensureDocSynced = (rel: string, text: string) => {
    const nextText = typeof text === "string" ? text : "";
    if (openDocs.get(rel) !== nextText) {
      openDocs.set(rel, nextText);
      analyzer.setFile(rel, nextText);
      version++;
    }
  };

  return async function handleMessage(data: any): Promise<any> {
    if (data.method === "ping") {
      const checkRel = openDocs.keys().next().value ?? DEFAULT_PATH;
      analyzer.documentSymbolsJson(checkRel);
      return { ok: true, engine: "java-lsp-wasm" };
    }

    const rel = normalizeJavaRelPath(data.filePath);
    const isDocMethod =
      data.method === "diagnostics" ||
      data.method === "change" ||
      data.method === "completion" ||
      data.method === "codeActions" ||
      data.method === "inspect" ||
      data.method === "hover" ||
      data.method === "signatureHelp" ||
      data.method === "definition" ||
      data.method === "references" ||
      data.method === "documentSymbols" ||
      data.method === "format";

    if (data.workspaceFiles && typeof data.workspaceFiles === "object") {
      syncWorkspace(data.workspaceFiles as Record<string, string>, rel);
    } else if (isDocMethod && rel === DEFAULT_PATH && workspaceMode) {
      resetWorkspaceToDefault(data.text);
    }

    if (data.method === "syncWorkspace") {
      return true;
    }
    if (data.method === "diagnostics") {
      ensureDocSynced(rel, data.text);
      return jsonOr(analyzer.diagnosticsJson(rel), []);
    }
    if (data.method === "change") {
      ensureDocSynced(rel, data.text);
      return { version };
    }
    if (data.method === "completion") {
      ensureDocSynced(rel, data.text);
      const pos = data.position ?? { line: 0, character: 0 };
      return jsonOr(
        analyzer.completionJson(rel, Number(pos.line ?? 0), Number(pos.character ?? 0)),
        { isIncomplete: false, items: [] },
      );
    }
    if (data.method === "codeActions") {
      ensureDocSynced(rel, data.text);
      const r = data.range ?? { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
      return jsonOr(
        analyzer.codeActionsJson(
          rel,
          Number(r.start?.line ?? 0),
          Number(r.start?.character ?? 0),
          Number(r.end?.line ?? 0),
          Number(r.end?.character ?? 0),
          JSON.stringify(Array.isArray(data.diagnostics) ? data.diagnostics : []),
        ),
        [],
      );
    }
    if (data.method === "hover") {
      ensureDocSynced(rel, data.text);
      const pos = data.position ?? { line: 0, character: 0 };
      return jsonOr(analyzer.hoverJson(rel, Number(pos.line ?? 0), Number(pos.character ?? 0)), null);
    }
    if (data.method === "signatureHelp") {
      ensureDocSynced(rel, data.text);
      const pos = data.position ?? { line: 0, character: 0 };
      return jsonOr(
        analyzer.signatureHelpJson(rel, Number(pos.line ?? 0), Number(pos.character ?? 0)),
        null,
      );
    }
    if (data.method === "definition") {
      ensureDocSynced(rel, data.text);
      const pos = data.position ?? { line: 0, character: 0 };
      return jsonOr(
        analyzer.definitionJson(rel, Number(pos.line ?? 0), Number(pos.character ?? 0)),
        null,
      );
    }
    if (data.method === "references") {
      ensureDocSynced(rel, data.text);
      const pos = data.position ?? { line: 0, character: 0 };
      return jsonOr(
        analyzer.referencesJson(
          rel,
          Number(pos.line ?? 0),
          Number(pos.character ?? 0),
          Boolean(data.includeDeclaration),
        ),
        [],
      );
    }
    if (data.method === "documentSymbols") {
      ensureDocSynced(rel, data.text);
      return jsonOr(analyzer.documentSymbolsJson(rel), []);
    }
    if (data.method === "format") {
      ensureDocSynced(rel, data.text);
      return jsonOr(
        analyzer.formatJson(
          rel,
          Number(data.options?.tabSize ?? 4),
          data.options?.insertSpaces !== false,
        ),
        [],
      );
    }
    if (data.method === "inspect") {
      const previousDoc = openDocs.get(rel);
      const pos = data.position ?? { line: 0, character: 0 };
      try {
        ensureDocSynced(rel, data.text);
        const l = Number(pos.line ?? 0);
        const c = Number(pos.character ?? 0);
        return {
          hover: jsonOr(analyzer.hoverJson(rel, l, c), null),
          signatures: jsonOr(analyzer.signatureHelpJson(rel, l, c), null),
          definition: jsonOr(analyzer.definitionJson(rel, l, c), null),
        };
      } finally {
        if (previousDoc !== undefined && previousDoc !== data.text) {
          ensureDocSynced(rel, previousDoc);
        }
      }
    }
    if (data.method === "resolve") {
      return data.item ?? null;
    }

    throw new Error(`Unsupported Java LSP method: ${String(data.method)}`);
  };
}

if (ctx) {
  const emit = (type: string, detail: Record<string, unknown> = {}) =>
    ctx.postMessage({ type, ...detail });

  let lastStage = "runtime";
  let fatalEmitted = false;
  let handlerPromise: Promise<(data: any) => Promise<any>> | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const emitFatal = (error: unknown) => {
    if (fatalEmitted) return;
    fatalEmitted = true;
    const raw = error instanceof Error ? error.message : String(error ?? "Unknown Java error");
    const msg = `${raw} (stage: ${lastStage})`;
    emit("error", { message: msg.length > 320 ? `${msg.slice(0, 317)}…` : msg });
  };

  const ready = (async () => {
    lastStage = "wasm-fetch";
    emit("status", { message: "Loading Java 25 WasmGC compiler…" });
    const origin = self.location?.origin ?? "";
    const abs = (p: string) =>
      /^https?:\/\//i.test(p) ? p : origin && origin !== "null" ? `${origin}${p}` : p;
    const runtimeJsUrl = workerRuntimeAssetUrl(JAVA_LSP_ASSET_URLS.runtimeJs);
    const wasmUrl = workerRuntimeAssetUrl(JAVA_LSP_ASSET_URLS.wasm);
    const sdkStubsUrl = workerRuntimeAssetUrl(JAVA_LSP_ASSET_URLS.sdkStubs);
    const classIndexUrl = workerRuntimeAssetUrl(JAVA_LSP_ASSET_URLS.classIndex);

    const [runtimeMod, wasmRes, stubsRes, indexRes] = await Promise.all([
      dynamicImport(abs(runtimeJsUrl)),
      fetchCachedRuntimeAsset(wasmUrl),
      fetchCachedRuntimeAsset(sdkStubsUrl),
      fetchCachedRuntimeAsset(classIndexUrl),
    ]);
    if (!wasmRes.ok) {
      throw new Error(`Failed to fetch ${wasmUrl} (${wasmRes.status})`);
    }
    if (!stubsRes.ok) {
      throw new Error(`Failed to fetch ${sdkStubsUrl} (${stubsRes.status})`);
    }
    if (!indexRes.ok) {
      throw new Error(`Failed to fetch ${classIndexUrl} (${indexRes.status})`);
    }

    lastStage = "wasm-init";
    emit("status", { message: "Initializing OpenJDK 25 javac…" });
    const [wasmBuf, stubsBuf, indexText] = await Promise.all([
      wasmRes.arrayBuffer(),
      stubsRes.arrayBuffer(),
      indexRes.text(),
    ]);

    const rt = await runtimeMod.load(wasmBuf, {
      installImports(imports: Record<string, any>) {
        imports.teavmConsole = {
          readStdin() {
            return -1;
          },
          putcharStderr() {},
          putcharStdout() {},
        };
      },
    });
    const analyzer: JavaWasmAnalyzer = rt.exports.createAnalyzer();
    analyzer.setSdk(new Int8Array(stubsBuf));
    analyzer.setClassIndex(indexText);

    lastStage = "warmup";
    emit("status", { message: "Warming Java index…" });
    analyzer.setFile(
      DEFAULT_PATH,
      "import java.util.*; class Solution { void warm(){ new ArrayList<String>().size(); } }",
    );
    analyzer.diagnosticsJson(DEFAULT_PATH);

    lastStage = "ready";
    const handler = createJavaWorkerHandler(analyzer);
    emit("ready");
    return handler;
  })();

  handlerPromise = ready;
  ready.catch((err) => {
    emitFatal(err);
    throw err;
  });

  ctx.onmessage = (event: MessageEvent) => {
    const data = event.data;
    queue = queue
      .catch(() => {})
      .then(async () => {
        try {
          const handle = await handlerPromise!;
          const result = await handle(data);
          ctx.postMessage({ id: data.id, result });
        } catch (err) {
          ctx.postMessage({
            id: data.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });
  };
}

export {};
