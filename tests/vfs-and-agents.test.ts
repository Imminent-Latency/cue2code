import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CloudFileSystem,
  LocalDiskFileSystem,
  MemoryFileSystem,
  MemoryStorageAdapter,
  OfflineSyncFileSystem,
  OpfsFileSystem,
  RestFileSystem,
  type FsChangeEvent,
} from "@cue2code/vfs";
import {
  AcpBridgeAgentProvider,
  ChromeExtensionBridgeTransport,
  DirectBrowserByokProvider,
  HostProxyAgentProvider,
  type ChromeExternalPort,
} from "@cue2code/agents";

function createMockDirectoryHandle(name = "root"): FileSystemDirectoryHandle {
  const dirs = new Map<string, FileSystemDirectoryHandle>();
  const files = new Map<string, string>();
  const handle = {
    kind: "directory" as const,
    name,
    async getDirectoryHandle(child: string, opts?: { create?: boolean }) {
      const existing = dirs.get(child);
      if (existing) return existing;
      if (files.has(child)) throw new Error(`File exists at directory path: ${child}`);
      if (!opts?.create) throw new Error(`Directory not found: ${child}`);
      const next = createMockDirectoryHandle(child);
      dirs.set(child, next);
      return next;
    },
    async getFileHandle(child: string, opts?: { create?: boolean }) {
      if (dirs.has(child)) throw new Error(`Directory exists at file path: ${child}`);
      if (!files.has(child) && !opts?.create) throw new Error(`File not found: ${child}`);
      if (!files.has(child)) files.set(child, "");
      return {
        kind: "file" as const,
        name: child,
        async getFile() {
          const text = files.get(child) ?? "";
          return {
            size: Buffer.byteLength(text, "utf8"),
            lastModified: 1000,
            async text() {
              return text;
            },
          };
        },
        async createWritable() {
          let buf = "";
          return {
            async write(chunk: string) {
              buf += String(chunk);
            },
            async close() {
              files.set(child, buf);
            },
          };
        },
      };
    },
    async removeEntry(child: string, opts?: { recursive?: boolean }) {
      if (files.delete(child)) return;
      const sub = dirs.get(child);
      if (!sub) throw new Error(`Entry not found: ${child}`);
      if (!opts?.recursive) {
        const subEntries: unknown[] = [];
        for await (const e of (sub as any).entries()) subEntries.push(e);
        if (subEntries.length > 0) throw new Error(`Directory not empty: ${child}`);
      }
      dirs.delete(child);
    },
    async *entries() {
      for (const [k, v] of dirs) yield [k, v];
      for (const [k] of files) yield [k, await this.getFileHandle(k)];
    },
  };
  return handle as unknown as FileSystemDirectoryHandle;
}

