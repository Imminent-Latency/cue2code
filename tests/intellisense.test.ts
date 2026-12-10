import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  IntelliSenseRegistry,
  type CoordinateMap,
  type LanguageIntelligencePlugin,
  type LanguageLspEngine,
} from "@cue2code/intellisense";
import { attachIntelliSensePlugin } from "@cue2code/intellisense/monaco";
import {
  extractPythonDocumentSymbols,
  createPythonIntelligencePlugin,
  unshiftPythonResponse,
} from "@cue2code/languages/python";
import {
  createJavaIntelligencePlugin,
  JavaEngine,
} from "@cue2code/languages/java";
import {
  createCppIntelligencePlugin,
  CppEngine,
  resolveStableBrowserCppPreludeWithExtractor,
  sanitizeBrowserCppCompletionResult,
} from "@cue2code/languages/cpp";
import {
  createJsTsPacks,
  DEFAULT_JSTS_STDLIB_DTS,
} from "@cue2code/languages/jsts";
import { createRustIntelligencePlugin } from "@cue2code/languages/rust";
import { serializeHostContextKey } from "@cue2code/code-editor";
import {
  handleRustWorkerMessage,
  parseRustDeclarations,
} from "../lib/browser-runtimes/workers/rust-lsp-worker";
import { RustLspServer } from "../lib/rust-lsp";
import { GET as rustGet, POST as rustPost } from "../app/api/rust/lsp/route";

test("Python symbol extraction handles nested classes/functions and ignores strings/comments", () => {
  const src = [
    "# class FakeInComment:",
    'TEXT = """',
    "def fake_in_string():",
    '    pass"""',
    "class Solution:",
    "    def twoSum(self, nums: list[int], target: int) -> list[int]:",
    "        def helper(x):",
    "            return x",
    "        return []",
    "",
    "async def main():",
    "    pass",
  ].join("\n");
  const syms = extractPythonDocumentSymbols(src);
  assert.equal(syms.length, 2);
  assert.equal(syms[0]?.name, "Solution");
  assert.equal(syms[0]?.kind, 5);
  assert.equal(syms[0]?.children?.length, 1);
  assert.equal(syms[0]?.children?.[0]?.name, "twoSum");
  assert.equal(syms[0]?.children?.[0]?.kind, 6);
  assert.equal(syms[0]?.children?.[0]?.children?.[0]?.name, "helper");
  assert.equal(syms[1]?.name, "main");
  assert.equal(syms[1]?.kind, 12);
});

test("Python response unshifting filters synthetic preamble ranges and adjusts format edits", () => {
  const offset = 3;
  const map: CoordinateMap = {
    toEnginePosition: (p) => ({ line: p.line + offset, character: p.character }),
    toUserPosition: (p) => ({
      line: Math.max(0, p.line - offset),
      character: p.character,
    }),
    toEngineRange: (r) => ({
      start: { line: r.start.line + offset, character: r.start.character },
      end: { line: r.end.line + offset, character: r.end.character },
    }),
    toUserRange: (r) => ({
      start: { line: Math.max(0, r.start.line - offset), character: r.start.character },
      end: { line: Math.max(0, r.end.line - offset), character: r.end.character },
    }),
    isSyntheticLine: (l) => l < offset,
  };

  const actions = unshiftPythonResponse(
    "codeActions",
    [
      {
        title: "Remove synthetic import",
        edits: [
          {
            range: { start: { line: 1, character: 0 }, end: { line: 1, character: 10 } },
            newText: "",
          },
        ],
      },
      {
        title: "Fix user variable",
        edits: [
          {
            range: { start: { line: 4, character: 2 }, end: { line: 4, character: 5 } },
            newText: "ans",
          },
        ],
      },
    ],
    map,
    "x = 1\n",
  );
  assert.equal(actions.length, 1);
  assert.equal(actions[0].title, "Fix user variable");
  assert.equal(actions[0].edits[0].range.start.line, 1);

  const fmt = unshiftPythonResponse(
    "format",
    [
      {
        range: { start: { line: 0, character: 0 }, end: { line: 4, character: 0 } },
        newText: "preamble1\npreamble2\npreamble3\nx = 1\n",
      },
    ],
    map,
    "x=1\n",
  );
  assert.equal(fmt[0].newText, "x = 1\n");
  assert.equal(fmt[0].range.start.line, 0);
});

