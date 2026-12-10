import { test } from "node:test";
import assert from "node:assert/strict";
import {
  JAVA_CHECKING_STATE,
  JAVA_SLEEPING_STATE,
  JavaEngine,
} from "../lib/java";
import { createJavaWorkerHandler } from "../lib/browser-runtimes/workers/java-lsp-worker";

test("java-lsp-worker diagnostics propagates analyzer results and surfaces errors cleanly", async () => {
  let shouldThrow = false;
  const markers = [{ message: "cannot find symbol", severity: 1 }];
  const handler = createJavaWorkerHandler({
    setSdk() {},
    setClassIndex() {},
    setFile() {},
    deleteFile() {},
    clearFiles() {},
    diagnosticsJson() {
      if (shouldThrow) throw new Error("wasm analyzer failure");
      return JSON.stringify(markers);
    },
    completionJson: () => '{"isIncomplete":false,"items":[]}',
    codeActionsJson: () => "[]",
    hoverJson: () => "null",
    signatureHelpJson: () => "null",
    definitionJson: () => "null",
    referencesJson: () => "[]",
    documentSymbolsJson: () => "[]",
    formatJson: () => "[]",
  });

  assert.deepEqual(
    await handler({ method: "diagnostics", text: "class Solution {}" }),
    markers,
  );
  shouldThrow = true;
  await assert.rejects(
    handler({ method: "diagnostics", text: "class Solution {}" }),
    /wasm analyzer failure/,
  );
});

test("Java worker rejects outstanding requests on stop and honors default WasmGC worker URL", async (t) => {
  const workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage?: (event: any) => void;
    onerror?: () => void;
    terminated = false;
    constructor() {
      workers.push(this);
    }
    terminate() {
      this.terminated = true;
    }
    postMessage() {}
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    writable: true,
    value: FakeWorker,
  });
  const engine = new JavaEngine();
  t.after(() => {
    engine.stop();
    if (original) Object.defineProperty(globalThis, "Worker", original);
    else Reflect.deleteProperty(globalThis, "Worker");
  });
  const ready = engine.prepare();
  workers[0].onmessage?.({ data: { type: "ready" } });
  await ready;
  const pending = engine.request("diagnostics", { text: "class Solution {}" });
  await Promise.resolve();
  const rejected = assert.rejects(pending, /restarted/);
  workers[0].onerror?.();
  await rejected;
  assert.equal(workers[0].terminated, true);
  assert.equal(engine.pending.size, 0);
  const retry = engine.prepare();
  assert.equal(workers.length, 2);
  workers[1].onmessage?.({ data: { type: "ready" } });
  await retry;
  assert.equal(engine.ready, true);
});

