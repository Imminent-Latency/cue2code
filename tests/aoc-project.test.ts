import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import {
  buildFileTree,
  dayStarterFile,
  inferJavaMainClass,
  listRunnableEntries,
  normalizeProjectPath,
  parseShellArgs,
  selectCppCompileSources,
  starterFileContent,
} from "../lib/aoc-project";
import { AocStore } from "../lib/aoc-store";
import {
  findCppToolchain,
  findJavaToolchain,
  runAocTerminal,
  type AocTerminalStreamEvent,
} from "../lib/aoc-runner";
import { CppLspServer } from "../lib/cpp-lsp";

test("normalizeProjectPath validates paths and parseShellArgs tokenizes safely", () => {
  assert.equal(normalizeProjectPath("./src//Main.java"), "src/Main.java");
  assert.equal(normalizeProjectPath("src\\utils\\Grid.java"), "src/utils/Grid.java");
  assert.equal(normalizeProjectPath("/src/utils/math/"), "src/utils/math");

  for (const bad of [
    "",
    " ",
    "..",
    "src/../secret",
    "./.",
    "a/b\u0000c",
    "bad space/Main.java",
    ".git/config",
    ".cue2code/state",
  ]) {
    assert.throws(() => normalizeProjectPath(bad));
  }

  assert.deepEqual(parseShellArgs(""), []);
  assert.deepEqual(parseShellArgs("example.txt --part 2"), ["example.txt", "--part", "2"]);
  assert.deepEqual(parseShellArgs('"my input.txt" \'hello world\''), [
    "my input.txt",
    "hello world",
  ]);
});

