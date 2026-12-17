import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { aiFeedbackTargetSchema } from "../lib/ai-feedback-types";
import {
  dayStarterFile,
  defaultEntryPath,
  editorLanguageForPath,
  selectCppCompileSources,
  starterFileContent,
} from "../lib/aoc-project";
import {
  buildWasiDirectoryMap,
  hasCppExceptionSyntax,
} from "../lib/browser-runtimes/workers/cpp-exec-worker";
import { encodeTeavmFs } from "../lib/browser-runtimes/workers/java-exec-worker";
import {
  getConnectionAlert,
  getConnectionPendingStatus,
  getResumeAttemptBlocker,
  getStartProblemBlocker,
} from "../lib/connection-alerts";
import { demoProblem } from "../lib/demo";
import { getReferenceProvider, hasReferenceProvider } from "../lib/harnesses/reference-help/registry";
import { snippetsForLanguage } from "../lib/language-snippets";
import {
  ALL_LANGUAGE_IDS,
  LANGUAGE_CONFIGS,
  availableLanguages,
  languageConfig,
  normalizeLanguage,
  starterForLanguage,
} from "../lib/languages";
import {
  LEETCODE_JS_TS_DTS,
  wrapCSharpForLsp,
  wrapPythonForLsp,
  wrapRustForLsp,
} from "../lib/leetcode-support";
import { findRunnableGutterLines } from "../lib/runnable-lines";
import { commentWords } from "../lib/spelling";

test("ALL_LANGUAGE_IDS and normalization cover all seven shipping languages", () => {
  assert.deepEqual(ALL_LANGUAGE_IDS, [
    "java",
    "cpp",
    "python",
    "javascript",
    "typescript",
    "rust",
    "csharp",
  ]);
  assert.equal(normalizeLanguage("python3"), "python");
  assert.equal(normalizeLanguage("py"), "python");
  assert.equal(normalizeLanguage("js"), "javascript");
  assert.equal(normalizeLanguage("ts"), "typescript");
  assert.equal(normalizeLanguage("rs"), "rust");
  assert.equal(normalizeLanguage("c#"), "csharp");
  assert.equal(normalizeLanguage("cs"), "csharp");
  assert.equal(normalizeLanguage("dotnet"), "csharp");
  assert.equal(normalizeLanguage("c++"), "cpp");
  assert.equal(normalizeLanguage(undefined), "java");

  for (const id of ALL_LANGUAGE_IDS) {
    assert.equal(LANGUAGE_CONFIGS[id].id, id);
    assert.ok(languageConfig(id).filename.length > 0);
    assert.ok(languageConfig(id).aocEntryPath.length > 0);
  }
});

test("demoProblem exposes starters for all seven languages", () => {
  assert.deepEqual(availableLanguages(demoProblem), [...ALL_LANGUAGE_IDS]);
  for (const id of ALL_LANGUAGE_IDS) {
    const starter = starterForLanguage(demoProblem, id);
    assert.ok(starter && starter.length > 20, `Missing starter for ${id}`);
  }
});

test("leetcode-support wraps Python/Rust and declares LeetCode JS/TS globals", () => {
  const py = wrapPythonForLsp("def twoSum(head: ListNode, root: TreeNode):\n    pass\n");
  assert.ok(py.lineOffset > 0);
  assert.ok(py.definedTypes.includes("ListNode"));
  assert.ok(py.definedTypes.includes("TreeNode"));

  const rs = wrapRustForLsp("pub fn f(_a: Option<Box<ListNode>>, _b: Option<Rc<RefCell<TreeNode>>>) {}");
  assert.ok(rs.lineOffset > 0);
  assert.ok(rs.text.includes("use std::collections"));
  assert.ok(rs.definedTypes.includes("ListNode"));

  const cs = wrapCSharpForLsp("public class Solution { public ListNode? F(TreeNode? t) => null; }");
  assert.ok(cs.lineOffset > 0);
  assert.ok(cs.text.includes("using System.Collections.Generic;"));
  assert.ok(cs.definedTypes.includes("ListNode"));
  assert.ok(cs.definedTypes.includes("TreeNode"));

  assert.ok(LEETCODE_JS_TS_DTS.includes("MinPriorityQueue"));
  assert.ok(LEETCODE_JS_TS_DTS.includes("PriorityQueue"));
  assert.ok(LEETCODE_JS_TS_DTS.includes("ListNode"));
  assert.ok(LEETCODE_JS_TS_DTS.includes("TreeNode"));
});

