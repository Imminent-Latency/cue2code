import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import {
  JAVA_CHECKING_STATE,
  JAVA_SLEEPING_STATE,
  JavaEngine,
} from "../lib/java";

test("diagnostics survive outline failures only with fresh compiler results, never stale results or timeouts", async () => {
  const source = await readFile("public/java/worker.js", "utf8");
  let emit: (type: string, data: any) => void;
  let publish = true,
    failure = false,
    timeout = false;
  const markers = [{ message: "cannot find symbol", severity: 1 }];
  const messages: any[] = [];
  class Client {
    constructor(_bridge: unknown, callback: typeof emit) {
      emit = callback;
    }
    async notify(method: string) {
      if (method === "textDocument/didSave" && publish)
        emit("notification", {
          method: "textDocument/publishDiagnostics",
          params: {
            uri: "file:///files/project/Solution.java",
            diagnostics: markers,
          },
        });
    }
    async request(method: string) {
      if (method === "textDocument/documentSymbol") {
        if (timeout) throw Error("timed out");
        if (failure) throw Error('{"code":-32603,"message":"outline failure"}');
      }
      return [];
    }
  }
  const context = vm.createContext({
    importScripts() {},
    createJarTransport: () => ({ natives: {}, bridge: {} }),
    cheerpjInit: async () => {},
    cheerpjRunJar: () => new Promise(() => {}),
    BrowserLanguageClient: Client,
    postMessage: (message: unknown) => messages.push(message),
  });
  vm.runInContext(source, context);
  const request = async (id: number) => {
    context.onmessage({
      data: { id, method: "diagnostics", text: "class Solution {}" },
    });
    await vm.runInContext("queue", context);
    return messages.find((message) => message.id === id);
  };
  assert.deepEqual((await request(1)).result, markers);
  failure = true;
  assert.deepEqual((await request(2)).result, markers);
  publish = false;
  assert.match((await request(3)).error, /outline failure/);
  failure = false;
  assert.match((await request(4)).error, /did not publish/);
  publish = true;
  timeout = true;
  assert.match((await request(5)).error, /timed out/);
});