test("Clean-room Rust browser worker provides declarations, signatureHelp, definition, symbols, and hover", () => {
  const mainSrc = [
    "struct Solver {",
    "    count: usize,",
    "}",
    "fn helper(nums: &Vec<i32>, target: i32) -> usize {",
    "    let mut v: Vec<i32> = Vec::new();",
    "    v.push(1);",
    "    helper(nums, target)",
    "}",
  ].join("\n");

  const decls = parseRustDeclarations(mainSrc, "src/main.rs");
  assert.deepEqual(
    decls.map((d) => d.name),
    ["Solver", "helper"],
  );

  const symbols = handleRustWorkerMessage({
    type: "documentSymbols",
    content: mainSrc,
    filePath: "src/main.rs",
  });
  assert.equal(symbols.length, 2);
  assert.equal(symbols[1].name, "helper");

  const defs = handleRustWorkerMessage({
    type: "definition",
    content: mainSrc,
    filePath: "src/main.rs",
    line: 6,
    character: 6,
  });
  assert.equal(defs.length, 1);
  assert.equal(defs[0].range.start.line, 3);

  const sig = handleRustWorkerMessage({
    type: "signatureHelp",
    content: mainSrc,
    filePath: "src/main.rs",
    line: 6,
    character: 18,
  });
  assert.match(sig.signatures[0].label, /fn helper\(/);
  assert.equal(sig.activeParameter, 1);

  const stdSig = handleRustWorkerMessage({
    type: "signatureHelp",
    content: mainSrc,
    filePath: "src/main.rs",
    line: 5,
    character: 12,
  });
  assert.match(stdSig.signatures[0].label, /fn push/);

  const hover = handleRustWorkerMessage({
    type: "hover",
    content: mainSrc,
    filePath: "src/main.rs",
    line: 6,
    character: 6,
  });
  assert.match(hover.hover.contents[0].value, /fn helper/);
});

test("Rust API route handles GET probe cleanly and rejects foreign origins on POST", async () => {
  const res = await rustGet(
    new Request("http://127.0.0.1:4318/api/rust/lsp", {
      headers: { host: "127.0.0.1:4318" },
    }),
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { status: { state: string } };
  assert.equal(typeof body.status.state, "string");

  const badOrigin = await rustPost(
    new Request("http://127.0.0.1:4318/api/rust/lsp", {
      method: "POST",
      headers: {
        host: "127.0.0.1:4318",
        "Content-Type": "application/json",
        origin: "https://evil.example",
      },
      body: JSON.stringify({ method: "prepare" }),
    }),
  );
  assert.equal(badOrigin.status, 400);

  const server = new RustLspServer();
  const status = server.status();
  assert.equal(typeof status.available, "boolean");
  server.close();
});

test("java-lsp-worker dispatches all Phase 3 LSP methods cleanly", async () => {
  const { createJavaWorkerHandler } = await import(
    "../lib/browser-runtimes/workers/java-lsp-worker"
  );
  const calls: string[] = [];
  const handler = createJavaWorkerHandler({
    setSdk() {},
    setClassIndex() {},
    setFile() {},
    deleteFile() {},
    clearFiles() {},
    diagnosticsJson: () => "[]",
    completionJson: () => '{"isIncomplete":false,"items":[]}',
    codeActionsJson: () => "[]",
    hoverJson: () => {
      calls.push("hover");
      return JSON.stringify({ contents: { value: "int Solution.solve()" } });
    },
    signatureHelpJson: () => {
      calls.push("signatureHelp");
      return JSON.stringify({ signatures: [{ label: "solve(int n)" }], activeParameter: 0 });
    },
    definitionJson: () => {
      calls.push("definition");
      return JSON.stringify([{ uri: "file:///files/project/Solution.java", range: { start: { line: 1, character: 4 }, end: { line: 1, character: 9 } } }]);
    },
    referencesJson: () => {
      calls.push("references");
      return JSON.stringify([{ uri: "file:///files/project/Solution.java", range: { start: { line: 2, character: 8 }, end: { line: 2, character: 13 } } }]);
    },
    documentSymbolsJson: () => {
      calls.push("documentSymbols");
      return JSON.stringify([{ name: "Solution", kind: 5, range: { start: { line: 0, character: 0 }, end: { line: 3, character: 1 } }, selectionRange: { start: { line: 0, character: 6 }, end: { line: 0, character: 14 } } }]);
    },
    formatJson: () => {
      calls.push("format");
      return JSON.stringify([{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } }, newText: "class" }]);
    },
  });

  const text = "class Solution { void solve(int n) {} }";
  const hover = await handler({ method: "hover", text, position: { line: 0, character: 22 } });
  assert.equal(hover.contents.value, "int Solution.solve()");

  const sig = await handler({ method: "signatureHelp", text, position: { line: 0, character: 28 } });
  assert.equal(sig.signatures[0].label, "solve(int n)");

  const def = await handler({ method: "definition", text, position: { line: 0, character: 22 } });
  assert.equal(def[0].range.start.line, 1);

  const refs = await handler({ method: "references", text, position: { line: 0, character: 22 }, includeDeclaration: true });
  assert.equal(refs[0].range.start.line, 2);

  const syms = await handler({ method: "documentSymbols", text });
  assert.equal(syms[0].name, "Solution");

  const fmt = await handler({ method: "format", text, options: { tabSize: 2, insertSpaces: true } });
  assert.equal(fmt[0].newText, "class");

  for (const method of ["hover", "signatureHelp", "definition", "references", "documentSymbols", "format"]) {
    assert.ok(calls.includes(method), `Expected ${method} analyzer call`);
  }
});

