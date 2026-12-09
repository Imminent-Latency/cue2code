import {
  extractCommentWords,
  identityCoordinateMap,
  isCStyleComment,
  WorkerLspEngine,
  type DocumentTransform,
  type LanguageHostHooks,
  type LanguageIntelligencePlugin,
  type SnippetDef,
} from "@cue2code/intellisense";
import { defaultWorkerPoolRunner, type LanguageRuntimePlugin } from "@cue2code/runtimes";
import { findRustRunnableLines, maskRustSource } from "./runnable";

export { findRustRunnableLines, maskRustSource };

export const RUST_SLEEPING_STATE = "Rust sleeping";
export const RUST_READY_STATE = "Rust ready";
export const RUST_UNAVAILABLE_STATE = "Rust unavailable";

const RUST_TOKEN_RE =
  /r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})|[^'\\\r\n])'|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;

export const rustSnippets: SnippetDef[] = [
  { label: "pr", detail: "println! output", insertText: 'println!("${1:{}}", ${2});$0' },
  {
    label: "fori",
    detail: "Range loop",
    insertText: "for ${1:i} in 0..${2:n} {\n    $0\n}",
  },
  {
    label: "minheap",
    detail: "Min-heap using BinaryHeap<Reverse<T>>",
    insertText: "let mut heap = BinaryHeap::new();\nheap.push(Reverse(${1:val}));$0",
  },
];

export function createRustEngine(
  hooks: { documentTransform?: DocumentTransform } = {},
): WorkerLspEngine {
  return new WorkerLspEngine({
    name: "Rust LSP",
    workerUrl: "/runtimes/rust/lsp-worker.js",
    readyState: RUST_READY_STATE,
    readyDetail: "Rust 2024 · stdlib completions, hover & syntax diagnostics",
    warmingState: "Warming Rust…",
    warmingDetail: "Starting browser Rust language service…",
    checkingState: "Checking Rust…",
    sleepingState: RUST_SLEEPING_STATE,
    sleepingDetail: "Paused while window was inactive · warms automatically when active",
    unavailableState: RUST_UNAVAILABLE_STATE,
    idleDetail: "Rust 2024 · browser stdlib LSP (MIT OR Apache-2.0)",
    transformRequest(method, data) {
      const rawText = String(data.text ?? "");
      const workspaceFiles =
        (data.workspaceFiles as Record<string, string> | undefined) ?? undefined;
      const supportContext = data.supportContext;

      const isSingleFile = !workspaceFiles || Object.keys(workspaceFiles).length <= 1;
      const transformed =
        supportContext !== undefined && isSingleFile && hooks.documentTransform
          ? hooks.documentTransform.transform({
              text: rawText,
              workspaceFiles,
              hostContext: supportContext,
            })
          : { text: rawText, map: identityCoordinateMap() };

      const pos = data.position as { line: number; character: number } | undefined;
      const shiftedPos = pos ? transformed.map.toEnginePosition(pos) : undefined;

      return {
        payload: {
          content: transformed.text,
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
            return res.items;
          }
          return res;
        },
      };
    },
  });
}

export function createRustIntelligencePlugin(
  defaultHooks: LanguageHostHooks = {},
): LanguageIntelligencePlugin {
  return {
    id: "rust",
    label: "Rust (2024)",
    shortLabel: "Rust",
    monacoLanguage: "rust",
    extensions: [".rs"],
    defaultFilename: "solution.rs",
    defaultTabSize: 4,
    triggerCharacters: [".", ":"],
    markerOwner: "rust_lsp",
    diagnosticsSource: "Rust",
    capabilities: {
      diagnostics: true,
      completion: true,
      hover: true,
    },
    snippets: rustSnippets,
    commentWordScanner: (source) =>
      extractCommentWords(source, RUST_TOKEN_RE, isCStyleComment),
    runnableDetector: (source, filePath) => {
      if (filePath && !filePath.toLowerCase().endsWith(".rs")) return [];
      return findRustRunnableLines(source);
    },
    createEngine: (hooks) =>
      createRustEngine({
        documentTransform: hooks.documentTransform ?? defaultHooks.documentTransform,
      }),
  };
}

export function createRustRuntimePlugin(
  runner = defaultWorkerPoolRunner,
): LanguageRuntimePlugin {
  const engineLabel = "wasm-rustc WASI fallback";
  return {
    id: "rust",
    label: "Rust (Local / WASI fallback)",
    engineLabel,
    workerUrl: "/runtimes/rust/exec-worker.js",
    hostKey: "rust",
    offlineCapable: false,
    run: (req) =>
      runner.run(req, {
        workerUrl: "/runtimes/rust/exec-worker.js",
        hostKey: "rust",
        engineLabel,
      }),
  };
}

export function createRustPack(hooks: LanguageHostHooks = {}) {
  return {
    id: "rust" as const,
    intelligence: createRustIntelligencePlugin(hooks),
    runtime: createRustRuntimePlugin(),
  };
}