test("JavaEngine wraps ListNode starters, filters synthetic-line errors, and unshifts diagnostic lines", async (t) => {
  const sentPayloads: any[] = [];
  class FakeWorker {
    onmessage?: (event: any) => void;
    onerror?: () => void;
    terminate() {}
    postMessage(msg: any) {
      sentPayloads.push(msg);
      queueMicrotask(() => {
        if (msg.method === "diagnostics") {
          const lines = String(msg.text).split("\n");
          const returnLine = lines.findIndex((l) => l.includes("return head;"));
          const listNodeLine = lines.findIndex((l) => l.includes("class ListNode {"));
          this.onmessage?.({
            data: {
              id: msg.id,
              result: [
                // Synthetic-helper warning should be stripped
                {
                  range: {
                    start: { line: listNodeLine, character: 0 },
                    end: { line: listNodeLine, character: 5 },
                  },
                  severity: 2,
                  message: "synthetic warning",
                },
                // Real user-code error should be unshifted back to original line
                {
                  range: {
                    start: { line: returnLine, character: 8 },
                    end: { line: returnLine, character: 14 },
                  },
                  severity: 1,
                  message: "user error",
                },
              ],
            },
          });
        }
      });
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    writable: true,
    value: FakeWorker,
  });
  const engine = new JavaEngine();
  t.after(() => {
    engine.stop();
    if (original) Object.defineProperty(globalThis, "Worker", original);
    else Reflect.deleteProperty(globalThis, "Worker");
  });
  const fakeWorkerReady = engine.prepare();
  (engine as any).worker.onmessage({ data: { type: "ready" } });
  await fakeWorkerReady;

  const source = [
    "import java.util.List;",
    "class Solution {",
    "    public ListNode middleNode(ListNode head) {",
    "        return head;",
    "    }",
    "}",
  ].join("\n");
  const diags = await engine.request("diagnostics", {
    text: source,
    supportContext: {
      initialSource: `/**
 * public class ListNode {
 *     int val;
 *     ListNode next;
 * }
 */
${source}`,
    },
  });
  assert.equal("supportContext" in sentPayloads[0], false);
  assert.match(sentPayloads[0].text, /^import java\.util\.List;\nclass ListNode \{/);
  assert.equal(diags.length, 1);
  assert.equal(diags[0].message, "user error");
  assert.equal(diags[0].range.start.line, 3);
});

test("Java worker resets AoC workspace to Solution.java and reopens defaultUri on return to LeetCode", async () => {
  const ops: string[] = [];
  const store = new Map<string, string>();
  const handler = createJavaWorkerHandler({
    setSdk() {},
    setClassIndex() {},
    setFile(p, c) {
      ops.push(`set:${p}`);
      store.set(p, c);
    },
    deleteFile(p) {
      ops.push(`del:${p}`);
      store.delete(p);
    },
    clearFiles() {
      store.clear();
    },
    diagnosticsJson(p) {
      return JSON.stringify(
        p === "Solution.java"
          ? [{ message: "fresh leetcode diag", severity: 1 }]
          : [{ message: "aoc diag", severity: 4 }],
      );
    },
    completionJson: () => '{"isIncomplete":false,"items":[]}',
    codeActionsJson: () => "[]",
    hoverJson: () => "null",
    signatureHelpJson: () => "null",
    definitionJson: () => "null",
    referencesJson: () => "[]",
    documentSymbolsJson: () => "[]",
    formatJson: () => "[]",
  });

  // 1. Run AoC diagnostics which enters workspace mode for src/Main.java.
  const aocRes = await handler({
    method: "diagnostics",
    filePath: "src/Main.java",
    text: "public class Main {}",
    workspaceFiles: { "src/Main.java": "public class Main {}" },
  });
  assert.deepEqual(aocRes, [{ message: "aoc diag", severity: 4 }]);
  ops.length = 0;

  // 2. Return to single-file LeetCode diagnostics (no filePath, no workspaceFiles).
  const lcRes = await handler({
    method: "diagnostics",
    text: "class Solution { int f() { return 0; } }",
  });
  assert.deepEqual(lcRes, [{ message: "fresh leetcode diag", severity: 1 }]);
  assert.ok(ops.includes("del:src/Main.java"));
  assert.ok(ops.includes("set:Solution.java"));
});

test("Java worker inspect restores prior document text and ping preserves AoC workspace", async () => {
  const store = new Map<string, string>();
  let pingThrows = false;
  const handler = createJavaWorkerHandler({
    setSdk() {},
    setClassIndex() {},
    setFile(p, c) {
      store.set(p, c);
    },
    deleteFile(p) {
      store.delete(p);
    },
    clearFiles() {
      store.clear();
    },
    diagnosticsJson: () => "[]",
    completionJson: () => '{"isIncomplete":false,"items":[]}',
    codeActionsJson: () => "[]",
    hoverJson: (p) => JSON.stringify({ contents: { value: store.get(p) ?? "" } }),
    signatureHelpJson: () => "null",
    definitionJson: () => "null",
    referencesJson: () => "[]",
    documentSymbolsJson: () => {
      if (pingThrows) throw new Error("documentSymbol failed");
      return "[]";
    },
    formatJson: () => "[]",
  });

  await handler({
    method: "diagnostics",
    filePath: "src/Main.java",
    text: "public class Main {}",
    workspaceFiles: { "src/Main.java": "public class Main {}" },
  });
  const pingOk = await handler({ method: "ping" });
  assert.equal(pingOk.ok, true);
  assert.equal(store.get("src/Main.java"), "public class Main {}");

  const inspected = await handler({
    method: "inspect",
    filePath: "src/Main.java",
    text: "public class Main { int x; }",
    position: { line: 0, character: 0 },
  });
  assert.equal(inspected.hover.contents.value, "public class Main { int x; }");
  assert.equal(store.get("src/Main.java"), "public class Main {}");

  pingThrows = true;
  await assert.rejects(handler({ method: "ping" }), /documentSymbol failed/);
});

test("JavaEngine preserves detail and lastError, ignores stale workers, and guards stop vs request", async (t) => {
  const workers: FakeWorker[] = [];
  class FakeWorker {
    onmessage?: (event: any) => void;
    onerror?: (event?: any) => void;
    terminated = false;
    constructor() {
      workers.push(this);
    }
    terminate() {
      this.terminated = true;
    }
    postMessage() {}
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    writable: true,
    value: FakeWorker,
  });
  const engine = new JavaEngine();
  t.after(() => {
    engine.stop();
    if (original) Object.defineProperty(globalThis, "Worker", original);
    else Reflect.deleteProperty(globalThis, "Worker");
  });

  // 1. Worker error preserves detail & lastError and clears cleanly.
  const failStartup = engine.prepare();
  const w0 = workers[0];
  await assert.rejects(async () => {
    w0.onmessage?.({
      data: { type: "error", message: "JAR exited (stage: jvm); stderr: boom" },
    });
    await failStartup;
  }, /JAR exited \(stage: jvm\)/);
  assert.equal(engine.state, "Java unavailable");
  assert.equal(engine.detail, "JAR exited (stage: jvm); stderr: boom");
  assert.equal(engine.lastError, "JAR exited (stage: jvm); stderr: boom");

  // 2. Stale worker callbacks must not affect a newer active worker.
  const okStartup = engine.prepare();
  const w1 = workers[1];
  w1.onmessage?.({ data: { type: "ready" } });
  await okStartup;
  assert.equal(engine.ready, true);

  w0.onmessage?.({ data: { type: "error", message: "stale failure" } });
  w0.onerror?.({ message: "stale error" });
  assert.equal(engine.ready, true);
  assert.equal(engine.state, "Java ready");
  assert.equal(engine.lastError, "");

  // 3. stop() racing request() rejects pending request without leaving timers/pending entries.
  const reqPromise = engine.request("diagnostics", { text: "class Solution {}" });
  await Promise.resolve();
  assert.equal(engine.pending.size, 1);
  engine.stop(new Error("stopped cleanly"));
  await assert.rejects(reqPromise, /stopped cleanly/);
  assert.equal(engine.pending.size, 0);
});

