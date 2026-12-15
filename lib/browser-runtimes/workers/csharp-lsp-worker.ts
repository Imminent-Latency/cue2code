/// <reference lib="webworker" />
// Zero-companion C# 14 (.NET 10 Roslyn) Language Server Web Worker.

import { normalizeCSharpRelPath } from "@cue2code/dotnet-wasm";
import { ensureDotNetAnalyzer } from "./csharp-runtime";

export type CSharpWasmAnalyzer = {
  SetFile(path: string, content: string): void;
  DeleteFile(path: string): void;
  ClearFiles(): void;
  DiagnosticsJson(path: string): string;
  CompletionJson(path: string, line: number, character: number): string;
  CodeActionsJson(
    path: string,
    startLine: number,
    startChar: number,
    endLine: number,
    endChar: number,
    diagnosticsJson: string,
  ): string;
  HoverJson(path: string, line: number, character: number): string;
  SignatureHelpJson(path: string, line: number, character: number): string;
  DefinitionJson(path: string, line: number, character: number): string;
  ReferencesJson(
    path: string,
    line: number,
    character: number,
    includeDeclaration: boolean,
  ): string;
  DocumentSymbolsJson(path: string): string;
  FormatJson(path: string, tabSize: number, insertSpaces: boolean): string;
};

const ctx =
  typeof self !== "undefined" ? (self as DedicatedWorkerGlobalScope) : null;

const DEFAULT_PATH = "Solution.cs";

function jsonOr<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Stateful request dispatcher around Roslyn `DotNetWasmExports` (separated for unit testing).
 */
export function createCSharpWorkerHandler(analyzer: CSharpWasmAnalyzer) {
  let version = 0;
  let workspaceMode = false;
  const openDocs = new Map<string, string>();

  const syncWorkspace = (
    nextFilesObj: Record<string, string>,
    activeRel: string,
  ) => {
    const nextMap = new Map<string, string>();
    for (const [p, content] of Object.entries(nextFilesObj ?? {})) {
      if (
        typeof p === "string" &&
        p.toLowerCase().endsWith(".cs") &&
        typeof content === "string"
      ) {
        nextMap.set(normalizeCSharpRelPath(p), content);
      }
    }
    workspaceMode = true;
    for (const oldRel of [...openDocs.keys()]) {
      if (!nextMap.has(oldRel)) {
        openDocs.delete(oldRel);
        analyzer.DeleteFile(oldRel);
      }
    }
    for (const [rel, body] of nextMap.entries()) {
      if (rel !== activeRel && openDocs.get(rel) !== body) {
        openDocs.set(rel, body);
        analyzer.SetFile(rel, body);
        version++;
      }
    }
  };

  const resetWorkspaceToDefault = (text?: string) => {
    workspaceMode = false;
    for (const oldRel of [...openDocs.keys()]) {
      if (oldRel !== DEFAULT_PATH) {
        openDocs.delete(oldRel);
        analyzer.DeleteFile(oldRel);
      }
    }
    const nextText =
      typeof text === "string"
        ? text
        : openDocs.get(DEFAULT_PATH) ?? "class Solution {}";
    if (openDocs.get(DEFAULT_PATH) !== nextText) {
      openDocs.set(DEFAULT_PATH, nextText);
      analyzer.SetFile(DEFAULT_PATH, nextText);
      version++;
    }
  };

  const ensureDocSynced = (rel: string, text: string) => {
    const nextText = typeof text === "string" ? text : "";
    if (openDocs.get(rel) !== nextText) {
      openDocs.set(rel, nextText);
      analyzer.SetFile(rel, nextText);
      version++;
    }
  };

  return async function handleMessage(data: any): Promise<any> {
    if (data.method === "ping") {
      const checkRel = openDocs.keys().next().value ?? DEFAULT_PATH;
      analyzer.DocumentSymbolsJson(checkRel);
      return { ok: true, engine: "dotnet-wasm" };
    }

    const rel = normalizeCSharpRelPath(data.filePath);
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
      return jsonOr(analyzer.DiagnosticsJson(rel), []);
    }
    if (data.method === "change") {
      ensureDocSynced(rel, data.text);
      return { version };
    }
    if (data.method === "completion") {
      ensureDocSynced(rel, data.text);
      const pos = data.position ?? { line: 0, character: 0 };
      return jsonOr(
        analyzer.CompletionJson(
          rel,
          Number(pos.line ?? 0),
          Number(pos.character ?? 0),
        ),
        { isIncomplete: false, items: [] },
      );
    }
    if (data.method === "codeActions") {
      ensureDocSynced(rel, data.text);
      const r = data.range ?? {
        start: { line: 0, character: 0 },
        end: { line: 0, character: 0 },
      };
      return jsonOr(
        analyzer.CodeActionsJson(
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
      return jsonOr(
        analyzer.HoverJson(rel, Number(pos.line ?? 0), Number(pos.character ?? 0)),
        null,
      );
    }
    if (data.method === "signatureHelp") {
      ensureDocSynced(rel, data.text);
      const pos = data.position ?? { line: 0, character: 0 };
      return jsonOr(
        analyzer.SignatureHelpJson(
          rel,
          Number(pos.line ?? 0),
          Number(pos.character ?? 0),
        ),
        null,
      );
    }
    if (data.method === "definition") {
      ensureDocSynced(rel, data.text);
      const pos = data.position ?? { line: 0, character: 0 };
      return jsonOr(
        analyzer.DefinitionJson(
          rel,
          Number(pos.line ?? 0),
          Number(pos.character ?? 0),
        ),
        [],
      );
    }
    if (data.method === "references") {
      ensureDocSynced(rel, data.text);
      const pos = data.position ?? { line: 0, character: 0 };
      return jsonOr(
        analyzer.ReferencesJson(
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
      return jsonOr(analyzer.DocumentSymbolsJson(rel), []);
    }
    if (data.method === "format") {
      ensureDocSynced(rel, data.text);
      return jsonOr(
        analyzer.FormatJson(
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
          hover: jsonOr(analyzer.HoverJson(rel, l, c), null),
          signatures: jsonOr(analyzer.SignatureHelpJson(rel, l, c), null),
          definition: jsonOr(analyzer.DefinitionJson(rel, l, c), []),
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

    throw new Error(`Unsupported C# LSP method: ${String(data.method)}`);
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
    const raw =
      error instanceof Error
        ? error.message
        : String(error ?? "Unknown C# error");
    const msg = `${raw} (stage: ${lastStage})`;
    emit("error", { message: msg.length > 320 ? `${msg.slice(0, 317)}…` : msg });
  };

  const ready = (async () => {
    lastStage = "wasm-init";
    const analyzer = await ensureDotNetAnalyzer((message) => {
      emit("status", { message });
    });

    lastStage = "warmup";
    emit("status", { message: "Warming Roslyn C# 14 engine…" });
    analyzer.SetFile(
      DEFAULT_PATH,
      "using System.Collections.Generic;\nclass Solution { void Warm() { var list = new List<int>(); list.Add(1); } }",
    );
    analyzer.DiagnosticsJson(DEFAULT_PATH);

    lastStage = "ready";
    const handler = createCSharpWorkerHandler(analyzer);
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