test("snippets, comment spelling, and runnable gutter lines handle all seven languages", () => {
  for (const id of ALL_LANGUAGE_IDS) {
    assert.ok(snippetsForLanguage(id).length >= 3, `Expected >= 3 snippets for ${id}`);
  }

  const pyWords = commentWords("# comment prose here\nx = 'ignored string'", "python");
  assert.ok(pyWords.some((w) => w.word === "comment"));
  assert.ok(!pyWords.some((w) => w.word === "ignored"));

  const tsWords = commentWords("// check comment words\nconst s = `ignoredliteral string`;", "typescript");
  assert.ok(tsWords.some((w) => w.word === "check"));
  assert.ok(!tsWords.some((w) => w.word === "ignoredliteral"));

  const csWords = commentWords('// verify csharp comment\nvar s = @"ignoredverbatim";', "csharp");
  assert.ok(csWords.some((w) => w.word === "verify"));
  assert.ok(!csWords.some((w) => w.word === "ignoredverbatim"));

  assert.equal(
    findRunnableGutterLines("def main():\n    pass\n", "python", "src/main.py")[0]?.symbol,
    "main",
  );
  assert.equal(
    findRunnableGutterLines("function part1() {}\n", "javascript", "src/main.js")[0]?.symbol,
    "part1",
  );
  assert.equal(
    findRunnableGutterLines("export function main() {}\n", "typescript", "src/main.ts")[0]?.symbol,
    "main",
  );
  assert.equal(
    findRunnableGutterLines("fn main() {}\n", "rust", "src/main.rs")[0]?.symbol,
    "main",
  );
  assert.equal(
    findRunnableGutterLines("using System;\nConsole.WriteLine(1);\n", "csharp", "src/Program.cs")[0]?.symbol,
    "<top-level>",
  );
});

test("AoC project paths, reference providers, schemas, and alerts work for all seven languages", () => {
  for (const id of ALL_LANGUAGE_IDS) {
    const entry = defaultEntryPath(id, 1);
    const starter = starterFileContent(id, entry);
    const dayStarter = dayStarterFile(id, 1);
    assert.ok(entry.startsWith("src/"));
    assert.ok(starter.length >= 15);
    assert.ok(dayStarter.content.length > 20);
    const langInfo = editorLanguageForPath(entry, id);
    assert.equal(langInfo.monacoLanguage, languageConfig(id).monacoLanguage);
    assert.equal(langInfo.supportsLsp, true);

    assert.equal(hasReferenceProvider(id), true);
    const provider = getReferenceProvider(id);
    assert.equal(provider.id, id);

    assert.equal(
      aiFeedbackTargetSchema.safeParse({
        kind: "aoc-reference-help",
        day: 1,
        messageId: "m1",
        language: id,
      }).success,
      true,
    );
  }

  const baseBridge = {
    kind: "ready" as const,
    bridgeReachable: true,
    isSignedIn: true,
    version: "0.3.0",
    label: "Connected",
    detail: "Ready",
    actionLabel: "Open",
    checkedAt: Date.now(),
  };
  for (const id of ["python", "javascript", "typescript", "rust", "csharp"] as const) {
    assert.equal(
      getStartProblemBlocker({
        sessionLanguage: id,
        isDemo: false,
        connection: baseBridge,
        agentStatus: { signedIn: true },
        javaStatus: "Not loaded",
        cppStatus: "Not loaded",
        engineStatus: "Not loaded",
        busy: false,
        hasValidMinutes: true,
      }).blocked,
      false,
    );
    assert.equal(
      getResumeAttemptBlocker({
        language: id,
        javaStatus: "Not loaded",
        cppStatus: "Not loaded",
        engineStatus: "Not loaded",
        busy: false,
      }).blocked,
      false,
    );
    assert.equal(
      getConnectionAlert({
        connection: baseBridge,
        agentStatus: { signedIn: true },
        language: id,
        javaStatus: "Not loaded",
        cppStatus: "Not loaded",
        engineStatus: "Not loaded",
      }),
      null,
    );
    assert.equal(
      getConnectionPendingStatus({
        connection: baseBridge,
        agentStatus: { signedIn: true },
        language: id,
        javaStatus: "Not loaded",
        cppStatus: "Not loaded",
        engineStatus: "Not loaded",
      }),
      null,
    );
  }
});