test("JavaEngine verify() respects maxAgeMs, auto-restarts unresponsive worker cleanly, and cooldown() avoids clobbering or respawning", async (t) => {
  const workers: FakeWorker[] = [];
  let pingMode: "ok" | "fail" | "hang" = "ok";
  class FakeWorker {
    onmessage?: (event: any) => void;
    onerror?: (event?: any) => void;
    terminated = false;
    constructor() {
      workers.push(this);
    }
    terminate() {
      this.terminated = true;
    }
    postMessage(msg: any) {
      if (msg.method === "ping") {
        if (pingMode === "ok") {
          queueMicrotask(() => {
            this.onmessage?.({ data: { id: msg.id, result: { ok: true } } });
          });
        } else if (pingMode === "fail") {
          queueMicrotask(() => {
            this.onmessage?.({ data: { id: msg.id, error: "ping failed" } });
          });
        }
      }
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", {
    configurable: true,
    writable: true,
    value: FakeWorker,
  });
  const engine = new JavaEngine();
  const seenStates: string[] = [];
  engine.listeners.add(() => seenStates.push(engine.state));
  t.after(() => {
    engine.stop();
    if (original) Object.defineProperty(globalThis, "Worker", original);
    else Reflect.deleteProperty(globalThis, "Worker");
  });

  // Boot first worker.
  const ready = engine.prepare();
  workers[0].onmessage?.({ data: { type: "ready" } });
  await ready;

  // Recent maxAgeMs skips live ping.
  await engine.verify({ maxAgeMs: 60_000 });
  assert.equal(seenStates.includes(JAVA_CHECKING_STATE), false);

  // Forced verify pings live worker and returns to Java ready.
  await engine.verify({ force: true });
  assert.equal(seenStates.includes(JAVA_CHECKING_STATE), true);
  assert.equal(engine.ready, true);
  assert.equal(engine.state, "Java ready");
  assert.equal(workers.length, 1);

  // Failed ping cleanly restarts a fresh worker without flashing "Java request timed out".
  pingMode = "fail";
  seenStates.length = 0;
  const restartVerify = engine.verify({ force: true });
  // Wait for ping failure microtask to spawn worker[1].
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(workers.length, 2);
  assert.equal(workers[0].terminated, true);
  assert.equal(seenStates.includes("Java request timed out"), false);
  workers[1].onmessage?.({ data: { type: "ready" } });
  await restartVerify;
  assert.equal(engine.ready, true);
  assert.equal(engine.state, "Java ready");

  // Intentional cooldown mid-ping must NOT trigger a respawn.
  pingMode = "hang";
  const inFlightVerify = engine.verify({ force: true });
  engine.cooldown();
  assert.equal(engine.state, JAVA_SLEEPING_STATE);
  assert.equal(engine.ready, false);
  await assert.rejects(inFlightVerify, /inactive/);
  assert.equal(workers.length, 2);

  // cooldown() when already in error state does not overwrite error state.
  const errStartup = engine.prepare();
  workers[2].onmessage?.({ data: { type: "error", message: "boom" } });
  await assert.rejects(errStartup, /boom/);
  engine.cooldown();
  assert.equal(engine.state, "Java unavailable");
});