test("Java worker failure rejects outstanding requests and permits a fresh worker", async (t) => {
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
  const source = await readFile("public/java/worker.js", "utf8");
  const sentControl: string[] = [];
  const sentNotifies: Array<{ method: string; params: any }> = [];
  const messages: any[] = [];
  let emit: (type: string, data: any) => void;

  class Client {
    constructor(_bridge: unknown, callback: typeof emit) {
      emit = callback;
    }
    async notify(method: string, params: any) {
      sentNotifies.push({ method, params });
      if (method === "textDocument/didSave") {
        const uri = params.textDocument.uri;
        emit("notification", {
          method: "textDocument/publishDiagnostics",
          params: {
            uri,
            diagnostics: uri.endsWith("/Solution.java")
              ? [{ message: "fresh leetcode diag", severity: 1 }]
              : [{ message: "aoc diag", severity: 4 }],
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
  vm.runInContext(source, context);

  // 1. Run AoC diagnostics which closes/deletes Solution.java and opens src/Main.java.
  context.onmessage({
    data: {
      id: 1,
      method: "diagnostics",
      filePath: "src/Main.java",
      text: "public class Main {}",
      workspaceFiles: { "src/Main.java": "public class Main {}" },
    },
  });
  await vm.runInContext("queue", context);
  assert.deepEqual(messages.find((m) => m.id === 1)?.result, [
    { message: "aoc diag", severity: 4 },
  ]);
  assert.ok(sentControl.includes("\u0000FS:DELETE:Solution.java"));

  sentNotifies.length = 0;
  sentControl.length = 0;

  // 2. Return to single-file LeetCode diagnostics (no filePath, no workspaceFiles).
  context.onmessage({
    data: {
      id: 2,
      method: "diagnostics",
      text: "class Solution { int f() { return 0; } }",
    },
  });
  await vm.runInContext("queue", context);

  assert.deepEqual(messages.find((m) => m.id === 2)?.result, [
    { message: "fresh leetcode diag", severity: 1 },
  ]);
  assert.ok(sentControl.includes("\u0000FS:DELETE:src/Main.java"));
  assert.ok(sentControl.some((s) => s.startsWith("\u0000FS:WRITE:Solution.java\n")));
  assert.ok(
    sentNotifies.some(
      (n) =>
        n.method === "textDocument/didClose" &&
        n.params?.textDocument?.uri === "file:///files/project/src/Main.java",
    ),
  );
  assert.ok(
    sentNotifies.some(
      (n) =>
        n.method === "textDocument/didOpen" &&
        n.params?.textDocument?.uri === "file:///files/project/Solution.java",
    ),
  );
});

test("Java worker includes stage and recent stderr in fatal error messages", async () => {
  const source = await readFile("public/java/worker.js", "utf8");
  const messages: any[] = [];
  let emit: (type: string, data: any) => void;

  class Client {
    constructor(_bridge: unknown, callback: typeof emit) {
      emit = callback;
    }
    async notify() {}
    async request(method: string) {
      if (method === "initialize") {
        emit("stderr", { message: "Exception in thread main\nNoClassDefFoundError" });
        emit("transport-error", { message: "Java application returned 1" });
      }
      return [];
    }
  }

  let notifyJar: ((type: string) => void) | undefined;
  const context = vm.createContext({
    importScripts() {},
    createJarTransport: (cb: (type: string) => void) => {
      notifyJar = cb;
      return { natives: {}, bridge: {} };
    },
    cheerpjInit: async () => {},
    cheerpjRunJar: () => {
      notifyJar?.("java-ready");
      return new Promise(() => {});
    },
    BrowserLanguageClient: Client,
    postMessage: (message: unknown) => messages.push(message),
  });
  vm.runInContext(source, context);
  await vm.runInContext("ready", context);

  const errMsg = messages.find((m) => m.type === "error");
  assert.ok(errMsg, "expected worker error message");
  assert.match(errMsg.message, /Java application returned 1/);
  assert.match(errMsg.message, /stage: javacs/);
  assert.match(errMsg.message, /NoClassDefFoundError/);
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

test("Java worker ping verifies healthy javacs, accepts -32603, fails on exited bridge, and preserves AoC workspace", async () => {
  const source = await readFile("public/java/worker.js", "utf8");
  const messages: any[] = [];
  const sentControl: string[] = [];
  let bridgeStatus = "running javacs";
  let symbolError: Error | null = null;
  let emit: (type: string, data: any) => void;

  class Client {
    constructor(_bridge: unknown, callback: typeof emit) {
      emit = callback;
    }
    async notify(method: string, params: any) {
      if (method === "textDocument/didSave") {
        emit("notification", {
          method: "textDocument/publishDiagnostics",
          params: { uri: params.textDocument.uri, diagnostics: [] },
        });
      }
    }
    async request(method: string) {
      if (method === "textDocument/documentSymbol" && symbolError) {
        throw symbolError;
      }
      return [];
    }
  }

  const context = vm.createContext({
    importScripts() {},
    createJarTransport: () => ({
      natives: {},
      bridge: {
        async status() {
          return bridgeStatus;
        },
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
  vm.runInContext(source, context);

  // Open an AoC workspace first so we verify ping does not reset AoC files.
  context.onmessage({
    data: {
      id: 1,
      method: "diagnostics",
      filePath: "src/Main.java",
      text: "public class Main {}",
      workspaceFiles: { "src/Main.java": "public class Main {}" },
    },
  });
  await vm.runInContext("queue", context);
  sentControl.length = 0;

  // Healthy ping returns { ok: true } without touching AoC files.
  context.onmessage({ data: { id: 2, method: "ping" } });
  await vm.runInContext("queue", context);
  assert.equal(messages.find((m) => m.id === 2)?.result?.ok, true);
  assert.equal(sentControl.length, 0);

  // JSON-RPC -32603 still counts as alive.
  symbolError = new Error('{"code":-32603,"message":"outline failure"}');
  context.onmessage({ data: { id: 3, method: "ping" } });
  await vm.runInContext("queue", context);
  assert.equal(messages.find((m) => m.id === 3)?.result?.ok, true);

  // Timeout/transport error fails ping.
  symbolError = new Error("timed out");
  context.onmessage({ data: { id: 4, method: "ping" } });
  await vm.runInContext("queue", context);
  assert.match(messages.find((m) => m.id === 4)?.error ?? "", /timed out/);

  // Exited bridge status fails ping even without symbolError.
  symbolError = null;
  bridgeStatus = "Java application returned 1";
  context.onmessage({ data: { id: 5, method: "ping" } });
  await vm.runInContext("queue", context);
  assert.match(
    messages.find((m) => m.id === 5)?.error ?? "",
    /Java application returned 1/,
  );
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
