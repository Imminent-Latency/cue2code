"use client";
import { Button, Panel } from "./ui";
import ExtensionUpdateStatus from "./extension-update";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock3,
  Cpu,
  Link2,
  Puzzle,
  RotateCcw,
  Snowflake,
  Terminal,
} from "lucide-react";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import type { AocConnection } from "@/lib/aoc-bridge";
import type { SystemsCheckConnection } from "@/lib/systemscheck-bridge";
import type { LocalOllamaConnection } from "@/lib/local-ollama-bridge";
import {
  deriveExtensionSetup,
  type ExtensionSetupStageId,
} from "@/lib/extension-setup";

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
// Settings › Connections. Pure view: all state and side effects stay in Workspace.
export type ConnectionsViewProps = {
  connection: BridgeConnection;
  aocConnection?: AocConnection;
  systemsCheckConnection?: SystemsCheckConnection;
  localOllamaConnection?: LocalOllamaConnection;
  busy: boolean;
  onBridgeAction: () => void;
  onRecheckBridge: () => void;
  onAocBridgeAction?: () => void;
  onRecheckAocBridge?: () => void;
  onSystemsCheckBridgeAction?: () => void;
  onRecheckSystemsCheckBridge?: () => void;
  onRecheckLocalOllama?: () => void;
  /** Opens the extension setup or connections flow. */
  onOpenExtensionSetup?: (stage?: ExtensionSetupStageId) => void;
};

export default function ConnectionsView({
  connection,
  aocConnection,
  systemsCheckConnection,
  localOllamaConnection,
  busy,
  onBridgeAction,
  onRecheckBridge,
  onAocBridgeAction,
  onRecheckAocBridge,
  onSystemsCheckBridgeAction,
  onRecheckSystemsCheckBridge,
  onRecheckLocalOllama,
  onOpenExtensionSetup,
}: ConnectionsViewProps) {
  const extension = deriveExtensionSetup(
    connection,
    aocConnection,
    systemsCheckConnection,
    localOllamaConnection,
  );
  // LeetCode, Advent of Code, Systems Check, and Local Ollama share one extension.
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
  const allowedCount = [
    leetcodeAllowed,
    aocAllowed,
    systemsCheckAllowed,
    localOllamaAllowed,
  ].filter(Boolean).length;
  const unallowedSites = extension.sites.filter((s) => s.access !== "granted");
  return (
    <div className="settings-subpage connections-page">
      <p className="subpage-description">
        Connect LeetCode, Advent of Code, Systems Check, or Local Ollama through Cue2Code Bridge. All sign-ins are optional; remote AI APIs connect without the extension.
      </p>
      <div className="connections-list">
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Puzzle size={16} />
          </span>
          <div className="connection-main">
            <h2>Browser extension</h2>
            <p>
              Cue2Code Bridge connects this tab to LeetCode, Advent of Code,
              Systems Check, and Local Ollama. Your logins and local endpoints stay
              in your browser.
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
              <ExtensionUpdateStatus key={extension.version} version={extension.version} />
            </div>
          )}
        </Panel>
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
                  connection.externalUrl ? "button primary" : "button secondary"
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
                Fetches puzzles and personal inputs, and submits answers through
                your browser. Solutions run locally.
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
              {!extensionDown && aocConnection.externalUrl && onRecheckAocBridge && (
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
                Fetches Orion engineering missions and personal telemetry logs,
                and transmits answers through your browser.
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
        {localOllamaAllowed && localOllamaConnection && (
          <Panel className="panel connection-card">
            <span className="connection-icon" aria-hidden="true">
              <Cpu size={16} />
            </span>
            <div className="connection-main">
              <h2>Local Ollama &amp; localhost AI</h2>
              <p>
                Requires Cue2Code Bridge to reach Local Ollama (127.0.0.1 or
                localhost) in both local and hosted sessions. Remote endpoints
                such as Ollama Cloud and OpenRouter do not need the extension.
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
                localOllamaConnection.kind !== "ready" &&
                onOpenExtensionSetup && (
                  <Button
                    className="button primary"
                    onClick={() => onOpenExtensionSetup("access")}
                    disabled={busy}
                  >
                    Allow access <ArrowRight size={16} />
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
      </div>
      {extensionDown || extension.presence === "checking" ? (
        <p className="connections-more-note">
          Allowed connections (LeetCode, Advent of Code, Systems Check, and
          Local Ollama) appear here once Cue2Code Bridge is connected and
          granted access.
        </p>
      ) : unallowedSites.length > 0 ? (
        <div className="connections-more">
          <p className="connections-more-note">
            {allowedCount === 0
              ? "No sites or local AI endpoints are allowed in Cue2Code Bridge yet."
              : `Not yet allowed in extension: ${joinNames(unallowedSites.map((s) => s.name))}.`}
          </p>
          {onOpenExtensionSetup && (
            <Button
              className={
                allowedCount === 0 ? "button primary" : "button secondary"
              }
              onClick={() => onOpenExtensionSetup("access")}
              disabled={busy}
            >
              Add more <ArrowRight size={16} />
            </Button>
          )}
        </div>
      ) : null}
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
