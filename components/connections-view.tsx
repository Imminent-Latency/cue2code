"use client";
import { Button, Panel } from "./ui";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock3,
  Code2,
  FlaskConical,
  Link2,
  RotateCcw,
  Snowflake,
  Sparkles,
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

// Settings › Connections. Pure view: all state and side effects stay in Workspace.
export type ConnectionsViewProps = {
  connection: BridgeConnection;
  aocConnection?: AocConnection;
  agentStatus: any;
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
    (connection.kind === "unsupported-browser" ||
      connection.kind === "untrusted-origin");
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
            <Link2 size={18} />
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
                Check status <RotateCcw size={15} />
              </Button>
            )}
          </div>
          <details
            className="connection-setup"
            open={
              connection.kind === "extension-missing" ||
              connection.kind === "permissions-missing" ||
              connection.kind === "unsupported-browser" ||
              connection.kind === "untrusted-origin"
            }
          >
            <summary>Extension setup</summary>
            <ol>
              <li>In a regular Chromium browser window, open <code>chrome://extensions</code> and enable Developer mode.</li>
              <li>Choose <strong>Load unpacked</strong> and select <code>spikes/leetcode/extension</code> inside your Cue2Code checkout.</li>
              <li>Choose the site in the bridge setup tab and approve the browser prompt. To reopen setup, select <strong>Details → Extension options</strong> for Cue2Code Local Bridge.</li>
              <li>Refresh this page in the same browser and sign in to the site when prompted.</li>
            </ol>
          </details>
        </Panel>
        {aocConnection && (
          <Panel className="panel connection-card">
            <span className="connection-icon" aria-hidden="true">
              <Snowflake size={18} />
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
                  Check status <RotateCcw size={15} />
                </Button>
              )}
            </div>
          </Panel>
        )}
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Sparkles size={18} />
          </span>
          <div className="connection-main">
            <h2>AI learning team</h2>
            <p>
              Codex, Claude (Claude Agent SDK · ACP), and Antigravity
              (Gemini · ACP). Choose models per feature in General.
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
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Code2 size={18} />
          </span>
          <div className="connection-main">
            <h2>Java in your browser</h2>
            <p>
              Semantic completion from OpenJDK 25 javac compiled to WebAssembly
              (zero proprietary runtime). No local language-server process
              required.
            </p>
          </div>
          <div className="connection-status">
            <ConnectionLine
              ok={javaStatus === "Java ready"}
              tone={
                javaStatus === "Java ready"
                  ? "ok"
                  : JAVA_ERROR_RE.test(javaStatus)
                    ? "warn"
                    : "pending"
              }
              label={javaStatus}
              detail={javaDetail}
            />
            <p className="connection-note">
              The runtime currently needs an internet connection. Run and Submit
              use LeetCode’s judge.
            </p>
          </div>
          <div className="connection-actions">
            <Button className="button secondary" onClick={onWarmJava}>
              Warm up Java <RotateCcw size={15} />
            </Button>
          </div>
        </Panel>
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Code2 size={18} />
          </span>
          <div className="connection-main">
            <h2>C++23 WASM &amp; local toolchain</h2>
            <p>
              Semantic completion, hover signatures, and diagnostics from browser
              clangd-wasm or local clangd using ‑std=c++23.
            </p>
          </div>
          <div className="connection-status">
            <ConnectionLine
              ok={cppStatus === "C++23 ready"}
              tone={
                cppStatus === "C++23 ready"
                  ? "ok"
                  : cppStatus === "C++23 unavailable"
                    ? "warn"
                    : "pending"
              }
              label={cppStatus}
              detail={cppDetail}
            />
            <p className="connection-note">
              Browser clangd-wasm + YoWASP Clang run offline once cached; local
              clangd (or DUO_CLANGD_BIN) acts as fallback. Run and Submit use
              LeetCode’s judge.
            </p>
          </div>
          <div className="connection-actions">
            <Button className="button secondary" onClick={onWarmCpp}>
              Warm up C++23 <RotateCcw size={15} />
            </Button>
          </div>
        </Panel>
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Code2 size={18} />
          </span>
          <div className="connection-main">
            <h2>Python, JS, TypeScript &amp; Rust in your browser</h2>
            <p>
              Zero-companion WASM runtimes (Pyodide 3.14 + ty/ruff, QuickJS-NG,
              @tsrs/wasm TS 7, clean-room MIT Rust LSP).
            </p>
          </div>
          <div className="connection-status">
            {BROWSER_EXTRA_LANGUAGES.map((langId) => {
              const cfg = languageConfig(langId);
              const entry = engineStatuses?.[langId];
              const label = entry?.state || "Not loaded";
              const ready = label === ENGINE_READY_STATES[langId];
              const isErr = ENGINE_ERROR_RE.test(label);
              return (
                <ConnectionLine
                  key={langId}
                  ok={ready}
                  tone={ready ? "ok" : isErr ? "warn" : "pending"}
                  label={`${cfg.shortLabel}: ${label}`}
                  detail={entry?.detail || cfg.profileLabel}
                />
              );
            })}
            <p className="connection-note">
              Bundled WASM assets are cached automatically after first warm-up.{" "}
              <a
                href="/runtimes/THIRD-PARTY-NOTICES.md"
                target="_blank"
                rel="noopener noreferrer"
              >
                Third-Party Runtime Notices
              </a>
            </p>
          </div>
          <div className="connection-actions">
            {onWarmEngine && (
              <Button
                className="button secondary"
                onClick={() => {
                  for (const langId of BROWSER_EXTRA_LANGUAGES) {
                    onWarmEngine(langId);
                  }
                }}
              >
                Warm up WASM runtimes <RotateCcw size={15} />
              </Button>
            )}
          </div>
        </Panel>
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <FlaskConical size={18} />
          </span>
          <div className="connection-main">
            <h2>Local demo exercise</h2>
            <p>
              Offline exercise for testing the editor, timer, and review flow
              without LeetCode.
            </p>
          </div>
          <div className="connection-status">
            <p className="connection-note">
              Excluded from progress. Remote judging unavailable.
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
}: {
  ok: boolean;
  tone?: "ok" | "warn" | "pending";
  label: string;
  detail: string;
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
          <AlertTriangle size={13} />
        ) : (
          <Clock3 size={13} />
        )}
      </span>
      <div>
        <strong>{label}</strong>
        <small>{detail}</small>
      </div>
    </div>
  );
}
