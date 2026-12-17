import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  findCSharpRunnableLines,
  maskCSharpSource,
} from "@cue2code/languages/csharp";
import { DEFAULT_RUNTIME_ASSETS } from "@cue2code/runtimes";
import { resolveIdeRunTarget } from "@cue2code/workbench";
import { createCSharpWorkerHandler } from "../lib/browser-runtimes/workers/csharp-lsp-worker";
import { judgeDemo } from "../lib/demo-judge";
import { getReferenceProvider } from "../lib/harnesses/reference-help/registry";
import { analyzeLeetCodeSupport, wrapCSharpForLsp } from "../lib/leetcode-support";
import { LANGUAGE_CONFIGS, normalizeLanguage } from "../lib/languages";

test("C# 14 language config and aliases resolve cleanly", () => {
  assert.equal(normalizeLanguage("csharp"), "csharp");
  assert.equal(normalizeLanguage("C#"), "csharp");
  assert.equal(normalizeLanguage("cs"), "csharp");
  assert.equal(normalizeLanguage("dotnet"), "csharp");
  assert.equal(LANGUAGE_CONFIGS.csharp.leetcodeSlug, "csharp");
  assert.equal(LANGUAGE_CONFIGS.csharp.profileLabel, "C# 14 (.NET 10)");
  assert.equal(LANGUAGE_CONFIGS.csharp.aocEntryPath, "src/Program.cs");
});

test("maskCSharpSource and findCSharpRunnableLines detect Main and top-level Program.cs", () => {
  const masked = maskCSharpSource(
    `// Console.WriteLine("ignored");\nvar v = @"static void Main() {}";\nvar r = """\nvoid Main() {}\n""";`,
  );
  assert.equal(masked.includes("Main"), false);

  const topLevelTargets = findCSharpRunnableLines(
    "using System;\n\nConsole.WriteLine(42);\n",
  );
  assert.equal(topLevelTargets.length, 1);
  assert.equal(topLevelTargets[0]?.symbol, "<top-level>");
  assert.equal(topLevelTargets[0]?.line, 3);

  const mainTargets = findCSharpRunnableLines(
    "public class Program {\n  public static void Main(string[] args) {\n    Console.WriteLine(1);\n  }\n}\n",
  );
  assert.equal(mainTargets.some((t) => t.kind === "class" && t.symbol === "Program" && t.line === 1), true);
  assert.equal(mainTargets.some((t) => t.kind === "method" && t.symbol === "Program.Main" && t.line === 2), true);
});

test("wrapCSharpForLsp and analyzeLeetCodeSupport inject canonical helpers without losing offsets", () => {
  const code = "public class Solution {\n    public ListNode? Merge(TreeNode? t, Node? g) => null;\n}";
  const wrapped = wrapCSharpForLsp(code, { content: "neighbors graph" });
  assert.ok(wrapped.lineOffset > 10);
  assert.deepEqual(wrapped.definedTypes, ["ListNode", "TreeNode", "Node"]);
  assert.match(wrapped.text, /IList<Node> neighbors/);

  const analysis = analyzeLeetCodeSupport(code, "csharp", "neighbors graph");
  assert.deepEqual(analysis.definedTypes, ["ListNode", "TreeNode", "Node"]);
});

test("createCSharpWorkerHandler syncs workspace .cs files and dispatches LSP methods", async () => {
  const files = new Map<string, string>();
  const mockAnalyzer = {
    SetFile(p: string, c: string) { files.set(p, c); },
    DeleteFile(p: string) { files.delete(p); },
    ClearFiles() { files.clear(); },
    DiagnosticsJson(p: string) {
      return JSON.stringify(files.get(p)?.includes("bad") ? [{ code: "CS0029", severity: 1, message: "error", range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } } }] : []);
    },
    CompletionJson() { return JSON.stringify({ isIncomplete: false, items: [{ label: "WriteLine", kind: 2 }] }); },
    CodeActionsJson() { return "[]"; },
    HoverJson() { return JSON.stringify({ contents: [{ value: "```csharp\nvoid Console.WriteLine()\n```" }] }); },
    SignatureHelpJson() { return JSON.stringify({ signatures: [{ label: "void Foo(int x)", parameters: [{ label: "int x" }] }], activeSignature: 0, activeParameter: 0 }); },
    DefinitionJson(p: string) { return JSON.stringify([{ uri: `file:///files/project/${p}`, range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } } }]); },
    ReferencesJson() { return "[]"; },
    DocumentSymbolsJson() { return JSON.stringify([{ name: "Solution", kind: 5 }]); },
    FormatJson() { return "[]"; },
  };

  const handler = createCSharpWorkerHandler(mockAnalyzer);
  assert.deepEqual(await handler({ method: "ping" }), { ok: true, engine: "dotnet-wasm" });

  const diags = await handler({
    method: "diagnostics",
    filePath: "Program.cs",
    text: "var x = bad;",
    workspaceFiles: { "Program.cs": "var x = bad;", "Helper.cs": "class Helper {}", "input.txt": "ignored" },
  });
  assert.equal(diags.length, 1);
  assert.equal(files.has("Helper.cs"), true);
  assert.equal(files.has("input.txt"), false);

  const comp = await handler({ method: "completion", filePath: "Program.cs", text: "Console.", position: { line: 0, character: 8 } });
  assert.equal(comp.items[0].label, "WriteLine");
});

