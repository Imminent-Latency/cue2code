import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { IntelliSenseRegistry } from "@cue2code/intellisense";
import { RUNTIME_CACHE_NAME, RuntimeRegistry } from "@cue2code/runtimes";
import { registerAllLanguages } from "@cue2code/languages";
import { MemoryStorageAdapter } from "@cue2code/vfs";
import { OfflineAssetManager } from "@cue2code/vfs/pwa";
import {
  DEFAULT_IDE_RUN_CONFIG,
  EditorSurface,
  FileExplorer,
  FileTypeIcon,
  IDE_TIMEOUT_MAX_MS,
  IDE_TIMEOUT_MIN_MS,
  RunConfigControl,
  clampIdeTimeoutMs,
  createDefaultLayout,
  createPolicy,
  hasCustomIdeRunConfig,
  isPresetIdeTimeout,
  listIdeRunnableEntries,
  listWorkspaceInputFiles,
  parseRunArgs,
  resolveFileIconSpec,
  resolveIdeRunTarget,
  resolveWorkbenchFeatures,
  WorkbenchExtensionHost,
  WorkbenchShell,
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
  C2C_DARK_THEME,
  clearLanguageOverrideField,
  clearLanguageOverrides,
  computeAdaptiveMinimapOptions,
  computeIndentRainbowDecorations,
  countLanguageOverrides,
  DEFAULT_EDITOR_PREFERENCES,
  detectFileLanguage,
  EDITOR_FONT_PRESETS,
  formatFileLanguageLabel,
  listCustomizedLanguages,
  resolveEditorPreferencesForLanguage,
  setLanguageOverrideField,
  SUPPORTED_FILE_LANGUAGES,
} from "@cue2code/code-editor";
import {
  createSettingsExtension,
  EditorSettingsPanel,
  loadEditorPreferences,
  saveEditorPreferences,
} from "@cue2code/workbench/ext/settings";
import {
  createStatusBarExtension,
  LanguageModePopover,
  WorkbenchStatusBar,
} from "@cue2code/workbench/ext/status-bar";
import { createAiAssistantExtension } from "@cue2code/agents/ext/ai-assistant";
import {
  DefaultWorkbench,
  IdeOfflineSettingsSection,
  PwaStatusContext,
} from "@cue2code/ide";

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
  assert.equal(base.rulerColumn, null);
  const jetbrains = EDITOR_FONT_PRESETS.find((p) => p.id === "jetbrains-mono")!;
  saveEditorPreferences(
    {
      ...base,
      theme: "atelier-forest-dark",
      syntaxTheme: "base2tone-sea-dark",
      fontFamily: jetbrains.fontFamily,
      fontSize: 18,
      fontLigatures: false,
      tabSize: 6,
      showRuler: true,
      rulerColumn: 96,
      minimap: true,
    },
    storage,
    "prefs",
  );
  const reloaded = loadEditorPreferences(storage, "prefs");
  assert.equal(reloaded.theme, "atelier-forest-dark");
  assert.equal(reloaded.syntaxTheme, "base2tone-sea-dark");
  assert.equal(reloaded.fontFamily, jetbrains.fontFamily);
  assert.equal(reloaded.fontSize, 18);
  assert.equal(reloaded.fontLigatures, false);
  assert.equal(reloaded.tabSize, 6);
  assert.equal(reloaded.showRuler, true);
  assert.equal(reloaded.rulerColumn, 96);
  assert.equal(reloaded.minimap, true);

  // Out-of-range stored numeric values are clamped cleanly on load.
  storage.set("prefs-clamped", JSON.stringify({ fontSize: 2, tabSize: 40, rulerColumn: 5 }));
  const clamped = loadEditorPreferences(storage, "prefs-clamped");
  assert.equal(clamped.fontSize, 10);
  assert.equal(clamped.tabSize, 16);
  assert.equal(clamped.rulerColumn, 40);

  const panelHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(EditorSettingsPanel, {
        preferences: reloaded,
        onChange: () => {},
        activeLanguage: "python",
      }),
    ),
  );
  assert.match(panelHtml, /Appearance/);
  assert.match(panelHtml, /Editor theme/);
  assert.match(panelHtml, /Syntax highlighting/);
  assert.match(panelHtml, /Font family/);
  assert.match(panelHtml, /Tab size/);
  assert.match(panelHtml, /Page-edge guide/);
  assert.match(panelHtml, /Guide column/);
  assert.match(panelHtml, /Auto \(by language\)/);
  assert.match(panelHtml, /Custom guide column/);
  assert.match(panelHtml, /Atelier Forest Dark/);
  assert.match(panelHtml, /Base2Tone Sea Dark/);
  assert.match(panelHtml, /Bounded \(at guide\)/);
  assert.match(panelHtml, /Hard wrap at guide/);
  assert.match(panelHtml, /class="wb-switch"/);
  assert.match(panelHtml, /class="wb-switch-track"/);
  assert.match(panelHtml, /class="wb-switch-thumb"/);
  assert.match(panelHtml, /role="switch"/);
  assert.match(panelHtml, /wb-settings-preview-line-active/);
  assert.match(panelHtml, /wb-settings-preview-cursor/);
  assert.match(panelHtml, /wb-settings-preview-cursor[^>]*background-color:/);
  assert.match(panelHtml, /Rainbow braces/);
  assert.match(panelHtml, /Bracket pair guides/);
  assert.match(panelHtml, /Rainbow tabs/);
  assert.match(panelHtml, /aria-label="Settings language scope"/);
  assert.match(panelHtml, /All languages \(default\)/);

  const guidesPanelHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(EditorSettingsPanel, {
        preferences: { ...reloaded, bracketPairGuides: true },
        onChange: () => {},
        activeLanguage: "typescript",
      }),
    ),
  );
  assert.match(guidesPanelHtml, /wb-settings-preview-brace-guide/);
});

