import {
  extractCommentWords,
  identityCoordinateMap,
  isCStyleComment,
  WorkerLspEngine,
  type FallbackLspTransport,
  type LanguageHostHooks,
  type LanguageIntelligencePlugin,
  type LanguageLspEngine,
  type SnippetDef,
} from "@cue2code/intellisense";
import {
  defaultWorkerPoolRunner,
  runtimeWorkerUrl,
  type LanguageRuntimePlugin,
} from "@cue2code/runtimes";
import { findRustRunnableLines, maskRustSource } from "./runnable";

export { findRustRunnableLines, maskRustSource };

export const RUST_SLEEPING_STATE = "Rust sleeping";
export const RUST_READY_STATE = "Rust ready";
export const RUST_UNAVAILABLE_STATE = "Rust unavailable";

const RUST_TOKEN_RE =
  /r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})|[^'\\\r\n])'|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;

export function shouldOfferRustSnippets(linePrefix: string): boolean {
  return !/(?:\.|::)\s*$/.test(linePrefix);
}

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
    insertText:
      "let mut heap = BinaryHeap::new();\nheap.push(Reverse(${1:val}));$0",
  },
];

class HybridRustEngine extends WorkerLspEngine {
  private readonly fallbackTransport?: FallbackLspTransport;
  private nativeChecked = false;
  private nativeAvailable = false;

  constructor(hooks: LanguageHostHooks = {}) {
    super({
      name: "Rust LSP",
      workerUrl: runtimeWorkerUrl("/runtimes/rust/lsp-worker.js"),
      readyState: RUST_READY_STATE,
      readyDetail:
        "Rust 2024 · stdlib completions, hover & rustc.wasm borrow/type diagnostics",
      warmingState: "Warming Rust…",
      warmingDetail: "Starting browser Rust language service…",
      checkingState: "Checking Rust…",
      sleepingState: RUST_SLEEPING_STATE,
      sleepingDetail:
        "Paused while window was inactive · warms automatically when active",
      unavailableState: RUST_UNAVAILABLE_STATE,
      idleDetail:
        "Rust 2024 · browser stdlib LSP & rustc.wasm metadata diagnostics (MIT OR Apache-2.0)",
      diagnosticsTimeoutMs: 90_000,
      transformRequest(method, data) {
        const rawText = String(data.text ?? "");
        const filePath =
          typeof data.filePath === "string" ? data.filePath : "solution.rs";
        const workspaceFiles =
          (data.workspaceFiles as Record<string, string> | undefined) ?? undefined;
        const supportContext = data.supportContext;

        const isSingleFile =
          !workspaceFiles || Object.keys(workspaceFiles).length <= 1;
        const transformed =
          supportContext !== undefined && isSingleFile && hooks.documentTransform
            ? hooks.documentTransform.transform({
                text: rawText,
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

        return {
          payload: {
            content: transformed.text,
            filePath,
            ...(workspaceFiles ? { workspaceFiles } : {}),
            ...(shiftedPos
              ? { line: shiftedPos.line, character: shiftedPos.character }
              : {}),
          },
          unshift(res) {
            if (method === "diagnostics" && res && Array.isArray(res.diagnostics)) {
              return res.diagnostics
                .filter(
                  (d: any) =>
                    !transformed.map.isSyntheticLine(d?.range?.start?.line ?? 0),
                )
                .map((d: any) => ({
                  ...d,
                  range: transformed.map.toUserRange(d.range),
                }));
            }
            if (method === "completion" && res && Array.isArray(res.items)) {
              return res.items;
            }
            if (
              (method === "definition" || method === "references") &&
              Array.isArray(res)
            ) {
              return res
                .filter(
                  (l: any) =>
                    !l?.range?.start ||
                    !transformed.map.isSyntheticLine(l.range.start.line),
                )
                .map((l: any) => ({
                  ...l,
                  range: transformed.map.toUserRange(l.range),
                }));
            }
            if (method === "documentSymbols" && Array.isArray(res)) {
              return res
                .filter(
                  (s: any) =>
                    !s?.range?.start ||
                    !transformed.map.isSyntheticLine(s.range.start.line),
                )
                .map((s: any) => ({
                  ...s,
                  range: transformed.map.toUserRange(s.range),
                  selectionRange: transformed.map.toUserRange(s.selectionRange),
                }));
            }
            return res;
          },
        };
      },
    });
    this.fallbackTransport = hooks.fallbackTransport;
  }

  override async request(
    method: string,
    data: Record<string, unknown> = {},
    signal?: AbortSignal,
  ) {
    if (this.fallbackTransport) {
      if (!this.nativeChecked) {
        this.nativeChecked = true;
        try {
          const probe = await this.fallbackTransport("prepare", {}, signal);
          this.nativeAvailable = Boolean(probe?.status?.available && probe?.status?.ready);
        } catch {
          this.nativeAvailable = false;
        }
      }
      if (this.nativeAvailable) {
        try {
          const native = await this.fallbackTransport(method, data, signal);
          if (native?.available && native.result !== undefined) {
            return native.result;
          }
        } catch {
          /* fall back to browser clean-room worker */
        }
      }
    }
    return super.request(method, data, signal);
  }
}

export function createRustEngine(hooks: LanguageHostHooks = {}): LanguageLspEngine {
  return new HybridRustEngine(hooks);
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
    defaultRulerColumn: 100,
    defaultCompleteFunctionCalls: true,
    triggerCharacters: [".", ":"],
    markerOwner: "rust_lsp",
    diagnosticsSource: "Rust",
    capabilities: {
      diagnostics: true,
      completion: true,
      hover: true,
      signatureHelp: true,
      definition: true,
      documentSymbols: true,
    },
    snippets: rustSnippets,
    shouldOfferSnippets: shouldOfferRustSnippets,
    commentWordScanner: (source) =>
      extractCommentWords(source, RUST_TOKEN_RE, isCStyleComment),
    runnableDetector: (source, filePath) => {
      if (filePath && !filePath.toLowerCase().endsWith(".rs")) return [];
      return findRustRunnableLines(source);
    },
    createEngine: (hooks) =>
      createRustEngine({
        documentTransform:
          hooks.documentTransform ?? defaultHooks.documentTransform,
        fallbackTransport:
          hooks.fallbackTransport ?? defaultHooks.fallbackTransport,
      }),
  };
}

export function createRustRuntimePlugin(
  runner = defaultWorkerPoolRunner,
): LanguageRuntimePlugin {
  const engineLabel = "@cue2code/rustc-wasm (Rust 2024, Cranelift + WASI)";
  return {
    id: "rust",
    label: "Rust (2024)",
    engineLabel,
    workerUrl: runtimeWorkerUrl("/runtimes/rust/exec-worker.js"),
    hostKey: "rust",
    offlineCapable: true,
    run: (req) =>
      runner.run(req, {
        workerUrl: runtimeWorkerUrl("/runtimes/rust/exec-worker.js"),
        hostKey: "rust",
        engineLabel,
        coldBootTimeoutMs: 90_000,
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
