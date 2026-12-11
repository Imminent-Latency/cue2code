"use client";
import { ArrowUpRight, Bot } from "lucide-react";
import { Button, Panel } from "./ui";
import { ConnectionLine } from "./connections-view";
import OpenAiProvidersCard from "./openai-providers-card";

export function AiConnections({
  agentStatus,
  busy,
  onRefreshRuntimes,
}: {
  agentStatus: any;
  busy: boolean;
  onRefreshRuntimes: () => void;
}) {
  return (
    <div className="connections-list">
      <Panel className="panel connection-card">
        <span className="connection-icon" aria-hidden="true">
          <Bot size={16} />
        </span>
        <div className="connection-main">
          <h2>AI learning team</h2>
          <p>Check the availability of your configured AI providers.</p>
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
        </div>
      </Panel>
      <OpenAiProvidersCard onProvidersChanged={onRefreshRuntimes} />
    </div>
  );
}