test("bracketPairGuides defaults off and per-language editor overrides inherit, persist, and reset cleanly", () => {
  assert.equal(DEFAULT_EDITOR_PREFERENCES.bracketPairColorization, true);
  assert.equal(DEFAULT_EDITOR_PREFERENCES.bracketPairGuides, false);
  assert.equal(DEFAULT_EDITOR_PREFERENCES.indentRainbow, false);
  assert.deepEqual(DEFAULT_EDITOR_PREFERENCES.languageOverrides, {});

  const storage = new MemoryStorageAdapter();
  let prefs = loadEditorPreferences(storage, "lang-overrides");
  prefs = setLanguageOverrideField(prefs, "python", "indentRainbow", true);
  prefs = setLanguageOverrideField(prefs, "python", "bracketPairColorization", false);
  prefs = setLanguageOverrideField(prefs, "python", "tabSize", 4);
  prefs = setLanguageOverrideField(prefs, "typescript", "bracketPairGuides", true);

  saveEditorPreferences(prefs, storage, "lang-overrides");
  const reloaded = loadEditorPreferences(storage, "lang-overrides");

  assert.equal(countLanguageOverrides(reloaded, "python"), 3);
  assert.equal(countLanguageOverrides(reloaded, "typescript"), 1);
  assert.deepEqual(listCustomizedLanguages(reloaded), [
    { id: "python", count: 3 },
    { id: "typescript", count: 1 },
  ]);

  const pyEffective = resolveEditorPreferencesForLanguage(reloaded, "python");
  assert.equal(pyEffective.indentRainbow, true);
  assert.equal(pyEffective.bracketPairColorization, false);
  assert.equal(pyEffective.bracketPairGuides, false);
  assert.equal(pyEffective.tabSize, 4);
  assert.equal(pyEffective.effectiveRulerColumn, 88);

  const tsEffective = resolveEditorPreferencesForLanguage(reloaded, "typescript");
  assert.equal(tsEffective.bracketPairColorization, true);
  assert.equal(tsEffective.bracketPairGuides, true);
  assert.equal(tsEffective.indentRainbow, false);
  assert.equal(tsEffective.effectiveRulerColumn, 120);

  const javaEffective = resolveEditorPreferencesForLanguage(reloaded, "java");
  assert.equal(javaEffective.indentRainbow, false);
  assert.equal(javaEffective.bracketPairGuides, false);
  assert.equal(javaEffective.bracketPairColorization, true);

  const afterFieldClear = clearLanguageOverrideField(reloaded, "python", "bracketPairColorization");
  assert.equal(countLanguageOverrides(afterFieldClear, "python"), 2);
  assert.equal(
    resolveEditorPreferencesForLanguage(afterFieldClear, "python").bracketPairColorization,
    true,
  );
  assert.equal(
    resolveEditorPreferencesForLanguage(afterFieldClear, "python").indentRainbow,
    true,
  );

  const afterLangClear = clearLanguageOverrides(afterFieldClear, "python");
  assert.equal(countLanguageOverrides(afterLangClear, "python"), 0);
  assert.deepEqual(listCustomizedLanguages(afterLangClear), [{ id: "typescript", count: 1 }]);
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
  assert.equal(ideHost.dockPanes.get("ai-assistant")?.title, "Cue4Code");
  assert.equal(
    ideHost.commands.get("agents.assistant.open")?.title,
    "Open Cue4Code",
  );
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

test("OfflineAssetManager caches, skips cached hits, reports progress, and isolates shared deps", async () => {
  const store = new Map<string, string>();
  let fetchCalls = 0;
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
    fetchImpl: async () => {
      fetchCalls += 1;
      return new Response("wasm-bytes", { status: 200 });
    },
  });

  const progressEvents: Array<{ completed: number; total: number }> = [];
  const cached = await mgr.cacheLanguageAssets("javascript", undefined, {
    onProgress: ({ completed, total }) => progressEvents.push({ completed, total }),
  });
  assert.ok(cached.cached > 0);
  assert.equal(cached.failed.length, 0);
  assert.equal(progressEvents.length, cached.cached);
  assert.equal(progressEvents.at(-1)?.completed, cached.cached);
  const firstFetchCount = fetchCalls;

  // Repeating without force skips already-cached URLs
  await mgr.cacheLanguageAssets("javascript");
  assert.equal(fetchCalls, firstFetchCount);

  // Installing JS leaves TS at 0 cached (not falsely partial)
  const statuses = await mgr.getCacheStatus(["javascript", "typescript", "rust"]);
  assert.equal(statuses[0]?.ready, true);
  assert.equal(statuses[1]?.cachedAssets, 0);
  assert.equal(statuses[1]?.ready, false);
  assert.equal(statuses[2]?.ready, false);

  // Installing TS pulls shared JS dependency and completes both
  await mgr.cacheLanguageAssets("typescript");
  const bothReady = await mgr.getCacheStatus(["javascript", "typescript"]);
  assert.equal(bothReady[0]?.ready, true);
  assert.equal(bothReady[1]?.ready, true);

  // Removing TS leaves JS intact; removing JS marks TS partial
  await mgr.clearLanguageCache("typescript");
  const afterRemoveTs = await mgr.getCacheStatus(["javascript", "typescript"]);
  assert.equal(afterRemoveTs[0]?.ready, true);
  assert.equal(afterRemoveTs[1]?.cachedAssets, 0);

  await mgr.cacheLanguageAssets("typescript");
  await mgr.clearLanguageCache("javascript");
  const afterRemoveJs = await mgr.getCacheStatus(["javascript", "typescript"]);
  assert.equal(afterRemoveJs[0]?.ready, false);
  assert.equal(afterRemoveJs[1]?.ready, false);
  assert.ok((afterRemoveJs[1]?.cachedAssets ?? 0) > 0);
  assert.ok(
    (afterRemoveJs[1]?.cachedAssets ?? 0) < (afterRemoveJs[1]?.totalAssets ?? 0),
  );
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
  assert.match(splitHtml, /aria-label="Close split helper\.py"/);
  assert.match(splitHtml, /mantine-Paper-root[^>]*style="--paper-radius:0px"|mantine-Paper-root/);

  // Single remaining tab remains closable when onCloseTab is provided
  const singleTabHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(EditorSurface, {
        multiFileTabs: true,
        openTabs: ["main.py"],
        activeFile: "main.py",
        onCloseTab: () => {},
        editor: createElement("div", null, "Single Editor"),
        saveStatus: "Saved",
        diagnosticErrors: 0,
        diagnosticStatus: "Ready",
        statusMeta: "main.py",
      }),
    ),
  );
  assert.match(singleTabHtml, /aria-label="Close main\.py"/);

  // Empty multi-file canvas omits header & logos and renders clickable shortcuts + SSR-safe keycaps
  const emptyHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(EditorSurface, {
        multiFileTabs: true,
        openTabs: [],
        virtualTabs: [],
        emptyShortcuts: [
          {
            id: "cmd",
            label: "Command Palette",
            keybinding: "Mod+P",
            onSelect: () => {},
          },
        ],
        editor: createElement("div", null, "Hidden Editor"),
        saveStatus: "Saved",
        diagnosticErrors: 0,
        diagnosticStatus: "Ready",
        statusMeta: "No open files",
      }),
    ),
  );
  assert.match(emptyHtml, /wb-editor-empty/);
  assert.match(emptyHtml, /Command Palette/);
  assert.match(emptyHtml, /<kbd class="wb-kbd">Ctrl<\/kbd>/);
  assert.match(emptyHtml, /<kbd class="wb-kbd">P<\/kbd>/);
  assert.doesNotMatch(emptyHtml, /wb-editor-header/);
  assert.doesNotMatch(emptyHtml, /<svg/);

  const ideHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(DefaultWorkbench, {
        initialLanguage: "javascript",
        pwa: false,
        onRun: async () => ({ status: "ok", stdout: "", stderr: "" }),
      }),
    ),
  );
  assert.match(ideHtml, /Cue2Code IDE/);
  assert.match(ideHtml, /main\.js/);
  assert.match(ideHtml, /wb-standalone-ide/);
  assert.match(ideHtml, /wb-toolbar-brand-icon/);
  assert.doesNotMatch(ideHtml, /wb-toolbar-select|Language starter/);
  assert.match(ideHtml, /aria-label="Run configuration"/);
  assert.doesNotMatch(ideHtml, /<span>F<\/span>/);
  assert.doesNotMatch(ideHtml, /<span>T<\/span>/);
  // pwa: false omits the Install offline button
  assert.doesNotMatch(ideHtml, /Install offline|Save offline/);

  // Status bar extension registers an interactive language selector button when wired
  const statusHost = new WorkbenchExtensionHost({
    policy: createPolicy("ide"),
    intellisense: new IntelliSenseRegistry(),
    runtimes: new RuntimeRegistry(),
  });
  statusHost.bindHost({
    getActiveDocument: () => ({
      filePath: "main.js",
      language: "javascript",
      content: "main();",
    }),
  });
  statusHost.activate(
    createStatusBarExtension({
      onSelectLanguage: () => {},
      isLanguagePickerOpen: () => false,
    }),
  );
  const statusHtml = renderToStaticMarkup(
    createElement(WorkbenchStatusBar, { items: statusHost.getStatusBarItems() }),
  );
  assert.match(statusHtml, /aria-label="Select language"/);
  assert.match(statusHtml, /JavaScript ▾/);

  const idePwaHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(DefaultWorkbench, {
        initialLanguage: "javascript",
        pwa: true,
      }),
    ),
  );
  // Offline language installs and PWA app install live inside Settings, not the top toolbar.
  assert.doesNotMatch(idePwaHtml, /Install offline|Save offline|Install IDE/);

  const offlineInstallableHtml = renderToStaticMarkup(
    createElement(
      PwaStatusContext.Provider,
      {
        value: {
          enabled: true,
          online: true,
          installable: true,
          installed: false,
          promptInstall: async () => false,
        },
      },
      createElement(IdeOfflineSettingsSection, {
        languages: ["python", "javascript", "typescript", "java", "cpp", "rust"],
      }),
    ),
  );
  assert.match(offlineInstallableHtml, /Offline app/);
  assert.match(offlineInstallableHtml, /Install app/);
  assert.match(offlineInstallableHtml, /Offline languages/);
  assert.match(offlineInstallableHtml, /Python/);
  assert.match(offlineInstallableHtml, /TypeScript/);
  assert.match(offlineInstallableHtml, /Rust/);

  const offlineInstalledHtml = renderToStaticMarkup(
    createElement(
      PwaStatusContext.Provider,
      {
        value: {
          enabled: true,
          online: true,
          installable: false,
          installed: true,
          promptInstall: async () => false,
        },
      },
      createElement(IdeOfflineSettingsSection, {
        languages: ["python", "javascript"],
      }),
    ),
  );
  assert.match(offlineInstalledHtml, /Installed/);
  assert.match(offlineInstalledHtml, /Running as an installed app/);

  const offlineMenuHintHtml = renderToStaticMarkup(
    createElement(
      PwaStatusContext.Provider,
      {
        value: {
          enabled: true,
          online: true,
          installable: false,
          installed: false,
          promptInstall: async () => false,
        },
      },
      createElement(IdeOfflineSettingsSection, {
        languages: ["python"],
      }),
    ),
  );
  assert.match(offlineMenuHintHtml, /Add to Dock/);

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
  assert.doesNotMatch(assessHtml, /aria-label="Open Cue4Code|wb-status-bar/);

  // WorkbenchShell propagates editor theme tokens to chrome and panes while respecting coded inheritTheme: false.
  const customWindows = [
    {
      id: "files",
      title: "Files",
      icon: createElement("span", null, "F"),
      defaultZone: "left" as const,
      render: () => createElement("div", null, "Themed file tree"),
    },
    {
      id: "custom-dark",
      title: "Fixed dark pane",
      icon: createElement("span", null, "C"),
      defaultZone: "right" as const,
      inheritTheme: false,
      render: () => createElement("div", null, "Isolated dark pane"),
    },
  ];
  const layout = createDefaultLayout(customWindows);
  const themedShellHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(WorkbenchShell, {
        theme: "atelier-cave-light",
        toolbar: createElement("div", null, "Toolbar"),
        center: createElement("div", null, "Editor"),
        windows: customWindows,
        features: resolveWorkbenchFeatures("sandbox"),
        splitStorageKeys: { left: "l", right: "r", bottom: "b" },
        layoutController: {
          layout,
          defaultLayout: layout,
          isCustomized: false,
          isWindowOpen: () => true,
          findZone: () => "left" as const,
          openWindow: () => {},
          closeWindow: () => {},
          toggleWindow: () => {},
          setZoneCollapsed: () => {},
          moveWindow: () => {},
          resetLayout: () => {},
        },
      }),
    ),
  );
  assert.match(themedShellHtml, /data-wb-theme="atelier-cave-light"/);
  assert.match(themedShellHtml, /data-wb-scheme="light"/);
  assert.match(themedShellHtml, /--wb-bg:#/);
  assert.match(themedShellHtml, /wb-theme-inherit"[^>]*data-inherit-theme="true"|data-inherit-theme="true" class="wb-dock-window wb-theme-inherit"/);
  assert.match(themedShellHtml, /data-inherit-theme="false" class="wb-dock-window wb-theme-isolated"/);
  assert.match(themedShellHtml, /aria-label="Close Files tab"/);

  // Closing a single dock tab removes it from dock tabs while leaving it on its rail; closing all closes the pane.
  const closedLeftLayout = {
    ...layout,
    closedTabs: ["files"],
    activeTab: { ...layout.activeTab, left: null },
    collapsed: { ...layout.collapsed, left: true },
  };
  const closedLeftHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(WorkbenchShell, {
        toolbar: createElement("div", null, "Toolbar"),
        center: createElement("div", null, "Editor"),
        windows: customWindows,
        features: resolveWorkbenchFeatures("sandbox"),
        splitStorageKeys: { left: "l", right: "r", bottom: "b" },
        layoutController: {
          layout: closedLeftLayout,
          defaultLayout: layout,
          isCustomized: true,
          isWindowOpen: () => false,
          findZone: () => "left" as const,
          openWindow: () => {},
          closeWindow: () => {},
          toggleWindow: () => {},
          setZoneCollapsed: () => {},
          moveWindow: () => {},
          resetLayout: () => {},
        },
      }),
    ),
  );
  assert.doesNotMatch(closedLeftHtml, /aria-label="Close Files tab"/);
  assert.doesNotMatch(closedLeftHtml, /aria-label="Left dock pane"/);
  assert.match(closedLeftHtml, /aria-label="Left dock bar"/);
  assert.match(closedLeftHtml, /aria-label="Files"/);
  assert.match(closedLeftHtml, /title="Open Files in Left pane"/);
  assert.doesNotMatch(closedLeftHtml, /wb-rail-label/);
});

