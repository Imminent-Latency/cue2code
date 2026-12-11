"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Code2,
  Download,
  FolderOpen,
  FolderTree,
  Play,
  Terminal,
} from "lucide-react";
import { IntelliSenseRegistry } from "@cue2code/intellisense";
import {
  createAllLanguagePacks,
  type BuiltinLanguageId,
} from "@cue2code/languages";
import {
  CoreCodeEditor,
  type CodeEditorHandle,
  type EditorPreferences,
} from "@cue2code/code-editor";
import { RuntimeRegistry } from "@cue2code/runtimes";
import {
  LocalDiskFileSystem,
  MemoryFileSystem,
  type FileSystemProvider,
} from "@cue2code/vfs";
import { OfflineAssetManager, usePwaStatus } from "@cue2code/vfs/pwa";
import {
  createPolicy,
  EditorSurface,
  FileExplorer,
  resolveWorkbenchFeatures,
  TerminalPane,
  useWorkbenchLayout,
  WorkbenchExtensionHost,
  WorkbenchShell,
  WorkbenchToolbar,
  type ExtensionPolicy,
  type TerminalRunRecord,
  type VirtualEditorTab,
  type WorkbenchExtension,
  type WorkbenchMode,
  type WorkbenchWindowDef,
} from "@cue2code/workbench";
import { createSearchExtension } from "@cue2code/workbench/ext/search";
import { createOutlineExtension } from "@cue2code/workbench/ext/outline";
import {
  CommandPaletteModal,
  createCommandPaletteExtension,
} from "@cue2code/workbench/ext/command-palette";
import {
  createSettingsExtension,
  loadEditorPreferences,
  saveEditorPreferences,
} from "@cue2code/workbench/ext/settings";
import {
  createStatusBarExtension,
  formatLanguageName,
  WorkbenchStatusBar,
} from "@cue2code/workbench/ext/status-bar";
import { type AgentProvider } from "@cue2code/agents";
import { createAiAssistantExtension } from "@cue2code/agents/ext/ai-assistant";

const LAYOUT_STORAGE_KEY = "cue2code.default-ide.layout";
const DEFAULT_LANGUAGE_ORDER: BuiltinLanguageId[] = [
  "python",
  "javascript",
  "typescript",
  "java",
  "cpp",
  "rust",
];

export type EnabledBuiltinExtensions = {
  search?: boolean;
  outline?: boolean;
  commandPalette?: boolean;
  settings?: boolean;
  statusBar?: boolean;
  aiAssistant?: boolean;
};

export type DefaultWorkbenchConfigOptions = {
  languages?: BuiltinLanguageId[];
  mode?: WorkbenchMode;
  vfs?: FileSystemProvider;
  initialFiles?: Record<string, string>;
  policy?: ExtensionPolicy;
  extensionHost?: WorkbenchExtensionHost;
};

export type DefaultWorkbenchRuntime = {
  vfs: FileSystemProvider;
  intellisense: IntelliSenseRegistry;
  runtimes: RuntimeRegistry;
  policy: ExtensionPolicy;
  extensionHost: WorkbenchExtensionHost;
};

export function createDefaultWorkbenchConfig(
  options: DefaultWorkbenchConfigOptions = {},
): DefaultWorkbenchRuntime {
  const intellisense = new IntelliSenseRegistry();
  const runtimes = new RuntimeRegistry();
  const allowed = options.languages ? new Set(options.languages) : null;

  for (const pack of createAllLanguagePacks()) {
    if (allowed && !allowed.has(pack.id)) continue;
    intellisense.register(pack.intelligence);
    runtimes.register(pack.runtime);
  }

  const vfs = options.vfs ?? new MemoryFileSystem(options.initialFiles ?? {});
  const policy = options.policy ?? createPolicy(options.mode ?? "ide");
  const extensionHost =
    options.extensionHost ??
    new WorkbenchExtensionHost({
      policy,
      intellisense,
      runtimes,
    });

  return {
    vfs,
    intellisense,
    runtimes,
    policy,
    extensionHost,
  };
}

export const STARTER_BY_LANGUAGE: Record<
  BuiltinLanguageId,
  { path: string; code: string }
