"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Play, SlidersHorizontal, Square } from "lucide-react";

export type IdeRunConfig = {
  pinnedEntryPath: string | null;
  args: string;
  timeoutMs: number;
  optimization: "O2" | "O0";
};

export const DEFAULT_IDE_RUN_CONFIG: IdeRunConfig = {
  pinnedEntryPath: null,
  args: "",
  timeoutMs: 15_000,
  optimization: "O2",
};

export const IDE_TIMEOUT_OPTIONS = [5_000, 15_000, 30_000, 60_000] as const;

export const IDE_TIMEOUT_MIN_MS = 1_000;
export const IDE_TIMEOUT_MAX_MS = 300_000;

export function clampIdeTimeoutMs(ms: number): number {
  if (!Number.isFinite(ms)) return DEFAULT_IDE_RUN_CONFIG.timeoutMs;
  const roundedSeconds = Math.round(ms / 1000);
  const clampedSeconds = Math.min(
    IDE_TIMEOUT_MAX_MS / 1000,
    Math.max(IDE_TIMEOUT_MIN_MS / 1000, roundedSeconds),
  );
  return clampedSeconds * 1000;
}

export function isPresetIdeTimeout(ms: number): boolean {
  return (IDE_TIMEOUT_OPTIONS as readonly number[]).includes(ms);
}

export type IdeRunnableEntry = {
  path: string;
  language: string;
  isEntryCandidate: boolean;
};

const EXT_TO_RUNNABLE_LANGUAGE: ReadonlyArray<{
  re: RegExp;
  language: string;
}> = [
  { re: /\.py$/i, language: "python" },
  { re: /\.(?:js|mjs|cjs)$/i, language: "javascript" },
  { re: /\.(?:ts|mts|cts)$/i, language: "typescript" },
  { re: /\.java$/i, language: "java" },
  { re: /\.(?:cpp|cc|cxx)$/i, language: "cpp" },
  { re: /\.rs$/i, language: "rust" },
  { re: /\.cs$/i, language: "csharp" },
];

const INPUT_FILE_RE = /\.(?:txt|in|csv|json|dat)$/i;

export function inferRunnableLanguageFromPath(
  filePath: string,
  allowedLanguages?: readonly string[],
): string | null {
  const allowedSet = allowedLanguages ? new Set(allowedLanguages) : null;
  for (const { re, language } of EXT_TO_RUNNABLE_LANGUAGE) {
    if (re.test(filePath)) {
      if (allowedSet && !allowedSet.has(language)) return null;
      return language;
    }
  }
  return null;
}

