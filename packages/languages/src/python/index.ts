import {
  extractCommentWords,
  identityCoordinateMap,
  WorkerLspEngine,
  type DocumentTransform,
  type LanguageHostHooks,
  type LanguageIntelligencePlugin,
  type SnippetDef,
} from "@cue2code/intellisense";
import { defaultWorkerPoolRunner, type LanguageRuntimePlugin } from "@cue2code/runtimes";
import { findPythonRunnableLines, maskPythonSource } from "./runnable";

export { findPythonRunnableLines, maskPythonSource };

export const PYTHON_SLEEPING_STATE = "Python sleeping";
export const PYTHON_READY_STATE = "Python 3.14 ready";
export const PYTHON_UNAVAILABLE_STATE = "Python unavailable";
export const PYTHON_ERROR_RE = /unavailable|failed/i;
export const PYTHON_IDLE_STATES = new Set(["Not loaded", PYTHON_SLEEPING_STATE]);

const PY_TOKEN_RE =
  /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|#[^\r\n]*/g;

export const pythonSnippets: SnippetDef[] = [
  { label: "pr", detail: "Print output", insertText: "print(${1})$0" },
  { label: "fori", detail: "Indexed range loop", insertText: "for ${1:i} in range(${2:n}):\n    $0" },
  { label: "dd", detail: "defaultdict container", insertText: "defaultdict(${1:list})$0" },
  { label: "dq", detail: "BFS deque loop", insertText: "q = deque([${1:start}])\nwhile q:\n    cur = q.popleft()\n    $0" },
  { label: "sl", detail: "SortedList import", insertText: "from sortedcontainers import SortedList$0" },
];

export function createPythonEngine(
  hooks: { documentTransform?: DocumentTransform } = {},
): WorkerLspEngine {
  return new WorkerLspEngine({
    name: "Python ty_wasm",
    workerUrl: "/runtimes/python/lsp-worker.js",
    readyState: PYTHON_READY_STATE,
    readyDetail: "Python 3.14 · ty_wasm + ruff-wasm browser LSP",
    warmingState: "Warming Python…",
    warmingDetail: "Starting browser ty_wasm Python 3.14 LSP…",
    checkingState: "Checking Python…",
    sleepingState: PYTHON_SLEEPING_STATE,
    sleepingDetail: "Paused while window was inactive · warms automatically when active",
    unavailableState: PYTHON_UNAVAILABLE_STATE,
    idleDetail: "Python 3.14 · ty_wasm browser LSP · loaded on demand",
    transformRequest(method, data) {
      const rawText = String(data.text ?? "");
      const filePath = typeof data.filePath === "string" ? data.filePath : "/solution.py";
      const workspaceFiles =
        (data.workspaceFiles as Record<string, string> | undefined) ?? undefined;
      const supportContext = data.supportContext;

      const isSingleFile = !workspaceFiles || Object.keys(workspaceFiles).length <= 1;
      const transformed =
        supportContext !== undefined && isSingleFile && hooks.documentTransform
          ? hooks.documentTransform.transform({
              text: rawText,
              filePath,
              workspaceFiles,
              hostContext: supportContext,
            })
          : { text: rawText, map: identityCoordinateMap() };

      const pos = data.position as { line: number; character: number } | undefined;
      const shiftedPos = pos ? transformed.map.toEnginePosition(pos) : undefined;

      return {
        payload: {
          path: filePath,
          content: transformed.text,
          ...(workspaceFiles ? { workspaceFiles } : {}),
          ...(shiftedPos
            ? { line: shiftedPos.line, character: shiftedPos.character }
            : {}),
        },
        unshift(res) {
          if (method === "diagnostics" && res && Array.isArray(res.diagnostics)) {
            return res.diagnostics
              .filter(
                (d: any) => !transformed.map.isSyntheticLine(d?.range?.start?.line ?? 0),
              )
              .map((d: any) => ({
                ...d,
                range: transformed.map.toUserRange(d.range),
              }));
          }
          if (method === "completion" && res && Array.isArray(res.items)) {
            return res.items.map((item: any) => {
              if (!Array.isArray(item?.additionalTextEdits)) return item;
              return {
                ...item,
                additionalTextEdits: item.additionalTextEdits
                  .filter(
                    (e: any) =>
                      !transformed.map.isSyntheticLine(e?.range?.start?.line ?? 0),
                  )
                  .map((e: any) => ({
                    ...e,
                    range: transformed.map.toUserRange(e.range),
                  })),
              };
            });
          }
          if (method === "inspect" && res?.hover?.range) {
            return {
              ...res,
              hover: {
                ...res.hover,
                range: transformed.map.isSyntheticLine(
                  res.hover.range.start?.line ?? 0,
                )
                  ? undefined
                  : transformed.map.toUserRange(res.hover.range),
              },
            };
          }
          return res;
        },
      };
    },
  });
}

export function createPythonIntelligencePlugin(
  defaultHooks: LanguageHostHooks = {},
): LanguageIntelligencePlugin {
  return {
    id: "python",
    label: "Python 3.14",
    shortLabel: "Python",
    monacoLanguage: "python",
    extensions: [".py", ".pyi"],
    defaultFilename: "solution.py",
    defaultTabSize: 4,
    triggerCharacters: ["."],
    markerOwner: "ty_wasm",
    diagnosticsSource: "Python",
    capabilities: {
      diagnostics: true,
      completion: true,
      hover: true,
    },
    snippets: pythonSnippets,
    commentWordScanner: (source) =>
      extractCommentWords(source, PY_TOKEN_RE, (text) => text.startsWith("#")),
    runnableDetector: (source, filePath) => {
      if (filePath && !filePath.toLowerCase().endsWith(".py")) return [];
      return findPythonRunnableLines(source);
    },
    createEngine: (hooks) =>
      createPythonEngine({
        documentTransform: hooks.documentTransform ?? defaultHooks.documentTransform,
      }),
  };
}

export function createPythonRuntimePlugin(
  runner = defaultWorkerPoolRunner,
): LanguageRuntimePlugin {
  const engineLabel = "pyodide@314.0.8 (CPython 3.14.2)";
  return {
    id: "python",
    label: "Python 3.14 (Pyodide)",
    engineLabel,
    workerUrl: "/runtimes/python/exec-worker.js",
    hostKey: "python",
    offlineCapable: true,
    run: (req) =>
      runner.run(req, {
        workerUrl: "/runtimes/python/exec-worker.js",
        hostKey: "python",
        engineLabel,
      }),
  };
}

export function createPythonPack(hooks: LanguageHostHooks = {}) {
  return {
    id: "python" as const,
    intelligence: createPythonIntelligencePlugin(hooks),
    runtime: createPythonRuntimePlugin(),
  };
}
