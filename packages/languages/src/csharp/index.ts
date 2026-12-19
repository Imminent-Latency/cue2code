import {
  extractCommentWords,
  isCStyleComment,
  type LanguageHostHooks,
  type LanguageIntelligencePlugin,
  type SnippetDef,
} from "@cue2code/intellisense";
import {
  defaultWorkerPoolRunner,
  runtimeWorkerUrl,
  type LanguageRuntimePlugin,
} from "@cue2code/runtimes";
import {
  CSHARP_CHECKING_STATE,
  CSHARP_SLEEPING_DETAIL,
  CSHARP_SLEEPING_STATE,
  CSharpEngine,
  DEFAULT_CSHARP_DETAIL,
  type CSharpEngineOptions,
} from "./engine";
import { findCSharpRunnableLines, maskCSharpSource } from "./runnable";

export {
  CSHARP_CHECKING_STATE,
  CSHARP_SLEEPING_DETAIL,
  CSHARP_SLEEPING_STATE,
  CSharpEngine,
  DEFAULT_CSHARP_DETAIL,
  rankCSharpCompletionItems,
  type CSharpEngineOptions,
} from "./engine";
export { findCSharpRunnableLines, maskCSharpSource };

export function shouldOfferCSharpSnippets(linePrefix: string): boolean {
  return !/(?:\.|\?\.|::|->)\s*$/.test(linePrefix);
}

const CSHARP_TOKEN_RE =
  /"""[\s\S]*?(?:"""|$)|\$?@"(?:""|[^"])*(?:"|$)|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;

export const csharpSnippets: SnippetDef[] = [
  { label: "cw", detail: "Console.WriteLine output", insertText: "Console.WriteLine(${1});$0" },
  { label: "fori", detail: "Indexed for loop", insertText: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}" },
  { label: "foreach", detail: "Foreach loop", insertText: "foreach (var ${1:item} in ${2:items}) {\n\t$0\n}" },
  { label: "pq", detail: ".NET PriorityQueue<TElement, TPriority>", insertText: "var pq = new PriorityQueue<${1:int}, ${2:int}>();$0" },
  { label: "dict", detail: "Dictionary<TKey, TValue>", insertText: "var map = new Dictionary<${1:int}, ${2:int}>();$0" },
];

export function createCSharpIntelligencePlugin(
  defaultHooks: LanguageHostHooks = {},
): LanguageIntelligencePlugin {
  return {
    id: "csharp",
    label: "C# 14",
    shortLabel: "C#",
    monacoLanguage: "csharp",
    extensions: [".cs"],
    defaultFilename: "Solution.cs",
    defaultTabSize: 4,
    defaultRulerColumn: 120,
    defaultCompleteFunctionCalls: true,
    triggerCharacters: ["."],
    markerOwner: "csharp_lsp",
    diagnosticsSource: "C#",
    capabilities: {
      diagnostics: true,
      completion: true,
      completionResolve: true,
      hover: true,
      signatureHelp: true,
      definition: true,
      references: true,
      documentSymbols: true,
      codeActions: true,
      format: true,
    },
    snippets: csharpSnippets,
    shouldOfferSnippets: shouldOfferCSharpSnippets,
    commentWordScanner: (source) =>
      extractCommentWords(source, CSHARP_TOKEN_RE, isCStyleComment),
    runnableDetector: (source, filePath) => {
      if (filePath && !filePath.toLowerCase().endsWith(".cs")) return [];
      return findCSharpRunnableLines(source, filePath);
    },
    createEngine: (hooks) =>
      new CSharpEngine({
        documentTransform: hooks.documentTransform ?? defaultHooks.documentTransform,
        fallbackTransport: hooks.fallbackTransport ?? defaultHooks.fallbackTransport,
      }),
  };
}

export function createCSharpRuntimePlugin(
  runner = defaultWorkerPoolRunner,
): LanguageRuntimePlugin {
  const engineLabel = "@cue2code/dotnet-wasm (C# 14 / .NET 10 WASM)";
  return {
    id: "csharp",
    label: "C# 14 (.NET 10 WASM)",
    engineLabel,
    workerUrl: runtimeWorkerUrl("/runtimes/csharp/exec-worker.js"),
    hostKey: "csharp",
    offlineCapable: true,
    run: (req) =>
      runner.run(req, {
        workerUrl: runtimeWorkerUrl("/runtimes/csharp/exec-worker.js"),
        hostKey: "csharp",
        engineLabel,
        coldBootTimeoutMs: 60_000,
      }),
  };
}

export function createCSharpPack(hooks: LanguageHostHooks = {}) {
  return {
    id: "csharp" as const,
    intelligence: createCSharpIntelligencePlugin(hooks),
    runtime: createCSharpRuntimePlugin(),
  };
}
