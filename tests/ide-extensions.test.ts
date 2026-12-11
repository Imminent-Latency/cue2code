import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { IntelliSenseRegistry } from "@cue2code/intellisense";
import { RuntimeRegistry } from "@cue2code/runtimes";
import { registerAllLanguages } from "@cue2code/languages";
import { MemoryStorageAdapter } from "@cue2code/vfs";
import { OfflineAssetManager } from "@cue2code/vfs/pwa";
import {
  createPolicy,
  EditorSurface,
  WorkbenchExtensionHost,
} from "@cue2code/workbench";
import {
  createSearchExtension,
  searchFiles,
} from "@cue2code/workbench/ext/search";
import { createOutlineExtension } from "@cue2code/workbench/ext/outline";
import {
  createCommandPaletteExtension,
  filterPaletteItems,
} from "@cue2code/workbench/ext/command-palette";
import {
  createSettingsExtension,
  loadEditorPreferences,
  saveEditorPreferences,
} from "@cue2code/workbench/ext/settings";
import { createStatusBarExtension } from "@cue2code/workbench/ext/status-bar";
import { createAiAssistantExtension } from "@cue2code/agents/ext/ai-assistant";
import { DefaultWorkbench } from "@cue2code/ide";

test("searchFiles handles plain text, case sensitivity, regex, invalid regex, and maxResults", () => {
  const files = {
    "a.py": "def Solve():\n    return 1\n",
    "b.py": "# solve helper\nx = solve()\n",
  };
  assert.equal(searchFiles(files, "solve").length, 3);
  assert.equal(searchFiles(files, "Solve", { caseSensitive: true }).length, 1);
  assert.equal(searchFiles(files, "^def\\s+\\w+", { regex: true }).length, 1);
  // Invalid regex never throws
  assert.deepEqual(searchFiles(files, "[unclosed", { regex: true }), []);
  // maxResults caps returned matches
  assert.equal(searchFiles(files, "solve", { maxResults: 2 }).length, 2);
});

test("filterPaletteItems performs fuzzy matching and ranks substring hits first", () => {
  const items = [
    { id: "1", label: "Open Editor Settings", category: "Preferences", kind: "command" as const, run: () => {} },
    { id: "2", label: "src/main.py", category: "File", kind: "file" as const, run: () => {} },
    { id: "3", label: "Search Across Workspace", category: "View", kind: "command" as const, run: () => {} },
  ];
  const filtered = filterPaletteItems(items, "oes");
  assert.ok(filtered.some((i) => i.id === "1"));
  const direct = filterPaletteItems(items, "main.py");
  assert.equal(direct[0]?.id, "2");
});

test("EditorPreferences persist roundtrip via StorageAdapter", () => {
  const storage = new MemoryStorageAdapter();
  const base = loadEditorPreferences(storage, "prefs");
  assert.equal(base.fontSize, 14);
  saveEditorPreferences({ ...base, fontSize: 18, minimap: true }, storage, "prefs");
  const reloaded = loadEditorPreferences(storage, "prefs");
  assert.equal(reloaded.fontSize, 18);
  assert.equal(reloaded.minimap, true);
});

