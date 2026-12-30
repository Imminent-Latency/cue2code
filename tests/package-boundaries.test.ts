import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  IntelliSenseRegistry,
  maskSourceWithOptions,
  RequestQueue,
} from "@cue2code/intellisense";
import { createAllLanguagePacks, registerAllLanguages } from "@cue2code/languages";
import { RuntimeRegistry } from "@cue2code/runtimes";
import {
  MemoryFileSystem,
  OfflineSyncFileSystem,
  buildFileTree,
} from "@cue2code/vfs";
import {
  createPolicy,
  WorkbenchExtensionHost,
  type WorkbenchExtensionContext,
} from "@cue2code/workbench";
import {
  createPolicyGatedEditorTools,
  DirectBrowserByokProvider,
  HttpWsBridgeTransport,
} from "@cue2code/agents";
import {
  PageToolModeRegistry,
  PageToolsController,
  createCallbackTransport,
  createPageInspector,
  createProblemReportMode,
} from "@cue2code/page-tools";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function walkCodeFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (
      entry === "node_modules" ||
      entry === ".next" ||
      entry === "build" ||
      entry === ".gradle" ||
      entry === "dist"
    ) {
      continue;
    }
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkCodeFiles(full, out);
    } else if (/\.(ts|tsx|mjs|js)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

test("packages/* and toolchains/* contain zero imports from @/ or host app directories", () => {
  const roots = [path.join(ROOT, "packages"), path.join(ROOT, "toolchains")];
  const pkgFiles = roots.flatMap((dir) => (dir ? walkCodeFiles(dir) : []));
  assert.ok(pkgFiles.length >= 25, "Expected extracted package source files");
  const violations: string[] = [];
  for (const file of pkgFiles) {
    const src = readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);
    if (
      /from\s+["']@\//.test(src) ||
      /import\s+["']@\//.test(src) ||
      /from\s+["'](?:\.\.\/)+(?:lib|components|app)\//.test(src)
    ) {
      violations.push(rel);
    }
  }
  assert.deepEqual(violations, [], `Host import violations: ${violations.join(", ")}`);
});

test("packages/languages subpackages have zero cross-language imports", () => {
  const langDirs = ["java", "cpp", "python", "jsts", "rust", "csharp"] as const;
  const violations: string[] = [];
  for (const dir of langDirs) {
    const files = walkCodeFiles(path.join(ROOT, "packages/languages/src", dir));
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      const otherDirs = langDirs.filter((d) => d !== dir).join("|");
      const crossRe = new RegExp(`from\\s+["']\\.\\.\\/(?:${otherDirs})(?:\\/|["'])`);
      if (crossRe.test(src)) {
        violations.push(path.relative(ROOT, file));
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    `Cross-language imports found: ${violations.join(", ")}`,
  );
});

test("MemoryFileSystem and OfflineSyncFileSystem support tree, CRUD, and queued replay", async () => {
  const remote = new MemoryFileSystem({ "src/main.py": "print(1)\n" });
  const local = new MemoryFileSystem({ "src/main.py": "print(1)\n" });
  let online = false;
  const syncFs = new OfflineSyncFileSystem(local, remote, {
    isOnline: () => online,
  });

  await syncFs.writeFile("src/helper.py", "def f():\n    return 2\n");
  assert.equal(syncFs.pendingCount(), 1);
  assert.equal(await local.readFile("src/helper.py"), "def f():\n    return 2\n");

  online = true;
  const flushed = await syncFs.syncNow();
  assert.equal(flushed.synced, 1);
  assert.equal(flushed.remaining, 0);
  assert.equal(await remote.readFile("src/helper.py"), "def f():\n    return 2\n");

  const files = await syncFs.listFiles();
  const tree = buildFileTree(files, []);
  assert.equal(tree.length, 1);
  assert.equal(tree[0]?.name, "src");
  assert.equal(tree[0]?.kind, "folder");
  if (tree[0]?.kind === "folder") {
    assert.equal(tree[0].children.length, 2);
  }
});

test("IntelliSenseRegistry, RuntimeRegistry, and RequestQueue wire all 7 languages cleanly", async () => {
  const isReg = new IntelliSenseRegistry();
  const rtReg = new RuntimeRegistry();
  registerAllLanguages(isReg, rtReg);

  assert.equal(isReg.list().length, 7);
  assert.equal(rtReg.list().length, 7);
  assert.equal(isReg.isReady("python", "Python 3.14 ready"), true);
  assert.equal(isReg.isReady("python", "Python sleeping"), false);
  assert.equal(isReg.isReady("csharp", "C# ready"), true);
  assert.equal(isReg.isReady("csharp", "C# sleeping"), false);

  const packs = createAllLanguagePacks();
  assert.equal(packs.length, 7);

  rtReg.register({
    id: "python",
    label: "Python",
    engineLabel: "mock",
    offlineCapable: true,
    run: async (req) => ({
      ok: true,
      status: "ok",
      exitCode: 0,
      stdout: `ran:${req.entryPath}`,
      stderr: "",
      compileMs: 0,
      runMs: 1,
      engine: "mock",
    }),
  });
  const res = await rtReg.run({
    language: "python",
    code: "print(1)",
    entryPath: "main.py",
  });
  assert.equal(res.stdout, "ran:main.py");

  const q = new RequestQueue();
  const order: number[] = [];
  await Promise.all([
    q.enqueue(async () => {
      await new Promise((r) => setTimeout(r, 15));
      order.push(1);
    }),
    q.enqueue(async () => {
      order.push(2);
    }),
  ]);
  assert.deepEqual(order, [1, 2]);

  const masked = maskSourceWithOptions("const a = 'hello'; // comment\n", {
    slashComments: true,
  });
  assert.ok(!masked.includes("comment"));
});

test("WorkbenchExtensionHost and createPolicyGatedEditorTools enforce assessment vs ide policies", async () => {
  const intellisense = new IntelliSenseRegistry();
  const runtimes = new RuntimeRegistry();
  registerAllLanguages(intellisense, runtimes);

  const assessPolicy = createPolicy("assessment");
  assert.equal(assessPolicy.can("readCode"), true);
  assert.equal(assessPolicy.can("editCode"), false);
  assert.equal(assessPolicy.can("aiAssist"), false);

  const assessHost = new WorkbenchExtensionHost({
    policy: assessPolicy,
    intellisense,
    runtimes,
  });
  assert.equal(
    assessHost.activate({
      id: "forbidden-ai",
      requires: ["aiAssist"],
      activate() {},
    }),
    false,
  );
  assert.throws(() => assessPolicy.assertCan("aiAssist", "AI chat"), /disabled in assessment mode/i);

  const vfs = new MemoryFileSystem({ "Solution.java": "class Solution {}" });
  assessHost.bindHost({
    getActiveDocument: () => ({
      filePath: "Solution.java",
      language: "java",
      content: "class Solution {}",
    }),
    getFileSystem: () => vfs,
  });

  const assessTools = createPolicyGatedEditorTools(
    assessHost.createContext(),
    assessPolicy,
  );
  const listRes = (await assessTools
    .find((t) => t.spec.name === "list_files")!
    .execute({})) as { files: string[] };
  assert.deepEqual(listRes.files, ["Solution.java"]);

  const editRes = (await assessTools
    .find((t) => t.spec.name === "apply_edits")!
    .execute({ edits: [] })) as { denied?: boolean };
  assert.equal(editRes.denied, true);

  const idePolicy = createPolicy("ide");
  let diffOpened = false;
  const ideHost = new WorkbenchExtensionHost({
    policy: idePolicy,
    intellisense,
    runtimes,
  });
  ideHost.bindHost({
    getActiveDocument: () => ({
      filePath: "Solution.java",
      language: "java",
      content: "class Solution {}",
    }),
    getFileSystem: () => vfs,
  });
  const ctx: WorkbenchExtensionContext = {
    ...ideHost.createContext(),
    editor: {
      ...ideHost.createContext().editor,
      openDiff: () => {
        diffOpened = true;
      },
    },
  };
  const ideTools = createPolicyGatedEditorTools(ctx, idePolicy);
  const diffRes = (await ideTools
    .find((t) => t.spec.name === "open_diff")!
    .execute({ original: "a", modified: "b" })) as { ok?: boolean };
  assert.equal(diffRes.ok, true);
  assert.equal(diffOpened, true);
});

test("DirectBrowserByokProvider executes tool calls and streams assistant deltas", async () => {
  let callCount = 0;
  const mockFetch: typeof fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "tc_1",
                    function: { name: "read_file", arguments: '{"path":"a.py"}' },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      );
    }
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              role: "assistant",
              content: "Done reading a.py.",
            },
          },
        ],
      }),
      { status: 200 },
    );
  };

  const provider = new DirectBrowserByokProvider({
    baseUrl: "https://example.invalid/v1",
    apiKey: "test-key",
    defaultModel: "gpt-test",
    fetchImpl: mockFetch,
  });
  const events: string[] = [];
  const res = await provider.runTurn(
    {
      messages: [{ role: "user", content: "Inspect a.py" }],
      tools: [
        {
          name: "read_file",
          description: "Read file",
          inputSchema: { type: "object", properties: { path: { type: "string" } } },
        },
      ],
      onTool: async (_name, args) => ({ path: args.path, content: "x = 1" }),
    },
    (ev) => events.push(ev.kind),
  );
  assert.equal(res.text, "Done reading a.py.");
  assert.equal(res.toolCalls, 1);
  assert.deepEqual(events, ["tool_call", "tool_result", "delta", "done"]);
});