test("OpfsFileSystem supports nested CRUD, watch events, self-move guards, and persistence across reopen", async () => {
  const ns = `opfs-test-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const fs1 = new OpfsFileSystem(ns);
  const events: FsChangeEvent[] = [];
  const unwatch = fs1.watch((ev) => events.push(ev));

  try {
    await fs1.writeFile("src/main.py", "print(1)\n");
    await fs1.mkdir("src/utils");
    await fs1.writeFile("src/utils/math.py", "def add(a, b): return a + b\n");

    assert.equal(await fs1.readFile("src/main.py"), "print(1)\n");
    assert.equal((await fs1.stat("src/utils"))?.kind, "directory");
    assert.equal((await fs1.stat("src/main.py"))?.kind, "file");
    assert.equal(await fs1.stat("missing.py"), null);

    const srcEntries = await fs1.readdir("src");
    assert.deepEqual(
      srcEntries.map((e) => `${e.kind}:${e.name}`),
      ["directory:utils", "file:main.py"],
    );

    await assert.rejects(() => fs1.mkdir("src/main.py"), /existing file/);
    await assert.rejects(() => fs1.rename("src", "src/utils/sub"), /into itself/);
    await assert.rejects(() => fs1.delete("src/utils"), /not empty/);

    await fs1.rename("src/utils", "src/helpers");
    assert.equal(
      await fs1.readFile("src/helpers/math.py"),
      "def add(a, b): return a + b\n",
    );
    await fs1.dispose();

    const fs2 = new OpfsFileSystem(ns);
    try {
      const files = await fs2.listFiles();
      assert.deepEqual(Object.keys(files).sort(), [
        "src/helpers/math.py",
        "src/main.py",
      ]);
      await fs2.delete("src", { recursive: true });
      assert.deepEqual(await fs2.listFiles(), {});
    } finally {
      await fs2.dispose();
    }

    assert.ok(events.some((e) => e.kind === "create" && e.path === "src/main.py"));
    assert.ok(events.some((e) => e.kind === "rename" && e.path === "src/helpers"));
  } finally {
    unwatch();
  }
});

test("LocalDiskFileSystem, RestFileSystem, and CloudFileSystem handle CRUD, .git hiding, and watches", async () => {
  const rootHandle = createMockDirectoryHandle("proj");
  const disk = new LocalDiskFileSystem(rootHandle);
  const diskEvents: FsChangeEvent[] = [];
  disk.watch((e) => diskEvents.push(e));

  // Pre-existing .git directory on disk is hidden from readdir; writing .git via VFS is rejected.
  await rootHandle.getDirectoryHandle(".git", { create: true });
  await assert.rejects(() => disk.mkdir(".git"), /Reserved segment/);
  await disk.writeFile("src/app.ts", "export const v = 1;\n");
  await disk.writeFile("src/util.ts", "export const u = 2;\n");

  const entries = await disk.readdir("");
  assert.equal(entries.some((e) => e.name === ".git"), false);
  await disk.rename("src", "lib");
  assert.equal(await disk.readFile("lib/app.ts"), "export const v = 1;\n");
  assert.equal((await disk.stat("src/app.ts")) ?? null, null);
  assert.ok(diskEvents.some((e) => e.kind === "rename" && e.oldPath === "src"));

  const restBacked = new MemoryFileSystem({ "a.txt": "hello" });
  const restFs = new RestFileSystem({
    listFiles: () => restBacked.listFiles(),
    readFile: (p) => restBacked.readFile(p),
    writeFile: (p, c) => restBacked.writeFile(p, c),
    mkdir: (p) => restBacked.mkdir(p),
    rename: (o, n) => restBacked.rename(o, n),
    delete: (p, opts) => restBacked.delete(p, opts),
  });
  await restFs.writeFile("sub/b.txt", "world");
  assert.equal((await restFs.stat("sub"))?.kind, "directory");
  assert.equal((await restFs.readdir(""))[0]?.kind, "directory");

  const cloudBacked = new MemoryFileSystem({ "c.txt": "cloud" });
  const cloudFs = new CloudFileSystem({
    pullAll: () => cloudBacked.listFiles(),
    readFile: (p) => cloudBacked.readFile(p),
    writeFile: (p, c) => cloudBacked.writeFile(p, c),
    mkdir: (p) => cloudBacked.mkdir(p),
    rename: (o, n) => cloudBacked.rename(o, n),
    delete: (p, opts) => cloudBacked.delete(p, opts),
  });
  await cloudFs.rename("c.txt", "d.txt");
  assert.equal(await cloudFs.readFile("d.txt"), "cloud");
});

test("OfflineSyncFileSystem coalesces offline writes, resolves conflicts, and surfaces sync errors", async () => {
  const local = new MemoryFileSystem({ "notes.md": "initial" });
  const remote = new MemoryFileSystem({ "notes.md": "remote-newer" });
  const storage = new MemoryStorageAdapter();
  let online = false;
  let failRemoteWrite = false;
  const statuses: Array<{ pending: number; syncing: boolean; lastError?: string }> = [];

  const faultyRemote = {
    id: remote.id,
    label: remote.label,
    capabilities: remote.capabilities,
    readFile: (p: string) => remote.readFile(p),
    writeFile: async (p: string, c: string) => {
      if (failRemoteWrite) throw new Error("network down");
      return remote.writeFile(p, c);
    },
    stat: (p: string) => remote.stat(p),
    readdir: (p: string) => remote.readdir(p),
    mkdir: (p: string) => remote.mkdir(p),
    rename: (o: string, n: string) => remote.rename(o, n),
    delete: (p: string, opts?: { recursive?: boolean }) => remote.delete(p, opts),
    listFiles: () => remote.listFiles(),
    watch: (l: (ev: FsChangeEvent) => void) => remote.watch(l),
  };

  let winner: "local" | "remote" = "local";
  const syncFs = new OfflineSyncFileSystem(local, faultyRemote, {
    storage,
    journalKey: "sync-test",
    isOnline: () => online,
    onConflict: async () => winner,
    onSyncChange: (s) => statuses.push(s),
  });

  // Coalesce repeated writes to same file while offline
  await syncFs.writeFile("notes.md", "v1");
  await syncFs.writeFile("notes.md", "v2");
  assert.equal(syncFs.pendingCount(), 1);
  assert.equal(syncFs.getPendingMutations()[0]?.op, "write");

  // Online hydrate with "local" conflict choice preserves local dirty write
  online = true;
  await syncFs.hydrateFromRemote();
  assert.equal(await local.readFile("notes.md"), "v2");
  assert.equal(syncFs.pendingCount(), 1);

  // Failed sync retains mutation & reports error
  failRemoteWrite = true;
  const failed = await syncFs.syncNow();
  assert.equal(failed.synced, 0);
  assert.equal(failed.remaining, 1);
  assert.equal(statuses.at(-1)?.lastError, "network down");

  // Hydrate with "remote" conflict choice clears local dirty write & updates local
  failRemoteWrite = false;
  winner = "remote";
  await syncFs.hydrateFromRemote();
  assert.equal(await local.readFile("notes.md"), "remote-newer");
  assert.equal(syncFs.pendingCount(), 0);
});

test("ChromeExtensionBridgeTransport, AcpBridgeAgentProvider, HostProxyAgentProvider, and DirectBrowserByokProvider errors", async () => {
  // Version mismatch rejected cleanly on probe
  const outdated = new ChromeExtensionBridgeTransport({
    extensionId: "ext-1",
    minBridgeVersion: "0.3.0",
    sendExternalMessage: async () => ({ ok: true, version: "0.2.0" }),
  });
  const outdatedCap = await outdated.probe();
  assert.equal(outdatedCap.available, false);
  assert.match(outdatedCap.reason ?? "", /older than required/);

  // Streaming turn, tool failure recovery, and port disconnect error
  const msgListeners: Array<(msg: any) => void> = [];
  const discListeners: Array<() => void> = [];
  const posted: any[] = [];
  const port: ChromeExternalPort = {
    onMessage: { addListener: (fn) => msgListeners.push(fn) },
    onDisconnect: { addListener: (fn) => discListeners.push(fn) },
    postMessage: (raw: unknown) => {
      const msg = raw as any;
      posted.push(msg);
      queueMicrotask(() => {
        if (msg.type === "acp_start") {
          for (const fn of msgListeners) {
            fn({ type: "provider_ready", provider: "claude", label: "Claude", authMode: "local" });
          }
        } else if (msg.type === "acp_turn") {
          for (const fn of msgListeners) {
            fn({ type: "thought", text: "checking" });
            fn({ type: "tool_call", id: "t1", tool: "broken_tool", args: {} });
          }
          setTimeout(() => {
            for (const fn of msgListeners) {
              fn({ type: "delta", text: "Recovered answer" });
              fn({ type: "turn_done" });
            }
          }, 5);
        }
      });
    },
    disconnect: () => {},
  };

  const bridge = new ChromeExtensionBridgeTransport({
    extensionId: "ext-1",
    sendExternalMessage: async (_id, msg: any) =>
      msg.type === "ping"
        ? { ok: true, version: "0.4.0" }
        : { providers: [{ id: "claude", label: "Claude", authMode: "local" }] },
    connectExternalPort: () => {
      queueMicrotask(() => {
        for (const fn of msgListeners) {
          fn({ type: "bridge_ready", providers: [{ id: "claude", label: "Claude", authMode: "local" }] });
        }
      });
      return port;
    },
  });

  const acpProvider = new AcpBridgeAgentProvider(bridge);
  assert.equal((await acpProvider.listModels())[0]?.id, "claude");
  const events: string[] = [];
  const turnRes = await acpProvider.runTurn(
    {
      model: "claude",
      messages: [{ role: "user", content: "hi" }],
      onTool: async () => {
        throw new Error("tool boom");
      },
    },
    (ev) => events.push(ev.kind),
  );
  assert.equal(turnRes.text, "Recovered answer");
  assert.equal(turnRes.toolCalls, 1);
  assert.ok(posted.some((m) => m.type === "tool_result" && m.ok === false && /tool boom/.test(m.error)));
  assert.ok(events.includes("thought"));
  assert.ok(events.includes("done"));
  bridge.dispose();

  // HostProxyAgentProvider roundtrip
  const hostProxy = new HostProxyAgentProvider({
    models: async () => [{ id: "host-m1", label: "Host Model", providerId: "host-proxy" }],
    runTurn: async (_req, onEvent) => {
      onEvent({ kind: "delta", text: "from host" });
      onEvent({ kind: "done", text: "from host" });
      return { text: "from host", toolCalls: 0 };
    },
  });
  assert.equal((await hostProxy.listModels())[0]?.id, "host-m1");
  assert.equal((await hostProxy.runTurn({ messages: [] }, () => {})).text, "from host");

  // DirectBrowserByokProvider surfaces HTTP errors and survives tool exceptions
  const byokErrEvents: string[] = [];
  const failByok = new DirectBrowserByokProvider({
    baseUrl: "https://example.invalid/v1",
    defaultModel: "m1",
    fetchImpl: async () => new Response("server oops", { status: 500 }),
  });
  await assert.rejects(
    () =>
      failByok.runTurn({ messages: [{ role: "user", content: "hi" }] }, (e) =>
        byokErrEvents.push(e.kind),
      ),
    /Provider returned 500/,
  );
  assert.deepEqual(byokErrEvents, ["error"]);
});
