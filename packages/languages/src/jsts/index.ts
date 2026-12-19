import {
  extractCommentWords,
  isCStyleComment,
  WorkerLspEngine,
  type ExtraLib,
  type LanguageHostHooks,
  type LanguageIntelligencePlugin,
  type LanguageLspEngine,
  type LspCompletionItem,
  type SnippetDef,
} from "@cue2code/intellisense";
import {
  defaultWorkerPoolRunner,
  runtimeWorkerUrl,
  type LanguageRuntimePlugin,
} from "@cue2code/runtimes";
import { findJsTsRunnableLines, maskJsTsSource } from "./runnable";
import { DEFAULT_JSTS_STDLIB_DTS } from "./stdlib-dts";

export { DEFAULT_JSTS_STDLIB_DTS, findJsTsRunnableLines, maskJsTsSource };

export const JS_READY_STATE = "JS ready";
export const TS_READY_STATE = "TS 7 ready";

const JSTS_TOKEN_RE =
  /`(?:\\[\s\S]|[^`\\])*`|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;

export const jsSnippets: SnippetDef[] = [
  { label: "log", detail: "console.log output", insertText: "console.log(${1});$0" },
  {
    label: "fori",
    detail: "Indexed for loop",
    insertText: "for (let ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n    $0\n}",
  },
  {
    label: "minpq",
    detail: "LeetCode MinPriorityQueue",
    insertText: "const pq = new MinPriorityQueue();$0",
  },
];

export const tsSnippets: SnippetDef[] = [
  ...jsSnippets,
  {
    label: "pq",
    detail: "Typed PriorityQueue comparator",
    insertText: "const pq = new PriorityQueue<${1:number}>((a, b) => a - b);$0",
  },
];

export function shouldOfferJsTsSnippets(linePrefix: string): boolean {
  return !/(?:\.|\?\.)\s*$/.test(linePrefix);
}

const TS_KIND_TO_LSP: Readonly<Record<string, number>> = {
  method: 2,
  function: 3,
  "local function": 3,
  constructor: 4,
  property: 10,
  getter: 10,
  setter: 10,
  var: 6,
  "local var": 6,
  let: 6,
  const: 6,
  parameter: 6,
  class: 7,
  interface: 8,
  type: 8,
  module: 9,
  enum: 13,
  "enum member": 20,
  keyword: 14,
  "primitive type": 14,
  "type parameter": 25,
};

function displayPartsToString(parts?: Array<{ text: string }>): string {
  return Array.isArray(parts) ? parts.map((p) => p.text).join("") : "";
}

function createMonacoTsCompletionProvider(langId: "javascript" | "typescript") {
  const getWorkerFactory = (monaco: any) =>
    langId === "javascript"
      ? monaco?.languages?.typescript?.getJavaScriptWorker
      : monaco?.languages?.typescript?.getTypeScriptWorker;

  return {
    provideMonacoCompletions: async (
      monaco: any,
      model: any,
      position: any,
      token: any,
    ): Promise<{ items: LspCompletionItem[]; isIncomplete?: boolean } | null> => {
      const getWorker = getWorkerFactory(monaco);
      if (!getWorker) return null;
      const factory = await getWorker();
      if (!factory || model.isDisposed() || token?.isCancellationRequested) {
        return null;
      }
      const worker = await factory(model.uri);
      if (!worker || model.isDisposed() || token?.isCancellationRequested) {
        return null;
      }
      const offset = model.getOffsetAt(position);
      const info = await worker.getCompletionsAtPosition(
        model.uri.toString(),
        offset,
      );
      if (!info || model.isDisposed() || !Array.isArray(info.entries)) {
        return { items: [] };
      }
      const items: LspCompletionItem[] = info.entries.map((entry: any) => {
        let textEdit: LspCompletionItem["textEdit"];
        if (entry.replacementSpan) {
          const p1 = model.getPositionAt(entry.replacementSpan.start);
          const p2 = model.getPositionAt(
            entry.replacementSpan.start + entry.replacementSpan.length,
          );
          textEdit = {
            range: {
              start: { line: p1.lineNumber - 1, character: p1.column - 1 },
              end: { line: p2.lineNumber - 1, character: p2.column - 1 },
            },
            newText: entry.insertText ?? entry.name,
          };
        }
        return {
          label: entry.name,
          kind: TS_KIND_TO_LSP[entry.kind] ?? 1,
          sortText: entry.sortText,
          insertText: entry.insertText ?? entry.name,
          ...(textEdit ? { textEdit } : {}),
          data: { tsEntryName: entry.name, offset },
        };
      });
      return { items };
    },
    resolveMonacoCompletion: async (
      monaco: any,
      item: LspCompletionItem,
      model: any,
      _position: any,
      token: any,
    ): Promise<LspCompletionItem | null> => {
      const meta = (item as any).data as
        | { tsEntryName?: string; offset?: number }
        | undefined;
      if (!meta?.tsEntryName || typeof meta.offset !== "number") return item;
      const getWorker = getWorkerFactory(monaco);
      if (!getWorker) return item;
      const factory = await getWorker();
      if (!factory || model.isDisposed() || token?.isCancellationRequested) {
        return item;
      }
      const worker = await factory(model.uri);
      if (!worker || model.isDisposed() || token?.isCancellationRequested) {
        return item;
      }
      const details = await worker.getCompletionEntryDetails(
        model.uri.toString(),
        meta.offset,
        meta.tsEntryName,
      );
      if (!details) return item;
      const detail = displayPartsToString(details.displayParts) || item.detail;
      const doc = displayPartsToString(details.documentation);
      return {
        ...item,
        ...(detail ? { detail } : {}),
        ...(doc ? { documentation: doc } : {}),
      };
    },
  };
}

let configuredMonacoSignature = "";

export function configureMonacoJsTsDefaults(monaco: any, extraLibs: ExtraLib[] = []) {
  const signature = extraLibs.map((l) => `${l.filePath}:${l.content.length}`).join("|");
  if (configuredMonacoSignature === signature && configuredMonacoSignature !== "") {
    return;
  }
  const tsLang = monaco?.languages?.typescript;
  if (!tsLang?.typescriptDefaults || !tsLang?.javascriptDefaults) return;
  const isFirst = configuredMonacoSignature === "";
  configuredMonacoSignature = signature || "__init__";

  if (isFirst) {
    const opts = {
      target: tsLang.ScriptTarget.ES2024,
      lib: ["es2024"],
      module: tsLang.ModuleKind.ESNext,
      moduleResolution: tsLang.ModuleResolutionKind.NodeJs,
      allowNonTsExtensions: true,
      allowJs: true,
      strict: false,
      alwaysStrict: true,
      strictBindCallApply: true,
      strictFunctionTypes: true,
      noEmit: true,
    };
    tsLang.typescriptDefaults.setCompilerOptions(opts);
    tsLang.javascriptDefaults.setCompilerOptions(opts);
    tsLang.typescriptDefaults.setEagerModelSync?.(true);
    tsLang.javascriptDefaults.setEagerModelSync?.(true);
    tsLang.typescriptDefaults.setDiagnosticsOptions({
      noSemanticValidation: true,
      noSyntaxValidation: true,
    });
    tsLang.javascriptDefaults.setDiagnosticsOptions({
      noSemanticValidation: true,
      noSyntaxValidation: false,
    });
    tsLang.typescriptDefaults.setModeConfiguration?.({
      ...tsLang.typescriptDefaults.modeConfiguration,
      completionItems: false,
    });
    tsLang.javascriptDefaults.setModeConfiguration?.({
      ...tsLang.javascriptDefaults.modeConfiguration,
      completionItems: false,
    });
    tsLang.typescriptDefaults.addExtraLib(
      DEFAULT_JSTS_STDLIB_DTS,
      "ts:cue2code-stdlib.d.ts",
    );
    tsLang.javascriptDefaults.addExtraLib(
      DEFAULT_JSTS_STDLIB_DTS,
      "js:cue2code-stdlib.d.ts",
    );
  }

  for (const lib of extraLibs) {
    tsLang.typescriptDefaults.addExtraLib(lib.content, `ts:${lib.filePath.replace(/^\/+/, "")}`);
    tsLang.javascriptDefaults.addExtraLib(lib.content, `js:${lib.filePath.replace(/^\/+/, "")}`);
  }
}

export class JsMonacoEngine implements LanguageLspEngine {
  state = JS_READY_STATE;
  detail = "ES2024 · Monaco TypeScript 5.9.3 LanguageService (allowJs)";
  ready = true;
  lastError = "";
  listeners = new Set<() => void>();

  isError = () => false;
  isIdle = () => false;
  prepare() {
    this.ready = true;
    this.state = JS_READY_STATE;
    return Promise.resolve();
  }
  verify() {
    this.ready = true;
    this.state = JS_READY_STATE;
    return Promise.resolve();
  }
  cooldown() {}
  stop() {}
  async request() {
    return [];
  }
}

export function createTypeScriptEngine(
  hooks: { extraLibs?: ExtraLib[] } = {},
): WorkerLspEngine {
  return new WorkerLspEngine({
    name: "TypeScript 7 (@tsrs/wasm)",
    workerUrl: runtimeWorkerUrl("/runtimes/ts/check-worker.js"),
    readyState: TS_READY_STATE,
    readyDetail: "TS 7.0 (--strict false) · @tsrs/wasm + Monaco LSP",
    warmingState: "Warming TS 7…",
    warmingDetail: "Loading @tsrs/wasm TypeScript 7 checker…",
    checkingState: "Checking TS 7…",
    sleepingState: "TS 7 sleeping",
    sleepingDetail: "Paused while window was inactive · warms automatically when active",
    unavailableState: "TS 7 unavailable",
    idleDetail: "TypeScript 7 · Monaco LSP + @tsrs/wasm diagnostics",
    transformRequest(_method, data) {
      const text = String(data.text ?? "");
      const filePath =
        typeof data.filePath === "string" && data.filePath.trim()
          ? data.filePath
          : "/solution.ts";
      const workspaceFiles =
        (data.workspaceFiles as Record<string, string> | undefined) ?? {};
      const files: Record<string, string> = {
        ...workspaceFiles,
        [filePath]: text,
      };
      for (const lib of hooks.extraLibs ?? []) {
        files[lib.filePath.startsWith("/") ? lib.filePath : `/${lib.filePath}`] = lib.content;
      }
      return {
        payload: { entryPath: filePath, files },
        unshift(res) {
          return Array.isArray(res?.diagnostics) ? res.diagnostics : [];
        },
      };
    },
  });
}

export function createJavaScriptIntelligencePlugin(
  defaultHooks: LanguageHostHooks = {},
): LanguageIntelligencePlugin {
  const completionHooks = createMonacoTsCompletionProvider("javascript");
  return {
    id: "javascript",
    label: "JavaScript (ES2024)",
    shortLabel: "JS",
    monacoLanguage: "javascript",
    extensions: [".js", ".mjs", ".cjs", ".jsx"],
    defaultFilename: "solution.js",
    defaultTabSize: 2,
    defaultRulerColumn: 120,
    defaultCompleteFunctionCalls: false,
    triggerCharacters: ["."],
    markerOwner: "javascript",
    diagnosticsSource: "JS",
    usesBuiltInMonacoCompletions: true,
    usesBuiltInMonacoDiagnostics: true,
    capabilities: {
      diagnostics: true,
      completion: true,
      completionResolve: true,
    },
    snippets: jsSnippets,
    shouldOfferSnippets: shouldOfferJsTsSnippets,
    ...completionHooks,
    configureMonaco: (monaco, libs) =>
      configureMonacoJsTsDefaults(monaco, libs.length ? libs : defaultHooks.extraLibs),
    commentWordScanner: (source) =>
      extractCommentWords(source, JSTS_TOKEN_RE, isCStyleComment),
    runnableDetector: (source, filePath) => {
      if (filePath && !/\.(js|mjs|cjs|jsx)$/i.test(filePath)) return [];
      return findJsTsRunnableLines(source);
    },
    createEngine: () => new JsMonacoEngine(),
  };
}

export function createTypeScriptIntelligencePlugin(
  defaultHooks: LanguageHostHooks = {},
): LanguageIntelligencePlugin {
  const completionHooks = createMonacoTsCompletionProvider("typescript");
  return {
    id: "typescript",
    label: "TypeScript 7",
    shortLabel: "TS 7",
    monacoLanguage: "typescript",
    extensions: [".ts", ".mts", ".cts", ".tsx", ".d.ts"],
    defaultFilename: "solution.ts",
    defaultTabSize: 2,
    defaultRulerColumn: 120,
    defaultCompleteFunctionCalls: false,
    triggerCharacters: ["."],
    markerOwner: "ts7",
    diagnosticsMethod: "check",
    diagnosticsSource: "TS 7",
    usesBuiltInMonacoCompletions: true,
    capabilities: {
      diagnostics: true,
      completion: true,
      completionResolve: true,
    },
    snippets: tsSnippets,
    shouldOfferSnippets: shouldOfferJsTsSnippets,
    ...completionHooks,
    configureMonaco: (monaco, libs) =>
      configureMonacoJsTsDefaults(monaco, libs.length ? libs : defaultHooks.extraLibs),
    commentWordScanner: (source) =>
      extractCommentWords(source, JSTS_TOKEN_RE, isCStyleComment),
    runnableDetector: (source, filePath) => {
      if (filePath && !/\.(ts|mts|cts|tsx)$/i.test(filePath)) return [];
      return findJsTsRunnableLines(source);
    },
    createEngine: (hooks) =>
      createTypeScriptEngine({
        extraLibs: hooks.extraLibs ?? defaultHooks.extraLibs,
      }),
  };
}

export function createJavaScriptRuntimePlugin(
  runner = defaultWorkerPoolRunner,
): LanguageRuntimePlugin {
  const engineLabel = "quickjs-ng WASM (ES2024 + @datastructures-js + lodash)";
  return {
    id: "javascript",
    label: "JavaScript (QuickJS-NG WASM)",
    engineLabel,
    workerUrl: runtimeWorkerUrl("/runtimes/js/exec-worker.js"),
    hostKey: "javascript",
    offlineCapable: true,
    run: (req) =>
      runner.run(req, {
        workerUrl: runtimeWorkerUrl("/runtimes/js/exec-worker.js"),
        hostKey: "javascript",
        engineLabel,
        extraTimeoutSlackMs: 1500,
        extraPayload: { isTs: false },
      }),
  };
}

export function createTypeScriptRuntimePlugin(
  runner = defaultWorkerPoolRunner,
): LanguageRuntimePlugin {
  const engineLabel = "sucrase + quickjs-ng WASM (@datastructures-js + lodash)";
  return {
    id: "typescript",
    label: "TypeScript 7 (Sucrase + QuickJS-NG WASM)",
    engineLabel,
    workerUrl: runtimeWorkerUrl("/runtimes/js/exec-worker.js"),
    hostKey: "javascript",
    offlineCapable: true,
    run: (req) =>
      runner.run(req, {
        workerUrl: runtimeWorkerUrl("/runtimes/js/exec-worker.js"),
        hostKey: "javascript",
        engineLabel,
        extraTimeoutSlackMs: 1500,
        extraPayload: { isTs: true },
      }),
  };
}

export function createJsTsPacks(hooks: LanguageHostHooks = {}) {
  return [
    {
      id: "javascript" as const,
      intelligence: createJavaScriptIntelligencePlugin(hooks),
      runtime: createJavaScriptRuntimePlugin(),
    },
    {
      id: "typescript" as const,
      intelligence: createTypeScriptIntelligencePlugin(hooks),
      runtime: createTypeScriptRuntimePlugin(),
    },
  ];
}
