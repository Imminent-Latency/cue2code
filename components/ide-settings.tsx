"use client";
import {
  AlertTriangle,
  Check,
  Clock3,
  Code2,
  FlaskConical,
  ArrowRight,
  PanelsTopLeft,
  RotateCcw,
} from "lucide-react";
import { Button as MantineButton } from "@mantine/core";
import { Button, Panel } from "./ui";
import { ConnectionLine } from "./connections-view";
import {
  ENGINE_ERROR_RE,
  ENGINE_READY_STATES,
  JAVA_ERROR_RE,
} from "@/lib/connection-alerts";
import { languageConfig, type LanguageId } from "@/lib/languages";

const BROWSER_EXTRA_LANGUAGES: LanguageId[] = [
  "python",
  "javascript",
  "typescript",
  "rust",
];

// A language that is already warming has no warm-up action to offer.
const RUNTIME_BUSY_RE = /^(Warming|Checking|Loading|Starting)\b/;

export default function IdeSettings({
  busy,
  javaStatus,
  javaDetail = "Java 25 · OpenJDK 25 javac WasmGC LSP (offline-capable)",
  cppStatus,
  cppDetail,
  engineStatuses,
  onWarmJava,
  onWarmCpp,
  onWarmEngine,
  onOpenDemo,
}: {
  busy: boolean;
  javaStatus: string;
  javaDetail?: string;
  cppStatus: string;
  cppDetail: string;
  engineStatuses?: Partial<
    Record<LanguageId, { state: string; detail: string }>
  >;
  onWarmJava: () => void;
  onWarmCpp: () => void;
  onWarmEngine?: (lang: LanguageId) => void;
  onOpenDemo: () => void;
}) {
  // Every editor language in one list: Java and C++ have their own engines,
  // the other four share the browser WASM runtime loader.
  type RuntimeTone = "ok" | "warn" | "pending";
  const runtimeRows: {
    id: LanguageId;
    name: string;
    status: string;
    detail: string;
    tone: RuntimeTone;
    onWarm?: () => void;
  }[] = [
    {
      id: "java",
      name: languageConfig("java").label,
      status: javaStatus,
      detail: javaDetail,
      tone:
        javaStatus === "Java ready"
          ? "ok"
          : JAVA_ERROR_RE.test(javaStatus)
            ? "warn"
            : "pending",
      onWarm: onWarmJava,
    },
    {
      id: "cpp",
      name: languageConfig("cpp").label,
      status: cppStatus,
      detail: cppDetail,
      tone:
        cppStatus === "C++23 ready"
          ? "ok"
          : cppStatus === "C++23 unavailable"
            ? "warn"
            : "pending",
      onWarm: onWarmCpp,
    },
    ...BROWSER_EXTRA_LANGUAGES.map((langId) => {
      const cfg = languageConfig(langId);
      const entry = engineStatuses?.[langId];
      const status = entry?.state || "Not loaded";
      const tone: RuntimeTone =
        status === ENGINE_READY_STATES[langId]
          ? "ok"
          : ENGINE_ERROR_RE.test(status)
            ? "warn"
            : "pending";
      return {
        id: langId,
        name: cfg.label,
        status,
        detail: entry?.detail || cfg.profileLabel,
        tone,
        onWarm: onWarmEngine ? () => onWarmEngine(langId) : undefined,
      };
    }),
  ];
  const runtimeReady = runtimeRows.filter((r) => r.tone === "ok").length;
  const runtimeFailing = runtimeRows.filter((r) => r.tone === "warn");
  const warmAllRuntimes = () => {
    onWarmJava();
    onWarmCpp();
    if (onWarmEngine)
      for (const langId of BROWSER_EXTRA_LANGUAGES) onWarmEngine(langId);
  };
  return (
    <div className="settings-subpage connections-page">
      <div className="connections-list">
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <PanelsTopLeft size={16} />
          </span>
          <div className="connection-main">
            <h2>Standalone IDE</h2>
            <p>
              Open a browser workspace to write and run code without starting an
              assessment.
            </p>
          </div>
          <div className="connection-actions">
            <MantineButton
              component="a"
              href="/ide"
              variant="default"
              size="sm"
              className="button secondary"
            >
              Open standalone IDE <ArrowRight size={16} />
            </MantineButton>
          </div>
        </Panel>
        <Panel className="panel connection-card runtime-card">
          <span className="connection-icon" aria-hidden="true">
            <Code2 size={16} />
          </span>
          <div className="connection-main">
            <h2>Editor languages</h2>
            <p>
              Check or warm up the browser runtimes used for editor completion
              and diagnostics.
            </p>
          </div>
          <div className="connection-status">
            <ConnectionLine
              ok={runtimeReady === runtimeRows.length}
              tone={
                runtimeFailing.length > 0
                  ? "warn"
                  : runtimeReady === runtimeRows.length
                    ? "ok"
                    : "pending"
              }
              label={`${runtimeReady} of ${runtimeRows.length} languages ready`}
              detail={
                runtimeFailing.length > 0
                  ? runtimeFailing.map((r) => r.status).join(" · ")
                  : runtimeReady === runtimeRows.length
                    ? "Every editor runtime is warm"
                    : "The rest load on first use, or warm them up now"
              }
            />
          </div>
          <div className="connection-actions">
            <Button className="button secondary" onClick={warmAllRuntimes}>
              Warm up all <RotateCcw size={16} />
            </Button>
          </div>
          <div className="connection-setup connection-runtimes">
            <ul
              className="connection-runtime-list"
              aria-label="Editor language runtimes"
            >
              {runtimeRows.map((row) => (
                <li
                  key={row.id}
                  className="connection-runtime-row"
                  data-tone={row.tone}
                >
                  <span
                    className={
                      row.tone === "ok"
                        ? "connection-check"
                        : `connection-check ${row.tone}`
                    }
                    aria-hidden="true"
                  >
                    {row.tone === "ok" ? (
                      <Check size={14} />
                    ) : row.tone === "warn" ? (
                      <AlertTriangle size={14} />
                    ) : (
                      <Clock3 size={14} />
                    )}
                  </span>
                  <strong className="connection-runtime-name">
                    {row.name}
                  </strong>
                  <span className="connection-runtime-state">{row.status}</span>
                  <span
                    className="connection-runtime-detail"
                    title={row.detail}
                  >
                    {row.detail}
                  </span>
                  {row.onWarm &&
                  row.tone !== "ok" &&
                  !RUNTIME_BUSY_RE.test(row.status) ? (
                    <Button
                      className="button secondary compact connection-runtime-warm"
                      aria-label={`Warm up ${row.name}`}
                      onClick={row.onWarm}
                    >
                      Warm up
                    </Button>
                  ) : (
                    <span />
                  )}
                </li>
              ))}
            </ul>
            <details className="connection-runtime-about">
              <summary>About these runtimes</summary>
              <ul>
                <li>
                  <strong>Java</strong>: semantic completion from javacs in a
                  browser JVM, with no local language-server process. The
                  runtime currently needs an internet connection.
                </li>
                <li>
                  <strong>C++23</strong>: completion, hover signatures and
                  diagnostics from browser clangd-wasm with YoWASP Clang
                  (offline once cached), or local clangd (or C2C_CLANGD_BIN) as
                  the fallback, using ‑std=c++23.
                </li>
                <li>
                  <strong>Python, JS, TypeScript and Rust</strong>:
                  zero-companion WASM runtimes (Pyodide 3.14 + ty/ruff,
                  QuickJS-NG, @tsrs/wasm TS 7, clean-room MIT Rust LSP). Bundled
                  assets are cached after the first warm-up.
                </li>
              </ul>
              <p>
                <a
                  href="/runtimes/THIRD-PARTY-NOTICES.md"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Third-party runtime notices
                </a>
              </p>
            </details>
          </div>
        </Panel>
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <FlaskConical size={16} />
          </span>
          <div className="connection-main">
            <h2>Demo exercise</h2>
            <p>
              Try an original exercise with the editor, timer, and review flow.
            </p>
          </div>
          <div className="connection-status">
            <p className="connection-note">
              Run and submit in your browser. Demo sessions are excluded from
              progress.
            </p>
          </div>
          <div className="connection-actions">
            <Button
              className="button secondary"
              disabled={busy}
              onClick={onOpenDemo}
            >
              Try demo exercise <ArrowRight size={16} />
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