test("JavaEngine unshifts Phase 3 coordinates across synthetic preambles and honors AbortSignal", async (t) => {
  const offset = 2;
  const shiftPos = (p: { line: number; character: number }, delta: number) => ({
    line: Math.max(0, p.line + delta),
    character: p.character,
  });
  const preambleTransform = {
    transform({ text }: { text: string }) {
      const preamble = "class ListNode { int val; }\n// helper\n";
      const map: CoordinateMap = {
        toEnginePosition: (p) => shiftPos(p, offset),
        toUserPosition: (p) => shiftPos(p, -offset),
        toEngineRange: (r) => ({ start: shiftPos(r.start, offset), end: shiftPos(r.end, offset) }),
        toUserRange: (r) => ({ start: shiftPos(r.start, -offset), end: shiftPos(r.end, -offset) }),
        isSyntheticLine: (l) => l < offset,
      };
      return { text: preamble + text, map };
    },
  };

  class MockWorker {
    onmessage?: (ev: any) => void;
    onerror?: () => void;
    terminate() {}
    postMessage(msg: any) {
      queueMicrotask(() => {
        if (msg.method === "hover") {
          assert.equal(msg.position.line, 2);
          this.onmessage?.({
            data: {
              id: msg.id,
              result: {
                contents: [{ value: "Solution" }],
                range: { start: { line: 2, character: 0 }, end: { line: 2, character: 8 } },
              },
            },
          });
        } else if (msg.method === "definition" || msg.method === "references") {
          this.onmessage?.({
            data: {
              id: msg.id,
              result: [
                { range: { start: { line: 0, character: 6 }, end: { line: 0, character: 14 } } },
                { range: { start: { line: 3, character: 4 }, end: { line: 3, character: 9 } } },
              ],
            },
          });
        } else if (msg.method === "documentSymbols") {
          this.onmessage?.({
            data: {
              id: msg.id,
              result: [
                {
                  name: "ListNode",
                  kind: 5,
                  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 20 } },
                  selectionRange: { start: { line: 0, character: 6 }, end: { line: 0, character: 14 } },
                },
                {
                  name: "Solution",
                  kind: 5,
                  range: { start: { line: 2, character: 0 }, end: { line: 4, character: 1 } },
                  selectionRange: { start: { line: 2, character: 6 }, end: { line: 2, character: 14 } },
                },
              ],
            },
          });
        } else if (msg.method === "format") {
          this.onmessage?.({
            data: {
              id: msg.id,
              result: [
                { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } }, newText: "x" },
                { range: { start: { line: 3, character: 0 }, end: { line: 3, character: 4 } }, newText: "  " },
              ],
            },
          });
        }
      });
    }
  }

  const prevWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    writable: true,
    value: MockWorker,
  });
  const engine = new JavaEngine({ documentTransform: preambleTransform });
  t.after(() => {
    engine.stop();
    if (prevWorker) Object.defineProperty(globalThis, "Worker", prevWorker);
    else Reflect.deleteProperty(globalThis, "Worker");
  });

  const prep = engine.prepare();
  (engine as any).worker.onmessage({ data: { type: "ready" } });
  await prep;

  const hover = await engine.request("hover", {
    text: "class Solution {}\n",
    position: { line: 0, character: 6 },
    supportContext: {},
  });
  assert.equal(hover.range.start.line, 0);

  const defs = await engine.request("definition", {
    text: "class Solution {}\n",
    position: { line: 1, character: 4 },
    supportContext: {},
  });
  assert.equal(defs.length, 1);
  assert.equal(defs[0].range.start.line, 1);

  const syms = await engine.request("documentSymbols", {
    text: "class Solution {}\n",
    supportContext: {},
  });
  assert.deepEqual(
    syms.map((s: any) => s.name),
    ["Solution"],
  );
  assert.equal(syms[0].range.start.line, 0);

  const fmt = await engine.request("format", {
    text: "class Solution {}\n",
    supportContext: {},
  });
  assert.equal(fmt.length, 1);
  assert.equal(fmt[0].range.start.line, 1);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    engine.request("hover", { text: "class Solution {}" }, ac.signal),
    /aborted/,
  );
});

