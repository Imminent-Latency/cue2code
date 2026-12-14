"use client";
import { Button, Panel } from "./ui";
import ExtensionUpdateStatus from "./extension-update";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock3,
  Link2,
  Puzzle,
  RotateCcw,
  Snowflake,
} from "lucide-react";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import type { AocConnection } from "@/lib/aoc-bridge";
import { deriveExtensionSetup } from "@/lib/extension-setup";
// Settings › Connections. Pure view: all state and side effects stay in Workspace.
export type ConnectionsViewProps = {
  connection: BridgeConnection;
  aocConnection?: AocConnection;
  busy: boolean;
  onBridgeAction: () => void;
  onRecheckBridge: () => void;
  onAocBridgeAction?: () => void;
  onRecheckAocBridge?: () => void;
  /** Opens the step-by-step extension setup. */
  onOpenExtensionSetup?: () => void;
};

export default function ConnectionsView({
  connection, aocConnection, busy, onBridgeAction, onRecheckBridge, onAocBridgeAction, onRecheckAocBridge,
  onOpenExtensionSetup,
}: ConnectionsViewProps) {
  const extension = deriveExtensionSetup(connection, aocConnection);
  // LeetCode and Advent of Code share one extension. While it cannot be reached
  // the extension card says so once, with the setup link and one retry that
  // re-checks both; the site cards only say what they are waiting for.
  const extensionDown =
    extension.presence === "missing" ||
    extension.presence === "unsupported" ||
    extension.presence === "blocked";
  const recheckExtension = () => {
    onRecheckBridge();
    onRecheckAocBridge?.();
  };
  return (
    <div className="settings-subpage connections-page">
      <p className="subpage-description">
        Connect LeetCode or Advent of Code when you want to practice with that site. Both sign-ins are optional.
      </p>
      <div className="connections-list">
        <Panel className="panel connection-card">
          <span className="connection-icon" aria-hidden="true">
            <Puzzle size={16} />
          </span>
          <div className="connection-main">
            <h2>Browser extension</h2>
            <p>
              Cue2Code Bridge reaches LeetCode and Advent of Code through your
              browser. Your logins stay in the browser.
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
                onClick={onOpenExtensionSetup}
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