> = {
  python: {
    path: "main.py",
    code: "def solve() -> None:\n    print('Hello from Cue2Code IDE (Python)')\n\nif __name__ == '__main__':\n    solve()\n",
  },
  javascript: {
    path: "main.js",
    code: "function main() {\n  console.log('Hello from Cue2Code IDE (JS)');\n}\n\nmain();\n",
  },
  typescript: {
    path: "main.ts",
    code: "function greet(name: string): string {\n  return `Hello from Cue2Code IDE (${name})`;\n}\n\nconsole.log(greet('TS'));\n",
  },
  java: {
    path: "Main.java",
    code: 'public class Main {\n  public static void main(String[] args) {\n    System.out.println("Hello from Cue2Code IDE (Java)");\n  }\n}\n',
  },
  cpp: {
    path: "main.cpp",
    code: '#include <iostream>\n\nint main() {\n  std::cout << "Hello from Cue2Code IDE (C++23)\\n";\n  return 0;\n}\n',
  },
  rust: {
    path: "main.rs",
    code: 'fn main() {\n    println!("Hello from Cue2Code IDE (Rust)");\n}\n',
  },
};

export function inferLangFromPath(
  filePath: string,
  fallback: BuiltinLanguageId,
): BuiltinLanguageId {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".py")) return "python";
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs")) {
    return "javascript";
  }
  if (lower.endsWith(".java")) return "java";
  if (lower.endsWith(".rs")) return "rust";
  if (/\.(cpp|cc|cxx|hpp|h|c)$/.test(lower)) return "cpp";
  return fallback;
}

export type DefaultWorkbenchProps = {
  title?: string;
  initialLanguage?: BuiltinLanguageId;
  initialFiles?: Record<string, string>;
  languages?: BuiltinLanguageId[];
  mode?: WorkbenchMode;
  preferences?: Partial<EditorPreferences>;
  extensions?: WorkbenchExtension[];
  enabledExtensions?: EnabledBuiltinExtensions;
  agentProvider?: AgentProvider;
  pwa?: boolean;
  onRun?: (req: {
    language: BuiltinLanguageId;
    entryPath: string;
    files: Record<string, string>;
    stdin: string;
  }) => Promise<{
    status: TerminalRunRecord["status"];
    stdout: string;
    stderr: string;
    compileError?: string;
    runMs?: number;
  }>;
  trailingActions?: React.ReactNode;
};