test("public/ide-sw.js shares RUNTIME_CACHE_NAME, caches /runtimes/ & /monaco/, and falls back offline on /ide", async () => {
  const swSrc = readFileSync("public/ide-sw.js", "utf8");
  assert.match(swSrc, new RegExp(RUNTIME_CACHE_NAME));
  const createSwHarness = (scope?: string) => {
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
        ...(scope ? { registration: { scope } } : {}),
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

    return {
      cacheStore,
      setFetchResponder(fn: (req: { url: string }) => Promise<any>) {
        fetchResponder = fn;
      },
      dispatch(url: string, method = "GET"): Promise<any> | null {
        let respondedWith: Promise<any> | null = null;
        onFetch({
          request: { url, method },
          respondWith: (p: Promise<any>) => {
            respondedWith = p;
          },
        });
        return respondedWith;
      },
    };
  };

  const { cacheStore, setFetchResponder, dispatch } = createSwHarness();

  // /api/* and non-GET must not be intercepted, and /ide-scoped SW ignores "/"
  assert.equal(dispatch("http://127.0.0.1:4318/api/state"), null);
  assert.equal(dispatch("http://127.0.0.1:4318/"), null);
  assert.equal(dispatch("http://127.0.0.1:4318/runtimes/a.wasm", "POST"), null);

  // /runtimes/* caches ok responses and serves cache hits thereafter
  const r1 = await dispatch("http://127.0.0.1:4318/runtimes/py/mod.wasm")!;
  assert.equal(r1.body, "fresh:http://127.0.0.1:4318/runtimes/py/mod.wasm");
  assert.equal(cacheStore.has("http://127.0.0.1:4318/runtimes/py/mod.wasm"), true);
  setFetchResponder(async () => {
    throw new Error("should serve from cache");
  });
  const r1Cached = await dispatch("http://127.0.0.1:4318/runtimes/py/mod.wasm")!;
  assert.equal(r1Cached.body, "fresh:http://127.0.0.1:4318/runtimes/py/mod.wasm");

  // Non-200 /monaco/* response is not cached
  setFetchResponder(async () => ({ ok: false, status: 500, body: "err", clone() { return this; } }));
  await dispatch("http://127.0.0.1:4318/monaco/bad.js")!;
  assert.equal(cacheStore.has("http://127.0.0.1:4318/monaco/bad.js"), false);

  // /ide uses network-first with cache fallback when offline (and caches ok navigations)
  setFetchResponder(async () => ({ ok: true, status: 200, body: "cached-ide", clone() { return this; } }));
  const ideOnline = await dispatch("http://127.0.0.1:4318/ide")!;
  assert.equal(ideOnline.body, "cached-ide");
  // Flush microtasks for cache.put inside async .then
  await new Promise((r) => setTimeout(r, 0));
  setFetchResponder(async () => {
    throw new Error("offline");
  });
  const ideOffline = await dispatch("http://127.0.0.1:4318/ide")!;
  assert.equal(ideOffline.body, "cached-ide");

  // Root-scoped registration also intercepts, caches, and serves "/" offline
  const rootSw = createSwHarness("https://ide.example.com/");
  const rootOnline = await rootSw.dispatch("https://ide.example.com/")!;
  assert.equal(rootOnline.body, "fresh:https://ide.example.com/");
  await new Promise((r) => setTimeout(r, 0));
  rootSw.setFetchResponder(async () => {
    throw new Error("offline");
  });
  const rootOffline = await rootSw.dispatch("https://ide.example.com/")!;
  assert.equal(rootOffline.body, "fresh:https://ide.example.com/");
});

