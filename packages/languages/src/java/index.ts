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
  javaCompletions,
  rankJavaCompletionItems,
  rankJavaCompletionResult,
} from "./completions";
import { JavaEngine } from "./engine";
import {
  importForCompletion,
  importQuickFixes,
  maskJavaNonCode,
  resolveJavaAutoImport,
  resolveJavaDocumentUri,
} from "./imports";
import { findJavaRunnableLines, maskJavaSource } from "./runnable";

export {
  DEFAULT_JAVA_DETAIL,
  JAVA_CHECKING_STATE,
  JAVA_SLEEPING_DETAIL,
  JAVA_SLEEPING_STATE,
  JavaEngine,
  type JavaEngineOptions,
} from "./engine";
export {
  importForCompletion,
  importQuickFixes,
  maskJavaNonCode,
  resolveJavaAutoImport,
  resolveJavaDocumentUri,
};
export { javaCompletions, rankJavaCompletionItems };
export { findJavaRunnableLines, maskJavaSource };

export function shouldOfferJavaSnippets(linePrefix: string): boolean {
  return !/(?:\.|::)\s*$/.test(linePrefix);
}

export const javaSnippets: SnippetDef[] = [
  { label: "sout", detail: "Print a line", insertText: "System.out.println(${1});$0" },
  { label: "souf", detail: "Formatted output", insertText: 'System.out.printf("${1}", ${2});$0' },
  { label: "serr", detail: "Print to standard error", insertText: "System.err.println(${1});$0" },
  { label: "fori", detail: "Indexed for loop", insertText: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}" },
  { label: "foreach", detail: "Enhanced for loop", insertText: "for (${1:int} ${2:value} : ${3:values}) {\n\t$0\n}" },
];

export const JAVA_CANT_RESOLVE_CODES = new Set([
  "compiler.err.cant.resolve",
  "compiler.err.cant.resolve.location",
]);

export function createJavaIntelligencePlugin(
  defaultHooks: LanguageHostHooks = {},
): LanguageIntelligencePlugin {
  return {
    id: "java",
    label: "Java 25",
    shortLabel: "Java",
    monacoLanguage: "java",
    extensions: [".java"],
    defaultFilename: "Solution.java",
    defaultTabSize: 4,
    defaultRulerColumn: 120,
    defaultCompleteFunctionCalls: true,
    triggerCharacters: ["."],
    markerOwner: "javacs",
    diagnosticsSource: "Java",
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
    snippets: javaSnippets,
    shouldOfferSnippets: shouldOfferJavaSnippets,
    commentWordScanner: (source) =>
      extractCommentWords(source, DEFAULT_C_STYLE_TOKEN_RE, isCStyleComment),
    runnableDetector: (source, filePath) => {
      if (filePath && !filePath.toLowerCase().endsWith(".java")) return [];
      return findJavaRunnableLines(source);
    },
    provideCompletions: async (request, text, position, cancelled) => {
      const result = await javaCompletions(request, text, position, cancelled);
      if (cancelled()) return result;
      const linePrefix = (text.split(/\r?\n/)[position.line] ?? "").slice(
        0,
        position.character,
      );
      return rankJavaCompletionResult(result, /\.\s*[\w$]*$/.test(linePrefix));
    },
    postProcessCompletion: (item, doc) => ({
      ...item,
      _autoImport: resolveJavaAutoImport("java", doc.source, item, doc.line),
    }),
    filterCodeActionMarkers: (markers) =>
      markers.some((m) => JAVA_CANT_RESOLVE_CODES.has(m.code ?? "")),
    transformCodeActions: (source, actions, line, filePath) =>
      importQuickFixes(source, actions, line, filePath).map((fix) => ({
        title: fix.title,
        edits: [{ offset: fix.offset, text: fix.text }],
      })),
    createEngine: (hooks) =>
      new JavaEngine({
        documentTransform: hooks.documentTransform ?? defaultHooks.documentTransform,
        fallbackTransport: hooks.fallbackTransport ?? defaultHooks.fallbackTransport,
      }),
  };
}

export function createJavaRuntimePlugin(
  runner = defaultWorkerPoolRunner,
): LanguageRuntimePlugin {
  const engineLabel = "@live-codes/java-wasm (TeaVM OpenJDK 25)";
  return {
    id: "java",
    label: "Java 25 (TeaVM WASM)",
    engineLabel,
    workerUrl: runtimeWorkerUrl("/runtimes/java/exec-worker.js"),
    hostKey: "java",
    offlineCapable: true,
    run: (req) =>
      runner.run(req, {
        workerUrl: runtimeWorkerUrl("/runtimes/java/exec-worker.js"),
        hostKey: "java",
        engineLabel,
      }),
  };
}

export function createJavaPack(hooks: LanguageHostHooks = {}) {
  return {
    id: "java" as const,
    intelligence: createJavaIntelligencePlugin(hooks),
    runtime: createJavaRuntimePlugin(),
  };
}