test("All built-in extensions activate in IDE mode, support subscribe/deactivate/commands, and respect assessment policy", () => {
  const intellisense = new IntelliSenseRegistry();
  const runtimes = new RuntimeRegistry();
  registerAllLanguages(intellisense, runtimes);

  let currentPrefs = loadEditorPreferences(new MemoryStorageAdapter());
  const ideHost = new WorkbenchExtensionHost({
    policy: createPolicy("ide"),
    intellisense,
    runtimes,
  });

  let notifications = 0;
  const unsub = ideHost.subscribe(() => {
    notifications += 1;
  });

  assert.equal(ideHost.activate(createSearchExtension()), true);
  assert.equal(ideHost.activate(createOutlineExtension()), true);
  assert.equal(ideHost.activate(createCommandPaletteExtension()), true);
  assert.equal(
    ideHost.activate(
      createSettingsExtension({
        getPreferences: () => currentPrefs,
        onChangePreferences: (next) => {
          currentPrefs = next;
        },
      }),
    ),
    true,
  );
  assert.equal(ideHost.activate(createStatusBarExtension()), true);
  assert.equal(ideHost.activate(createAiAssistantExtension()), true);

  assert.ok(notifications >= 6);
  assert.ok(ideHost.dockPanes.has("search"));
  assert.ok(ideHost.dockPanes.has("outline"));
  assert.ok(ideHost.dockPanes.has("settings"));
  assert.ok(ideHost.dockPanes.has("ai-assistant"));
  assert.ok(ideHost.commands.has("workbench.palette.open"));
  assert.ok(ideHost.tabRenderers.has("settings"));

  // Command execution and deactivate() cleanup
  let cleaned = false;
  let ran = false;
  ideHost.activate({
    id: "custom.temp",
    activate(ctx) {
      const disposeCmd = ctx.ui.registerCommand({
        id: "custom.temp.cmd",
        title: "Temp",
        run: () => {
          ran = true;
        },
      });
      return () => {
        cleaned = true;
        disposeCmd();
      };
    },
  });
  const cmd = ideHost.getCommands().find((c) => c.id === "custom.temp.cmd");
  assert.ok(cmd);
  void cmd.run();
  assert.equal(ran, true);
  ideHost.deactivate("custom.temp");
  assert.equal(cleaned, true);
  assert.equal(ideHost.commands.has("custom.temp.cmd"), false);
  unsub();

  // Timed assessment policy blocks AI assistant & settings virtual tab
  const assessHost = new WorkbenchExtensionHost({
    policy: createPolicy("assessment"),
    intellisense,
    runtimes,
  });
  assert.equal(assessHost.activate(createAiAssistantExtension()), false);
  assert.equal(assessHost.dockPanes.has("ai-assistant"), false);
});

test("OfflineAssetManager caches and reports language runtime status via CacheStorage", async () => {
  const store = new Map<string, string>();
  const mockCache = {
    async put(url: string, res: Response) {
      store.set(url, await res.text());
    },
    async match(url: string) {
      const body = store.get(url);
      return body !== undefined ? new Response(body) : undefined;
    },
    async delete(url: string) {
      return store.delete(url);
    },
  };
  const mockCaches = {
    async open() {
      return mockCache as unknown as Cache;
    },
    async delete() {
      store.clear();
      return true;
    },
    async has() {
      return store.size > 0;
    },
  };

  const mgr = new OfflineAssetManager({
    cachesImpl: mockCaches,
    fetchImpl: async () => new Response("wasm-bytes", { status: 200 }),
  });

  const cached = await mgr.cacheLanguageAssets("javascript");
  assert.ok(cached.cached > 0);
  assert.equal(cached.failed.length, 0);

  const statuses = await mgr.getCacheStatus(["javascript", "rust"]);
  assert.equal(statuses[0]?.ready, true);
  assert.equal(statuses[1]?.ready, false);

  await mgr.clearLanguageCache("javascript");
  const afterClear = await mgr.getCacheStatus(["javascript"]);
  assert.equal(afterClear[0]?.ready, false);
});

test("EditorSurface renders split editor groups & virtual tabs and DefaultWorkbench SSR respects mode/enabledExtensions", () => {
  const splitHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(EditorSurface, {
        multiFileTabs: true,
        openTabs: ["main.py", "helper.py"],
        activeFile: "main.py",
        virtualTabs: [{ id: "settings", type: "settings", title: "Settings" }],
        activeVirtualTabId: "settings",
        renderVirtualTab: () => createElement("div", null, "Settings Panel Body"),
        splitRight: {
          activeFile: "helper.py",
          openTabs: ["main.py", "helper.py"],
          onCloseSplit: () => {},
          editor: createElement("div", null, "Right Split Editor"),
        },
        editor: createElement("div", null, "Left Editor"),
        saveStatus: "Saved",
        diagnosticErrors: 0,
        diagnosticStatus: "Ready",
        statusMeta: "main.py",
      }),
    ),
  );
  assert.match(splitHtml, /wb-editor-groups/);
  assert.match(splitHtml, /Settings Panel Body/);
  assert.match(splitHtml, /Right Split Editor/);
  assert.match(splitHtml, /mantine-Paper-root[^>]*style="--paper-radius:0px"|mantine-Paper-root/);

  const ideHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(DefaultWorkbench, {
        initialLanguage: "javascript",
        pwa: false,
      }),
    ),
  );
  assert.match(ideHtml, /Cue2Code IDE/);
  assert.match(ideHtml, /main\.js/);
  assert.match(ideHtml, /wb-standalone-ide/);
  assert.match(ideHtml, /wb-toolbar-brand-icon/);
  assert.match(ideHtml, /wb-toolbar-select/);
  assert.doesNotMatch(ideHtml, /<span>F<\/span>/);
  assert.doesNotMatch(ideHtml, /<span>T<\/span>/);
  // pwa: false omits the Save offline button
  assert.doesNotMatch(ideHtml, /Save offline/);

  // Assessment mode and disabled extensions omit restricted panes/buttons
  const assessHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(DefaultWorkbench, {
        initialLanguage: "python",
        mode: "assessment",
        pwa: false,
        enabledExtensions: {
          search: false,
          outline: false,
          settings: false,
          aiAssistant: true,
          statusBar: false,
        },
      }),
    ),
  );
  assert.doesNotMatch(assessHtml, /aria-label="Open Assistant"|wb-status-bar/);
});

