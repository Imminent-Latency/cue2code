"use client";
import { Button, Panel } from "./ui";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  Clock3,
  Link2,
  RotateCcw,
  Snowflake,
} from "lucide-react";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import type { AocConnection } from "@/lib/aoc-bridge";
// Settings › Connections. Pure view: all state and side effects stay in Workspace.
export type ConnectionsViewProps = {
  connection: BridgeConnection;
  aocConnection?: AocConnection;
  busy: boolean;
  onBridgeAction: () => void;
  onRecheckBridge: () => void;
  onAocBridgeAction?: () => void;
  onRecheckAocBridge?: () => void;
};

export default function ConnectionsView({
  connection, aocConnection, busy, onBridgeAction, onRecheckBridge, onAocBridgeAction, onRecheckAocBridge,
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
  const bridgeAction = () => {
    onBridgeAction();
    if (sharedBridgeIssue) (onRecheckAocBridge ?? onAocBridgeAction)?.();
  };
  return (
    <div className="settings-subpage connections-page">
      <p className="subpage-description">
        Connect LeetCode or Advent of Code when you want to practice with that site. Both sign-ins are optional.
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
              <li>Refresh this page in the same regular (non-incognito) browser window to check the connection. Sign in to a site when you want its personal features.</li>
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
                  label="Cue2Code Bridge required"
                  detail="Follow the extension setup above, then enable access to Advent of Code."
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
