"use client";
import { Button, Panel } from "./ui";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  Clock3,
  Code2,
  FlaskConical,
  Link2,
  RotateCcw,
  Snowflake,
} from "lucide-react";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import type { AocConnection } from "@/lib/aoc-bridge";
import {
  ENGINE_ERROR_RE,
  ENGINE_READY_STATES,
  JAVA_ERROR_RE,
} from "@/lib/connection-alerts";
import { languageConfig, type LanguageId } from "@/lib/languages";
import OpenAiProvidersCard from "./openai-providers-card";

const BROWSER_EXTRA_LANGUAGES: LanguageId[] = [
  "python",
  "javascript",
  "typescript",
  "rust",
];

// A language that is already warming has no warm-up action to offer.
const RUNTIME_BUSY_RE = /^(Warming|Checking|Loading|Starting)\b/;

// Settings › Connections. Pure view: all state and side effects stay in Workspace.
export type ConnectionsViewProps = {
  connection: BridgeConnection;
  aocConnection?: AocConnection;
  agentStatus: any;
  showAiSettings?: boolean;
  busy: boolean;
  javaStatus: string;
  javaDetail?: string;
  cppStatus: string;
  cppDetail: string;
  engineStatuses?: Partial<Record<LanguageId, { state: string; detail: string }>>;
  onBridgeAction: () => void;
  onRecheckBridge: () => void;
  onAocBridgeAction?: () => void;
  onRecheckAocBridge?: () => void;
  onRefreshRuntimes: () => void;
  onChooseModels: () => void;
  onWarmJava: () => void;
  onWarmCpp: () => void;
  onWarmEngine?: (lang: LanguageId) => void;
  onOpenDemo: () => void;
};