test("computeAdaptiveMinimapOptions auto-hides short files, scales scrollable files, and C2C_DARK_THEME uses bright cursor", () => {
  assert.deepEqual(
    computeAdaptiveMinimapOptions({
      enabled: false,
      lineCount: 100,
      maxLineLength: 80,
      viewportLines: 25,
    }),
    { enabled: false },
  );

  // Short files that fit in the viewport need no minimap
  assert.deepEqual(
    computeAdaptiveMinimapOptions({
      enabled: true,
      lineCount: 6,
      maxLineLength: 42,
      viewportLines: 25,
    }),
    { enabled: false },
  );

  const mediumFile = computeAdaptiveMinimapOptions({
    enabled: true,
    lineCount: 40,
    maxLineLength: 85,
    viewportLines: 25,
  });
  assert.equal(mediumFile.enabled, true);
  assert.equal(mediumFile.size, "proportional");
  assert.equal(mediumFile.scale, 1);
  assert.ok((mediumFile.maxColumn ?? 999) <= 60);

  const largeFile = computeAdaptiveMinimapOptions({
    enabled: true,
    lineCount: 140,
    maxLineLength: 105,
    viewportLines: 25,
  });
  assert.equal(largeFile.enabled, true);
  assert.ok((largeFile.maxColumn ?? 0) > (mediumFile.maxColumn ?? 0));
  assert.ok((largeFile.maxColumn ?? 0) >= 100);

  const narrowTallFile = computeAdaptiveMinimapOptions({
    enabled: true,
    lineCount: 200,
    maxLineLength: 35,
    viewportLines: 25,
  });
  assert.ok((narrowTallFile.maxColumn ?? 999) <= 48);

  assert.equal(C2C_DARK_THEME.colors["editorCursor.foreground"], "#ebfff5");
  assert.equal(C2C_DARK_THEME.colors["editorCursor.background"], "#131516");
});

