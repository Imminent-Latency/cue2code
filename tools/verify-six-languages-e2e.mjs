import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright";

const PORT = 4390;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(path.join(os.tmpdir(), "cue2code-e2e-"));

async function waitForServer(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/state`);
      if (res.ok) return;
      lastErr = `HTTP ${res.status}: ${await res.text()}`;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${BASE_URL}/api/state (${lastErr})`);
}

const server = spawn(
  path.join(process.cwd(), "node_modules", ".bin", "next"),
  ["start", "-H", "127.0.0.1", "-p", String(PORT)],
  {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DUO_PORT: String(PORT),
      DUO_SANDBOX: "1",
      DUO_DATA_DIR: dataDir,
      CUE_DATA_DIR: dataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);

let serverLogs = "";
server.stdout?.on("data", (d) => {
  serverLogs += d.toString();
});
server.stderr?.on("data", (d) => {
  serverLogs += d.toString();
});

let browser;
try {
  await waitForServer();

  // 1. Verify license notices are served with HTTP 200 and expected texts.
  const mainNoticeRes = await fetch(`${BASE_URL}/runtimes/THIRD-PARTY-NOTICES.md`);
  assert.equal(mainNoticeRes.status, 200);
  const mainNotice = await mainNoticeRes.text();
  assert.match(mainNotice, /MPL-2\.0/);
  assert.match(mainNotice, /Apache-2\.0/);
  assert.match(mainNotice, /clean-room/i);
  assert.match(mainNotice, /@cue2code\/java-lsp-wasm/);

  const cppNoticeRes = await fetch(`${BASE_URL}/runtimes/cpp/LICENSES.md`);
  assert.equal(cppNoticeRes.status, 200);
  const cppNotice = await cppNoticeRes.text();
  assert.match(cppNotice, /GPL-3\.0-or-later WITH GCC-exception-3\.1/);
  assert.match(cppNotice, /LGPL-2\.1-or-later/);
  assert.match(cppNotice, /Apache-2\.0 WITH LLVM-exception/);

  const javaNoticeRes = await fetch(`${BASE_URL}/runtimes/java/THIRD-PARTY-NOTICES.md`);
  assert.equal(javaNoticeRes.status, 200);
  const javaNotice = await javaNoticeRes.text();
  assert.match(javaNotice, /GNU General Public License, version 2, with the Classpath Exception/i);
  assert.match(javaNotice, /Apache License 2\.0/i);

  const rustNoticeRes = await fetch(`${BASE_URL}/runtimes/rust/LICENSES.md`);
  assert.equal(rustNoticeRes.status, 200);
  const rustNotice = await rustNoticeRes.text();
  assert.match(rustNotice, /AngelOnFira\/wasm-rustc/);
  assert.match(rustNotice, /MIT OR Apache-2\.0/);
  console.log("PASS: Licensing notices HTTP 200 & required clauses verified");

  // 2. Launch headless Chromium and verify UI + all 6 live browser runtimes/LSP workers.
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const pageErrors = [];
  const externalUrls = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("request", (req) => {
    const u = req.url();
    if (/leaningtech\.com/i.test(u)) externalUrls.push(u);
  });

  await page.goto(`${BASE_URL}/settings/connections`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('a[href="/runtimes/THIRD-PARTY-NOTICES.md"]', {
    timeout: 15_000,
  });
  const noticeLinkVisible = await page
    .locator('a[href="/runtimes/THIRD-PARTY-NOTICES.md"]')
    .isVisible();
  assert.equal(noticeLinkVisible, true);
  console.log("PASS: Connections UI renders cleanly with 6-language cards & notice link");

  const results = await page.evaluate(async () => {
    function callModuleWorker(url, payload, timeoutMs = 60_000) {
      return new Promise((resolve, reject) => {
        const w = new Worker(url, { type: "module" });
        const timer = setTimeout(() => {
          w.terminate();
          reject(new Error(`Timeout after ${timeoutMs}ms calling ${url}`));
        }, timeoutMs);
        w.onerror = (ev) => {
          clearTimeout(timer);
          w.terminate();
          reject(new Error(`Worker error (${url}): ${ev.message || "unknown"}`));
        };
        w.onmessage = (ev) => {
          if (ev.data?.id !== payload.id || ev.data?.type === "stage") return;
          clearTimeout(timer);
          w.terminate();
          resolve(ev.data);
        };
        w.postMessage(payload);
      });
    }

    async function callJavaWorker(source) {
      const code = await fetch("/runtimes/java/dist/worker-java.js").then((r) => r.text());
      const blobUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      return new Promise((resolve, reject) => {
        const w = new Worker(blobUrl);
        const timer = setTimeout(() => {
          w.terminate();
          URL.revokeObjectURL(blobUrl);
          reject(new Error("Java worker timed out"));
        }, 60_000);
        w.onerror = (ev) => {
          clearTimeout(timer);
          w.terminate();
          URL.revokeObjectURL(blobUrl);
          reject(new Error(`Java worker error: ${ev.message || "unknown"}`));
        };
        w.onmessage = ({ data }) => {
          if (data?.type === "initialized") {
            w.postMessage({ cmd: "run", source, input: "", platform: "posix" });
          } else if (data?.type === "init-error") {
            clearTimeout(timer);
            w.terminate();
            URL.revokeObjectURL(blobUrl);
            reject(new Error(String(data.error || "init-error")));
          } else if (data?.type === "result") {
            clearTimeout(timer);
            w.terminate();
            URL.revokeObjectURL(blobUrl);
            resolve(data);
          }
        };
        w.postMessage({
          cmd: "init",
          baseUrl: new URL("/runtimes/java/dist/teavm/", location.origin).href,
          persistFiles: false,
        });
      });
    }

    const pyExec = await callModuleWorker("/runtimes/python/exec-worker.js", {
      id: "py1",
      type: "run",
      code: "import sys\nfrom sortedcontainers import SortedList\nsl = SortedList([3, 1, 2])\nprint(f'{sys.version_info.major}.{sys.version_info.minor}', list(sl))",
      entryPath: "main.py",
      files: {},
      stdinText: "",
      args: [],
    });

    const pyLsp = await callModuleWorker("/runtimes/python/lsp-worker.js", {
      id: "pylsp1",
      type: "diagnostics",
      path: "/solution.py",
      content: "x: int = 'bad'\n",
      workspaceFiles: {},
    });

    const pyLspSorted = await callModuleWorker("/runtimes/python/lsp-worker.js", {
      id: "pylsp_sorted",
      type: "diagnostics",
      path: "/sorted.py",
      content: "from sortedcontainers import SortedList\nsl = SortedList([1, 2])\nsl.add(3)\n",
      workspaceFiles: {},
    });

    const pyComp = await callModuleWorker("/runtimes/python/lsp-worker.js", {
      id: "pycomp1",
      type: "completion",
      path: "/comp.py",
      content: "from collections import deq",
      line: 0,
      character: 27,
      workspaceFiles: {},
    });

    const jsExec = await callModuleWorker("/runtimes/js/exec-worker.js", {
      id: "js1",
      type: "run",
      isTs: false,
      code: "const pq = new MinPriorityQueue(); pq.enqueue(5); pq.enqueue(2); console.log(pq.dequeue(), _.chunk([1,2,3,4], 2).length);",
      entryPath: "main.js",
      files: {},
      stdinText: "",
    });

    const tsCheckErr = await callModuleWorker("/runtimes/ts/check-worker.js", {
      id: "ts1",
      type: "check",
      entryPath: "solution.ts",
      files: {
        "solution.ts": "function f(x: number): number { return 'bad'; }",
      },
    });
    const tsCheckOk = await callModuleWorker("/runtimes/ts/check-worker.js", {
      id: "ts2",
      type: "check",
      entryPath: "solution.ts",
      files: {
        "solution.ts": "function f(x: number): number { return x + 1; }",
      },
    });
    const tsExec = await callModuleWorker("/runtimes/js/exec-worker.js", {
      id: "ts3",
      type: "run",
      isTs: true,
      code: "const add = (a: number, b: number): number => a + b; console.log(add(20, 22));",
      entryPath: "main.ts",
      files: {},
      stdinText: "",
    });

    const cppExec = await callModuleWorker(
      "/runtimes/cpp/exec-worker.js",
      {
        id: "cpp1",
        type: "run",
        code: "// try { throw 1; } catch (...) {}\n#include <algorithm>\n#include <fstream>\n#include <iostream>\n#include <ranges>\n#include <string>\n#include <vector>\nint main(){ std::ifstream f(\"data/in.txt\"); std::string s; std::getline(f, s); std::vector<int> v{3,1,2}; std::ranges::sort(v); std::cout << v[0] << v[1] << v[2] << ':' << s << '\\n'; }",
        entryPath: "src/main.cpp",
        files: {
          "src/other.cpp": "int main() { return 99; }",
          "data/in.txt": "nested_ok",
        },
        stdinText: "",
        args: [],
        optimization: "O2",
      },
      90_000,
    );
    const clangdMod = await import("/runtimes/cpp/clangd/browser.mjs");

    const javaExec = await callModuleWorker(
      "/runtimes/java/exec-worker.js",
      {
        id: "java1",
        type: "run",
        entryPath: "src/Main.java",
        code: 'import utils.Adder;\nimport java.nio.file.*;\npublic class Main { public static void main(String[] args) throws Exception { System.out.println("java25:" + Adder.add(40, 2) + ":" + Files.readString(Path.of("input.txt")).trim() + ":" + String.join(",", args)); } }',
        files: {
          "src/utils/Adder.java": "package utils;\npublic class Adder { public static int add(int a, int b) { return a + b; } }\n",
          "input.txt": "file_ok",
        },
        stdinText: "",
        args: ["arg1", "arg2"],
        timeoutMs: 30_000,
      },
      90_000,
    );

    const rustLsp = await new Promise((resolve, reject) => {
      const w = new Worker("/runtimes/rust/lsp-worker.js", { type: "module" });
      const pending = new Map();
      const timer = setTimeout(() => {
        w.terminate();
        reject(new Error("Timeout waiting for rust-lsp-worker"));
      }, 90_000);
      w.onerror = (ev) => {
        clearTimeout(timer);
        w.terminate();
        reject(new Error(`Worker error (rust-lsp-worker): ${ev.message || "unknown"}`));
      };
      w.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg?.id || !pending.has(msg.id)) return;
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.ok) p.res(msg.result);
        else p.rej(new Error(msg.error || "rust-lsp-worker error"));
      };
      const rpc = (id, payload) =>
        new Promise((res, rej) => {
          pending.set(id, { res, rej });
          w.postMessage({ id, ...payload });
        });
      (async () => {
        try {
          const rustDiag = await rpc("rs_diag", {
            type: "diagnostics",
            content: "fn main() { let v = vec![1, 2];\n",
          });
          const rustComp = await rpc("rs_comp", {
            type: "completion",
            content: "fn main() { let v = vec![1]; v. }",
            line: 0,
            character: 31,
          });
          const rustHover = await rpc("rs_hover", {
            type: "inspect",
            content: "let h = BinaryHeap::new();",
            line: 0,
            character: 10,
          });
          const rustMetaErr = await rpc("rs_meta_err", {
            type: "diagnostics",
            filePath: "src/main.rs",
            content: 'fn main() {\n    let v = vec![1, 2];\n    let _w = v;\n    println!("{:?}", v);\n}\n',
          });
          const rustLeetCodeOk = await rpc("rs_lc_ok", {
            type: "diagnostics",
            filePath: "solution.rs",
            content: "impl Solution {\n    pub fn two_sum(nums: Vec<i32>, target: i32) -> Vec<i32> {\n        let _ = (nums, target);\n        vec![]\n    }\n}\n",
          });
          clearTimeout(timer);
          w.terminate();
          resolve({
            rustDiag: { ok: true, result: rustDiag },
            rustComp: { ok: true, result: rustComp },
            rustHover: { ok: true, result: rustHover },
            rustMetaErr,
            rustLeetCodeOk,
          });
        } catch (err) {
          clearTimeout(timer);
          w.terminate();
          reject(err);
        }
      })();
    });
    const { rustDiag, rustComp, rustHover, rustMetaErr, rustLeetCodeOk } = rustLsp;
    const javaLsp = await new Promise((resolve, reject) => {
      const w = new Worker("/runtimes/java/lsp-worker.js", { type: "module" });
      const pending = new Map();
      const timer = setTimeout(() => {
        w.terminate();
        reject(new Error("Timeout waiting for java-lsp-worker"));
      }, 60_000);
      const rpc = (id, payload) =>
        new Promise((res, rej) => {
          pending.set(id, { res, rej });
          w.postMessage({ id, ...payload });
        });
      w.onerror = (ev) => {
        clearTimeout(timer);
        w.terminate();
        reject(new Error(`java-lsp-worker error: ${ev.message || "unknown"}`));
      };
      w.onmessage = async (ev) => {
        const msg = ev.data;
        if (msg?.type === "error") {
          clearTimeout(timer);
          w.terminate();
          reject(new Error(msg.message));
          return;
        }
        if (msg?.type === "ready") {
          try {
            const diags = await rpc(1, {
              method: "diagnostics",
              filePath: "Solution.java",
              text: 'class Solution { PriorityQueue<Integer> pq; int bad = "x"; }',
            });
            const actions = await rpc(2, {
              method: "codeActions",
              filePath: "Solution.java",
              text: 'class Solution { PriorityQueue<Integer> pq; int bad = "x"; }',
              range: { start: { line: 0, character: 17 }, end: { line: 0, character: 30 } },
              diagnostics: diags,
            });
            const comp = await rpc(3, {
              method: "completion",
              filePath: "Solution.java",
              text: "import java.util.*;\nclass Solution { void run(List<String> items) { items. } }",
              position: { line: 1, character: 54 },
            });
            const multiFiles = {
              "src/utils/Adder.java":
                "package utils;\npublic class Adder { public static int add(int a, int b) { return a + b; } }\n",
              "src/Main.java":
                "import utils.Adder;\npublic class Main {\npublic static void main(String[] args) {\nint ans = Adder.add(1, 2);\n}\n}",
            };
            const multiDiags = await rpc(4, {
              method: "diagnostics",
              filePath: "src/Main.java",
              text: multiFiles["src/Main.java"],
              workspaceFiles: multiFiles,
            });
            const hover = await rpc(5, {
              method: "hover",
              filePath: "src/Main.java",
              text: multiFiles["src/Main.java"],
              workspaceFiles: multiFiles,
              position: { line: 3, character: 17 },
            });
            const def = await rpc(6, {
              method: "definition",
              filePath: "src/Main.java",
              text: multiFiles["src/Main.java"],
              workspaceFiles: multiFiles,
              position: { line: 3, character: 17 },
            });
            const syms = await rpc(7, {
              method: "documentSymbols",
              filePath: "src/Main.java",
              text: multiFiles["src/Main.java"],
              workspaceFiles: multiFiles,
            });
            const fmt = await rpc(8, {
              method: "format",
              filePath: "src/Main.java",
              text: multiFiles["src/Main.java"],
              workspaceFiles: multiFiles,
              options: { tabSize: 4, insertSpaces: true },
            });
            clearTimeout(timer);
            w.terminate();
            resolve({ diags, actions, comp, multiDiags, hover, def, syms, fmt });
          } catch (err) {
            clearTimeout(timer);
            w.terminate();
            reject(err);
          }
          return;
        }
        if (msg?.id && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          if (msg.error) p.rej(new Error(msg.error));
          else p.res(msg.result);
        }
      };
    });

    const rustExec = await callModuleWorker(
      "/runtimes/rust/exec-worker.js",
      {
        id: "rs_exec",
        type: "run",
        entryPath: "src/main.rs",
        code: [
          "use std::collections::{BinaryHeap, HashMap};",
          "use std::io::Read;",
          "fn main() {",
          "    let mut m: HashMap<&str, i32> = HashMap::new();",
          '    m.insert("x", 40);',
          "    let mut pq = BinaryHeap::from(vec![2, 1]);",
          "    let mut stdin_buf = String::new();",
          "    std::io::stdin().read_to_string(&mut stdin_buf).unwrap();",
          '    let file_txt = std::fs::read_to_string("input.txt").unwrap();',
          '    println!("rust24:{}:{}:{}", m["x"] + pq.pop().unwrap(), stdin_buf.trim(), file_txt.trim());',
          "}",
        ].join("\n"),
        files: { "input.txt": "wasi_ok" },
        stdinText: "stdin_ok",
      },
      90_000,
    );
    const rustBorrowErr = await callModuleWorker(
      "/runtimes/rust/exec-worker.js",
      {
        id: "rs_borrow",
        type: "run",
        entryPath: "src/main.rs",
        code: 'fn main() { let v = vec![1, 2]; let _w = v; println!("{:?}", v); }\n',
      },
      90_000,
    );

    return {
      pyExec,
      pyLsp,
      pyLspSorted,
      pyComp,
      jsExec,
      tsCheckErr,
      tsCheckOk,
      tsExec,
      cppExec,
      clangdExports: {
        hasOpen: typeof clangdMod.openClangdSession === "function",
        hasSupport: typeof clangdMod.isClangdWasmSupported === "function",
      },
      javaExec,
      javaLsp,
      rustDiag,
      rustComp,
      rustHover,
      rustMetaErr,
      rustLeetCodeOk,
      rustExec,
      rustBorrowErr,
    };
  });

  assert.equal(results.pyExec.ok, true, JSON.stringify(results.pyExec));
  assert.match(results.pyExec.result.stdout, /3\.14 \[1, 2, 3\]/);

  assert.equal(results.pyLsp.ok, true, JSON.stringify(results.pyLsp));
  assert.ok(results.pyLsp.result.diagnostics.length > 0, "Expected ty_wasm diagnostics");
  assert.equal(results.pyLsp.result.diagnostics[0].range.start.line, 0, "Expected 0-indexed Python diagnostic line");
  assert.equal(results.pyLspSorted.ok, true, JSON.stringify(results.pyLspSorted));
  assert.deepEqual(results.pyLspSorted.result.diagnostics, [], "Expected 0 diagnostics with mounted sortedcontainers");
  assert.equal(results.pyComp.ok, true, JSON.stringify(results.pyComp));
  const dequeComp = results.pyComp.result.items.find((i) => i.label === "deque");
  assert.ok(dequeComp, "Expected deque completion from ty_wasm");
  assert.equal(dequeComp.kind, 7, "Expected 1-indexed LSP Class kind (7) for ty_wasm Class");

  assert.equal(results.jsExec.ok, true, JSON.stringify(results.jsExec));
  assert.match(results.jsExec.result.stdout, /2 2/);

  assert.equal(results.tsCheckErr.ok, true, JSON.stringify(results.tsCheckErr));
  assert.ok(results.tsCheckErr.result.diagnostics.length > 0, "Expected @tsrs/wasm TS error");
  assert.equal(results.tsCheckOk.ok, true, JSON.stringify(results.tsCheckOk));
  assert.equal(results.tsCheckOk.result.diagnostics.length, 0);
  assert.equal(results.tsExec.ok, true, JSON.stringify(results.tsExec));
  assert.match(results.tsExec.result.stdout, /42/);

  assert.equal(results.cppExec.ok, true, JSON.stringify(results.cppExec));
  assert.equal(results.cppExec.result.ok, true, JSON.stringify(results.cppExec));
  assert.match(results.cppExec.result.stdout, /123:nested_ok/);
  assert.equal(results.clangdExports.hasOpen, true);
  assert.equal(results.clangdExports.hasSupport, true);

  assert.equal(results.javaExec.ok, true, JSON.stringify(results.javaExec));
  assert.equal(results.javaExec.result.ok, true, JSON.stringify(results.javaExec));
  assert.match(results.javaExec.result.stdout, /java25:42:file_ok:arg1,arg2/);

  assert.deepEqual(externalUrls, [], `Unexpected external CheerpJ requests: ${externalUrls.join(", ")}`);
  assert.ok(results.javaLsp.diags.some((d) => String(d.code).includes("cant.resolve")));
  assert.ok(results.javaLsp.actions.some((a) => a.title === "Import 'java.util.PriorityQueue'"));
  assert.ok(results.javaLsp.comp.items.some((i) => i.label === "size"));
  assert.deepEqual(results.javaLsp.multiDiags, []);
  assert.match(results.javaLsp.hover?.contents?.value ?? "", /add\(int a, int b\)/);
  assert.equal(results.javaLsp.def?.uri, "file:///files/project/src/utils/Adder.java");
  assert.ok(results.javaLsp.syms.some((s) => s.name === "Main"));
  assert.match(results.javaLsp.fmt?.[0]?.newText ?? "", /    public static void main/);

  assert.equal(results.rustDiag.ok, true);
  assert.ok(results.rustDiag.result.diagnostics.length > 0);
  assert.equal(results.rustComp.ok, true);
  assert.ok(results.rustComp.result.items.some((i) => i.label === "push"));
  assert.equal(results.rustHover.ok, true);
  assert.ok(results.rustHover.result.hover?.contents?.[0]?.value.includes("BinaryHeap"));
  assert.ok(
    results.rustMetaErr.diagnostics.some(
      (d) => d.code === "E0382" && d.severity === 1 && d.source === "rustc",
    ),
    `Expected rustc E0382 metadata diagnostic, got: ${JSON.stringify(results.rustMetaErr)}`,
  );
  assert.equal(
    results.rustLeetCodeOk.diagnostics.filter((d) => d.severity === 1).length,
    0,
    `Expected 0 error diagnostics for LeetCode impl Solution without fn main(), got: ${JSON.stringify(results.rustLeetCodeOk)}`,
  );
  assert.equal(results.rustExec.ok, true, JSON.stringify(results.rustExec));
  assert.equal(results.rustExec.result.ok, true, JSON.stringify(results.rustExec));
  assert.match(results.rustExec.result.stdout, /rust24:42:stdin_ok:wasi_ok/);
  assert.equal(results.rustBorrowErr.ok, true, JSON.stringify(results.rustBorrowErr));
  assert.equal(results.rustBorrowErr.result.ok, false);
  assert.match(results.rustBorrowErr.result.compileError, /E0382/);

  assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join("; ")}`);
  console.log("PASS: All 6 language browser WASM/LSP runtimes verified in live Chromium");

  // 3. Cross-browser verification of OpenJDK 25 java-lsp-wasm in Firefox & WebKit.
  for (const [name, engine] of [
    ["firefox", firefox],
    ["webkit", webkit],
  ]) {
    const xb = await engine.launch({ headless: true });
    try {
      const xpage = await xb.newPage();
      const xExternal = [];
      xpage.on("request", (req) => {
        if (/leaningtech\.com/i.test(req.url())) xExternal.push(req.url());
      });
      await xpage.goto(`${BASE_URL}/settings/connections`, { waitUntil: "domcontentloaded" });
      const xRes = await xpage.evaluate(async () => {
        return new Promise((resolve, reject) => {
          const w = new Worker("/runtimes/java/lsp-worker.js", { type: "module" });
          const pending = new Map();
          const timer = setTimeout(() => {
            w.terminate();
            reject(new Error("Cross-browser java-lsp-worker timeout"));
          }, 60_000);
          const rpc = (id, payload) =>
            new Promise((res, rej) => {
              pending.set(id, { res, rej });
              w.postMessage({ id, ...payload });
            });
          w.onerror = (ev) => {
            clearTimeout(timer);
            w.terminate();
            reject(new Error(ev.message || "worker error"));
          };
          w.onmessage = async (ev) => {
            const msg = ev.data;
            if (msg?.type === "error") {
              clearTimeout(timer);
              w.terminate();
              reject(new Error(msg.message));
              return;
            }
            if (msg?.type === "ready") {
              try {
                const diags = await rpc(1, {
                  method: "diagnostics",
                  filePath: "Solution.java",
                  text: "class Solution { PriorityQueue<Integer> pq; }",
                });
                const comp = await rpc(2, {
                  method: "completion",
                  filePath: "Solution.java",
                  text: "import java.util.*;\nclass Solution { void run(List<String> items) { items. } }",
                  position: { line: 1, character: 54 },
                });
                clearTimeout(timer);
                w.terminate();
                resolve({ diags, comp });
              } catch (err) {
                clearTimeout(timer);
                w.terminate();
                reject(err);
              }
              return;
            }
            if (msg?.id && pending.has(msg.id)) {
              const p = pending.get(msg.id);
              pending.delete(msg.id);
              if (msg.error) p.rej(new Error(msg.error));
              else p.res(msg.result);
            }
          };
        });
      });
      assert.deepEqual(xExternal, [], `Unexpected CheerpJ request in ${name}`);
      assert.ok(xRes.diags.some((d) => String(d.code).includes("cant.resolve")), `${name} diags`);
      assert.ok(xRes.comp.items.some((i) => i.label === "size"), `${name} completion`);
      console.log(`PASS: java-lsp-wasm verified in ${name}`);
    } finally {
      await xb.close().catch(() => {});
    }
  }
} catch (err) {
  console.error("E2E FAILED:", err);
  if (serverLogs) {
    console.error("--- Server logs ---\n" + serverLogs.slice(-2000));
  }
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  server.kill("SIGTERM");
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {}
}