test("licensing compliance artifacts and clean-room Rust policy are intact", () => {
  const root = process.cwd();
  const rootLicensePath = path.join(root, "LICENSE");
  const rootNoticeFilePath = path.join(root, "NOTICE");
  const rootNoticePath = path.join(root, "THIRD-PARTY-NOTICES.md");
  const runtimeNoticePath = path.join(root, "public", "runtimes", "THIRD-PARTY-NOTICES.md");
  const cppLicensePath = path.join(root, "public", "runtimes", "cpp", "LICENSES.md");
  const rustLicensePath = path.join(root, "public", "runtimes", "rust", "LICENSES.md");
  const csharpLicensePath = path.join(root, "public", "runtimes", "csharp", "LICENSES.md");
  const javaNoticePath = path.join(root, "public", "runtimes", "java", "THIRD-PARTY-NOTICES.md");

  assert.equal(existsSync(rootLicensePath), true);
  assert.equal(existsSync(rootNoticeFilePath), true);
  assert.equal(existsSync(rootNoticePath), true);
  assert.equal(existsSync(runtimeNoticePath), true);
  assert.equal(existsSync(cppLicensePath), true);
  assert.equal(existsSync(rustLicensePath), true);
  assert.equal(existsSync(csharpLicensePath), true);
  assert.equal(existsSync(javaNoticePath), true);

  const rootLicense = readFileSync(rootLicensePath, "utf8");
  assert.match(rootLicense, /Apache License/);
  assert.match(rootLicense, /Version 2\.0, January 2004/);
  const rootAttribution = readFileSync(rootNoticeFilePath, "utf8");
  assert.match(rootAttribution, /Cue2Code/);

  const rootPkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(rootPkg.license, "Apache-2.0");
  const workspaceDirs = readdirSync(path.join(root, "packages"));
  assert.ok(workspaceDirs.length >= 9);
  for (const dir of workspaceDirs) {
    const pkgFile = path.join(root, "packages", dir, "package.json");
    if (!existsSync(pkgFile)) continue;
    const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
    assert.equal(pkg.license, "Apache-2.0", `expected Apache-2.0 in packages/${dir}/package.json`);
  }

  const rootNotice = readFileSync(rootNoticePath, "utf8");
  const cppLicense = readFileSync(cppLicensePath, "utf8");
  const rustLicense = readFileSync(rustLicensePath, "utf8");
  const javaNotice = readFileSync(javaNoticePath, "utf8");

  assert.match(cppLicense, /GPL-3\.0-or-later WITH GCC-exception-3\.1/);
  assert.match(cppLicense, /LGPL-2\.1-or-later/);
  assert.match(cppLicense, /Apache-2\.0 WITH LLVM-exception/);
  assert.match(cppLicense, /GNU GENERAL PUBLIC LICENSE/);
  assert.match(cppLicense, /GCC RUNTIME LIBRARY EXCEPTION/);
  assert.match(cppLicense, /GNU LESSER GENERAL PUBLIC LICENSE/);
  assert.match(cppLicense, /LLVM Exceptions to the Apache 2\.0 License/);
  assert.match(cppLicense, /Apache License/);

  assert.match(rustLicense, /MIT License/);
  assert.match(rustLicense, /Apache License/);
  assert.match(rustLicense, /LLVM Exceptions to the Apache 2\.0 License/);
  assert.match(rustLicense, /Redistribution and use in source and binary forms/);

  assert.match(
    javaNotice,
    /GNU General Public License, version 2, with the Classpath Exception/i,
  );
  assert.match(javaNotice, /Apache License 2\.0/i);
  assert.match(rootNotice, /MPL-2\.0/);
  assert.match(rootNotice, /Apache-2\.0/);
  assert.match(rootNotice, /clean-room/i);
  assert.match(rootNotice, /dictionary-en/);
  assert.match(rootNotice, /nspell/);
  assert.match(rootNotice, /@anthropic-ai\/claude-agent-sdk/);
  assert.match(rootNotice, /@img\/sharp-libvips/);
  assert.match(rootNotice, /caniuse-lite/);
  assert.match(rootNotice, /Google Fonts/);
  assert.equal(
    existsSync(path.join(root, "spikes", "browser-runtimes", "vendor", "ra-monaco-astro")),
    false,
  );
});

