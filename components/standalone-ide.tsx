"use client";

import "@cue2code/workbench/workbench.css";
import type { ReactNode } from "react";
import { DefaultWorkbench } from "@cue2code/ide";
import {
  runInBrowser,
  shouldFallbackToLocalRust,
} from "@/lib/browser-runtimes/runner";
import type { LanguageId } from "@/lib/languages";

async function tryLocalRustFallback(req: {
  entryPath: string;
  files: Record<string, string>;
  stdin: string;
  args: string[];
  timeoutMs: number;
  signal?: AbortSignal;
}) {
  try {
    const res = await fetch("/api/rust/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: req.signal,
      body: JSON.stringify({
        code: req.files[req.entryPath] ?? "",
        entryPath: req.entryPath,
        files: req.files,
        stdin: req.stdin,
        args: req.args,
        timeoutMs: req.timeoutMs,
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data?.engine === "local rustc (unavailable)") return null;
    return data;
  } catch {
    return null;
  }
}

export default function StandaloneIde({ trailingActions }: { trailingActions?: ReactNode } = {}) {
  return (
    <div
      className="assessment-shell ide-standalone-shell"
      style={{
        height: "100dvh",
        width: "100vw",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <DefaultWorkbench
        title="Cue2Code Web IDE"
        trailingActions={trailingActions}
        initialLanguage="javascript"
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

          if (
            req.language === "rust" &&
            !result.ok &&
            !req.signal?.aborted &&
            shouldFallbackToLocalRust(result.compileError)
          ) {
            const localRes = await tryLocalRustFallback(req);
            if (localRes) {
              return {
                status: localRes.ok ? "ok" : "runtime-error",
                stdout: String(localRes.stdout ?? ""),
                stderr: String(localRes.stderr ?? ""),
                compileError: localRes.compileError
                  ? String(localRes.compileError)
                  : undefined,
                compileMs: typeof localRes.compileMs === "number" ? localRes.compileMs : undefined,
                runMs: typeof localRes.runMs === "number" ? localRes.runMs : Math.round(performance.now() - started),
                exitCode: typeof localRes.exitCode === "number" ? localRes.exitCode : null,
              };
            }
          }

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
    </div>
  );
}