test("detectFileLanguage and formatFileLanguageLabel cover config files, dotfiles, shebangs, and Markdown", () => {
  assert.deepEqual(detectFileLanguage(".env"), { monacoLanguage: "dotenv", label: "Dotenv" });
  assert.deepEqual(detectFileLanguage("config/.env.local"), { monacoLanguage: "dotenv", label: "Dotenv" });
  assert.deepEqual(detectFileLanguage("Cargo.toml"), { monacoLanguage: "toml", label: "TOML" });
  assert.deepEqual(detectFileLanguage("docker-compose.yml"), { monacoLanguage: "yaml", label: "YAML" });
  assert.deepEqual(detectFileLanguage("package.json"), { monacoLanguage: "json", label: "JSON" });
  assert.deepEqual(detectFileLanguage("README.md"), { monacoLanguage: "markdown", label: "Markdown" });
  assert.deepEqual(detectFileLanguage("Dockerfile"), { monacoLanguage: "dockerfile", label: "Dockerfile" });
  assert.deepEqual(detectFileLanguage("scripts/deploy.sh"), { monacoLanguage: "shell", label: "Shell" });
  assert.deepEqual(detectFileLanguage(".gitignore"), { monacoLanguage: "ini", label: "INI" });
  assert.deepEqual(detectFileLanguage("index.html"), { monacoLanguage: "html", label: "HTML" });
  assert.deepEqual(detectFileLanguage("styles.css"), { monacoLanguage: "css", label: "CSS" });
  assert.deepEqual(detectFileLanguage("schema.sql"), { monacoLanguage: "sql", label: "SQL" });
  assert.deepEqual(detectFileLanguage("script", "#!/usr/bin/env python3\nprint('hi')\n"), {
    monacoLanguage: "python",
    label: "Python",
  });
  assert.deepEqual(detectFileLanguage("notes.txt"), { monacoLanguage: "plaintext", label: "Plain text" });
  assert.equal(formatFileLanguageLabel("pgsql"), "PostgreSQL");
});

