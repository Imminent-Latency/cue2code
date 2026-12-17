"use client";

import "@cue2code/workbench/workbench.css";
import { useMemo } from "react";
import { DefaultWorkbench, type BuiltinLanguageId } from "@cue2code/ide";
import { MemoryStorageAdapter } from "@cue2code/vfs";
import type { DockZone } from "@cue2code/workbench";
import { runInBrowser } from "@/lib/browser-runtimes/runner";
import type { LanguageId } from "@/lib/languages";

const INITIAL_COLLAPSED_ZONES: Partial<Record<DockZone, boolean>> = {
  left: true,
  right: true,
  bottom: true,
};

const ONBOARDING_EXTENSIONS = {
  search: true,
  outline: true,
  statusBar: true,
  settings: false,
  aiAssistant: false,
  commandPalette: false,
};

const SCRATCH_NOTES =
  "# Scratch notes\n\nSketch your approach, complexity, and edge cases here.\n";

export type OnboardingIdeWorkbenchProps = {
  language: LanguageId;
  filename: string;
  code: string;
};

/** Embeds the real `DefaultWorkbench` IDE in onboarding with isolated in-memory layout state. */
export default function OnboardingIdeWorkbench({
  language,
  filename,
  code,
}: OnboardingIdeWorkbenchProps) {
  const layoutStorage = useMemo(() => new MemoryStorageAdapter(), []);
  const initialFiles = useMemo(
    () => ({
      [filename]: code,
      "notes.md": SCRATCH_NOTES,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filename],
  );
  const initialOpenTabs = useMemo(() => [filename, "notes.md"], [filename]);
  const syncUneditedFile = useMemo(
    () => ({ path: filename, content: code }),
    [filename, code],
  );

  return (
    <DefaultWorkbench
      title="Cue2Code Web IDE"
      initialLanguage={language as BuiltinLanguageId}
      initialFiles={initialFiles}
      initialOpenTabs={initialOpenTabs}
      layoutStorage={layoutStorage}
      initialCollapsedZones={INITIAL_COLLAPSED_ZONES}
      enabledExtensions={ONBOARDING_EXTENSIONS}
      showOpenFolder={false}
      pwa={false}
      disableLsp
      syncUneditedFile={syncUneditedFile}
      onRun={async (req) => {
        const started = performance.now();
        const result = await runInBrowser({
          language: req.language as LanguageId,
          entryPath: req.entryPath,
          code: req.files[req.entryPath] ?? "",
          files: req.files,
          stdin: req.stdin,
          args: req.args,
          timeoutMs: req.timeoutMs,
          optimization: req.optimization,
          signal: req.signal,
        });
        return {
          status: result.ok ? "ok" : result.status,
          stdout: result.stdout ?? "",
          stderr: result.stderr ?? "",
          compileError: result.compileError,
          compileMs: result.compileMs,
          runMs: result.runMs ?? Math.round(performance.now() - started),
          exitCode: result.exitCode,
        };
      }}
    />
  );
}