test("attachIntelliSensePlugin registers full providers, maps coordinates, drops stale versions, and honors disableLsp", async () => {
  const requests: Array<{ method: string; data: any; aborted: boolean }> = [];
  const deferred: { resolve?: (v: any) => void } = {};
  const mockEngine: LanguageLspEngine = {
    state: "Ready",
    detail: "Mock",
    ready: true,
    listeners: new Set(),
    isError: () => false,
    isIdle: () => false,
    prepare: async () => {},
    verify: async () => {},
    cooldown: () => {},
    stop: () => {},
    request: async (method, data = {}, signal) => {
      const rec = { method, data, aborted: Boolean(signal?.aborted) };
      requests.push(rec);
      signal?.addEventListener("abort", () => {
        rec.aborted = true;
      });
      if (method === "hover") {
        return new Promise((resolve) => {
          deferred.resolve = resolve;
        });
      }
      if (method === "signatureHelp") {
        return { signatures: [{ label: "f(a, b)" }], activeSignature: 0, activeParameter: 1 };
      }
      if (method === "definition") {
        return [{ range: { start: { line: 2, character: 4 }, end: { line: 2, character: 8 } } }];
      }
      if (method === "documentSymbols") {
        return [{ name: "helper", kind: 12, range: { start: { line: 1, character: 0 }, end: { line: 3, character: 1 } }, selectionRange: { start: { line: 1, character: 3 }, end: { line: 1, character: 9 } } }];
      }
      if (method === "format") {
        return [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: "y" }];
      }
      if (method === "inlayHints") {
        return [{ position: { line: 0, character: 5 }, label: ": i32", kind: 1 }];
      }
      if (method === "rename") {
        return { edits: [{ range: { start: { line: 0, character: 4 }, end: { line: 0, character: 5 } }, newText: "z" }] };
      }
      if (method === "prepareRename") {
        return { range: { start: { line: 0, character: 4 }, end: { line: 0, character: 5 } }, placeholder: "x" };
      }
      return [];
    },
  };

  const registry = new IntelliSenseRegistry();
  const plugin: LanguageIntelligencePlugin = {
    id: "mock-lang",
    label: "Mock",
    shortLabel: "Mock",
    monacoLanguage: "mocklang",
    extensions: [".mock"],
    defaultFilename: "main.mock",
    defaultTabSize: 4,
    triggerCharacters: ["."],
    markerOwner: "mock_owner",
    capabilities: {
      hover: true,
      signatureHelp: true,
      definition: true,
      references: true,
      documentSymbols: true,
      format: true,
      inlayHints: true,
      rename: true,
      completion: true,
    },
    createEngine: () => mockEngine,
  };
  registry.register(plugin);

  let registeredDisposed = 0;
  const providers: Record<string, any> = {};
  const makeRegisteredDisposable = () => ({ dispose: () => { registeredDisposed += 1; } });
  const noopDisposable = () => ({ dispose: () => {} });
  const markerSets: Array<{ owner: string; markers: any[] }> = [];
  let versionId = 1;
  const model = {
    uri: { path: "/main.mock", toString: () => "file:///main.mock" },
    isDisposed: () => false,
    getVersionId: () => versionId,
    getValue: () => "let x = 1\n",
    getWordUntilPosition: () => ({ startColumn: 5, endColumn: 6, word: "x" }),
    getWordAtPosition: () => ({ startColumn: 5, endColumn: 6, word: "x" }),
    getLineContent: () => "let x = 1",
    getPositionAt: () => ({ lineNumber: 1, column: 1 }),
  };

  class MockRange {
    constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number,
    ) {}
  }
  const monaco = {
    Range: MockRange,
    MarkerSeverity: { Error: 8, Warning: 4, Info: 2 },
    Uri: { parse: (s: string) => ({ path: s, toString: () => s }) },
    editor: {
      EditorOption: { readOnly: 91 },
      setModelMarkers: (_m: any, owner: string, markers: any[]) => markerSets.push({ owner, markers }),
      getModels: () => [model],
      getModelMarkers: () => [],
      onDidChangeMarkers: () => noopDisposable(),
    },
    languages: {
      CompletionItemKind: { Snippet: 27 },
      CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
      registerHoverProvider: (_l: string, p: any) => { providers.hover = p; return makeRegisteredDisposable(); },
      registerSignatureHelpProvider: (_l: string, p: any) => { providers.signatureHelp = p; return makeRegisteredDisposable(); },
      registerDefinitionProvider: (_l: string, p: any) => { providers.definition = p; return makeRegisteredDisposable(); },
      registerReferenceProvider: (_l: string, p: any) => { providers.references = p; return makeRegisteredDisposable(); },
      registerDocumentSymbolProvider: (_l: string, p: any) => { providers.documentSymbols = p; return makeRegisteredDisposable(); },
      registerDocumentFormattingEditProvider: (_l: string, p: any) => { providers.format = p; return makeRegisteredDisposable(); },
      registerInlayHintsProvider: (_l: string, p: any) => { providers.inlayHints = p; return makeRegisteredDisposable(); },
      registerRenameProvider: (_l: string, p: any) => { providers.rename = p; return makeRegisteredDisposable(); },
      registerCompletionItemProvider: (_l: string, p: any) => { providers.completion = p; return makeRegisteredDisposable(); },
    },
  };
  const editor = {
    getModel: () => model,
    getOption: () => false,
    onDidChangeModelContent: () => makeRegisteredDisposable(),
    onDidChangeConfiguration: () => makeRegisteredDisposable(),
  };

  let disableLsp = false;
  const diagStatuses: string[] = [];
  const attached = attachIntelliSensePlugin({
    monaco: monaco as any,
    editor: editor as any,
    plugin,
    registry,
    getState: () => ({ disableLsp }),
    onDiagnostics: (_count, status) => diagStatuses.push(status),
  });

  const makeToken = () => {
    const cancelListeners: Array<() => void> = [];
    return {
      isCancellationRequested: false,
      onCancellationRequested: (fn: () => void) => {
        cancelListeners.push(fn);
        return noopDisposable();
      },
      trigger() {
        this.isCancellationRequested = true;
        for (const fn of cancelListeners) fn();
      },
    };
  };

  // 1-based -> 0-based position conversion & response unmapping
  const defResult = await providers.definition.provideDefinition(model, { lineNumber: 2, column: 6 }, makeToken());
  assert.equal(requests.find((r) => r.method === "definition")?.data.position.line, 1);
  assert.equal(requests.find((r) => r.method === "definition")?.data.position.character, 5);
  assert.equal(defResult[0].range.startLineNumber, 3);
  assert.equal(defResult[0].range.startColumn, 5);

  const symResult = await providers.documentSymbols.provideDocumentSymbols(model, makeToken());
  assert.equal(symResult[0].name, "helper");
  assert.equal(symResult[0].range.startLineNumber, 2);

  const fmtResult = await providers.format.provideDocumentFormattingEdits(model, { tabSize: 4, insertSpaces: true }, makeToken());
  assert.equal(fmtResult[0].range.startLineNumber, 1);
  assert.equal(fmtResult[0].text, "y");

  const hintResult = await providers.inlayHints.provideInlayHints(model, new MockRange(1, 1, 1, 10), makeToken());
  assert.equal(hintResult.hints[0].position.lineNumber, 1);
  assert.equal(hintResult.hints[0].position.column, 6);
  assert.equal(hintResult.hints[0].label, ": i32");

  const renameEdits = await providers.rename.provideRenameEdits(model, { lineNumber: 1, column: 5 }, "z", makeToken());
  assert.equal(renameEdits.edits[0].textEdit.text, "z");

  // Cancellation propagates to AbortSignal and model version increment drops stale result
  const cancelToken = makeToken();
  const hoverPromise = providers.hover.provideHover(model, { lineNumber: 1, column: 5 }, cancelToken);
  versionId += 1;
  cancelToken.trigger();
  deferred.resolve?.({ contents: [{ value: "stale" }] });
  assert.equal(await hoverPromise, null);
  assert.equal(requests.find((r) => r.method === "hover")?.aborted, true);

  // disableLsp suppresses provider execution and clears markers
  disableLsp = true;
  const reqCountBefore = requests.length;
  assert.equal(await providers.signatureHelp.provideSignatureHelp(model, { lineNumber: 1, column: 5 }, makeToken()), null);
  assert.equal(requests.length, reqCountBefore);
  attached.scheduleDiagnostics();
  assert.equal(diagStatuses.at(-1), "Plain text");
  assert.deepEqual(markerSets.at(-1), { owner: "mock_owner", markers: [] });

  assert.equal(registeredDisposed, 0);
  attached.dispose();
  assert.equal(registeredDisposed, 11);
});

