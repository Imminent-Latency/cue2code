"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Code2,
  Command,
  FilePlus2,
  FolderOpen,
  FolderTree,
  Search,
  Settings,
  Terminal,
} from "lucide-react";
import { IntelliSenseRegistry } from "@cue2code/intellisense";
import {
  createAllLanguagePacks,
  type BuiltinLanguageId,
} from "@cue2code/languages";
import {
  CoreCodeEditor,
  detectFileLanguage,
  type CodeEditorHandle,
  type EditorPreferences,
} from "@cue2code/code-editor";
import { RuntimeRegistry } from "@cue2code/runtimes";
import {
  LocalDiskFileSystem,
  MemoryFileSystem,
  type FileSystemProvider,
  type StorageAdapter,
} from "@cue2code/vfs";
import { usePwaStatus } from "@cue2code/vfs/pwa";
import {
  clampIdeTimeoutMs,
  createPolicy,
  DEFAULT_IDE_RUN_CONFIG,
  EditorSurface,
  FileExplorer,
  FileTypeIcon,
  inferRunnableLanguageFromPath,
  listWorkspaceInputFiles,
  parseRunArgs,
  resolveIdeRunTarget,
  resolveWorkbenchFeatures,
  RunConfigControl,
  TerminalPane,
  useWorkbenchLayout,
  WorkbenchExtensionHost,
  WorkbenchShell,
  WorkbenchToolbar,
  type DockZone,
  type EditorEmptyShortcut,
  type ExtensionPolicy,
  type IdeRunConfig,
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
  useEditorPreferences,
} from "@cue2code/workbench/ext/settings";
import {
  createStatusBarExtension,
  formatLanguageName,
  LanguageModePopover,
  WorkbenchStatusBar,
} from "@cue2code/workbench/ext/status-bar";
import { type AgentProvider } from "@cue2code/agents";
import { createAiAssistantExtension } from "@cue2code/agents/ext/ai-assistant";
import {
  IdeOfflineSettingsSection,
  PwaStatusContext,
} from "./offline-settings-section";

