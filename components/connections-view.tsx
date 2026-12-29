"use client";
import { useState } from "react";
import { Button, Panel, SectionSwitch } from "./ui";
import ExtensionUpdateStatus from "./extension-update";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  Clock3,
  Cpu,
  Link2,
  Minus,
  Puzzle,
  RotateCcw,
  Snowflake,
  Terminal,
} from "lucide-react";
import { bridge } from "@/lib/browser";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import type { AocConnection } from "@/lib/aoc-bridge";
import type { SystemsCheckConnection } from "@/lib/systemscheck-bridge";
import type { LocalOllamaConnection } from "@/lib/local-ollama-bridge";
import {
  testLocalAcpCompanion,
  type LocalAcpCompanionCheckResult,
  type LocalAcpConnection,
} from "@/lib/local-acp-bridge";
import {
  deriveExtensionSetup,
  type ExtensionSetupStageId,
} from "@/lib/extension-setup";

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export type ConnectionsSectionId = "sites" | "local-ai";

// Settings › Connections. Pure view: all extension state stays in Workspace;
// companion probing runs only on explicit button click.
export type ConnectionsViewProps = {
  connection: BridgeConnection;
  aocConnection?: AocConnection;
  systemsCheckConnection?: SystemsCheckConnection;
  localOllamaConnection?: LocalOllamaConnection;
  localAcpConnection?: LocalAcpConnection;
  initialSection?: ConnectionsSectionId;
  busy: boolean;
  onBridgeAction: () => void;
  onRecheckBridge: () => void;
  onAocBridgeAction?: () => void;
  onRecheckAocBridge?: () => void;
  onSystemsCheckBridgeAction?: () => void;
  onRecheckSystemsCheckBridge?: () => void;
  onRecheckLocalOllama?: () => void;
  onRecheckLocalAcp?: () => void;
  /** Opens the extension setup or connections flow. */
  onOpenExtensionSetup?: (stage?: ExtensionSetupStageId) => void;
};