function isPrimaryEntryCandidate(
  filePath: string,
  language: string,
  content: string,
): boolean {
  const base = (filePath.split("/").pop() ?? "").toLowerCase();
  if (/^(?:main|program)\.[a-z0-9]+$/i.test(base)) return true;
  switch (language) {
    case "java":
      return /\bpublic\s+static\s+void\s+main\s*\(/.test(content);
    case "cpp":
      return /\b(?:int|auto)\s+main\s*\(/.test(content);
    case "python":
      return /\bif\s+__name__\s*==/.test(content);
    case "rust":
      return /\bfn\s+main\s*\(/.test(content);
    case "csharp":
      return /\bstatic\b[\s\S]*\bMain\s*\(/.test(content) || /\bConsole\.(?:Write|Read)/.test(content);
    case "javascript":
    case "typescript":
      return true;
    default:
      return false;
  }
}

export function listIdeRunnableEntries(
  files: Record<string, string>,
  allowedLanguages?: readonly string[],
): IdeRunnableEntry[] {
  const entries: IdeRunnableEntry[] = [];
  for (const [filePath, content] of Object.entries(files)) {
    const language = inferRunnableLanguageFromPath(filePath, allowedLanguages);
    if (!language) continue;
    entries.push({
      path: filePath,
      language,
      isEntryCandidate: isPrimaryEntryCandidate(filePath, language, content),
    });
  }
  return entries.sort((a, b) => {
    if (a.isEntryCandidate !== b.isEntryCandidate) {
      return a.isEntryCandidate ? -1 : 1;
    }
    const aBase = (a.path.split("/").pop() ?? "").toLowerCase();
    const bBase = (b.path.split("/").pop() ?? "").toLowerCase();
    const aMain =
      aBase.startsWith("main.") || aBase === "program.cs" ? 0 : 1;
    const bMain =
      bBase.startsWith("main.") || bBase === "program.cs" ? 0 : 1;
    if (aMain !== bMain) return aMain - bMain;
    return a.path.localeCompare(b.path);
  });
}

export function resolveIdeRunTarget({
  files,
  activeFile,
  pinnedEntryPath,
  fallbackLanguage,
  allowedLanguages,
}: {
  files: Record<string, string>;
  activeFile?: string;
  pinnedEntryPath: string | null;
  fallbackLanguage: string;
  allowedLanguages?: readonly string[];
}): {
  entryPath: string;
  language: string;
  runnableEntries: IdeRunnableEntry[];
} {
  const runnableEntries = listIdeRunnableEntries(files, allowedLanguages);

  if (pinnedEntryPath && pinnedEntryPath in files) {
    const pinnedLang = inferRunnableLanguageFromPath(
      pinnedEntryPath,
      allowedLanguages,
    );
    if (pinnedLang) {
      return {
        entryPath: pinnedEntryPath,
        language: pinnedLang,
        runnableEntries,
      };
    }
  }

  if (activeFile && activeFile in files) {
    const activeLang = inferRunnableLanguageFromPath(activeFile, allowedLanguages);
    if (activeLang) {
      return {
        entryPath: activeFile,
        language: activeLang,
        runnableEntries,
      };
    }
  }

  if (runnableEntries.length > 0) {
    const first = runnableEntries[0]!;
    return {
      entryPath: first.path,
      language: first.language,
      runnableEntries,
    };
  }

  return {
    entryPath: activeFile ?? "",
    language: fallbackLanguage,
    runnableEntries,
  };
}

export function listWorkspaceInputFiles(files: Record<string, string>): string[] {
  return Object.keys(files)
    .filter((filePath) => INPUT_FILE_RE.test(filePath))
    .sort((a, b) => a.localeCompare(b));
}

export function parseRunArgs(raw: string): string[] {
  const args: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let hasToken = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        cur += ch;
      }
      hasToken = true;
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === "\\" && i + 1 < raw.length) {
        i += 1;
        cur += raw[i]!;
      } else {
        cur += ch;
      }
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(cur);
        cur = "";
        hasToken = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }
    if (ch === "\\" && i + 1 < raw.length) {
      i += 1;
      cur += raw[i]!;
      hasToken = true;
      continue;
    }
    cur += ch;
    hasToken = true;
  }
  if (hasToken) args.push(cur);
  return args;
}

export function hasCustomIdeRunConfig(config: IdeRunConfig): boolean {
  return (
    config.pinnedEntryPath !== null ||
    config.args.trim().length > 0 ||
    config.timeoutMs !== DEFAULT_IDE_RUN_CONFIG.timeoutMs ||
    config.optimization !== DEFAULT_IDE_RUN_CONFIG.optimization
  );
}

