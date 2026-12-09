"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { MemoryFileSystem, type FileSystemProvider } from "@cue2code/vfs";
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
  type WorkbenchExtension,
  type WorkbenchMode,
  type WorkbenchWindowDef,
} from "@cue2code/workbench";

export type DefaultWorkbenchConfigOptions = {
  languages?: BuiltinLanguageId[];
  mode?: WorkbenchMode;
  vfs?: FileSystemProvider;
  initialFiles?: Record<string, string>;
  policy?: ExtensionPolicy;
  extensionHost?: WorkbenchExtensionHost;
};

export type DefaultWorkbenchRuntime = {
  vfs: MemoryFileSystem;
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

  const vfs =
    options.vfs instanceof MemoryFileSystem
      ? options.vfs
      : new MemoryFileSystem(options.initialFiles ?? {});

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

export type DefaultWorkbenchProps = {
  title?: string;
  initialLanguage?: BuiltinLanguageId;
  initialFiles?: Record<string, string>;
  languages?: BuiltinLanguageId[];
  mode?: WorkbenchMode;
  preferences?: Partial<EditorPreferences>;
  extensions?: WorkbenchExtension[];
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

const STARTER_BY_LANGUAGE: Record<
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

function inferLangFromPath(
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

export function DefaultWorkbench({
  title = "Cue2Code IDE",
  initialLanguage = "python",
  initialFiles,
  languages,
  mode = "ide",
  preferences,
  onRun,
  trailingActions,
}: DefaultWorkbenchProps) {
  const starter = STARTER_BY_LANGUAGE[initialLanguage];
  const [files, setFiles] = useState<Record<string, string>>(
    () => initialFiles ?? { [starter.path]: starter.code },
  );
  const [activeFile, setActiveFile] = useState<string>(
    () =>
      Object.keys(initialFiles ?? { [starter.path]: starter.code })[0] ??
      starter.path,
  );
  const [openTabs, setOpenTabs] = useState<string[]>(() => [activeFile]);
  const [argsValue, setArgsValue] = useState("");
  const [runs, setRuns] = useState<TerminalRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [diagErrors, setDiagErrors] = useState(0);
  const [diagStatus, setDiagStatus] = useState("Ready");
  const editorRef = useRef<CodeEditorHandle | null>(null);

  const runtime = useMemo(
    () => createDefaultWorkbenchConfig({ languages, mode, initialFiles: files }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    return () => {
      for (const engine of runtime.intellisense.allEngines()) {
        engine.stop?.();
      }
    };
  }, [runtime]);

  const activeLang = inferLangFromPath(activeFile, initialLanguage);
  const activeValue = files[activeFile] ?? "";

  const handleOpenFile = useCallback((filePath: string) => {
    setActiveFile(filePath);
    setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
  }, []);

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

  const windows: WorkbenchWindowDef[] = useMemo(
    () => [
      {
        id: "files",
        title: "Files",
        icon: <span>F</span>,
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
        icon: <span>T</span>,
        defaultZone: "bottom",
        render: () => (
          <TerminalPane
            busy={busy}
            runs={runs}
            selectedRunId={selectedRunId}
            argsValue={argsValue}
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
    ],
    [activeFile, argsValue, busy, files, handleOpenFile, handleRun, runs, selectedRunId],
  );

  const features = useMemo(() => resolveWorkbenchFeatures("sandbox"), []);
  const layoutController = useWorkbenchLayout({
    storageKey: "cue2code.default-ide.layout",
    windows,
    features,
  });

  return (
    <WorkbenchShell
      className="wb-workbench"
      layoutController={layoutController}
      features={features}
      windows={windows}
      splitStorageKeys={{
        left: "cue2code.default-ide.split.left",
        right: "cue2code.default-ide.split.right",
        bottom: "cue2code.default-ide.split.bottom",
      }}
      toolbar={
        <WorkbenchToolbar
          title={title}
          actions={
            onRun ? (
              <button
                type="button"
                className="button primary compact"
                disabled={busy}
                onClick={handleRun}
              >
                {busy ? "Running…" : "Run"}
              </button>
            ) : null
          }
          trailingActions={trailingActions}
        />
      }
      center={
        <EditorSurface
          multiFileTabs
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
              preferences={preferences}
              onDiagnostics={(count, status) => {
                setDiagErrors(count);
                setDiagStatus(status);
              }}
              onEdit={(nextValue) => {
                setFiles((prev) => ({ ...prev, [activeFile]: nextValue }));
              }}
            />
          }
        />
      }
    />
  );
}