test("computeIndentRainbowDecorations handles multi-level spaces, tabs, misalignment, JSDoc, and preference defaults", () => {
  assert.equal(DEFAULT_EDITOR_PREFERENCES.bracketPairColorization, true);
  assert.equal(DEFAULT_EDITOR_PREFERENCES.indentRainbow, false);

  const lines = [
    "def nested():",
    "    a = 1",
    "        b = 2",
    "            c = 3",
    "                d = 4",
    "                    e = 5",
    "\t\tf = 6",
    "   bad = 7",
    " * JSDoc comment",
    "   ",
    "",
  ];
  const decs = computeIndentRainbowDecorations(lines, 4);

  // Line 6 has 20 spaces = 5 levels -> levels 0, 1, 2, 3, 0
  const line6 = decs.filter((d) => d.lineNumber === 6);
  assert.deepEqual(
    line6.map((d) => [d.startColumn, d.endColumn, d.level]),
    [
      [1, 5, 0],
      [5, 9, 1],
      [9, 13, 2],
      [13, 17, 3],
      [17, 21, 0],
    ],
  );

  // Line 7 has two tabs -> columns [1..2] level 0 and [2..3] level 1
  const line7 = decs.filter((d) => d.lineNumber === 7);
  assert.deepEqual(
    line7.map((d) => [d.startColumn, d.endColumn, d.level]),
    [
      [1, 2, 0],
      [2, 3, 1],
    ],
  );

  // Line 8 has misaligned 3-space indent on non-comment code -> misaligned: true
  const line8 = decs.filter((d) => d.lineNumber === 8);
  assert.deepEqual(line8, [
    { lineNumber: 8, startColumn: 1, endColumn: 4, level: 0, misaligned: true },
  ]);

  // Line 9 JSDoc (" * ...") and line 10 short whitespace-only line are ignored
  assert.equal(decs.some((d) => d.lineNumber === 9), false);
  assert.equal(decs.some((d) => d.lineNumber === 10), false);
});