export function RunConfigControl({
  busy,
  entryPath,
  autoEntryPath,
  language,
  languageLabel,
  runnableEntries,
  workspaceInputFiles,
  config,
  onChange,
  onRun,
  onStop,
}: {
  busy: boolean;
  entryPath: string;
  autoEntryPath: string;
  language: string;
  languageLabel: string;
  runnableEntries: IdeRunnableEntry[];
  workspaceInputFiles: string[];
  config: IdeRunConfig;
  onChange: (next: IdeRunConfig) => void;
  onRun: () => void;
  onStop: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [customTimeoutOpen, setCustomTimeoutOpen] = useState(
    () => !isPresetIdeTimeout(config.timeoutMs),
  );
  const [timeoutDraft, setTimeoutDraft] = useState(() =>
    String(Math.round(config.timeoutMs / 1000)),
  );
  const wrapRef = useRef<HTMLDivElement>(null);
  const customTimeoutInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeoutDraft(String(Math.round(config.timeoutMs / 1000)));
    if (!isPresetIdeTimeout(config.timeoutMs)) {
      setCustomTimeoutOpen(true);
    }
  }, [config.timeoutMs]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const isCustomTimeout =
    customTimeoutOpen || !isPresetIdeTimeout(config.timeoutMs);
  const commitCustomTimeoutDraft = (): number => {
    const trimmed = timeoutDraft.trim();
    const parsed = Number(trimmed);
    if (!trimmed || !Number.isFinite(parsed)) {
      setTimeoutDraft(String(Math.round(config.timeoutMs / 1000)));
      return config.timeoutMs;
    }
    const nextMs = clampIdeTimeoutMs(parsed * 1000);
    setTimeoutDraft(String(Math.round(nextMs / 1000)));
    if (nextMs !== config.timeoutMs) {
      onChange({ ...config, timeoutMs: nextMs });
    }
    return nextMs;
  };
  const customized = hasCustomIdeRunConfig(config);
  const shortEntryName =
    (entryPath ? entryPath.split("/").pop() : undefined) ??
    entryPath ??
    "No runnable file";
  const autoShortName =
    (autoEntryPath ? autoEntryPath.split("/").pop() : undefined) ??
    autoEntryPath ??
    "active file";
  const summary = `${entryPath || "no file"} · ${languageLabel} · ${Math.round(config.timeoutMs / 1000)}s`;

  return (
    <div ref={wrapRef} className="wb-run-wrap">
      <div className="wb-run-group">
        {busy ? (
          <button
            type="button"
            className="wb-toolbar-btn wb-run-main-btn is-stop"
            onClick={onStop}
          >
            <Square size={14} fill="currentColor" />
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="wb-toolbar-btn primary wb-run-main-btn"
            disabled={!entryPath}
            title={entryPath ? `Run ${entryPath}` : "Open a runnable file"}
            onClick={onRun}
          >
            <Play size={14} />
            Run
          </button>
        )}
        <button
          type="button"
          className={
            "wb-run-config-btn" + (customized ? " is-customized" : "")
          }
          aria-label="Run configuration"
          aria-expanded={open}
          aria-haspopup="dialog"
          title={`Run configuration: ${summary}`}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className="wb-run-config-name">{shortEntryName}</span>
          {customized && (
            <span className="wb-run-config-dot" aria-hidden="true" />
          )}
          <ChevronDown size={14} className="wb-run-config-caret" />
        </button>
      </div>

      {open && (
        <div
          className="wb-run-config-popover"
          role="dialog"
          aria-label="Run configuration"
        >
          <div className="wb-run-config-head">
            <strong>
              <SlidersHorizontal size={14} /> Run configuration
            </strong>
            <span className="wb-run-config-badge">WASM · {languageLabel}</span>
          </div>

          <div className="wb-run-config-field">
            <label htmlFor="wb-run-config-entry">Entry file</label>
            <select
              id="wb-run-config-entry"
              aria-label="Run entry file"
              className="wb-toolbar-select wb-run-config-select"
              value={config.pinnedEntryPath ?? "__auto__"}
              onChange={(e) => {
                const v = e.target.value;
                onChange({
                  ...config,
                  pinnedEntryPath: v === "__auto__" ? null : v,
                });
              }}
            >
              <option value="__auto__">
                {autoEntryPath ? `Auto (${autoShortName})` : "Auto (active file)"}
              </option>
              {runnableEntries.map((entry) => (
                <option key={entry.path} value={entry.path}>
                  {entry.path}
                </option>
              ))}
            </select>
          </div>

          <div className="wb-run-config-field">
            <label htmlFor="wb-run-config-args">Program arguments</label>
            <input
              id="wb-run-config-args"
              type="text"
              className="wb-ext-input"
              aria-label="Program arguments"
              placeholder="e.g. input.txt --verbose"
              value={config.args}
              onChange={(e) => onChange({ ...config, args: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) {
                  e.preventDefault();
                  setOpen(false);
                  onRun();
                }
              }}
            />
            <span className="wb-run-config-hint">
              A workspace file as the first argument is also piped to stdin when stdin is empty.
            </span>
            {workspaceInputFiles.length > 0 && (
              <div className="wb-run-config-chips">
                {workspaceInputFiles.map((filePath) => {
                  const isActiveChip = config.args.trim() === filePath;
                  return (
                    <button
                      key={filePath}
                      type="button"
                      title={filePath}
                      className={
                        "wb-run-config-chip" + (isActiveChip ? " active" : "")
                      }
                      onClick={() =>
                        onChange({
                          ...config,
                          args: isActiveChip ? "" : filePath,
                        })
                      }
                    >
                      {filePath}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="wb-run-config-field">
            <label>Execution timeout</label>
            <div className="wb-run-config-seg" role="group" aria-label="Execution timeout">
              {IDE_TIMEOUT_OPTIONS.map((ms) => (
                <button
                  key={ms}
                  type="button"
                  aria-pressed={!isCustomTimeout && config.timeoutMs === ms}
                  className={
                    "wb-run-config-seg-btn" +
                    (!isCustomTimeout && config.timeoutMs === ms ? " active" : "")
                  }
                  onClick={() => {
                    setCustomTimeoutOpen(false);
                    onChange({ ...config, timeoutMs: ms });
                  }}
                >
                  {ms / 1000}s
                </button>
              ))}
              <button
                type="button"
                aria-pressed={isCustomTimeout}
                className={
                  "wb-run-config-seg-btn" + (isCustomTimeout ? " active" : "")
                }
                onClick={() => {
                  setCustomTimeoutOpen(true);
                  requestAnimationFrame(() => {
                    customTimeoutInputRef.current?.focus();
                    customTimeoutInputRef.current?.select();
                  });
                }}
              >
                Custom
              </button>
            </div>
            {isCustomTimeout && (
              <div className="wb-run-config-custom-timeout">
                <input
                  ref={customTimeoutInputRef}
                  id="wb-run-config-custom-timeout"
                  type="number"
                  min={IDE_TIMEOUT_MIN_MS / 1000}
                  max={IDE_TIMEOUT_MAX_MS / 1000}
                  step={1}
                  inputMode="numeric"
                  aria-label="Custom execution timeout in seconds"
                  className="wb-ext-input wb-run-config-timeout-input"
                  value={timeoutDraft}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setTimeoutDraft(nextVal);
                    if (nextVal.trim() === "") return;
                    const parsed = Number(nextVal);
                    if (
                      Number.isInteger(parsed) &&
                      parsed >= IDE_TIMEOUT_MIN_MS / 1000 &&
                      parsed <= IDE_TIMEOUT_MAX_MS / 1000
                    ) {
                      onChange({ ...config, timeoutMs: parsed * 1000 });
                    }
                  }}
                  onBlur={() => {
                    commitCustomTimeoutDraft();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitCustomTimeoutDraft();
                      if (!busy) {
                        setOpen(false);
                        onRun();
                      }
                    }
                  }}
                />
                <span className="wb-run-config-hint">seconds (1 to 300)</span>
              </div>
            )}
          </div>

          {language === "cpp" && (
            <div className="wb-run-config-field">
              <label>Compiler optimization</label>
              <div
                className="wb-run-config-seg"
                role="group"
                aria-label="C++ optimization level"
              >
                {(
                  [
                    ["O2", "-O2 (Fast)"],
                    ["O0", "-O0 (Debug)"],
                  ] as const
                ).map(([opt, label]) => (
                  <button
                    key={opt}
                    type="button"
                    aria-pressed={config.optimization === opt}
                    className={
                      "wb-run-config-seg-btn" +
                      (config.optimization === opt ? " active" : "")
                    }
                    onClick={() => onChange({ ...config, optimization: opt })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="wb-run-config-footer">
            <button
              type="button"
              className="wb-run-config-reset"
              disabled={!customized}
              onClick={() => {
                setCustomTimeoutOpen(false);
                onChange({ ...DEFAULT_IDE_RUN_CONFIG });
              }}
            >
              Reset defaults
            </button>
            <button
              type="button"
              className={
                busy
                  ? "wb-toolbar-btn wb-run-main-btn is-stop"
                  : "wb-toolbar-btn primary"
              }
              disabled={!busy && !entryPath}
              onClick={() => {
                setOpen(false);
                if (busy) onStop();
                else onRun();
              }}
            >
              {busy ? (
                <>
                  <Square size={14} fill="currentColor" /> Stop
                </>
              ) : (
                <>
                  <Play size={14} /> Run
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
