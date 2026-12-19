import {
  extractCommentWords,
  identityCoordinateMap,
  WorkerLspEngine,
  type CoordinateMap,
  type DocumentTransform,
  type LanguageHostHooks,
  type LanguageIntelligencePlugin,
} from "@cue2code/intellisense";
import { runtimeWorkerUrl } from "@cue2code/runtimes";
import { findPythonRunnableLines, maskPythonSource } from "./runnable";
import { extractPythonDocumentSymbols } from "./symbols";

export {
  extractPythonDocumentSymbols,
  findPythonRunnableLines,
  maskPythonSource,
};

export const PYTHON_SLEEPING_STATE = "Python sleeping";
export const PYTHON_READY_STATE = "Python 3.14 ready";
export const PYTHON_UNAVAILABLE_STATE = "Python unavailable";
export const PYTHON_ERROR_RE = /unavailable|failed/i;
export const PYTHON_IDLE_STATES = new Set(["Not loaded", PYTHON_SLEEPING_STATE]);

const PY_TOKEN_RE =
  /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|#[^\r\n]*/g;

export const pythonSnippets = [
  { label: "pr", detail: "Print output", insertText: "print(${1})$0" },
  {
    label: "fori",
    detail: "Indexed range loop",
    insertText: "for ${1:i} in range(${2:n}):\n    $0",
  },
  {
    label: "dd",
    detail: "defaultdict container",
    insertText: "defaultdict(${1:list})$0",
  },
  {
    label: "dq",
    detail: "BFS deque loop",
    insertText: "q = deque([${1:start}])\nwhile q:\n    cur = q.popleft()\n    $0",
  },
  {
    label: "sl",
    detail: "SortedList import",
    insertText: "from sortedcontainers import SortedList$0",
  },
];

function unshiftEdits(edits: any[], map: CoordinateMap) {
  return edits
    .filter((e: any) => !e?.range?.start || !map.isSyntheticLine(e.range.start.line))
    .map((e: any) => (e?.range ? { ...e, range: map.toUserRange(e.range) } : e));
}

function unshiftLocations(locs: any[], map: CoordinateMap) {
  return locs
    .filter((l: any) => !l?.range?.start || !map.isSyntheticLine(l.range.start.line))
    .map((l: any) => (l?.range ? { ...l, range: map.toUserRange(l.range) } : l));
}

export function shouldOfferPythonSnippets(linePrefix: string): boolean {
  return !/\.\s*$/.test(linePrefix);
}

const PY_NOISY_STDLIB_IMPORT_RE =
  /^from\s+(?:encodings(?:\.|$)|test(?:\.|$)|idlelib(?:\.|$)|turtledemo(?:\.|$)|lib2to3(?:\.|$)|_)/;

/**
 * Ranks public Python completions ahead of keywords, normal auto-imports, privates,
 * `__dunder__` magic attributes, and noisy internal stdlib auto-imports while
 * preserving `ty_wasm`'s own scope/relevance ordering (`index`) inside each tier.
 */
export function pythonCompletionSortText(
  item: {
    label?: string;
    kind?: number;
    sortText?: string;
    detail?: string;
    additionalTextEdits?: unknown[];
  },
  index = 0,
): string {
  if (typeof item.sortText === "string" && item.sortText.length > 0) {
    return item.sortText;
  }
  const label = String(item.label ?? "");
  const detail = typeof item.detail === "string" ? item.detail : "";
  const isAutoImport =
    (Array.isArray(item.additionalTextEdits) && item.additionalTextEdits.length > 0) ||
    detail.startsWith("from ");
  const isNoisyImport = isAutoImport && PY_NOISY_STDLIB_IMPORT_RE.test(detail);
  const tier = isNoisyImport
    ? "6"
    : label.startsWith("__")
      ? "5"
      : label.startsWith("_")
        ? "4"
        : isAutoImport
          ? "3"
          : item.kind === 14
            ? "2"
            : "1";
  return `${tier}_${String(index).padStart(5, "0")}_${label.toLowerCase()}`;
}

export function unshiftPythonResponse(
  method: string,
  res: any,
  map: CoordinateMap,
  rawText: string,
) {
  if (method === "diagnostics" && res && Array.isArray(res.diagnostics)) {
    return unshiftLocations(res.diagnostics, map);
  }
  if (method === "completion" && res && Array.isArray(res.items)) {
    return res.items.map((item: any, index: number) => {
      const normalized = Array.isArray(item?.additionalTextEdits)
        ? {
            ...item,
            additionalTextEdits: unshiftEdits(item.additionalTextEdits, map),
          }
        : item;
      return {
        ...normalized,
        sortText: pythonCompletionSortText(normalized, index),
      };
    });
  }
  if ((method === "inspect" || method === "hover") && res?.hover?.range) {
    return {
      ...res,
      hover: {
        ...res.hover,
        range: map.isSyntheticLine(res.hover.range.start?.line ?? 0)
          ? undefined
          : map.toUserRange(res.hover.range),
      },
    };
  }
  if (method === "definition" || method === "references") {
    return Array.isArray(res) ? unshiftLocations(res, map) : [];
  }
  if (method === "inlayHints" && Array.isArray(res)) {
    return res
      .filter((h: any) => h?.position && !map.isSyntheticLine(h.position.line))
      .map((h: any) => ({ ...h, position: map.toUserPosition(h.position) }));
  }
  if (method === "prepareRename" && res?.range?.start) {
    return map.isSyntheticLine(res.range.start.line)
      ? null
      : { ...res, range: map.toUserRange(res.range) };
  }
  if (method === "rename" && res && Array.isArray(res.edits)) {
    return {
      ...res,
      edits: unshiftEdits(res.edits, map),
    };
  }
  if (method === "codeActions" && Array.isArray(res)) {
    return res
      .map((action: any) => ({
        ...action,
        edits: Array.isArray(action?.edits)
          ? unshiftEdits(action.edits, map)
          : [],
      }))
      .filter((action: any) => action.edits.length > 0);
  }
  if (method === "format" && Array.isArray(res)) {
    const rawLines = rawText.split("\n");
    return res.map((e: any) => {
      const shiftedNewText = String(e?.newText ?? "");
      // If a preamble was prepended, strip its formatted lines cleanly via offset detection.
      const editStart = e?.range?.start?.line ?? 0;
      if (editStart === 0 && map.isSyntheticLine(0)) {
        const prefixCheck = map.toUserPosition({ line: 100000, character: 0 });
        const preambleLineCount = Math.max(0, 100000 - prefixCheck.line);
        const formattedLines = shiftedNewText.split("\n");
        const userFormatted = formattedLines.slice(preambleLineCount).join("\n");
        return {
          range: {
            start: { line: 0, character: 0 },
            end: {
              line: Math.max(0, rawLines.length - 1),
              character: (rawLines[rawLines.length - 1] ?? "").length,
            },
          },
          newText: userFormatted,
        };
      }
      return e?.range ? { ...e, range: map.toUserRange(e.range) } : e;
    });
  }
  return res;
}