test("IDE run configuration helpers and LanguageModePopover resolve targets, args, and syntax modes cleanly", () => {
  assert.deepEqual(parseRunArgs(`input.txt --flag "two words" 'a b'`), [
    "input.txt",
    "--flag",
    "two words",
    "a b",
  ]);

  const files = {
    "src/helpers.py": "def helper():\n    return 1\n",
    "main.py": "if __name__ == '__main__':\n    print(1)\n",
    "input.txt": "42\n",
    "notes.md": "# Notes\n",
    "data.csv": "a,b\n",
  };
  const entries = listIdeRunnableEntries(files, ["python", "javascript"]);
  assert.equal(entries[0]?.path, "main.py");
  assert.equal(entries[0]?.isEntryCandidate, true);

  assert.deepEqual(listWorkspaceInputFiles(files), ["data.csv", "input.txt"]);

  // Auto target follows active runnable file
  const autoHelper = resolveIdeRunTarget({
    files,
    activeFile: "src/helpers.py",
    pinnedEntryPath: null,
    fallbackLanguage: "python",
  });
  assert.equal(autoHelper.entryPath, "src/helpers.py");
  assert.equal(autoHelper.language, "python");

  // Non-runnable active file (notes.md) falls back to best runnable entry
  const autoMd = resolveIdeRunTarget({
    files,
    activeFile: "notes.md",
    pinnedEntryPath: null,
    fallbackLanguage: "python",
  });
  assert.equal(autoMd.entryPath, "main.py");

  // Pinned entry overrides non-runnable or helper active file
  const pinnedTarget = resolveIdeRunTarget({
    files,
    activeFile: "notes.md",
    pinnedEntryPath: "src/helpers.py",
    fallbackLanguage: "python",
  });
  assert.equal(pinnedTarget.entryPath, "src/helpers.py");

  assert.equal(hasCustomIdeRunConfig(DEFAULT_IDE_RUN_CONFIG), false);
  assert.equal(
    hasCustomIdeRunConfig({ ...DEFAULT_IDE_RUN_CONFIG, args: "input.txt" }),
    true,
  );
  assert.equal(
    hasCustomIdeRunConfig({ ...DEFAULT_IDE_RUN_CONFIG, optimization: "O0" }),
    true,
  );
  assert.equal(
    hasCustomIdeRunConfig({ ...DEFAULT_IDE_RUN_CONFIG, timeoutMs: 45_000 }),
    true,
  );

  // Custom execution timeout helpers clamp to 1..300s in whole seconds
  assert.equal(clampIdeTimeoutMs(200), IDE_TIMEOUT_MIN_MS);
  assert.equal(clampIdeTimeoutMs(900_000), IDE_TIMEOUT_MAX_MS);
  assert.equal(clampIdeTimeoutMs(45_400), 45_000);
  assert.equal(clampIdeTimeoutMs(Number.NaN), DEFAULT_IDE_RUN_CONFIG.timeoutMs);
  assert.equal(isPresetIdeTimeout(15_000), true);
  assert.equal(isPresetIdeTimeout(45_000), false);

  const runControlHtml = renderToStaticMarkup(
    createElement(RunConfigControl, {
      busy: false,
      entryPath: "main.py",
      autoEntryPath: "main.py",
      language: "python",
      languageLabel: "Python",
      runnableEntries: [{ path: "main.py", language: "python", isEntryCandidate: true }],
      workspaceInputFiles: [],
      config: { ...DEFAULT_IDE_RUN_CONFIG, timeoutMs: 45_000 },
      onChange: () => {},
      onRun: () => {},
      onStop: () => {},
    }),
  );
  assert.match(runControlHtml, /45s/);

  assert.ok(SUPPORTED_FILE_LANGUAGES.some((l) => l.id === "markdown"));

  const pickerHtml = renderToStaticMarkup(
    createElement(LanguageModePopover, {
      open: true,
      onClose: () => {},
      activeSyntaxLanguage: "markdown",
      hasManualOverride: true,
      autoDetectedLabel: "Plain text",
      runnableLanguages: [
        { id: "python", label: "Python", starterPath: "main.py" },
        { id: "javascript", label: "JavaScript", starterPath: "main.js" },
      ],
      activeRunnableLanguage: "python",
      onSelectRunnableLanguage: () => {},
      onSelectSyntaxLanguage: () => {},
    }),
  );
  assert.match(pickerHtml, /Runnable languages/);
  assert.match(pickerHtml, /Syntax mode \(current file\)/);
  assert.match(pickerHtml, /Auto-detect \(Plain text\)/);
  assert.match(pickerHtml, /main\.py/);
  assert.match(pickerHtml, /Markdown/);
});