test("CppEngine falls back to transport, strips #include edits in single-file mode, and stabilizes prelude", async () => {
  const calls: Array<{ method: string; data: any }> = [];
  const cpp = new CppEngine({
    browserModuleUrl: "/nonexistent/browser.mjs",
    fallbackTransport: async (method, data) => {
      calls.push({ method, data });
      if (method === "prepare" || method === "ping") {
        return { status: { ready: true, state: "C++23 ready", detail: "local" } };
      }
      if (method === "cooldown") {
        return { status: { ready: false, state: "C++23 sleeping", detail: "paused" } };
      }
      if (method === "signatureHelp") {
        return { result: { signatures: [{ label: "void f(int)" }] } };
      }
      if (method === "definition") {
        return { result: [{ range: { start: { line: 1, character: 0 }, end: { line: 1, character: 4 } } }] };
      }
      return { result: [] };
    },
  });

  await cpp.prepare();
  assert.equal(cpp.ready, true);
  assert.equal(cpp.state, "C++23 ready");

  const sig = await cpp.request("signatureHelp", { text: "f(1);", position: { line: 0, character: 2 } });
  assert.equal(sig.signatures[0].label, "void f(int)");

  await cpp.verify({ force: true });
  assert.ok(calls.some((c) => c.method === "ping"));

  await cpp.cooldown();
  assert.equal(cpp.state, "C++23 sleeping");

  // Single-file mode strips #include <...> additionalTextEdits; multi-file keeps them
  const rawCompletion = {
    items: [
      {
        label: "vector",
        additionalTextEdits: [
          { newText: "#include <vector>\n", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } } },
          { newText: "std::", range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } } },
        ],
      },
    ],
  };
  const single = sanitizeBrowserCppCompletionResult(rawCompletion, false);
  assert.equal(single.items[0].additionalTextEdits.length, 1);
  assert.equal(single.items[0].additionalTextEdits[0].newText, "std::");

  const workspace = sanitizeBrowserCppCompletionResult(rawCompletion, true);
  assert.equal(workspace.items[0].additionalTextEdits.length, 2);

  // Prelude stability: comment edits keep cached prelude; colliding struct triggers re-extract
  let extractCount = 0;
  const extractor = (source: string) => {
    extractCount += 1;
    return {
      code: source.includes("struct ListNode") ? "\n// omitted ListNode\n" : "\nstruct ListNode {};\n",
      definedTypes: ["ListNode"],
    };
  };
  const ctx = { initialSource: "/** ListNode */" };
  const first = resolveStableBrowserCppPreludeWithExtractor("int x = 1;", ctx, null, extractor);
  assert.match(first.prelude, /struct ListNode \{\};/);
  const second = resolveStableBrowserCppPreludeWithExtractor("int x = 1; // comment", ctx, first.cache, extractor);
  assert.equal(second.prelude, first.prelude);
  assert.equal(extractCount, 1);
  const collision = resolveStableBrowserCppPreludeWithExtractor("struct ListNode { int v; };", ctx, second.cache, extractor);
  assert.notEqual(collision.prelude, first.prelude);
  assert.match(collision.prelude, /omitted ListNode/);
});