test("resolveIdeRunTarget and judgeDemo handle C# multi-file projects cleanly", async () => {
  const target = resolveIdeRunTarget({
    files: {
      "Helper.cs": "public static class Helper {}",
      "Program.cs": 'Console.WriteLine("hi");',
    },
    activeFile: "Helper.cs",
    pinnedEntryPath: null,
    fallbackLanguage: "csharp",
    allowedLanguages: ["python", "csharp"],
  });
  assert.equal(target.language, "csharp");
  assert.equal(target.entryPath, "Helper.cs");
  assert.equal(target.runnableEntries[0]?.path, "Program.cs");

  let seenFiles: Record<string, string> | undefined;
  const judged = await judgeDemo(
    "csharp",
    {
      id: "demo-cs",
      kind: "submit",
      source: "public class Solution { public int FirstRepeated(int[] readings) => 3; }",
      state: "running",
      seq: 1,
      createdAt: Date.now(),
    },
    async (req) => {
      seenFiles = req.files;
      assert.equal(req.language, "csharp");
      assert.equal(req.entryPath, "Program.cs");
      return {
        ok: true,
        status: "ok",
        exitCode: 0,
        stdout: ["3", "-1", "-1", "0", "9"].map((v) => `C2C_DEMO_RESULT=${v}`).join("\n"),
        stderr: "",
        compileMs: 12,
        runMs: 5,
        engine: "mock",
      };
    },
  );
  assert.equal(judged.result?.status_msg, "Accepted");
  assert.ok(seenFiles?.["Solution.cs"]);
});

test("csharpReferenceProvider and DEFAULT_RUNTIME_ASSETS.csharp are wired", () => {
  const provider = getReferenceProvider("csharp");
  assert.equal(provider.id, "csharp");
  assert.equal(provider.isAllowedUrl("https://learn.microsoft.com/en-us/dotnet/api/system.collections.generic.priorityqueue-2?view=net-10.0"), true);
  assert.equal(provider.isAllowedUrl("https://evil.example.com/"), false);

  const csharpSpec = DEFAULT_RUNTIME_ASSETS.csharp;
  assert.ok(csharpSpec);
  assert.equal(csharpSpec.languageId, "csharp");
  assert.equal(csharpSpec.licenseNoticePath, "/runtimes/csharp/LICENSES.md");
  const digest = createHash("sha256").update(csharpSpec.description).digest("hex");
  assert.ok(digest.length === 64);
});

test("findCSharpRunnableLines labels top-level entry with the active filename and detects class+Main", () => {
  const topLevel = 'Console.WriteLine("hello");\n';
  const solverTargets = findCSharpRunnableLines(topLevel, "src/Solver.cs");
  assert.equal(solverTargets[0]?.label, "Run Solver.cs");
  const defaultTargets = findCSharpRunnableLines(topLevel);
  assert.equal(defaultTargets[0]?.label, "Run Program.cs");

  const classBased = "public class App {\n  public static void Main(string[] args) {}\n}\n";
  assert.deepEqual(findCSharpRunnableLines(classBased, "App.cs"), [
    { line: 1, kind: "class", symbol: "App", label: "Run 'App.Main()'" },
    { line: 2, kind: "method", symbol: "App.Main", label: "Run 'App.Main()'" },
  ]);
});
