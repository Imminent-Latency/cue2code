import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeJavaRelPath, resolveJavaUri } from "@cue2code/java-lsp-wasm";
import { GET as javaLspGet } from "@/app/api/java/lsp/route";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next" || entry === "build") continue;
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) collectSourceFiles(full, out);
    else if (/\.(ts|tsx|js|mjs)$/.test(entry)) out.push(full);
  }
  return out;
}

test("active app and public/java have zero CheerpJ or leaningtech CDN references", () => {
  assert.equal(
    existsSync(path.join(ROOT, "public/java/worker.js")),
    false,
    "Old CheerpJ worker.js must be removed",
  );
  const dirs = ["app", "components", "lib", "packages", "public", "tools"];
  const hits: string[] = [];
  for (const dir of dirs) {
    for (const file of collectSourceFiles(path.join(ROOT, dir))) {
      if (file.includes(`${path.sep}runtimes${path.sep}`)) continue;
      const body = readFileSync(file, "utf8");
      if (/cheerpjInit|cheerpjRunJar|cjrtnc\.leaningtech\.com/i.test(body)) {
        hits.push(path.relative(ROOT, file));
      }
    }
  }
  assert.deepEqual(hits, [], `Unexpected CheerpJ references in: ${hits.join(", ")}`);
});

test("@cue2code/java-lsp-wasm path helpers and /api/java/lsp status endpoint work cleanly", async () => {
  assert.equal(normalizeJavaRelPath("file:///files/project/src/Main.java"), "src/Main.java");
  assert.equal(resolveJavaUri("src/utils/Adder.java"), "file:///files/project/src/utils/Adder.java");

  const port = process.env.DUO_PORT || "4318";
  const res = await javaLspGet(
    new Request(`http://127.0.0.1:${port}/api/java/lsp`, {
      headers: { host: `127.0.0.1:${port}` },
    }),
  );
  assert.equal(res.status, 200);
  const payload = (await res.json()) as { status?: { state?: string; detail?: string } };
  assert.ok(payload.status?.detail);
});

test("staged java-lsp.wasm runs OpenJDK 25 javac diagnostics, completions, auto-imports, hover, and multi-file definition in WasmGC", async (t) => {
  const stagedDir = path.join(ROOT, "public/runtimes/java/lsp");
  const wasmPath = path.join(stagedDir, "java-lsp.wasm");
  const rtPath = path.join(stagedDir, "java-lsp.wasm-runtime.js");
  const stubsPath = path.join(stagedDir, "jdk25-api-stubs.bin");
  const indexPath = path.join(stagedDir, "jdk25-class-index.json");
  if (!existsSync(wasmPath) || !existsSync(rtPath) || !existsSync(stubsPath) || !existsSync(indexPath)) {
    t.skip("public/runtimes/java/lsp assets not staged");
    return;
  }

  const indexData = JSON.parse(await readFile(indexPath, "utf8")) as {
    bySimple: Record<string, string[]>;
  };
  for (const sym of ["HashMap", "PriorityQueue", "BigInteger", "Files", "ArrayDeque"]) {
    assert.ok(
      Array.isArray(indexData.bySimple[sym]) && indexData.bySimple[sym].length > 0,
      `Expected ${sym} in jdk25-class-index.json`,
    );
  }

  const { load } = await import(/* webpackIgnore: true */ rtPath);
  const [wasmBuf, stubsBuf, indexText] = await Promise.all([
    readFile(wasmPath),
    readFile(stubsPath),
    readFile(indexPath, "utf8"),
  ]);
  const rt = await load(wasmBuf.buffer, { nodejs: true });
  const analyzer = rt.exports.createAnalyzer();
  analyzer.setSdk(new Int8Array(stubsBuf));
  analyzer.setClassIndex(indexText);

  analyzer.setFile("Solution.java", 'class Solution { PriorityQueue<Integer> pq; int bad = "x"; }');
  const diags = JSON.parse(analyzer.diagnosticsJson("Solution.java")) as any[];
  assert.ok(diags.some((d) => String(d.code).includes("cant.resolve")));
  assert.ok(diags.some((d) => String(d.message).includes("incompatible types")));

  const actions = JSON.parse(
    analyzer.codeActionsJson("Solution.java", 0, 17, 0, 30, JSON.stringify(diags)),
  ) as any[];
  assert.ok(actions.some((a) => a.title === "Import 'java.util.PriorityQueue'"));

  analyzer.setFile(
    "Solution.java",
    "import java.util.*;\nclass Solution { void run(List<String> items) { items. } }",
  );
  const comp = JSON.parse(analyzer.completionJson("Solution.java", 1, 54)) as { items: any[] };
  assert.ok(comp.items.some((i) => i.label === "size"));

  analyzer.clearFiles();
  analyzer.setFile(
    "src/utils/Adder.java",
    "package utils;\npublic class Adder { public static int add(int a, int b) { return a + b; } }\n",
  );
  analyzer.setFile(
    "src/Main.java",
    "import utils.Adder;\npublic class Main { public static void main(String[] args) { int x = Adder.add(1, 2); } }",
  );
  assert.deepEqual(JSON.parse(analyzer.diagnosticsJson("src/Main.java")), []);
  const def = JSON.parse(analyzer.definitionJson("src/Main.java", 1, 76));
  assert.equal(def?.uri, "file:///files/project/src/utils/Adder.java");
  const hover = JSON.parse(analyzer.hoverJson("src/Main.java", 1, 76));
  assert.match(hover?.contents?.value ?? "", /add\(int a, int b\)/);
});