test("resolveFileIconSpec and FileTypeIcon render distinct icons across Explorer and EditorSurface", () => {
  const cases: Array<[string, string]> = [
    ["main.py", "python"],
    ["app.js", "javascript"],
    ["Button.jsx", "react-js"],
    ["index.ts", "typescript"],
    ["Card.tsx", "react-ts"],
    ["Main.java", "java"],
    ["solve.cpp", "cpp"],
    ["lib.c", "c"],
    ["main.rs", "rust"],
    ["main.go", "go"],
    ["Program.cs", "csharp"],
    ["index.php", "php"],
    ["App.swift", "swift"],
    ["Main.scala", "scala"],
    ["main.dart", "dart"],
    ["README.md", "markdown"],
    ["package.json", "json"],
    ["docker-compose.yml", "yaml"],
    ["Cargo.toml", "toml"],
    [".env.local", "dotenv"],
    ["Dockerfile", "dockerfile"],
    ["index.html", "html"],
    ["styles.css", "css"],
    ["deploy.sh", "shell"],
    ["schema.sql", "sql"],
    ["notes.txt", "text"],
  ];
  for (const [filePath, expectedKind] of cases) {
    assert.equal(resolveFileIconSpec(filePath).kind, expectedKind, filePath);
    const svg = renderToStaticMarkup(createElement(FileTypeIcon, { filePath }));
    assert.match(svg, new RegExp(`data-file-icon="${expectedKind}"`));
    assert.doesNotMatch(svg, /<text\b/);
  }

  const explorerHtml = renderToStaticMarkup(
    createElement(FileExplorer, {
      files: { "main.py": "", "notes.md": "", ".env": "" },
      activeFile: "main.py",
      onSelectFile: () => {},
    }),
  );
  assert.match(explorerHtml, /data-file-icon="python"/);
  assert.match(explorerHtml, /data-file-icon="markdown"/);
  assert.match(explorerHtml, /data-file-icon="dotenv"/);

  const tabsHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(EditorSurface, {
        multiFileTabs: true,
        openTabs: ["Cargo.toml", "Main.java"],
        activeFile: "Cargo.toml",
        editor: createElement("div", null, "Editor"),
        saveStatus: "Saved",
        diagnosticErrors: 0,
        diagnosticStatus: "Ready",
        statusMeta: "Cargo.toml",
      }),
    ),
  );
  assert.match(tabsHtml, /data-file-icon="toml"/);
  assert.match(tabsHtml, /data-file-icon="java"/);
});

test("completeFunctionCalls persists per-language and renders in EditorPreferencesControls", async () => {
  const { setLanguageOverrideField, clearLanguageOverrideField } = await import(
    "../packages/code-editor/src"
  );
  const { hasCustomEditorPreferences } = await import("../lib/onboarding-ide");
  const { EditorPreferencesControls } = await import(
    "../components/editor-preferences-controls"
  );

  const storage = new MemoryStorageAdapter();
  let prefs = loadEditorPreferences(storage, "fn-calls");
  assert.equal(hasCustomEditorPreferences(prefs), false);

  prefs = { ...prefs, completeFunctionCalls: false };
  assert.equal(hasCustomEditorPreferences(prefs), true);
  assert.equal(
    resolveEditorPreferencesForLanguage(prefs, "java")
      .effectiveCompleteFunctionCalls,
    false,
  );

  prefs = setLanguageOverrideField(prefs, "python", "completeFunctionCalls", true);
  saveEditorPreferences(prefs, storage, "fn-calls");
  const reloaded = loadEditorPreferences(storage, "fn-calls");
  assert.equal(
    resolveEditorPreferencesForLanguage(reloaded, "python")
      .effectiveCompleteFunctionCalls,
    true,
  );
  assert.equal(
    resolveEditorPreferencesForLanguage(
      clearLanguageOverrideField(reloaded, "python", "completeFunctionCalls"),
      "python",
    ).effectiveCompleteFunctionCalls,
    false,
  );

  const controlsHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(EditorPreferencesControls, {
        prefs: DEFAULT_EDITOR_PREFERENCES,
        setPrefs: () => {},
        scopeLang: "java",
        onScopeLangChange: () => {},
      }),
    ),
  );
  assert.match(controlsHtml, /Auto-complete parentheses/);
  assert.match(controlsHtml, /value="Auto \(On\)"/);
});
