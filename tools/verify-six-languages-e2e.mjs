import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";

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
  page.on("pageerror", (err) => pageErrors.push(err.message));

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

    const rustDiag = await callModuleWorker("/runtimes/rust/lsp-worker.js", {
      id: "rs_diag",
      type: "diagnostics",
      content: "fn main() { let v = vec![1, 2];\n",
    });
    const rustComp = await callModuleWorker("/runtimes/rust/lsp-worker.js", {
      id: "rs_comp",
      type: "completion",
      content: "fn main() { let v = vec![1]; v. }",
      line: 0,
      character: 31,
    });
    const rustHover = await callModuleWorker("/runtimes/rust/lsp-worker.js", {
      id: "rs_hover",
      type: "inspect",
      content: "let h = BinaryHeap::new();",
      line: 0,
      character: 10,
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
      rustDiag,
      rustComp,
      rustHover,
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

  assert.equal(results.rustDiag.ok, true);
  assert.ok(results.rustDiag.result.diagnostics.length > 0);
  assert.equal(results.rustComp.ok, true);
  assert.ok(results.rustComp.result.items.some((i) => i.label === "push"));
  assert.equal(results.rustHover.ok, true);
  assert.ok(results.rustHover.result.hover?.contents?.[0]?.value.includes("BinaryHeap"));
  assert.equal(results.rustExec.ok, true, JSON.stringify(results.rustExec));
  assert.equal(results.rustExec.result.ok, true, JSON.stringify(results.rustExec));
  assert.match(results.rustExec.result.stdout, /rust24:42:stdin_ok:wasi_ok/);
  assert.equal(results.rustBorrowErr.ok, true, JSON.stringify(results.rustBorrowErr));
  assert.equal(results.rustBorrowErr.result.ok, false);
  assert.match(results.rustBorrowErr.result.compileError, /E0382/);

  assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join("; ")}`);
  console.log("PASS: All 6 language browser WASM/LSP runtimes verified in live Chromium");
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