class PythonLspEngine extends WorkerLspEngine {
  override async request(
    method: string,
    data: Record<string, unknown> = {},
    signal?: AbortSignal,
  ) {
    if (method === "documentSymbols") {
      return extractPythonDocumentSymbols(String(data.text ?? ""));
    }
    return super.request(method, data, signal);
  }
}

export function createPythonEngine(
  hooks: { documentTransform?: DocumentTransform } = {},
): WorkerLspEngine {
  return new PythonLspEngine({
    name: "Python ty_wasm",
    workerUrl: runtimeWorkerUrl("/runtimes/python/lsp-worker.js"),
    readyState: PYTHON_READY_STATE,
    readyDetail: "Python 3.14 · ty_wasm + ruff-wasm browser LSP",
    warmingState: "Warming Python…",
    warmingDetail: "Starting browser ty_wasm Python 3.14 LSP…",
    checkingState: "Checking Python…",
    sleepingState: PYTHON_SLEEPING_STATE,
    sleepingDetail:
      "Paused while window was inactive · warms automatically when active",
    unavailableState: PYTHON_UNAVAILABLE_STATE,
    idleDetail: "Python 3.14 · ty_wasm browser LSP · loaded on demand",
    transformRequest(method, data) {
      const rawText = String(data.text ?? "");
      const filePath =
        typeof data.filePath === "string" ? data.filePath : "/solution.py";
      const workspaceFiles =
        (data.workspaceFiles as Record<string, string> | undefined) ??
        undefined;
      const supportContext = data.supportContext;

      const isSingleFile =
        !workspaceFiles || Object.keys(workspaceFiles).length <= 1;
      const transformed =
        supportContext !== undefined && isSingleFile && hooks.documentTransform
          ? hooks.documentTransform.transform({
              text: rawText,
              filePath,
              workspaceFiles,
              hostContext: supportContext,
            })
          : { text: rawText, map: identityCoordinateMap() };

      const pos = data.position as
        | { line: number; character: number }
        | undefined;
      const shiftedPos = pos
        ? transformed.map.toEnginePosition(pos)
        : undefined;
      const range = data.range as any;
      const shiftedRange =
        range && range.start ? transformed.map.toEngineRange(range) : undefined;

      return {
        payload: {
          path: filePath,
          content: transformed.text,
          ...(workspaceFiles ? { workspaceFiles } : {}),
          ...(shiftedPos
            ? { line: shiftedPos.line, character: shiftedPos.character }
            : {}),
          ...(shiftedRange ? { range: shiftedRange } : {}),
          ...(data.newName !== undefined ? { newName: data.newName } : {}),
        },
        unshift(res) {
          return unshiftPythonResponse(method, res, transformed.map, rawText);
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
    defaultRulerColumn: 88,
    defaultCompleteFunctionCalls: false,
    triggerCharacters: ["."],
    markerOwner: "ty_wasm",
    diagnosticsSource: "Python",
    capabilities: {
      diagnostics: true,
      completion: true,
      hover: true,
      signatureHelp: true,
      definition: true,
      references: true,
      documentSymbols: true,
      codeActions: true,
      format: true,
      inlayHints: true,
      rename: true,
    },
    snippets: pythonSnippets,
    shouldOfferSnippets: shouldOfferPythonSnippets,
    commentWordScanner: (source) =>
      extractCommentWords(source, PY_TOKEN_RE, (text) => text.startsWith("#")),
    runnableDetector: (source, filePath) => {
      if (filePath && !filePath.toLowerCase().endsWith(".py")) return [];
      return findPythonRunnableLines(source);
    },
    createEngine: (hooks) =>
      createPythonEngine({
        documentTransform:
          hooks.documentTransform ?? defaultHooks.documentTransform,
      }),
  };
}

export function createPythonRuntimePlugin() {
  return {
    id: "python",
    label: "Python 3.14 (Pyodide)",
    engineLabel: "Pyodide 3.14 (+ sortedcontainers)",
    offlineCapable: true,
    run: async () => {
      throw new Error(
        "Python runtime execution must be bound through @cue2code/runtimes or host runner.",
      );
    },
  };
}

export function createPythonPack(hooks: LanguageHostHooks = {}) {
  return {
    id: "python" as const,
    intelligence: createPythonIntelligencePlugin(hooks),
    runtime: createPythonRuntimePlugin(),
  };
}
