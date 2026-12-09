import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  extractPythonDocumentSymbols,
  createPythonIntelligencePlugin,
  unshiftPythonResponse,
} from "@cue2code/languages/python";
import { createJavaIntelligencePlugin } from "@cue2code/languages/java";
import {
  createCppIntelligencePlugin,
  CppEngine,
} from "@cue2code/languages/cpp";
import {
  createJsTsPacks,
  DEFAULT_JSTS_STDLIB_DTS,
} from "@cue2code/languages/jsts";
import { createRustIntelligencePlugin } from "@cue2code/languages/rust";
import type { CoordinateMap } from "@cue2code/intellisense";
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

test("All 6 language plugins declare full IDE IntelliSense capabilities and stdlib declarations", () => {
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

  const rustPlugin = createRustIntelligencePlugin();
  assert.equal(rustPlugin.capabilities.signatureHelp, true);
  assert.equal(rustPlugin.capabilities.definition, true);
  assert.equal(rustPlugin.capabilities.documentSymbols, true);

  const javaWorkerSrc = readFileSync("public/java/worker.js", "utf8");
  for (const method of ["hover", "signatureHelp", "definition", "references", "documentSymbols", "format"]) {
    assert.match(javaWorkerSrc, new RegExp(`data\\.method === "${method}"`));
  }

  assert.equal(typeof CppEngine, "function");
});
