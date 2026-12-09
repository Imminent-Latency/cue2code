"use client";

import "@cue2code/workbench/workbench.css";
import { DefaultWorkbench } from "@cue2code/ide";
import { runInBrowser } from "@/lib/browser-runtimes/runner";
import type { LanguageId } from "@/lib/languages";

export default function StandaloneIde() {
  return (
    <div style={{ height: "100vh", width: "100vw", overflow: "hidden" }}>
      <DefaultWorkbench
        title="Cue2Code Browser IDE"
        initialLanguage="javascript"
        onRun={async (req) => {
          const started = performance.now();
          if (req.language === "rust") {
            return {
              status: "error",
              stdout: "",
              stderr:
                "Browser Rust execution requires a local rustc companion; LSP diagnostics and completions remain active.",
              runMs: 0,
            };
          }
          const result = await runInBrowser({
            language: req.language as LanguageId,
            entryPath: req.entryPath,
            code: req.files[req.entryPath] ?? "",
            files: req.files,
            stdin: req.stdin,
          });
          return {
            status: result.ok ? "ok" : "error",
            stdout: result.stdout ?? "",
            stderr: result.stderr ?? "",
            compileError: result.compileError,
            runMs: Math.round(performance.now() - started),
          };
        }}
      />
    </div>
  );
}