test("buildFileTree, inferJavaMainClass, listRunnableEntries, selectCppCompileSources, and starterFileContent work for src/ projects", () => {
  const files = {
    "src/Main.java": "public class Main { public static void main(String[] a) {} }",
    "src/Part2.java": "public class Part2 { public static void main(String[] a) {} }",
    "src/utils/Grid.java": "package utils; public class Grid {}",
    "tools/Runner.java": "package tools; public class Runner { public static void main(String[] a) {} }",
    "input.txt": "hello\n",
  };
  const tree = buildFileTree(files, ["src", "src/utils", "src/utils/math", "tools"]);
  assert.deepEqual(
    tree.map((n) => `${n.kind}:${n.name}`),
    ["folder:src", "folder:tools", "file:input.txt"],
  );
  const srcNode = tree[0];
  assert.equal(srcNode.kind, "folder");
  assert.ok(srcNode.children.some((c) => c.kind === "folder" && c.name === "utils"));

  assert.equal(inferJavaMainClass("src/Main.java", files["src/Main.java"]), "Main");
  assert.equal(inferJavaMainClass("src/utils/Grid.java", files["src/utils/Grid.java"]), "utils.Grid");

  const runnables = listRunnableEntries("java", files, 1);
  assert.equal(runnables[0], "src/Main.java");
  assert.ok(runnables.includes("src/Part2.java"));
  assert.ok(runnables.includes("tools/Runner.java"));
  assert.equal(runnables.includes("src/utils/Grid.java"), false);

  const cppFiles = {
    "src/main.cpp": "int main() { return 0; }",
    "src/utils/math.hpp": "#pragma once",
    "src/utils/math.cpp": "int add(int a, int b) { return a + b; }",
    "src/alt_main.cpp": "int main() { return 1; }",
  };
  const cppSources = selectCppCompileSources("src/main.cpp", cppFiles);
  assert.deepEqual(cppSources, ["src/main.cpp", "src/utils/math.cpp"]);

  // src/ is stripped from Java package declaration, while subdirectories keep nested packages.
  assert.doesNotMatch(starterFileContent("java", "src/Helper.java"), /\bpackage\b/);
  assert.match(starterFileContent("java", "src/utils/Grid.java"), /^package utils;/);
  assert.match(starterFileContent("java", "src/utils/deep/Point.java"), /^package utils\.deep;/);
  assert.match(starterFileContent("java", "tools/Tool.java"), /^package tools;/);
  assert.match(starterFileContent("cpp", "src/utils/grid.hpp"), /^#pragma once/);
  assert.equal(starterFileContent("java", "example.txt"), "");
});

test("AocStore manages real per-day directories on disk, nested subfolders, input.txt sync, and legacy migration", async () => {
  const store = await AocStore.open(":memory:");
  try {
    // Unmodified legacy Solution.java (split("\\R")) upgrades cleanly to src/Main.java + input.txt.
    const exactLegacy = `import java.util.*;

public class Solution {
    public Object part1(String input) {
        String[] lines = input.stripTrailing().split("\\\\R");
        return "";
    }

    public Object part2(String input) {
        String[] lines = input.stripTrailing().split("\\\\R");
        return "";
    }
}
`;
    await store.saveCode(1, "java", exactLegacy);
    const day1Proj = await store.ensureProjectForDay(1, "java");
    assert.ok(day1Proj.rootDir);
    assert.equal(day1Proj.files["src/Main.java"], dayStarterFile("java", 1).content);
    assert.equal(day1Proj.files["src/Solution.java"], undefined);
    assert.equal(day1Proj.files["input.txt"], "");
    assert.ok(existsSync(path.join(day1Proj.rootDir, "src", "Main.java")));
    assert.equal((await store.getDay(1, "java")).entryFiles?.java, "src/Main.java");

    // Customized legacy pre-VFS code migrates to src/Solution.java and remains runnable.
    await store.saveCode(3, "java", "public class Solution { Object part1(String s) { return 42; } }");
    const day3Proj = await store.ensureProjectForDay(3, "java");
    assert.match(day3Proj.files["src/Solution.java"], /return 42/);
    assert.equal((await store.getDay(3, "java")).entryFiles?.java, "src/Solution.java");

    // Nested subfolder creation, file creation, rename, input.txt two-way sync, and reset.
    const withSubfolder = store.createProjectFolder(1, "java", "src/utils/math");
    assert.ok(withSubfolder.folders.includes("src/utils"));
    assert.ok(withSubfolder.folders.includes("src/utils/math"));
    assert.ok(existsSync(path.join(withSubfolder.rootDir, "src", "utils", "math")));

    store.createProjectFile(1, "java", "src/utils/math/Helper.java");
    await store.setDayEntryFile(1, "java", "src/utils/math/Helper.java");
    const renamed = await store.renameProjectPath(
      1,
      "java",
      "src/utils/math/Helper.java",
      "src/utils/math/GridMath.java",
    );
    assert.ok(renamed.files["src/utils/math/GridMath.java"]);
    assert.equal(renamed.files["src/utils/math/Helper.java"], undefined);
    assert.equal(
      (await store.getDay(1, "java")).entryFiles?.java,
      "src/utils/math/GridMath.java",
    );

    // Editing input.txt updates day.puzzleInput, and saveInput updates input.txt on disk.
    await store.putProjectFile(1, "java", "input.txt", "10\n20\n");
    assert.equal((await store.getDay(1, "java")).puzzleInput, "10\n20\n");
    await store.saveInput(1, "99\n100\n", "manual");
    assert.equal(store.getProject(1, "java").files["input.txt"], "99\n100\n");

    // Resetting restores src/Main.java starter without removing custom subfolders/files.
    await store.putProjectFile(1, "java", "src/Main.java", "changed");
    const resetProj = await store.resetDayStarter(1, "java");
    assert.equal(resetProj.files["src/Main.java"], dayStarterFile("java", 1).content);
    assert.ok(resetProj.files["src/utils/math/GridMath.java"]);
  } finally {
    await store.close();
    rmSync(store.workspaceRoot, { recursive: true, force: true });
  }
});

test("runAocTerminal compiles and streams real stdout/stderr directly from per-day workspace directories", async (t) => {
  const javaTool = findJavaToolchain();
  const cppTool = findCppToolchain();

  const tempRoot = mkdtempSync(path.join(os.tmpdir(), "cue2code-aoc-term-"));
  try {
    if (javaTool.available) {
      const javaDir = path.join(tempRoot, "java-ws");
      mkdirSync(path.join(javaDir, "src", "utils"), { recursive: true });
      writeFileSync(
        path.join(javaDir, "src", "utils", "MathUtil.java"),
        `package utils;
public final class MathUtil {
    public static long sumLines(java.util.List<String> lines) {
        long s = 0;
        for (String line : lines) if (!line.isBlank()) s += Long.parseLong(line.trim());
        return s;
    }
}
`,
        "utf8",
      );
      writeFileSync(
        path.join(javaDir, "src", "Main.java"),
        `import java.nio.file.*;
import utils.MathUtil;

public class Main {
    public static void main(String[] args) throws Exception {
        var path = Path.of(args.length > 0 ? args[0] : "input.txt");
        var lines = Files.readAllLines(path);
        System.out.println("part=" + System.getenv("AOC_PART") + " file=" + path);
        System.out.println(MathUtil.sumLines(lines));
    }
}
`,
        "utf8",
      );
      writeFileSync(path.join(javaDir, "input.txt"), "10\n20\n", "utf8");
      writeFileSync(path.join(javaDir, "example.txt"), "3\n4\n5\n", "utf8");

      const events: AocTerminalStreamEvent[] = [];
      const res = await runAocTerminal({
        runId: "term-java-1",
        day: 1,
        part: 2,
        language: "java",
        projectDir: javaDir,
        entryPath: "src/Main.java",
        args: ["example.txt"],
        onEvent: (ev) => events.push(ev),
      });

      assert.equal(res.status, "ok");
      assert.equal(res.targetKind, "terminal");
      assert.equal(res.exitCode, 0);
      assert.equal(res.answer, "12");
      assert.match(res.stdout, /part=2 file=example\.txt/);
      assert.ok(events.some((e) => e.type === "status" && e.phase === "compiling"));
      assert.ok(events.some((e) => e.type === "status" && e.phase === "running"));
      assert.ok(events.some((e) => e.type === "stdout" && e.chunk.includes("12")));
      // Build artifacts (.class) must never pollute the user's project directory.
      assert.equal(
        readdirSync(path.join(javaDir, "src")).some((n) => n.endsWith(".class")),
        false,
      );
    }

    if (cppTool.available) {
      const cppDir = path.join(tempRoot, "cpp-ws");
      mkdirSync(path.join(cppDir, "src", "utils"), { recursive: true });
      writeFileSync(
        path.join(cppDir, "src", "utils", "math.hpp"),
        "#pragma once\nlong long add_ten(long long x);\n",
        "utf8",
      );
      writeFileSync(
        path.join(cppDir, "src", "utils", "math.cpp"),
        '#include "utils/math.hpp"\nlong long add_ten(long long x) { return x + 10; }\n',
        "utf8",
      );
      writeFileSync(
        path.join(cppDir, "src", "main.cpp"),
        `#include "utils/math.hpp"
#include <fstream>
#include <iostream>
#include <string>

int main(int argc, char** argv) {
    std::string p = argc > 1 ? argv[1] : "input.txt";
    std::ifstream ifs(p);
    long long x = 0, sum = 0;
    while (ifs >> x) sum += add_ten(x);
    std::cout << "file=" << p << "\\n" << sum << "\\n";
    return 0;
}
`,
        "utf8",
      );
      writeFileSync(path.join(cppDir, "input.txt"), "1\n2\n", "utf8");
      writeFileSync(path.join(cppDir, "example.txt"), "5\n15\n", "utf8");

      const events: AocTerminalStreamEvent[] = [];
      const res = await runAocTerminal({
        runId: "term-cpp-1",
        day: 1,
        part: 1,
        language: "cpp",
        projectDir: cppDir,
        entryPath: "src/main.cpp",
        args: ["example.txt"],
        onEvent: (ev) => events.push(ev),
      });

      assert.equal(res.status, "ok");
      assert.equal(res.targetKind, "terminal");
      assert.equal(res.exitCode, 0);
      assert.equal(res.answer, "40");
      assert.match(res.stdout, /file=example\.txt/);
      assert.ok(events.some((e) => e.type === "stdout" && e.chunk.includes("40")));
    }

    if (!javaTool.available && !cppTool.available) {
      t.skip("Neither Java nor C++ toolchain available");
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
});

test("Java browser LSP worker syncs src/ workspaces, removes warmup Solution.java, and isolates diagnostics per URI", async () => {
  const source = await readFile("public/java/worker.js", "utf8");
  const sentControl: string[] = [];
  const sentNotifies: Array<{ method: string; params: any }> = [];
  let emit: (type: string, data: any) => void;

  class Client {
    constructor(_bridge: unknown, callback: typeof emit) {
      emit = callback;
    }
    async notify(method: string, params: any) {
      sentNotifies.push({ method, params });
      if (method === "textDocument/didSave") {
        emit("notification", {
          method: "textDocument/publishDiagnostics",
          params: {
            uri: params.textDocument.uri,
            diagnostics: params.textDocument.uri.endsWith("src/Main.java")
              ? [{ message: "src Main diag", severity: 2 }]
              : [],
          },
        });
      }
    }
    async request() {
      return [];
    }
  }

  const context = vm.createContext({
    importScripts() {},
    createJarTransport: () => ({
      natives: {},
      bridge: {
        async send(msg: string) {
          sentControl.push(msg);
        },
      },
    }),
    cheerpjInit: async () => {},
    cheerpjRunJar: () => new Promise(() => {}),
    BrowserLanguageClient: Client,
    postMessage: (message: unknown) => messages.push(message),
  });
  const messages: any[] = [];
  vm.runInContext(source, context);

  context.onmessage({
    data: {
      id: 1,
      method: "diagnostics",
      filePath: "src/Main.java",
      text: "public class Main {}",
      workspaceFiles: {
        "src/Main.java": "public class Main {}",
        "src/utils/Grid.java": "package utils; public class Grid {}",
      },
    },
  });
  await vm.runInContext("queue", context);
  const res1 = messages.find((m) => m.id === 1);
  assert.deepEqual(res1.result, [{ message: "src Main diag", severity: 2 }]);
  assert.ok(sentControl.includes("\u0000FS:DELETE:Solution.java"));
  assert.ok(sentControl.some((s) => s.startsWith("\u0000FS:WRITE:src/Main.java\n")));
  assert.ok(sentControl.some((s) => s.startsWith("\u0000FS:WRITE:src/utils/Grid.java\n")));
  assert.ok(
    sentNotifies.some(
      (n) =>
        n.method === "workspace/didChangeWatchedFiles" &&
        n.params.changes.some((c: any) => c.uri.endsWith("/Solution.java") && c.type === 3),
    ),
  );
});

test("CppLspServer resolves cross-file #include headers inside src/ workspace mode", async (t) => {
  const server = new CppLspServer();
  try {
    const status = await server.prepare();
    if (!status.ready) {
      t.skip("clangd unavailable");
      return;
    }

    const files = {
      "src/utils/math.hpp": "#pragma once\nnamespace aoc_test { inline int triple(int x) { return x * 3; } }\n",
      "src/main.cpp": `#include "utils/math.hpp"
int main() {
    return aoc_test::triple(7);
}
`,
    };
    const diags = await server.diagnostics(files["src/main.cpp"], undefined, {
      filePath: "src/main.cpp",
      files,
    });
    assert.deepEqual(
      diags.filter((d) => d.severity === 1),
      [],
    );

    const badText = `#include "utils/math.hpp"\nint main() { return aoc_test::missing_fn(); }\n`;
    const errDiags = await server.diagnostics(badText, undefined, {
      filePath: "src/main.cpp",
      files: { ...files, "src/main.cpp": badText },
    });
    assert.ok(errDiags.some((d) => d.severity === 1));
  } finally {
    await server.close();
  }
});
