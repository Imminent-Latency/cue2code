"use client";
import type { ReactNode } from "react";
import { ArrowUpRight, Bot, RotateCcw } from "lucide-react";
import { Button, Panel, SectionSwitch } from "./ui";
import { ConnectionLine } from "./connections-view";
import OpenAiProvidersCard from "./openai-providers-card";
import type { LocalOllamaConnection } from "@/lib/local-ollama-bridge";

export type AiSettingsSection = "models" | "providers";

const AI_SETTINGS_SECTIONS: { value: AiSettingsSection; label: string }[] = [
  { value: "models", label: "Models" },
  { value: "providers", label: "Providers" },
];

// Settings › AI. Model choices and the runtimes they come from are two views
// behind one level-3 switch, so neither grows far past a screen. Both stay
// mounted: unsaved model edits survive a look at Providers. Without provider
// controls (managed AI) there is one view and no switch.
export function AiSettingsSections({
  section,
  onSectionChange,
  models,
  providers,
}: {
  section: AiSettingsSection;
  onSectionChange: (section: AiSettingsSection) => void;
  models: ReactNode;
  providers?: ReactNode;
}) {
  const active = providers ? section : "models";
  return (
    <div className="settings-subpage ai-settings">
      {providers && (
        <SectionSwitch
          aria-label="AI settings view"
          value={active}
          onChange={onSectionChange}
          data={AI_SETTINGS_SECTIONS}
        />
      )}
      <div hidden={active !== "models"}>{models}</div>
      {providers && <div hidden={active !== "providers"}>{providers}</div>}
    </div>
  );
}

export function AiConnections({
  agentStatus,
  localOllamaConnection,
  busy,
  onRefreshRuntimes,
  onOpenExtensionSetup,
  onRecheckExtension,
}: {
  agentStatus: any;
  localOllamaConnection?: LocalOllamaConnection;
  busy: boolean;
  onRefreshRuntimes: () => void;
  onOpenExtensionSetup?: () => void;
  onRecheckExtension?: () => void;
}) {
  return (
    <div className="connections-page">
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
                  label={`${p.name} · ${p.signedIn ? "Connected" : p.id === "openai-compat" ? (p.transport === "Local via Cue2Code Bridge" ? "Extension setup or enable needed" : "API key needed") : "Sign-in needed"}`}
                  detail={
                    p.transport === "Local via Cue2Code Bridge" ||
                    /extension/i.test(String(p.transport ?? "")) ||
                    p.id === "acp-companion"
                      ? `${p.detail}${/Cue2Code Bridge/i.test(String(p.detail)) ? "" : " (Requires Cue2Code Bridge extension)"}`
                      : p.detail
                  }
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
              {agentStatus?.signedIn ? (
                <>
                  Refresh runtimes <RotateCcw size={16} />
                </>
              ) : (
                <>
                  Sign in with ChatGPT <ArrowUpRight size={16} />
                </>
              )}
            </Button>
          </div>
        </Panel>
        <OpenAiProvidersCard
          localOllamaConnection={localOllamaConnection}
          onProvidersChanged={onRefreshRuntimes}
          onOpenExtensionSetup={onOpenExtensionSetup}
          onRecheckExtension={onRecheckExtension}
        />
      </div>
    </div>
  );
}