test("HttpWsBridgeTransport exchanges JSON-RPC requests over WebSocket", async () => {
  const sentUrls: string[] = [];
  class MockWs {
    readyState = 0;
    private listeners = new Map<string, Array<(ev: any) => void>>();
    constructor(url: string) {
      sentUrls.push(url);
      queueMicrotask(() => {
        this.readyState = 1;
        this.emit("open", {});
      });
    }
    addEventListener(type: string, fn: (ev: any) => void) {
      const list = this.listeners.get(type) ?? [];
      list.push(fn);
      this.listeners.set(type, list);
    }
    removeEventListener(type: string, fn: (ev: any) => void) {
      this.listeners.set(
        type,
        (this.listeners.get(type) ?? []).filter((f) => f !== fn),
      );
    }
    emit(type: string, ev: any) {
      for (const fn of this.listeners.get(type) ?? []) fn(ev);
    }
    send(raw: string) {
      const req = JSON.parse(raw);
      queueMicrotask(() => {
        this.emit("message", {
          data: JSON.stringify({
            jsonrpc: "2.0",
            id: req.id,
            result: {
              version: "0.4.0",
              providers: [{ id: "claude", label: "Claude Code", authMode: "local" }],
              methods: ["acp/*", "lsp/*"],
            },
          }),
        });
      });
    }
    close() {
      this.readyState = 3;
      this.emit("close", {});
    }
  }

  const transport = new HttpWsBridgeTransport({
    url: "ws://127.0.0.1:4319/bridge",
    token: "secret-token",
    WebSocketImpl: MockWs as any,
  });
  const cap = await transport.probe();
  assert.equal(cap.available, true);
  assert.equal(cap.version, "0.4.0");
  assert.equal(cap.providers[0]?.id, "claude");
  assert.match(sentUrls[0] ?? "", /token=secret-token/);
  transport.dispose();
});

test("@cue2code/page-tools runs standalone with zero host dependencies", () => {
  const inspector = createPageInspector({
    labelAttributes: ["data-label"],
  });
  const modes = new PageToolModeRegistry([createProblemReportMode()]);
  const controller = new PageToolsController({
    inspector,
    modes: modes.list(),
    transport: createCallbackTransport(async () => ({ ok: true })),
  });
  assert.equal(controller.getState().phase, "idle");
  assert.deepEqual(
    controller.listModes().map((m) => m.id),
    ["problem"],
  );
  controller.dispose();
});