test("HybridRustEngine prefers native fallback when ready and declares all 6 plugins cleanly", async () => {
  const nativeCalls: string[] = [];
  const rustPlugin = createRustIntelligencePlugin({
    fallbackTransport: async (method) => {
      nativeCalls.push(method);
      if (method === "prepare") return { status: { available: true, ready: true } };
      if (method === "hover") return { available: true, result: { contents: [{ value: "native rust hover" }] } };
      return { available: false };
    },
  });
  const rustEngine = rustPlugin.createEngine({});
  const hover = await rustEngine.request("hover", { text: "fn main() {}", position: { line: 0, character: 4 } });
  assert.equal(hover.contents[0].value, "native rust hover");
  assert.deepEqual(nativeCalls, ["prepare", "hover"]);

  const javaPlugin = createJavaIntelligencePlugin();
  assert.equal(javaPlugin.capabilities.hover, true);
  assert.equal(javaPlugin.capabilities.signatureHelp, true);
  assert.equal(javaPlugin.capabilities.definition, true);
  assert.equal(javaPlugin.capabilities.references, true);
  assert.equal(javaPlugin.capabilities.documentSymbols, true);
  assert.equal(javaPlugin.capabilities.format, true);

  const cppPlugin = createCppIntelligencePlugin();
  assert.equal(cppPlugin.capabilities.signatureHelp, true);
  assert.equal(cppPlugin.capabilities.rename, true);
  assert.equal(cppPlugin.capabilities.format, true);

  const pyPlugin = createPythonIntelligencePlugin();
  assert.equal(pyPlugin.capabilities.inlayHints, true);
  assert.equal(pyPlugin.capabilities.rename, true);
  assert.equal(pyPlugin.capabilities.format, true);

  const [jsPack, tsPack] = createJsTsPacks();
  assert.equal(jsPack.intelligence.usesBuiltInMonacoCompletions, true);
  assert.equal(tsPack.intelligence.id, "typescript");
  assert.match(DEFAULT_JSTS_STDLIB_DTS, /declare module "@datastructures-js\/priority-queue"/);
  assert.match(DEFAULT_JSTS_STDLIB_DTS, /declare module "lodash"/);
});

test("serializeHostContextKey produces identical keys across distinct object references with identical contents", () => {
  const first = { initialSource: "class Solution {}", supportCode: "class TreeNode {}" };
  const second = { initialSource: "class Solution {}", supportCode: "class TreeNode {}" };
  const changed = { initialSource: "class Solution {}", supportCode: "class ListNode {}" };

  assert.equal(serializeHostContextKey(undefined), "");
  assert.equal(serializeHostContextKey(first), serializeHostContextKey(second));
  assert.notEqual(serializeHostContextKey(first), serializeHostContextKey(changed));
});