export default function ConnectionsView({
  connection,
  aocConnection,
  systemsCheckConnection,
  localOllamaConnection,
  localAcpConnection,
  initialSection,
  busy,
  onBridgeAction,
  onRecheckBridge,
  onAocBridgeAction,
  onRecheckAocBridge,
  onSystemsCheckBridgeAction,
  onRecheckSystemsCheckBridge,
  onRecheckLocalOllama,
  onRecheckLocalAcp,
  onOpenExtensionSetup,
}: ConnectionsViewProps) {
  const extension = deriveExtensionSetup(
    connection,
    aocConnection,
    systemsCheckConnection,
    localOllamaConnection,
    localAcpConnection,
  );
  // Practice sites, Local Ollama, and local ACP share one extension.
  // While it cannot be reached the extension card says so once, with the setup
  // link and one retry that re-checks all connectors.
  const extensionDown =
    extension.presence === "missing" ||
    extension.presence === "unsupported" ||
    extension.presence === "blocked";
  const recheckExtension = () => {
    onRecheckBridge();
    onRecheckAocBridge?.();
    onRecheckSystemsCheckBridge?.();
    onRecheckLocalOllama?.();
    onRecheckLocalAcp?.();
  };
  const siteById = new Map(extension.sites.map((s) => [s.id, s]));
  const leetcodeAllowed = siteById.get("leetcode")?.access === "granted";
  const aocAllowed = Boolean(
    aocConnection && siteById.get("aoc")?.access === "granted",
  );
  const systemsCheckAllowed = Boolean(
    systemsCheckConnection &&
      siteById.get("systemscheck")?.access === "granted",
  );
  const localOllamaAllowed = Boolean(
    localOllamaConnection && siteById.get("ollama")?.access === "granted",
  );
  const localAcpAllowed = Boolean(
    localAcpConnection && siteById.get("acp")?.access === "granted",
  );
  const practiceAllowedCount = [
    leetcodeAllowed,
    aocAllowed,
    systemsCheckAllowed,
  ].filter(Boolean).length;
  const localAiAllowedCount = [localOllamaAllowed, localAcpAllowed].filter(
    Boolean,
  ).length;
  const unallowedPracticeSites = extension.sites.filter(
    (s) => s.category !== "local-ai" && s.access !== "granted",
  );

  const [chosenSection, setChosenSection] =
    useState<ConnectionsSectionId | null>(() => initialSection ?? null);
  const defaultSection: ConnectionsSectionId =
    practiceAllowedCount === 0 && localAiAllowedCount > 0 ? "local-ai" : "sites";
  const section = chosenSection ?? defaultSection;

  const [companionBusy, setCompanionBusy] = useState(false);
  const [companionCheck, setCompanionCheck] =
    useState<LocalAcpCompanionCheckResult>();

  const openExtensionOptionsTab = (tab: ConnectionsSectionId) => {
    void bridge("openOptions", { tab }).catch(() => {
      onOpenExtensionSetup?.("access");
    });
  };

  const handleTestCompanion = async () => {
    setCompanionBusy(true);
    try {
      setCompanionCheck(await testLocalAcpCompanion());
    } finally {
      setCompanionBusy(false);
    }
  };

  return (
    <div className="settings-subpage connections-page">
      <p className="subpage-description">
        Connect practice sites, Local Ollama, or local coding agents through
        Cue2Code Bridge. All sign-ins are optional; remote AI APIs connect
        without the extension.
      </p>
      <div className="connections-list">
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Puzzle size={16} />
          </span>
          <div className="connection-main">
            <h2>Browser extension</h2>
            <p>
              Cue2Code Bridge connects this tab to practice sites, Local Ollama,
              and local coding agents. Your logins and local endpoints stay in
              your browser.
            </p>
          </div>
          <div className="connection-status">
            <ConnectionLine
              ok={extension.installLine.tone === "ok"}
              tone={extension.installLine.tone}
              label={extension.installLine.label}
              detail={extension.installLine.detail}
            />
          </div>
          <div className="connection-actions">
            {onOpenExtensionSetup && (
              <Button
                className={
                  extension.done.install ? "button secondary" : "button primary"
                }
                onClick={() => onOpenExtensionSetup()}
              >
                Open extension setup <ArrowRight size={16} />
              </Button>
            )}
            {extensionDown && (
              <Button
                className="button secondary"
                onClick={recheckExtension}
                disabled={busy}
              >
                Check again <RotateCcw size={16} />
              </Button>
            )}
          </div>
          {extension.version && (
            <div className="connection-setup">
              <ExtensionUpdateStatus
                key={extension.version}
                version={extension.version}
              />
            </div>
          )}
        </Panel>
      </div>

      <SectionSwitch
        aria-label="Connection categories"
        value={section}
        onChange={setChosenSection}
        data={[
          { value: "sites", label: "Connected sites" },
          { value: "local-ai", label: "Local AI & agents" },
        ]}
      />

      {section === "sites" ? (
        <>
          <div className="connections-list">
            {leetcodeAllowed && (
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
                  {extensionDown ? (
                    <ConnectionLine
                      ok={false}
                      tone="pending"
                      label="Cue2Code Bridge required"
                      detail="Set up the extension above, then allow access to LeetCode."
                    />
                  ) : (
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
                  )}
                </div>
                <div className="connection-actions">
                  {!extensionDown && (
                    <Button
                      // A retry is a secondary action; only a sign-in is the card's
                      // filled button.
                      className={
                        connection.externalUrl
                          ? "button primary"
                          : "button secondary"
                      }
                      onClick={onBridgeAction}
                      disabled={busy}
                    >
                      {connection.actionLabel}
                      {connection.externalUrl ? (
                        <ArrowUpRight size={16} />
                      ) : (
                        <RotateCcw size={16} />
                      )}
                    </Button>
                  )}
                  {!extensionDown && connection.externalUrl && (
                    <Button
                      className="button secondary"
                      onClick={onRecheckBridge}
                      disabled={busy}
                    >
                      Check status <RotateCcw size={16} />
                    </Button>
                  )}
                </div>
              </Panel>
            )}
            {aocAllowed && aocConnection && (
              <Panel className="panel connection-card">
                <span className="connection-icon" aria-hidden="true">
                  <Snowflake size={16} />
                </span>
                <div className="connection-main">
                  <h2>Advent of Code 2026</h2>
                  <p>
                    Fetches puzzles and personal inputs, and submits answers
                    through your browser. Solutions run locally.
                  </p>
                </div>
                <div className="connection-status">
                  {extensionDown ? (
                    <ConnectionLine
                      ok={false}
                      tone="pending"
                      label="Cue2Code Bridge required"
                      detail="Set up the extension above, then allow access to Advent of Code."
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
                  {onAocBridgeAction && !extensionDown && (
                    <Button
                      className={
                        aocConnection.externalUrl
                          ? "button primary"
                          : "button secondary"
                      }
                      onClick={onAocBridgeAction}
                      disabled={busy}
                    >
                      {aocConnection.actionLabel}
                      {aocConnection.externalUrl ? (
                        <ArrowUpRight size={16} />
                      ) : (
                        <RotateCcw size={16} />
                      )}
                    </Button>
                  )}
                  {!extensionDown &&
                    aocConnection.externalUrl &&
                    onRecheckAocBridge && (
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
            {systemsCheckAllowed && systemsCheckConnection && (
              <Panel className="panel connection-card">
                <span className="connection-icon" aria-hidden="true">
                  <Terminal size={16} />
                </span>
                <div className="connection-main">
                  <h2>Systems Check</h2>
                  <p>
                    Fetches Orion engineering missions and personal telemetry
                    logs, and transmits answers through your browser.
                  </p>
                </div>
                <div className="connection-status">
                  {extensionDown ? (
                    <ConnectionLine
                      ok={false}
                      tone="pending"
                      label="Cue2Code Bridge required"
                      detail="Set up the extension above, then allow access to Systems Check."
                    />
                  ) : (
                    <ConnectionLine
                      ok={systemsCheckConnection.isSignedIn}
                      tone={
                        systemsCheckConnection.isSignedIn
                          ? "ok"
                          : systemsCheckConnection.bridgeReachable
                            ? "warn"
                            : "pending"
                      }
                      label={systemsCheckConnection.label}
                      detail={systemsCheckConnection.detail}
                    />
                  )}
                </div>
                <div className="connection-actions">
                  {onSystemsCheckBridgeAction && !extensionDown && (
                    <Button
                      className={
                        systemsCheckConnection.externalUrl
                          ? "button primary"
                          : "button secondary"
                      }
                      onClick={onSystemsCheckBridgeAction}
                      disabled={busy}
                    >
                      {systemsCheckConnection.actionLabel}
                      {systemsCheckConnection.externalUrl ? (
                        <ArrowUpRight size={16} />
                      ) : (
                        <RotateCcw size={16} />
                      )}
                    </Button>
                  )}
                  {!extensionDown &&
                    systemsCheckConnection.externalUrl &&
                    onRecheckSystemsCheckBridge && (
                      <Button
                        className="button secondary"
                        onClick={onRecheckSystemsCheckBridge}
                        disabled={busy}
                      >
                        Check status <RotateCcw size={16} />
                      </Button>
                    )}
                </div>
              </Panel>
            )}
          </div>
          {extensionDown || extension.presence === "checking" ? (
            <p className="connections-more-note">
              Allowed practice sites (LeetCode, Advent of Code, and Systems
              Check) appear here once Cue2Code Bridge is connected and granted
              access.
            </p>
          ) : unallowedPracticeSites.length > 0 ? (
            <div className="connections-more">
              <p className="connections-more-note">
                {practiceAllowedCount === 0
                  ? "No practice sites are allowed in Cue2Code Bridge yet."
                  : `Not yet allowed in extension: ${joinNames(unallowedPracticeSites.map((s) => s.name))}.`}
              </p>
              <Button
                className={
                  practiceAllowedCount === 0
                    ? "button primary"
                    : "button secondary"
                }
                onClick={() => openExtensionOptionsTab("sites")}
                disabled={busy}
              >
                Add more <ArrowRight size={16} />
              </Button>
            </div>
          ) : null}
        </>
      ) : (
        <div className="connections-list">
          {localOllamaConnection && (
            <Panel className="panel connection-card">
              <span className="connection-icon" aria-hidden="true">
                <Cpu size={16} />
              </span>
              <div className="connection-main">
                <h2>Local Ollama &amp; localhost AI</h2>
                <p>
                  Requires Cue2Code Bridge to reach Local Ollama (127.0.0.1 or
                  localhost) in both local and hosted sessions. Remote endpoints
                  such as Ollama Cloud and OpenRouter do not need the
                  extension.
                </p>
              </div>
              <div className="connection-status">
                {extensionDown ? (
                  <ConnectionLine
                    ok={false}
                    tone="pending"
                    label="Cue2Code Bridge required"
                    detail="Set up the extension above, then allow Local Ollama access."
                  />
                ) : (
                  <ConnectionLine
                    ok={localOllamaConnection.kind === "ready"}
                    tone={
                      localOllamaConnection.kind === "ready"
                        ? "ok"
                        : localOllamaConnection.kind === "checking"
                          ? "pending"
                          : "warn"
                    }
                    label={localOllamaConnection.label}
                    detail={localOllamaConnection.detail}
                  />
                )}
              </div>
              <div className="connection-actions">
                {!extensionDown &&
                  localOllamaConnection.kind !== "ready" && (
                    <Button
                      className="button primary"
                      onClick={() => openExtensionOptionsTab("local-ai")}
                      disabled={busy}
                    >
                      Open extension options <ArrowUpRight size={16} />
                    </Button>
                  )}
                {!extensionDown && onRecheckLocalOllama && (
                  <Button
                    className="button secondary"
                    onClick={onRecheckLocalOllama}
                    disabled={busy}
                  >
                    Check connection <RotateCcw size={16} />
                  </Button>
                )}
              </div>
            </Panel>
          )}
          {localAcpConnection && (
            <Panel className="panel connection-card">
              <span className="connection-icon" aria-hidden="true">
                <Bot size={16} />
              </span>
              <div className="connection-main">
                <h2>Local coding agents (ACP)</h2>
                <p>
                  Relays Antigravity, Codex, and Claude Code over Chrome Native
                  Messaging (<code>com.cue2code.acp</code>) on desktop
                  Chromium. Remote AI APIs work without the extension.
                </p>
              </div>
              <div className="connection-status">
                {extensionDown ? (
                  <ConnectionLine
                    ok={false}
                    tone="pending"
                    label="Cue2Code Bridge required"
                    detail="Set up the extension above, then allow Local coding agents (ACP)."
                  />
                ) : companionCheck ? (
                  <ConnectionLine
                    ok={companionCheck.status === "connected"}
                    tone={companionCheck.status === "connected" ? "ok" : "warn"}
                    label={
                      companionCheck.status === "connected"
                        ? "Local ACP companion connected"
                        : "Local ACP companion check failed"
                    }
                    detail={companionCheck.message}
                  />
                ) : (
                  <ConnectionLine
                    ok={localAcpConnection.kind === "ready"}
                    tone={
                      localAcpConnection.kind === "ready"
                        ? "ok"
                        : localAcpConnection.kind === "checking" ||
                            localAcpConnection.kind === "unsupported-browser"
                          ? "pending"
                          : "warn"
                    }
                    label={localAcpConnection.label}
                    detail={localAcpConnection.detail}
                  />
                )}
              </div>
              <div className="connection-actions">
                {!extensionDown &&
                  localAcpConnection.kind === "permissions-missing" && (
                    <Button
                      className="button primary"
                      onClick={() => {
                        setCompanionCheck(undefined);
                        openExtensionOptionsTab("local-ai");
                      }}
                      disabled={busy}
                    >
                      Allow in extension <ArrowUpRight size={16} />
                    </Button>
                  )}
                {!extensionDown && localAcpConnection.kind === "ready" && (
                  <Button
                    className="button primary"
                    onClick={() => void handleTestCompanion()}
                    disabled={busy || companionBusy}
                  >
                    {companionBusy ? "Testing companion…" : "Test companion"}
                  </Button>
                )}
                {!extensionDown &&
                  localAcpConnection.kind !== "unsupported-browser" &&
                  onRecheckLocalAcp && (
                    <Button
                      className="button secondary"
                      onClick={() => {
                        setCompanionCheck(undefined);
                        onRecheckLocalAcp();
                      }}
                      disabled={busy || companionBusy}
                    >
                      Check permission <RotateCcw size={16} />
                    </Button>
                  )}
              </div>
              <div className="connection-setup">
                <details className="connection-companion-setup">
                  <summary>Companion host setup (macOS &amp; Linux)</summary>
                  <ol className="extension-steps">
                    <li>
                      Allow <strong>Local coding agents (ACP)</strong> in
                      Cue2Code Bridge options →{" "}
                      <strong>Local AI &amp; agents</strong>.
                    </li>
                    <li>
                      Install or refresh the local{" "}
                      <code>com.cue2code.acp</code> host from your Cue2Code
                      checkout:
                    </li>
                  </ol>
                  <code className="companion-cmd">
                    node tools/setup-acp-companion.mjs --force
                  </code>
                  <p className="connections-more-note">
                    Registers both the Chrome Web Store and local development
                    extension IDs for Antigravity, Codex, and Claude Code.
                  </p>
                </details>
              </div>
            </Panel>
          )}
        </div>
      )}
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
  tone?: "ok" | "warn" | "pending" | "off";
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
              : resolvedTone === "off"
                ? "connection-check off"
                : "connection-check pending"
        }
      >
        {resolvedTone === "ok" ? (
          <Check size={14} />
        ) : resolvedTone === "warn" ? (
          <AlertTriangle size={14} />
        ) : resolvedTone === "off" ? (
          <Minus size={14} />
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