export function DefaultWorkbench({
  title = "Cue2Code IDE",
  initialLanguage = "python",
  initialFiles,
  languages,
  mode = "ide",
  preferences: initialPrefsOverride,
  extensions: customExtensions = [],
  enabledExtensions,
  agentProvider,
  pwa = true,
  onRun,
  trailingActions,
}: DefaultWorkbenchProps) {
  const starter = STARTER_BY_LANGUAGE[initialLanguage];
  const [selectedLanguage, setSelectedLanguage] =
    useState<BuiltinLanguageId>(initialLanguage);
  const [files, setFiles] = useState<Record<string, string>>(
    () => initialFiles ?? { [starter.path]: starter.code },
  );
  const [activeFile, setActiveFile] = useState<string>(
    () =>
      Object.keys(initialFiles ?? { [starter.path]: starter.code })[0] ??
      starter.path,
  );
  const [openTabs, setOpenTabs] = useState<string[]>(() => [activeFile]);
  const [splitFile, setSplitFile] = useState<string | null>(null);
  const [activeVirtualTabId, setActiveVirtualTabId] = useState<string>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [argsValue, setArgsValue] = useState("");
  const [runs, setRuns] = useState<TerminalRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [diagErrors, setDiagErrors] = useState(0);
  const [diagStatus, setDiagStatus] = useState("Ready");
  const [offlineCaching, setOfflineCaching] = useState(false);
  const [cachedLabel, setCachedLabel] = useState<string>("");
  const [cachedLangs, setCachedLangs] = useState<BuiltinLanguageId[]>([]);
  const [prefs, setPrefs] = useState<EditorPreferences>(() => ({
    ...loadEditorPreferences(undefined),
    ...(initialPrefsOverride ?? {}),
  }));
  const [canOpenLocalDir, setCanOpenLocalDir] = useState(false);

  useEffect(() => {
    setPrefs({
      ...loadEditorPreferences(),
      ...(initialPrefsOverride ?? {}),
    });
    setCanOpenLocalDir(
      typeof window !== "undefined" &&
        typeof (window as any).showDirectoryPicker === "function",
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const activeFileRef = useRef(activeFile);
  activeFileRef.current = activeFile;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const diskFsRef = useRef<LocalDiskFileSystem | null>(null);
  const layoutOpenWindowRef = useRef<(id: string) => void>(() => {});

  const pwaStatus = usePwaStatus({ enabled: pwa });
  const assetManager = useMemo(() => new OfflineAssetManager(), []);

  const runtime = useMemo(
    () => createDefaultWorkbenchConfig({ languages, mode, initialFiles: files }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const activeLang = inferLangFromPath(activeFile, selectedLanguage);
  const activeValue = files[activeFile] ?? "";

  // Keep in-memory VFS and mounted extensions (Search/Outline) synced with React file state.
  useEffect(() => {
    if (diskFsRef.current) return;
    const vfs = runtime.vfs;
    void (async () => {
      const existing = await vfs.listFiles();
      for (const oldPath of Object.keys(existing)) {
        if (!(oldPath in files)) {
          await vfs.delete(oldPath).catch(() => {});
        }
      }
      for (const [fPath, content] of Object.entries(files)) {
        if (existing[fPath] !== content) {
          await vfs.writeFile(fPath, content);
        }
      }
      runtime.extensionHost.emitContentChange({
        value: files[activeFile] ?? "",
        edits: [],
        origin: "vfs-sync",
        filePath: activeFile,
      });
    })();
  }, [activeFile, files, runtime]);

  const handleOpenFile = useCallback((filePath: string) => {
    setActiveVirtualTabId(undefined);
    setActiveFile(filePath);
    setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
  }, []);

  const handlePrefsChange = useCallback((next: EditorPreferences) => {
    setPrefs(next);
    saveEditorPreferences(next);
  }, []);

  const handleSwitchStarterLanguage = useCallback((lang: BuiltinLanguageId) => {
    setSelectedLanguage(lang);
    const tpl = STARTER_BY_LANGUAGE[lang];
    setFiles((prev) => (tpl.path in prev ? prev : { ...prev, [tpl.path]: tpl.code }));
    setActiveVirtualTabId(undefined);
    setActiveFile(tpl.path);
    setOpenTabs((prev) => (prev.includes(tpl.path) ? prev : [...prev, tpl.path]));
  }, []);

  const handleOpenLocalFolder = useCallback(async () => {
    const picker = (window as any)?.showDirectoryPicker;
    if (typeof picker !== "function") return;
    try {
      const dirHandle = await picker();
      const disk = new LocalDiskFileSystem(dirHandle);
      diskFsRef.current = disk;
      const diskFiles = await disk.listFiles();
      const entries = Object.keys(diskFiles);
      if (entries.length > 0) {
        setFiles(diskFiles);
        setActiveFile(entries[0]!);
        setOpenTabs(entries.slice(0, 6));
      }
    } catch {
      /* user cancelled directory picker */
    }
  }, []);

  // Wire host bindings & register built-in + custom extensions once
  const [hostTick, setHostTick] = useState(0);
  useEffect(() => {
    const host = runtime.extensionHost;
    host.bindHost({
      getEditorHandle: () => editorRef.current,
      getActiveDocument: () => {
        const path = activeFileRef.current;
        const lang = inferLangFromPath(path, selectedLanguage);
        return {
          filePath: path,
          language: lang,
          content: filesRef.current[path] ?? "",
        };
      },
      getFileSystem: () => diskFsRef.current ?? runtime.vfs,
      onOpenFile: handleOpenFile,
      onOpenPane: (id) => layoutOpenWindowRef.current(id),
    });

    const opts = enabledExtensions ?? {};
    const toActivate: WorkbenchExtension[] = [];
    if (opts.search !== false) toActivate.push(createSearchExtension());
    if (opts.outline !== false) toActivate.push(createOutlineExtension());
    if (opts.commandPalette !== false) {
      toActivate.push(
        createCommandPaletteExtension({ onOpenPalette: () => setPaletteOpen(true) }),
      );
    }
    if (opts.settings !== false) {
      toActivate.push(
        createSettingsExtension({
          getPreferences: () => prefsRef.current,
          onChangePreferences: handlePrefsChange,
        }),
      );
    }
    if (opts.statusBar !== false) {
      toActivate.push(createStatusBarExtension());
    }
    if (opts.aiAssistant !== false && runtime.policy.can("aiAssist")) {
      toActivate.push(createAiAssistantExtension({ provider: agentProvider }));
    }
    for (const ext of customExtensions) toActivate.push(ext);

    for (const ext of toActivate) {
      host.activate(ext);
    }

    let prevVTabCount = host.getVirtualTabs().length;
    const unsub = host.subscribe(() => {
      setHostTick((n) => n + 1);
      const vtabs = host.getVirtualTabs();
      if (vtabs.length > prevVTabCount) {
        setActiveVirtualTabId(vtabs[vtabs.length - 1]!.id);
      }
      prevVTabCount = vtabs.length;
    });
    setHostTick((n) => n + 1);

    return () => {
      unsub();
      host.disposeAll();
      for (const engine of runtime.intellisense.allEngines()) {
        engine.stop?.();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runtime]);

  // Command palette shortcut (Cmd+K / Ctrl+K / Cmd+P / Ctrl+P)
  useEffect(() => {
    if (enabledExtensions?.commandPalette === false) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "k" || e.key.toLowerCase() === "p")) {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabledExtensions?.commandPalette]);

  const handleRun = useCallback(async () => {
    if (!onRun || busy) return;
    setBusy(true);
    try {
      const result = await onRun({
        language: activeLang,
        entryPath: activeFile,
        files,
        stdin: argsValue,
      });
      const rec: TerminalRunRecord = {
        id: `run-${Date.now()}`,
        status: result.status,
        command: `${activeLang} ${activeFile}`,
        stdout: result.stdout,
        stderr: result.stderr,
        compileError: result.compileError,
        runMs: result.runMs,
      };
      setRuns((prev) => [...prev, rec]);
      setSelectedRunId(rec.id);
    } finally {
      setBusy(false);
    }
  }, [activeFile, activeLang, argsValue, busy, files, onRun]);

  const virtualTabs: VirtualEditorTab[] = useMemo(() => {
    void hostTick;
    return runtime.extensionHost.getVirtualTabs();
  }, [hostTick, runtime]);

  const statusItems = useMemo(() => {
    void hostTick;
    const items = runtime.extensionHost.getStatusBarItems();
    return [
      ...items,
      // Only worth a status item when it changes what works: offline, only cached runtimes run.
      ...(pwa && !pwaStatus.online
        ? [
            {
              id: "pwa-offline",
              alignment: "left" as const,
              priority: 50,
              text: "Offline",
              tooltip: "No network: only runtimes saved for offline can run",
              tone: "warning" as const,
            },
          ]
        : []),
    ];
  }, [hostTick, pwa, pwaStatus.online, runtime]);

  const windows: WorkbenchWindowDef[] = useMemo(() => {
    const base: WorkbenchWindowDef[] = [
      {
        id: "files",
        title: "Files",
        icon: <FolderTree size={14} />,
        defaultZone: "left",
        render: () => (
          <FileExplorer
            files={files}
            folders={[]}
            activeFile={activeFile}
            onSelectFile={handleOpenFile}
            onCreateFile={async (p: string) => {
              setFiles((prev) => (p in prev ? prev : { ...prev, [p]: "" }));
              handleOpenFile(p);
              return true;
            }}
            onCreateFolder={async () => true}
            onDeletePath={async (p: string) => {
              setFiles((prev) => {
                const next = { ...prev };
                delete next[p];
                return next;
              });
              setOpenTabs((prev) => prev.filter((t) => t !== p));
              return true;
            }}
          />
        ),
      },
      {
        id: "terminal",
        title: "Terminal",
        icon: <Terminal size={14} />,
        defaultZone: "bottom",
        render: () => (
          <TerminalPane
            busy={busy}
            runs={runs}
            selectedRunId={selectedRunId}
            argsValue={argsValue}
            argsPlaceholder="Input (stdin)"
            argsLabel="Program input (stdin)"
            // Run lives once, in the toolbar; the terminal keeps Stop and Clear.
            showRun={false}
            readyHint="Press Run in the toolbar, or Enter in the input field."
            onArgsChange={setArgsValue}
            onRun={handleRun}
            onStop={() => setBusy(false)}
            onClear={() => {
              setRuns([]);
              setSelectedRunId(undefined);
            }}
            onSelectRun={setSelectedRunId}
          />
        ),
      },
    ];
    void hostTick;
    const seen = new Set(base.map((w) => w.id));
    for (const pane of runtime.extensionHost.getDockPanes()) {
      if (seen.has(pane.id)) continue;
      seen.add(pane.id);
      base.push({
        id: pane.id,
        title: pane.title,
        icon: pane.icon,
        defaultZone: pane.defaultZone,
        allowedZones: pane.allowedZones,
        defaultCollapsed: pane.defaultCollapsed,
        badge: pane.badge,
        headerActions: pane.headerActions,
        render: pane.render,
      });
    }
    return base;
  }, [activeFile, argsValue, busy, files, handleOpenFile, handleRun, hostTick, runs, runtime, selectedRunId]);

  const features = useMemo(() => resolveWorkbenchFeatures("sandbox"), []);
  const layoutController = useWorkbenchLayout({
    storageKey: LAYOUT_STORAGE_KEY,
    windows,
    features,
  });
  layoutOpenWindowRef.current = layoutController.openWindow;

  // First visit on a narrow window: below ~900px the dock splits stack vertically, so the file tree
  // would push the editor down. Start with the left dock collapsed (its rail still opens it) unless
  // the user already has a saved layout.
  const setZoneCollapsedRef = useRef(layoutController.setZoneCollapsed);
  setZoneCollapsedRef.current = layoutController.setZoneCollapsed;
  useEffect(() => {
    try {
      if (
        window.innerWidth < 900 &&
        window.localStorage.getItem(LAYOUT_STORAGE_KEY) === null
      ) {
        setZoneCollapsedRef.current("left", true);
      }
    } catch {
      /* storage unavailable: keep the default layout */
    }
  }, []);

  return (
    <>
      <WorkbenchShell
        className="wb-standalone-ide"
        layoutController={layoutController}
        extensionHost={runtime.extensionHost}
        features={features}
        windows={windows}
        splitStorageKeys={{
          left: "cue2code.default-ide.split.left",
          right: "cue2code.default-ide.split.right",
          bottom: "cue2code.default-ide.split.bottom",
        }}
        // A narrow file tree, and a right dock that leaves the editor column wide enough (>= 720px
        // at 1024) to stay side by side with the left dock when Settings or the assistant opens.
        splitInitials={{ left: 24, right: 78 }}
        statusBar={
          enabledExtensions?.statusBar !== false ? (
            <WorkbenchStatusBar items={statusItems} />
          ) : undefined
        }
        toolbar={
          <WorkbenchToolbar
            leading={
              <span className="wb-toolbar-brand-icon" aria-hidden="true">
                <Code2 size={16} />
              </span>
            }
            title={title}
            center={
              <div className="wb-toolbar-group">
                <select
                  aria-label="Language starter"
                  className="wb-toolbar-select"
                  value={activeLang}
                  onChange={(e) =>
                    handleSwitchStarterLanguage(e.target.value as BuiltinLanguageId)
                  }
                >
                  {(languages ?? DEFAULT_LANGUAGE_ORDER).map((id) => (
                    <option key={id} value={id}>
                      {formatLanguageName(id)}
                    </option>
                  ))}
                </select>
                {onRun && (
                  <button
                    type="button"
                    className="wb-toolbar-btn primary"
                    disabled={busy}
                    title={`Run ${activeFile}`}
                    onClick={handleRun}
                  >
                    <Play size={14} />
                    {busy ? "Running…" : "Run"}
                  </button>
                )}
              </div>
            }
            actions={
              <div className="wb-toolbar-group">
                {canOpenLocalDir && (
                  <button
                    type="button"
                    className="wb-toolbar-btn"
                    title="Open a folder from this computer"
                    onClick={() => void handleOpenLocalFolder()}
                  >
                    <FolderOpen size={14} />
                    Open folder
                  </button>
                )}
                {pwa && (
                  <button
                    type="button"
                    className="wb-toolbar-btn"
                    disabled={offlineCaching}
                    title={
                      cachedLabel ||
                      `Download the ${formatLanguageName(activeLang)} runtime so it runs without a network`
                    }
                    onClick={async () => {
                      setOfflineCaching(true);
                      try {
                        const res = await assetManager.cacheLanguageAssets(activeLang);
                        setCachedLabel(
                          `${formatLanguageName(activeLang)}: ${res.cached} files saved for offline`,
                        );
                        setCachedLangs((prev) =>
                          prev.includes(activeLang) ? prev : [...prev, activeLang],
                        );
                      } finally {
                        setOfflineCaching(false);
                      }
                    }}
                  >
                    <Download size={14} />
                    {offlineCaching
                      ? "Saving…"
                      : cachedLangs.includes(activeLang)
                        ? "Saved offline"
                        : "Save offline"}
                  </button>
                )}
                {pwa && pwaStatus.installable && !pwaStatus.installed && (
                  <button
                    type="button"
                    className="wb-toolbar-btn"
                    onClick={() => void pwaStatus.promptInstall()}
                  >
                    Install IDE
                  </button>
                )}
              </div>
            }
            trailingActions={trailingActions}
          />
        }
        center={
          <EditorSurface
            multiFileTabs
            // The global status bar carries diagnostics, cursor and language.
            showStatus={false}
            openTabs={openTabs}
            activeFile={activeFile}
            onSelectTab={handleOpenFile}
            onCloseTab={(tab) => {
              setOpenTabs((prev) => {
                const remaining = prev.filter((t) => t !== tab);
                if (tab === activeFile && remaining.length > 0) {
                  setActiveFile(remaining[0]!);
                }
                return remaining;
              });
            }}
            virtualTabs={virtualTabs}
            activeVirtualTabId={activeVirtualTabId}
            onSelectVirtualTab={setActiveVirtualTabId}
            onCloseVirtualTab={(id) => {
              runtime.extensionHost.closeVirtualTab(id);
              if (activeVirtualTabId === id) setActiveVirtualTabId(undefined);
            }}
            renderVirtualTab={(tab) => {
              const renderer = runtime.extensionHost.tabRenderers.get(tab.type);
              return renderer ? (
                renderer.render(tab, {
                  close: () => {
                    runtime.extensionHost.closeVirtualTab(tab.id);
                    setActiveVirtualTabId(undefined);
                  },
                })
              ) : (
                <div className="wb-ext-pane">No renderer for tab type {tab.type}</div>
              );
            }}
            onToggleSplit={() => {
              setSplitFile((prev) =>
                prev ? null : openTabs.find((t) => t !== activeFile) ?? activeFile,
              );
            }}
            splitRight={
              splitFile
                ? {
                    activeFile: splitFile,
                    openTabs,
                    onSelectTab: setSplitFile,
                    onCloseSplit: () => setSplitFile(null),
                    editor: (
                      <CoreCodeEditor
                        value={files[splitFile] ?? ""}
                        language={inferLangFromPath(splitFile, selectedLanguage)}
                        filePath={splitFile}
                        workspaceFiles={files}
                        registry={runtime.intellisense}
                        preferences={prefs}
                        onEdit={(nextVal) => {
                          setFiles((prev) => ({ ...prev, [splitFile]: nextVal }));
                        }}
                      />
                    ),
                  }
                : null
            }
            saveStatus="Saved"
            diagnosticErrors={diagErrors}
            diagnosticStatus={diagStatus}
            statusMeta={activeFile}
            editor={
              <CoreCodeEditor
                editorRef={editorRef}
                value={activeValue}
                language={activeLang}
                filePath={activeFile}
                workspaceFiles={files}
                registry={runtime.intellisense}
                preferences={prefs}
                onDiagnostics={(count, status, detail) => {
                  setDiagErrors(count);
                  setDiagStatus(status);
                  // Feed the status bar too; it is the visible diagnostics line on /ide.
                  runtime.extensionHost.emitDiagnosticsChange({
                    count,
                    status,
                    detail,
                    filePath: activeFile,
                  });
                }}
                onEdit={(nextValue) => {
                  setFiles((prev) => ({ ...prev, [activeFile]: nextValue }));
                  runtime.extensionHost.emitContentChange({
                    value: nextValue,
                    edits: [],
                    origin: "editor",
                    filePath: activeFile,
                  });
                }}
                onSelectionContext={(selCtx) => {
                  runtime.extensionHost.emitSelectionChange(selCtx);
                }}
              />
            }
          />
        }
      />
      <CommandPaletteModal
        open={paletteOpen}
        commands={runtime.extensionHost.getCommands()}
        files={Object.keys(files)}
        onSelectFile={handleOpenFile}
        onClose={() => setPaletteOpen(false)}
      />
    </>
  );
}