test("Java/C++ WASM workers handle multi-file filtering, masked exceptions, nested WASI dirs, and TeaVM FS", () => {
  const root = process.cwd();
  assert.equal(
    existsSync(path.join(root, "lib", "browser-runtimes", "workers", "java-exec-worker.ts")),
    true,
  );
  const prepareScript = readFileSync(path.join(root, "tools", "prepare-app.mjs"), "utf8");
  assert.match(prepareScript, /java-exec-worker\.ts/);

  // C++ exception guard ignores comments/strings and catches actual throw/try syntax.
  assert.equal(
    hasCppExceptionSyntax(`// Note: try { throw 1; } catch (...) {}\nconst char* s = "throw";\nint main() { return 0; }`),
    false,
  );
  assert.equal(hasCppExceptionSyntax(`int main() { throw 1; }`), true);

  // Secondary main() files are excluded cleanly.
  assert.deepEqual(
    selectCppCompileSources("src/main.cpp", {
      "src/main.cpp": "int main() { return 0; }",
      "src/helper.cpp": "int helper() { return 42; }",
      "src/part2.cpp": "int main() { return 1; }",
    }),
    ["src/main.cpp", "src/helper.cpp"],
  );

  // Nested WASI directory tree materializes subdirectories cleanly.
  const dirMap = buildWasiDirectoryMap({ "data/in.txt": "hello\n", "root.txt": "ok" });
  assert.ok(dirMap.has("root.txt"));
  const dataDir = dirMap.get("data") as any;
  assert.ok(dataDir?.contents?.has("in.txt"));

  // TeaVM VFS encoder emits TEAVMFS1 header, nested dirs, and file payloads.
  const fsPayload = encodeTeavmFs({ "data/in.txt": "abc" });
  assert.ok(fsPayload?.startsWith("TEAVMFS1\n"));
  assert.ok(fsPayload?.includes("data/in.txtabc"));
});

test("editorLanguageForPath handles .pyi, .jsx, .tsx, and shebang content fallback", () => {
  assert.deepEqual(editorLanguageForPath("stubs/helper.pyi", "python"), {
    monacoLanguage: "python",
    supportsLsp: true,
  });
  assert.deepEqual(editorLanguageForPath("components/view.jsx", "javascript"), {
    monacoLanguage: "javascript",
    supportsLsp: true,
  });
  assert.deepEqual(editorLanguageForPath("components/view.tsx", "typescript"), {
    monacoLanguage: "typescript",
    supportsLsp: true,
  });
  assert.deepEqual(
    editorLanguageForPath("scripts/run", "java", "#!/usr/bin/env python3\nprint('hi')\n"),
    {
      monacoLanguage: "python",
      supportsLsp: false,
    },
  );
});