const LAYOUT_STORAGE_KEY = "cue2code.default-ide.layout";
const RUN_CONFIG_STORAGE_KEY = "cue2code.default-ide.run-config";
const DEFAULT_LANGUAGE_ORDER: BuiltinLanguageId[] = [
  "python",
  "javascript",
  "typescript",
  "java",
  "cpp",
  "rust",
  "csharp",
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

const RUNNABLE_LSP_LANGUAGES = new Set([
  "python",
  "javascript",
  "typescript",
  "java",
  "cpp",
  "rust",
  "csharp",
]);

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
    code: "function greet(name: string): string {\n  return `Hello from Cue2Code IDE (${name})`;\n}\n\nfunction main(): void {\n  console.log(greet('TS'));\n}\n\nmain();\n",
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
  csharp: {
    path: "Program.cs",
    code: 'using System;\n\nConsole.WriteLine("Hello from Cue2Code IDE (C# 14)");\n',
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
  if (lower.endsWith(".cs")) return "csharp";
  if (/\.(cpp|cc|cxx|hpp|h|c)$/.test(lower)) return "cpp";
  return fallback;
}

export type DefaultWorkbenchProps = {
  title?: string;
  initialLanguage?: BuiltinLanguageId;
  initialFiles?: Record<string, string>;
  initialOpenTabs?: string[];
  languages?: BuiltinLanguageId[];
  mode?: WorkbenchMode;
  preferences?: Partial<EditorPreferences>;
  extensions?: WorkbenchExtension[];
  enabledExtensions?: EnabledBuiltinExtensions;
  agentProvider?: AgentProvider;
  pwa?: boolean;
  layoutStorage?: StorageAdapter;
  initialCollapsedZones?: Partial<Record<DockZone, boolean>>;
  showOpenFolder?: boolean;
  disableLsp?: boolean;
  syncUneditedFile?: { path: string; content: string };
  onRun?: (req: {
    language: BuiltinLanguageId;
    entryPath: string;
    files: Record<string, string>;
    stdin: string;
    args: string[];
    timeoutMs: number;
    optimization: "O2" | "O0";
    signal?: AbortSignal;
  }) => Promise<{
    status: TerminalRunRecord["status"];
    stdout: string;
    stderr: string;
    compileError?: string;
    compileMs?: number;
    runMs?: number;
    exitCode?: number | null;
  }>;
  trailingActions?: React.ReactNode;
};

export function DefaultWorkbench({
  title = "Cue2Code IDE",
  initialLanguage = "python",
  initialFiles,
  initialOpenTabs,
  languages,
  mode = "ide",
  preferences: initialPrefsOverride,
  extensions: customExtensions = [],
  enabledExtensions,
  agentProvider,
  pwa = true,
  layoutStorage,
  initialCollapsedZones,
  showOpenFolder = true,
  disableLsp = false,
  syncUneditedFile,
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
      (initialOpenTabs && initialOpenTabs[0]) ??
      Object.keys(initialFiles ?? { [starter.path]: starter.code })[0] ??
      starter.path,
  );
  const [openTabs, setOpenTabs] = useState<string[]>(() =>
    initialOpenTabs && initialOpenTabs.length > 0
      ? initialOpenTabs
      : [activeFile],
  );
  const manuallyEditedPathsRef = useRef<Set<string>>(new Set());
  const [splitFile, setSplitFile] = useState<string | null>(null);
  const [activeVirtualTabId, setActiveVirtualTabId] = useState<string>();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [langPickerOpen, setLangPickerOpen] = useState(false);
  const [languageOverrides, setLanguageOverrides] = useState<
    Record<string, string>
  >({});
  const [runConfig, setRunConfig] = useState<IdeRunConfig>(DEFAULT_IDE_RUN_CONFIG);
  const [argsValue, setArgsValue] = useState("");
  const [runs, setRuns] = useState<TerminalRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [diagErrors, setDiagErrors] = useState(0);
  const [diagStatus, setDiagStatus] = useState("Ready");
  const [prefs, setPrefs] = useEditorPreferences(initialPrefsOverride);
  const [canOpenLocalDir, setCanOpenLocalDir] = useState(false);

  useEffect(() => {
    setCanOpenLocalDir(
      typeof window !== "undefined" &&
        typeof (window as any).showDirectoryPicker === "function",
    );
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
  const langPickerOpenRef = useRef(langPickerOpen);
  langPickerOpenRef.current = langPickerOpen;
  const runAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!syncUneditedFile) return;
    if (manuallyEditedPathsRef.current.has(syncUneditedFile.path)) return;
    setFiles((prev) =>
      prev[syncUneditedFile.path] === syncUneditedFile.content
        ? prev
        : { ...prev, [syncUneditedFile.path]: syncUneditedFile.content },
    );
  }, [syncUneditedFile]);

  useEffect(() => {
    if (layoutStorage) return;
    try {
      const raw = window.localStorage.getItem(RUN_CONFIG_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<IdeRunConfig>;
      const timeoutMs =
        typeof parsed?.timeoutMs === "number" && Number.isFinite(parsed.timeoutMs)
          ? clampIdeTimeoutMs(parsed.timeoutMs)
          : DEFAULT_IDE_RUN_CONFIG.timeoutMs;
      const optimization =
        parsed?.optimization === "O0" || parsed?.optimization === "O2"
          ? parsed.optimization
          : DEFAULT_IDE_RUN_CONFIG.optimization;
      setRunConfig((prev) => ({ ...prev, timeoutMs, optimization }));
    } catch {
      /* ignore corrupted run config storage */
    }
  }, [layoutStorage]);

  const handleRunConfigChange = useCallback((next: IdeRunConfig) => {
    setRunConfig(next);
    if (layoutStorage) return;
    try {
      window.localStorage.setItem(
        RUN_CONFIG_STORAGE_KEY,
        JSON.stringify({
          timeoutMs: next.timeoutMs,
          optimization: next.optimization,
        }),
      );
    } catch {
      /* storage unavailable */
    }
  }, [layoutStorage]);

  const pwaStatus = usePwaStatus({ enabled: pwa });

  const runtime = useMemo(
    () => createDefaultWorkbenchConfig({ languages, mode, initialFiles: files }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const languageOverridesRef = useRef(languageOverrides);
  languageOverridesRef.current = languageOverrides;

  const allowedRunLanguages = useMemo(
    () => languages ?? DEFAULT_LANGUAGE_ORDER,
    [languages],
  );
  const allowedRunLanguagesRef = useRef(allowedRunLanguages);
  allowedRunLanguagesRef.current = allowedRunLanguages;
  const activeLang = inferLangFromPath(activeFile, selectedLanguage);
  const activeLangRef = useRef(activeLang);
  activeLangRef.current = activeLang;
  const activeValue = files[activeFile] ?? "";
  const autoDetectedSyntax = detectFileLanguage(activeFile, activeValue);
  const manualLangOverride = activeFile ? languageOverrides[activeFile] : undefined;
  const activeMonacoLanguage =
    manualLangOverride ?? autoDetectedSyntax.monacoLanguage;
  const activeFileSyntax = {
    monacoLanguage: activeMonacoLanguage,
    label: formatLanguageName(activeMonacoLanguage),
  };
  const activeFileIsRunnableLsp = RUNNABLE_LSP_LANGUAGES.has(
    activeMonacoLanguage,
  );
  const activeFileSyntaxRef = useRef(activeFileSyntax);
  activeFileSyntaxRef.current = activeFileSyntax;

  const autoRunTarget = useMemo(
    () =>
      resolveIdeRunTarget({
        files,
        activeFile,
        pinnedEntryPath: null,
        fallbackLanguage: selectedLanguage,
        allowedLanguages: allowedRunLanguages,
      }),
    [activeFile, allowedRunLanguages, files, selectedLanguage],
  );
  const runTarget = useMemo(
    () =>
      resolveIdeRunTarget({
        files,
        activeFile,
        pinnedEntryPath: runConfig.pinnedEntryPath,
        fallbackLanguage: selectedLanguage,
        allowedLanguages: allowedRunLanguages,
      }),
    [
      activeFile,
      allowedRunLanguages,
      files,
      runConfig.pinnedEntryPath,
      selectedLanguage,
    ],
  );
  const workspaceInputFiles = useMemo(
    () => listWorkspaceInputFiles(files),
    [files],
  );

  // Ensure the status bar language label refreshes promptly when the active file or syntax override changes.
  useEffect(() => {
    runtime.extensionHost.emitContentChange({
      value: filesRef.current[activeFile] ?? "",
      edits: [],
      origin: "language-mode",
      filePath: activeFile,
    });
  }, [activeFile, activeMonacoLanguage, langPickerOpen, runtime]);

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

  const handleNewUntitledFile = useCallback(() => {
    const starterPath = STARTER_BY_LANGUAGE[activeLang].path;
    const dot = starterPath.lastIndexOf(".");
    const ext = dot >= 0 ? starterPath.slice(dot) : ".txt";
    let idx = 1;
    let candidate = `untitled-${idx}${ext}`;
    while (candidate in filesRef.current) {
      idx++;
      candidate = `untitled-${idx}${ext}`;
    }
    setFiles((prev) => ({ ...prev, [candidate]: "" }));
    handleOpenFile(candidate);
  }, [activeLang, handleOpenFile]);

  const handlePrefsChange = useCallback(
    (next: EditorPreferences) => {
      setPrefs(next);
    },
    [setPrefs],
  );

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
        const content = filesRef.current[path] ?? "";
        const detected = detectFileLanguage(path, content);
        const monacoLanguage =
          (path ? languageOverridesRef.current[path] : undefined) ??
          detected.monacoLanguage;
        return {
          filePath: path,
          language: monacoLanguage,
          content,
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
          getActiveLanguage: () => activeFileSyntaxRef.current.monacoLanguage,
          renderExtraSection: pwa
            ? () => (
                <IdeOfflineSettingsSection
                  languages={allowedRunLanguagesRef.current}
                />
              )
            : undefined,
        }),
      );
    }
    if (opts.statusBar !== false) {
      toActivate.push(
        createStatusBarExtension({
          onSelectLanguage: () => setLangPickerOpen((o) => !o),
          isLanguagePickerOpen: () => langPickerOpenRef.current,
        }),
      );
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

  // Keyboard shortcuts: Command Palette (Mod+K / Mod+P), Search (Mod+Shift+F), Settings (Mod+,)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (!e.shiftKey && (key === "k" || key === "p")) {
        if (enabledExtensions?.commandPalette === false) return;
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if (e.shiftKey && key === "f" && enabledExtensions?.search !== false) {
        e.preventDefault();
        layoutOpenWindowRef.current("search");
        return;
      }
      if (!e.shiftKey && key === "," && enabledExtensions?.settings !== false) {
        e.preventDefault();
        layoutOpenWindowRef.current("settings");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    enabledExtensions?.commandPalette,
    enabledExtensions?.search,
    enabledExtensions?.settings,
  ]);

  const handleStopRun = useCallback(() => {
    runAbortRef.current?.abort();
    runAbortRef.current = null;
    setBusy(false);
  }, []);

  const handleRun = useCallback(async (entryPathOverride?: string) => {
    const effectiveEntryPath =
      typeof entryPathOverride === "string"
        ? entryPathOverride
        : runTarget.entryPath;
    if (!onRun || busy || !effectiveEntryPath) return;
    const effectiveLanguage = (inferRunnableLanguageFromPath(
      effectiveEntryPath,
      allowedRunLanguages,
    ) ?? inferLangFromPath(effectiveEntryPath, selectedLanguage)) as BuiltinLanguageId;
    layoutOpenWindowRef.current("terminal");
    const parsedArgs = parseRunArgs(runConfig.args);
    const firstArg = parsedArgs[0];
    const cleanFirstArg = firstArg?.replace(/^\/+/, "");
    const firstArgContent =
      firstArg && firstArg in files
        ? files[firstArg]
        : cleanFirstArg && cleanFirstArg in files
          ? files[cleanFirstArg]
          : undefined;
    const effectiveStdin =
      argsValue.trim().length > 0 ? argsValue : (firstArgContent ?? "");
    const controller = new AbortController();
    runAbortRef.current = controller;
    setBusy(true);
    try {
      const result = await onRun({
        language: effectiveLanguage,
        entryPath: effectiveEntryPath,
        files,
        stdin: effectiveStdin,
        args: parsedArgs,
        timeoutMs: runConfig.timeoutMs,
        optimization: runConfig.optimization,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const argsText = parsedArgs.length > 0 ? ` ${parsedArgs.join(" ")}` : "";
      const rec: TerminalRunRecord = {
        id: `run-${Date.now()}`,
        status: result.status,
        command: `${effectiveLanguage} ${effectiveEntryPath}${argsText}`,
        stdout: result.stdout,
        stderr: result.stderr,
        compileError: result.compileError,
        compileMs: result.compileMs,
        runMs: result.runMs,
        exitCode: result.exitCode,
      };
      setRuns((prev) => [...prev, rec]);
      setSelectedRunId(rec.id);
    } finally {
      if (runAbortRef.current === controller) {
        runAbortRef.current = null;
        setBusy(false);
      }
    }
  }, [
    allowedRunLanguages,
    argsValue,
    busy,
    files,
    onRun,
    runConfig.args,
    runConfig.optimization,
    runConfig.timeoutMs,
    runTarget.entryPath,
    selectedLanguage,
  ]);

  const virtualTabs: VirtualEditorTab[] = useMemo(() => {
    void hostTick;
    return runtime.extensionHost.getVirtualTabs();
  }, [hostTick, runtime]);

  const handleCloseTab = useCallback(
    (tab: string) => {
      const idx = openTabs.indexOf(tab);
      const remaining = openTabs.filter((t) => t !== tab);
      const nextActive =
        tab === activeFile
          ? (remaining[Math.max(0, idx - 1)] ?? remaining[0])
          : activeFile;
      setOpenTabs(remaining);
      if (tab === activeFile) {
        if (nextActive) {
          setActiveFile(nextActive);
        } else if (virtualTabs.length > 0) {
          setActiveVirtualTabId(virtualTabs[0]!.id);
        }
      }
      if (remaining.length === 0) {
        setSplitFile(null);
      } else if (splitFile === tab) {
        setSplitFile(remaining.find((t) => t !== nextActive) ?? remaining[0] ?? null);
      }
    },
    [activeFile, openTabs, splitFile, virtualTabs],
  );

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
            activeFile={openTabs.length > 0 ? activeFile : undefined}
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
              const remaining = openTabs.filter((t) => t !== p);
              setOpenTabs(remaining);
              if (p === activeFile && remaining.length > 0) {
                setActiveFile(remaining[0]!);
              }
              if (p === splitFile || remaining.length === 0) {
                setSplitFile(null);
              }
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
            onRun={() => void handleRun()}
            onStop={handleStopRun}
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
  }, [activeFile, argsValue, busy, files, handleOpenFile, handleRun, hostTick, openTabs, runs, runtime, selectedRunId, splitFile]);

  const features = useMemo(() => resolveWorkbenchFeatures("sandbox"), []);
  const layoutController = useWorkbenchLayout({
    storageKey: LAYOUT_STORAGE_KEY,
    storage: layoutStorage,
    windows,
    features,
    initialCollapsed: initialCollapsedZones,
  });
  layoutOpenWindowRef.current = layoutController.openWindow;

  // First visit on a narrow window: below ~900px the dock splits stack vertically, so the file tree
  // would push the editor down. Start with the left dock collapsed (its rail still opens it) unless
  // the user already has a saved layout.
  const setZoneCollapsedRef = useRef(layoutController.setZoneCollapsed);
  setZoneCollapsedRef.current = layoutController.setZoneCollapsed;
  useEffect(() => {
    if (initialCollapsedZones) return;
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
  }, [initialCollapsedZones]);

  const pwaContextValue = useMemo(
    () => ({ enabled: pwa, ...pwaStatus }),
    [pwa, pwaStatus],
  );

  return (
    <PwaStatusContext.Provider value={pwaContextValue}>
      <WorkbenchShell
        className="wb-standalone-ide"
        theme={prefs.theme}
        layoutController={layoutController}
        extensionHost={runtime.extensionHost}
        features={features}
        windows={windows}
        splitStorage={layoutStorage}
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
            <WorkbenchStatusBar
              items={statusItems}
              overlay={
                <LanguageModePopover
                  open={langPickerOpen}
                  onClose={() => setLangPickerOpen(false)}
                  activeSyntaxLanguage={activeMonacoLanguage}
                  hasManualOverride={Boolean(manualLangOverride)}
                  autoDetectedLabel={autoDetectedSyntax.label}
                  runnableLanguages={allowedRunLanguages.map((id) => ({
                    id,
                    label: formatLanguageName(id),
                    starterPath: STARTER_BY_LANGUAGE[id].path,
                  }))}
                  activeRunnableLanguage={activeLang}
                  onSelectRunnableLanguage={(id) => {
                    const langId = id as BuiltinLanguageId;
                    const starterPath = STARTER_BY_LANGUAGE[langId].path;
                    setLanguageOverrides((prev) => {
                      if (!(starterPath in prev)) return prev;
                      const next = { ...prev };
                      delete next[starterPath];
                      return next;
                    });
                    handleSwitchStarterLanguage(langId);
                  }}
                  onSelectSyntaxLanguage={(monacoLanguage) => {
                    if (!activeFile) return;
                    setLanguageOverrides((prev) => {
                      const next = { ...prev };
                      if (!monacoLanguage) {
                        delete next[activeFile];
                      } else {
                        next[activeFile] = monacoLanguage;
                      }
                      return next;
                    });
                  }}
                />
              }
            />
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
              onRun ? (
                <div className="wb-toolbar-group">
                  <RunConfigControl
                    busy={busy}
                    entryPath={runTarget.entryPath}
                    autoEntryPath={autoRunTarget.entryPath}
                    language={runTarget.language}
                    languageLabel={formatLanguageName(runTarget.language)}
                    runnableEntries={runTarget.runnableEntries}
                    workspaceInputFiles={workspaceInputFiles}
                    config={runConfig}
                    onChange={handleRunConfigChange}
                    onRun={() => void handleRun()}
                    onStop={handleStopRun}
                  />
                </div>
              ) : undefined
            }
            actions={
              showOpenFolder && canOpenLocalDir ? (
                <div className="wb-toolbar-group">
                  <button
                    type="button"
                    className="wb-toolbar-btn"
                    title="Open a folder from this computer"
                    onClick={() => void handleOpenLocalFolder()}
                  >
                    <FolderOpen size={14} />
                    Open folder
                  </button>
                </div>
              ) : undefined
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
            activeFile={openTabs.length > 0 ? activeFile : undefined}
            onSelectTab={handleOpenFile}
            onCloseTab={handleCloseTab}
            virtualTabs={virtualTabs}
            activeVirtualTabId={activeVirtualTabId}
            onSelectVirtualTab={setActiveVirtualTabId}
            onCloseVirtualTab={(id) => {
              const restV = virtualTabs.filter((t) => t.id !== id);
              runtime.extensionHost.closeVirtualTab(id);
              if (activeVirtualTabId === id) {
                setActiveVirtualTabId(restV[0]?.id);
              }
            }}
            renderVirtualTab={(tab) => {
              const renderer = runtime.extensionHost.tabRenderers.get(tab.type);
              return renderer ? (
                renderer.render(tab, {
                  close: () => {
                    const restV = virtualTabs.filter((t) => t.id !== tab.id);
                    runtime.extensionHost.closeVirtualTab(tab.id);
                    setActiveVirtualTabId(restV[0]?.id);
                  },
                })
              ) : (
                <div className="wb-ext-pane">No renderer for tab type {tab.type}</div>
              );
            }}
            onToggleSplit={
              openTabs.length > 0 || splitFile
                ? () => {
                    setSplitFile((prev) =>
                      prev
                        ? null
                        : openTabs.find((t) => t !== activeFile) ??
                          openTabs[0] ??
                          null,
                    );
                  }
                : undefined
            }
            splitRight={
              splitFile
                ? {
                    activeFile: splitFile,
                    openTabs,
                    onSelectTab: setSplitFile,
                    onCloseTab: (tabPath) => {
                      if (tabPath === splitFile) setSplitFile(null);
                      else handleCloseTab(tabPath);
                    },
                    onCloseSplit: () => setSplitFile(null),
                    editor: (() => {
                      const splitContent = files[splitFile] ?? "";
                      const splitMonaco =
                        languageOverrides[splitFile] ??
                        detectFileLanguage(splitFile, splitContent).monacoLanguage;
                      const splitIsLsp = RUNNABLE_LSP_LANGUAGES.has(splitMonaco);
                      return (
                        <CoreCodeEditor
                          value={splitContent}
                          language={inferLangFromPath(splitFile, selectedLanguage)}
                          monacoLanguage={splitMonaco}
                          disableLsp={disableLsp || !splitIsLsp}
                          filePath={splitFile}
                          workspaceFiles={files}
                          registry={runtime.intellisense}
                          preferences={prefs}
                          runBusy={busy}
                          onRunTarget={
                            onRun && splitIsLsp
                              ? (target) => {
                                  void handleRun(target.filePath);
                                }
                              : undefined
                          }
                          onEdit={(nextVal) => {
                            manuallyEditedPathsRef.current.add(splitFile);
                            setFiles((prev) => ({ ...prev, [splitFile]: nextVal }));
                          }}
                        />
                      );
                    })(),
                  }
                : null
            }
            emptyShortcuts={(() => {
              const items: EditorEmptyShortcut[] = [
                {
                  id: "new-file",
                  label: "New file",
                  icon: <FilePlus2 size={14} />,
                  onSelect: handleNewUntitledFile,
                },
              ];
              const existingFile =
                (activeFile && activeFile in files ? activeFile : undefined) ??
                Object.keys(files)[0];
              if (existingFile) {
                items.push({
                  id: "open-file",
                  label: `Open ${existingFile.split("/").pop() ?? existingFile}`,
                  icon: <FileTypeIcon filePath={existingFile} size={14} />,
                  onSelect: () => handleOpenFile(existingFile),
                });
              }
              if (enabledExtensions?.commandPalette !== false) {
                items.push({
                  id: "command-palette",
                  label: "Command palette",
                  icon: <Command size={14} />,
                  keybinding: "Mod+P",
                  onSelect: () => setPaletteOpen(true),
                });
              }
              if (enabledExtensions?.search !== false) {
                items.push({
                  id: "search-files",
                  label: "Find in files",
                  icon: <Search size={14} />,
                  keybinding: "Mod+Shift+F",
                  onSelect: () => layoutOpenWindowRef.current("search"),
                });
              }
              if (enabledExtensions?.settings !== false) {
                items.push({
                  id: "open-settings",
                  label: "Editor settings",
                  icon: <Settings size={14} />,
                  keybinding: "Mod+,",
                  onSelect: () => layoutOpenWindowRef.current("settings"),
                });
              }
              return items;
            })()}
            saveStatus="Saved"
            diagnosticErrors={diagErrors}
            diagnosticStatus={diagStatus}
            statusMeta={openTabs.length > 0 ? activeFile : "No open files"}
            editor={
              <CoreCodeEditor
                editorRef={editorRef}
                value={activeValue}
                language={activeLang}
                monacoLanguage={activeFileSyntax.monacoLanguage}
                disableLsp={disableLsp || !activeFileIsRunnableLsp}
                filePath={activeFile}
                workspaceFiles={files}
                registry={runtime.intellisense}
                preferences={prefs}
                runBusy={busy}
                onRunTarget={
                  onRun && activeFileIsRunnableLsp
                    ? (target) => {
                        void handleRun(target.filePath);
                      }
                    : undefined
                }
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
                  manuallyEditedPathsRef.current.add(activeFile);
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
    </PwaStatusContext.Provider>
  );
}
