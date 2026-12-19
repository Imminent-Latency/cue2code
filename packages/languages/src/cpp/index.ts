import {
  DEFAULT_C_STYLE_TOKEN_RE,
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
  BROWSER_CPP_PRELUDE,
  CPP_CHECKING_STATE,
  CPP_SLEEPING_DETAIL,
  CPP_SLEEPING_STATE,
  CppEngine,
  extractBrowserCppCodeActionEdits,
  rankCppCompletionItems,
  resolveStableBrowserCppPreludeWithExtractor,
  sanitizeBrowserCppCompletionResult,
  type BrowserCppPreludeCache,
  type CppEngineOptions,
} from "./engine";
import { findCppRunnableLines, maskCppSource } from "./runnable";

export {
  BROWSER_CPP_PRELUDE,
  CPP_CHECKING_STATE,
  CPP_SLEEPING_DETAIL,
  CPP_SLEEPING_STATE,
  CppEngine,
  extractBrowserCppCodeActionEdits,
  rankCppCompletionItems,
  resolveStableBrowserCppPreludeWithExtractor,
  sanitizeBrowserCppCompletionResult,
  type BrowserCppPreludeCache,
  type CppEngineOptions,
};
export { findCppRunnableLines, maskCppSource };

export function shouldOfferCppSnippets(linePrefix: string): boolean {
  return !/(?:->|::|\.)\s*$/.test(linePrefix);
}

export const cppSnippets: SnippetDef[] = [
  { label: "cout", detail: "Print to standard output", insertText: "std::cout << ${1} << '\\n';$0" },
  { label: "cerr", detail: "Print to standard error", insertText: "std::cerr << ${1} << '\\n';$0" },
  { label: "println", detail: "Formatted print line (C++23)", insertText: 'std::println("${1:{}}", ${2});$0' },
  { label: "fori", detail: "Indexed for loop", insertText: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ++${1:i}) {\n\t$0\n}" },
  { label: "fora", detail: "Range-based for loop", insertText: "for (const auto& ${1:x} : ${2:container}) {\n\t$0\n}" },
  { label: "all", detail: "Iterator range pair", insertText: "${1:v}.begin(), ${1:v}.end()$0" },
];

export function createCppIntelligencePlugin(
  defaultHooks: LanguageHostHooks = {},
): LanguageIntelligencePlugin {
  return {
    id: "cpp",
    label: "C++23",
    shortLabel: "C++23",
    monacoLanguage: "cpp",
    extensions: [".cpp", ".cc", ".cxx", ".hpp", ".hh", ".hxx", ".h"],
    defaultFilename: "solution.cpp",
    defaultTabSize: 4,
    defaultRulerColumn: 120,
    defaultCompleteFunctionCalls: true,
    triggerCharacters: [".", ">", ":"],
    markerOwner: "clangd",
    diagnosticsSource: "C++23",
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
      rename: true,
    },
    snippets: cppSnippets,
    shouldOfferSnippets: shouldOfferCppSnippets,
    normalizeCompletionLabel: (label) => label.replace(/^\s*(?:•\s*)?/, ""),
    commentWordScanner: (source) =>
      extractCommentWords(source, DEFAULT_C_STYLE_TOKEN_RE, isCStyleComment),
    runnableDetector: (source, filePath) => {
      if (filePath && !/\.(cpp|cc|cxx)$/i.test(filePath)) return [];
      return findCppRunnableLines(source);
    },
    createEngine: (hooks) =>
      new CppEngine({
        fallbackTransport: hooks.fallbackTransport ?? defaultHooks.fallbackTransport,
        preludeTransform: hooks.documentTransform ?? defaultHooks.documentTransform,
      }),
  };
}

export function createCppRuntimePlugin(
  runner = defaultWorkerPoolRunner,
): LanguageRuntimePlugin {
  const engineLabel = "@yowasp/clang (Clang 22 -std=c++23 -fno-exceptions)";
  return {
    id: "cpp",
    label: "C++23 (YoWASP Clang)",
    engineLabel,
    workerUrl: runtimeWorkerUrl("/runtimes/cpp/exec-worker.js"),
    hostKey: "cpp",
    offlineCapable: true,
    run: (req) =>
      runner.run(req, {
        workerUrl: runtimeWorkerUrl("/runtimes/cpp/exec-worker.js"),
        hostKey: "cpp",
        engineLabel,
      }),
  };
}

export function createCppPack(hooks: LanguageHostHooks = {}) {
  return {
    id: "cpp" as const,
    intelligence: createCppIntelligencePlugin(hooks),
    runtime: createCppRuntimePlugin(),
  };
}
