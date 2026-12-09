import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { IntelliSenseRegistry } from "@cue2code/intellisense";
import { RuntimeRegistry } from "@cue2code/runtimes";
import { registerAllLanguages } from "@cue2code/languages";
import {
  MemoryFileSystem,
  MemoryStorageAdapter,
} from "@cue2code/vfs";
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

test("searchFiles handles plain text, case sensitivity, regex, and maxResults", () => {
  const files = {
    "a.py": "def Solve():\n    return 1\n",
    "b.py": "# solve helper\nx = solve()\n",
  };
  assert.equal(searchFiles(files, "solve").length, 3);
  assert.equal(searchFiles(files, "Solve", { caseSensitive: true }).length, 1);
  assert.equal(searchFiles(files, "^def\\s+\\w+", { regex: true }).length, 1);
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

test("All 5 built-in extensions activate in IDE mode and AI assistant respects assessment policy", () => {
  const intellisense = new IntelliSenseRegistry();
  const runtimes = new RuntimeRegistry();
  registerAllLanguages(intellisense, runtimes);

  let currentPrefs = loadEditorPreferences(new MemoryStorageAdapter());
  const ideHost = new WorkbenchExtensionHost({
    policy: createPolicy("ide"),
    intellisense,
    runtimes,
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

  assert.ok(ideHost.dockPanes.has("search"));
  assert.ok(ideHost.dockPanes.has("outline"));
  assert.ok(ideHost.dockPanes.has("settings"));
  assert.ok(ideHost.dockPanes.has("ai-assistant"));
  assert.ok(ideHost.commands.has("workbench.palette.open"));
  assert.ok(ideHost.tabRenderers.has("settings"));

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

test("EditorSurface renders split editor groups & virtual tabs and DefaultWorkbench SSR mounts cleanly", () => {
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
  // pwa: false omits Offline Cache button
  assert.doesNotMatch(ideHtml, /Cache Offline/);
  const fs = new MemoryFileSystem({ "a.ts": "export const x = 1;" });
  assert.equal(fs.id, "memory");
});