export default function ConnectionsView({
  connection,
  aocConnection,
  agentStatus,
  showAiSettings = true,
  busy,
  javaStatus,
  javaDetail = "Java 25 · OpenJDK 25 javac WasmGC LSP (offline-capable)",
  cppStatus,
  cppDetail,
  engineStatuses,
  onBridgeAction,
  onRecheckBridge,
  onAocBridgeAction,
  onRecheckAocBridge,
  onRefreshRuntimes,
  onChooseModels,
  onWarmJava,
  onWarmCpp,
  onWarmEngine,
  onOpenDemo,
}: ConnectionsViewProps) {
  // LeetCode and Advent of Code share one browser bridge. When both report the
  // same browser-level failure, say it once (on LeetCode) with one retry that
  // re-checks both, instead of two near-identical messages and buttons.
  const sharedBridgeIssue =
    !!aocConnection &&
    !connection.bridgeReachable &&
    !aocConnection.bridgeReachable &&
    connection.kind === aocConnection.kind &&
    (connection.kind === "extension-missing" ||
      connection.kind === "unsupported-browser" ||
      connection.kind === "untrusted-origin");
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
  const bridgeAction = () => {
    onBridgeAction();
    if (sharedBridgeIssue) (onRecheckAocBridge ?? onAocBridgeAction)?.();
  };
  return (
    <div className="settings-subpage connections-page">
      <p className="subpage-description">
        LeetCode, AI runtimes, and editor toolchains this workspace uses.
      </p>
      <div className="connections-list">
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Link2 size={16} />
          </span>
          <div className="connection-main">
            <h2>LeetCode</h2>
            <p>
              Fetches problems and starter code, and runs LeetCode tests
              through your browser.
            </p>
          </div>
          <div className="connection-status">
            <ConnectionLine
              ok={connection.isSignedIn}
              tone={
                connection.isSignedIn
                  ? "ok"
                  : connection.bridgeReachable
                    ? "warn"
                    : "pending"
              }
              label={connection.label}
              detail={connection.detail}
            />
          </div>
          <div className="connection-actions">
            <Button
              className={
                connection.isSignedIn ? "button secondary" : "button primary"
              }
              onClick={bridgeAction}
              disabled={busy}
            >
              {connection.actionLabel}
              {connection.externalUrl ? (
                <ArrowUpRight size={16} />
              ) : (
                <ArrowRight size={16} />
              )}
            </Button>
            {connection.externalUrl && (
              <Button
                className="button secondary"
                onClick={onRecheckBridge}
                disabled={busy}
              >
                Check status <RotateCcw size={16} />
              </Button>
            )}
          </div>
          <details
            className="connection-setup"
            open={
              connection.kind === "extension-missing" ||
              connection.kind === "permissions-missing" ||
              connection.kind === "untrusted-origin"
            }
          >
            <summary>Extension setup</summary>
            <ol>
              <li>Install <strong>Cue2Code Bridge</strong> from the Chrome Web Store, or download and unzip the release package, open <code>chrome://extensions</code>, enable Developer mode, and choose <strong>Load unpacked</strong> (or select <code>spikes/leetcode/extension</code> in a local checkout).</li>
              <li>Choose the site in the bridge setup tab and approve the browser prompt. To reopen setup, select <strong>Details → Extension options</strong> for Cue2Code Bridge.</li>
              <li>Refresh this page in the same regular (non-incognito) browser window and sign in to the site when prompted.</li>
            </ol>
          </details>
        </Panel>
        {aocConnection && (
          <Panel className="panel connection-card">
            <span className="connection-icon" aria-hidden="true">
              <Snowflake size={16} />
            </span>
            <div className="connection-main">
              <h2>Advent of Code 2026</h2>
              <p>
                Fetches puzzles and personal inputs, and submits answers through
                your browser. Solutions run locally.
              </p>
            </div>
            <div className="connection-status">
              {sharedBridgeIssue ? (
                <ConnectionLine
                  ok={false}
                  tone="pending"
                  label="Waiting on the browser bridge (see LeetCode)"
                  detail="Public puzzle descriptions still work without the extension."
                />
              ) : (
                <ConnectionLine
                  ok={aocConnection.isSignedIn}
                  tone={
                    aocConnection.isSignedIn
                      ? "ok"
                      : aocConnection.bridgeReachable
                        ? "warn"
                        : "pending"
                  }
                  label={aocConnection.label}
                  detail={aocConnection.detail}
                />
              )}
            </div>
            <div className="connection-actions">
              {onAocBridgeAction && !sharedBridgeIssue && (
                <Button
                  className={
                    aocConnection.isSignedIn
                      ? "button secondary"
                      : "button primary"
                  }
                  onClick={onAocBridgeAction}
                  disabled={busy}
                >
                  {aocConnection.actionLabel}
                  {aocConnection.externalUrl ? (
                    <ArrowUpRight size={16} />
                  ) : (
                    <ArrowRight size={16} />
                  )}
                </Button>
              )}
              {aocConnection.externalUrl && onRecheckAocBridge && (
                <Button
                  className="button secondary"
                  onClick={onRecheckAocBridge}
                  disabled={busy}
                >
                  Check status <RotateCcw size={16} />
                </Button>
              )}
            </div>
          </Panel>
        )}
        {showAiSettings && <>
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Bot size={16} />
          </span>
          <div className="connection-main">
            <h2>AI learning team</h2>
            <p>
              Codex, Claude and Antigravity (Gemini) over ACP. Choose models
              per feature in General.
            </p>
          </div>
          <div className="connection-status">
            {Array.isArray(agentStatus?.providers) &&
            agentStatus.providers.length > 0 ? (
              agentStatus.providers.map((p: any) => (
                <ConnectionLine
                  key={`${p.id}:${p.name}`}
                  ok={!!p.signedIn}
                  label={`${p.name} · ${p.signedIn ? "Connected" : p.id === "openai-compat" ? "API key needed" : "Sign-in needed"}`}
                  detail={p.detail}
                  expected={p.expectedSummary}
                />
              ))
            ) : (
              <ConnectionLine
                ok={!!agentStatus?.signedIn}
                label={
                  agentStatus?.signedIn
                    ? "AI runtime connected"
                    : "AI sign-in needed"
                }
                detail={
                  agentStatus?.signedIn
                    ? "Using your connected local runtime."
                    : "Your assessment and recording work without AI."
                }
              />
            )}
          </div>
          <div className="connection-actions">
            <Button
              className="button secondary"
              disabled={busy}
              onClick={onRefreshRuntimes}
            >
              {agentStatus?.signedIn
                ? "Refresh runtimes"
                : "Sign in with ChatGPT"}
              <ArrowUpRight size={16} />
            </Button>
            <Button
              className="button secondary"
              disabled={busy}
              onClick={onChooseModels}
            >
              Choose models <ArrowRight size={16} />
            </Button>
          </div>
        </Panel>
        <OpenAiProvidersCard onProvidersChanged={onRefreshRuntimes} />
        </>}
        <Panel className="panel connection-card runtime-card">
          <span className="connection-icon" aria-hidden="true">
            <Code2 size={16} />
          </span>
          <div className="connection-main">
            <h2>Editor languages</h2>
            <p>
              Open-source browser WASM completion and diagnostics (zero
              proprietary runtimes). Run and Submit use LeetCode’s judge.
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
                  <strong className="connection-runtime-name">{row.name}</strong>
                  <span className="connection-runtime-state">{row.status}</span>
                  <span className="connection-runtime-detail" title={row.detail}>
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
                  QuickJS-NG, @tsrs/wasm TS 7, clean-room MIT Rust LSP).
                  Bundled assets are cached after the first warm-up.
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
              Run and submit in your browser. Demo sessions are excluded from progress.
            </p>
          </div>
          <div className="connection-actions">
            <Button
              className="button secondary"
              disabled={busy}
              onClick={onOpenDemo}
            >
              Open a demo assessment <ArrowRight size={16} />
            </Button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

export function ConnectionLine({
  ok,
  tone,
  label,
  detail,
  expected,
}: {
  ok: boolean;
  tone?: "ok" | "warn" | "pending";
  label: string;
  detail: string;
  expected?: string;
}) {
  const resolvedTone = tone ?? (ok ? "ok" : "pending");
  return (
    <div className="connection-line">
      <span
        className={
          resolvedTone === "ok"
            ? "connection-check"
            : resolvedTone === "warn"
              ? "connection-check warn"
              : "connection-check pending"
        }
      >
        {resolvedTone === "ok" ? (
          <Check size={14} />
        ) : resolvedTone === "warn" ? (
          <AlertTriangle size={14} />
        ) : (
          <Clock3 size={14} />
        )}
      </span>
      <div>
        <strong>{label}</strong>
        <small>{detail}</small>
        {expected && (
          <small className="connection-expected">Expected: {expected}</small>
        )}
      </div>
    </div>
  );
}