test("public/ide-sw.js caches /runtimes/ & /monaco/, skips /api/ & POST, and falls back offline on /ide", async () => {
  const swSrc = readFileSync("public/ide-sw.js", "utf8");
  const swListeners = new Map<string, (ev: any) => void>();
  const cacheStore = new Map<string, { status: number; body: string }>();
  const mockCache = {
    async match(req: { url: string }) {
      const hit = cacheStore.get(req.url);
      if (!hit) return undefined;
      return {
        ok: hit.status >= 200 && hit.status < 300,
        status: hit.status,
        body: hit.body,
        clone() {
          return this;
        },
      };
    },
    async put(req: { url: string }, res: { status: number; body: string }) {
      cacheStore.set(req.url, { status: res.status, body: res.body });
    },
  };
  let fetchResponder: (req: { url: string }) => Promise<any> = async (req) => ({
    ok: true,
    status: 200,
    body: `fresh:${req.url}`,
    clone() {
      return this;
    },
  });

  const ctx = vm.createContext({
    URL,
    caches: {
      open: async () => mockCache,
      match: (req: { url: string }) => mockCache.match(req),
    },
    fetch: (req: any) => fetchResponder(req),
    self: {
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
      addEventListener: (type: string, fn: (ev: any) => void) => {
        swListeners.set(type, fn);
      },
    },
  });
  vm.runInContext(swSrc, ctx);
  const onFetch = swListeners.get("fetch");
  assert.ok(onFetch);

  const dispatch = (url: string, method = "GET"): Promise<any> | null => {
    let respondedWith: Promise<any> | null = null;
    onFetch({
      request: { url, method },
      respondWith: (p: Promise<any>) => {
        respondedWith = p;
      },
    });
    return respondedWith;
  };

  // /api/* and non-GET must not be intercepted
  assert.equal(dispatch("http://127.0.0.1:4318/api/state"), null);
  assert.equal(dispatch("http://127.0.0.1:4318/runtimes/a.wasm", "POST"), null);

  // /runtimes/* caches ok responses and serves cache hits thereafter
  const r1 = await dispatch("http://127.0.0.1:4318/runtimes/py/mod.wasm")!;
  assert.equal(r1.body, "fresh:http://127.0.0.1:4318/runtimes/py/mod.wasm");
  assert.equal(cacheStore.has("http://127.0.0.1:4318/runtimes/py/mod.wasm"), true);
  fetchResponder = async () => {
    throw new Error("should serve from cache");
  };
  const r1Cached = await dispatch("http://127.0.0.1:4318/runtimes/py/mod.wasm")!;
  assert.equal(r1Cached.body, "fresh:http://127.0.0.1:4318/runtimes/py/mod.wasm");

  // Non-200 /monaco/* response is not cached
  fetchResponder = async () => ({ ok: false, status: 500, body: "err", clone() { return this; } });
  await dispatch("http://127.0.0.1:4318/monaco/bad.js")!;
  assert.equal(cacheStore.has("http://127.0.0.1:4318/monaco/bad.js"), false);

  // /ide uses network-first with cache fallback when offline
  await mockCache.put({ url: "http://127.0.0.1:4318/ide" }, { status: 200, body: "cached-ide" });
  fetchResponder = async () => {
    throw new Error("offline");
  };
  const ideOffline = await dispatch("http://127.0.0.1:4318/ide")!;
  assert.equal(ideOffline.body, "cached-ide");
});
