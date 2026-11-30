"use client";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button } from "@mantine/core";
import {
  Activity,
  Award,
  BookOpenCheck,
  Brain,
  ChevronRight,
  Compass,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import CoachMemory from "./coach-memory";
import { WorkflowTracesView } from "./agent-diagnostics";
import UsageDiagnostics from "./usage-diagnostics";
import ReviewFlags from "./review-flags";
import { AgentBlueprintGraphic } from "./workflow-trace-visuals";
import { PageHeader, PageTabPanel, PageTabs, SectionSwitch } from "./ui";
import { api } from "@/lib/browser";
import {
  agentFeatures,
  resolveBackgroundSettings,
  type AgentSettings as AgentSettingsDto,
} from "@/lib/agent-settings";
import type {
  TraceRun,
  UsageSummary,
  WorkflowFamilySummary,
} from "@/lib/agent-trace-types";
import {
  AGENT_ROSTER,
  formatCompactTokens,
  formatDurationMs,
  getAgentDefinition,
  summarizeAgentUsage,
  workflowMeta,
  type AgentId,
} from "@/lib/agent-workflow-graph";

export type AgentsTab = "agents" | "workflows" | "usage" | "flags";
export const AGENTS_TAB_LABELS: Record<AgentsTab, string> = {
  agents: "Agents",
  workflows: "Workflows",
  usage: "Usage",
  flags: "Review flags",
};

const AGENT_ICONS: Record<AgentId, typeof Sparkles> = {
  coach: Sparkles,
  reference: BookOpenCheck,
  planner: Compass,
  evaluator: Award,
};

const shortTime = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const elapsedMs = (r: TraceRun) =>
  Math.max(0, (r.endedAt ?? Date.now()) - r.startedAt);

type RecentListing = {
  runs: TraceRun[];
  familySummaries?: Record<string, WorkflowFamilySummary>;
};

export type AgentsHubProps = {
  tab: AgentsTab;
  onTabChange: (tab: AgentsTab) => void;
  profileName?: string;
  initialTraceId?: string;
  onSelectTrace?: (id: string) => void;
  initialFlagId?: string;
  onOpenAttempt: (id: string) => void;
  onConfigureModels: () => void;
};

export default function AgentsHub({
  tab,
  onTabChange,
  profileName,
  initialTraceId,
  onSelectTrace,
  initialFlagId,
  onOpenAttempt,
  onConfigureModels,
}: AgentsHubProps) {
  const [selectedAgent, setSelectedAgent] = useState<AgentId>("coach");
  const [coachSection, setCoachSection] = useState<"overview" | "memory">(
    "overview",
  );
  const [agentSettings, setAgentSettings] = useState<AgentSettingsDto>();
  const [usageSummary, setUsageSummary] = useState<UsageSummary>();
  const [recentByAgent, setRecentByAgent] = useState<
    Partial<Record<AgentId, RecentListing>>
  >({});
  const [workflowFilterRoles, setWorkflowFilterRoles] = useState<string[]>([]);
  const [workflowFilterKey, setWorkflowFilterKey] = useState(0);

  useEffect(() => {
    let live = true;
    void Promise.all([
      api("/api/agent/settings").catch(() => undefined),
      api("/api/diagnostics?usage=1&mode=all").catch(() => undefined),
    ]).then(([settingsRes, usageRes]) => {
      if (!live) return;
      if (settingsRes?.settings) setAgentSettings(settingsRes.settings);
      if (usageRes) setUsageSummary(usageRes);
    });
    return () => {
      live = false;
    };
  }, []);

  const loadRecent = useCallback(async (agentId: AgentId) => {
    const def = getAgentDefinition(agentId);
    const params = new URLSearchParams({
      roots: "1",
      roles: def.workflowRoles.join(","),
    });
    const res: RecentListing = await api(`/api/diagnostics?${params}`);
    setRecentByAgent((prev) => ({ ...prev, [agentId]: res }));
  }, []);

  useEffect(() => {
    if (tab !== "agents") return;
    let live = true;
    const def = getAgentDefinition(selectedAgent);
    const params = new URLSearchParams({
      roots: "1",
      roles: def.workflowRoles.join(","),
    });
    void api(`/api/diagnostics?${params}`)
      .then((res: RecentListing) => {
        if (live) {
          setRecentByAgent((prev) => ({ ...prev, [selectedAgent]: res }));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [tab, selectedAgent, loadRecent]);

  const thirtyDayWindow = usageSummary?.windows.find(
    (w) => w.windowKey === "last30d",
  );
  const selectedDef = getAgentDefinition(selectedAgent);
  const selectedStats = summarizeAgentUsage(thirtyDayWindow, selectedAgent);
  const selectedRecent = recentByAgent[selectedAgent];
  const background = resolveBackgroundSettings(agentSettings);

  const openWorkflowsForAgent = (agentId: AgentId, traceId?: string) => {
    const def = getAgentDefinition(agentId);
    setWorkflowFilterRoles([...def.workflowRoles]);
    setWorkflowFilterKey((k) => k + 1);
    if (traceId) onSelectTrace?.(traceId);
    onTabChange("workflows");
  };

  return (
    <div className="page-content agents-hub-page">
      <PageHeader
        title="Agents"
        description={
          profileName
            ? `Inspect your AI agents, Coach memory, workflow execution traces, and token usage for ${profileName}.`
            : "Inspect your AI agents, Coach memory, workflow execution traces, and token usage."
        }
        actions={
          <Button
            variant="default"
            size="xs"
            leftSection={<SlidersHorizontal size={14} />}
            onClick={onConfigureModels}
          >
            Configure models
          </Button>
        }
      />
      <PageTabs
        aria-label="Agents sections"
        value={tab}
        onChange={onTabChange}
        tabs={[
          { value: "agents", label: AGENTS_TAB_LABELS.agents },
          { value: "workflows", label: AGENTS_TAB_LABELS.workflows },
          { value: "usage", label: AGENTS_TAB_LABELS.usage },
          { value: "flags", label: AGENTS_TAB_LABELS.flags },
        ]}
      >
        <PageTabPanel value="agents">
          <div className="agents-roster-shell">
            <div
              className="agent-roster"
              role="radiogroup"
              aria-label="Platform agents"
            >
              {AGENT_ROSTER.map((agent) => {
                const Icon = AGENT_ICONS[agent.id];
                const isSelected = selectedAgent === agent.id;
                const choice = agentSettings?.features?.[agent.primaryFeatureId];
                const stats = summarizeAgentUsage(thirtyDayWindow, agent.id);
                return (
                  <div
                    key={agent.id}
                    className={`agent-card${isSelected ? " is-selected" : ""}`}
                    role="radio"
                    aria-checked={isSelected}
                    tabIndex={0}
                    onClick={() => setSelectedAgent(agent.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedAgent(agent.id);
                      }
                    }}
                  >
                    <div className="agent-card-head">
                      <span className="agent-card-icon">
                        <Icon size={17} />
                      </span>
                      <div className="agent-card-title-group">
                        <h3>{agent.name}</h3>
                        <p>{agent.tagline}</p>
                      </div>
                    </div>
                    <div className="agent-card-meta">
                      {choice ? (
                        <Badge size="xs" variant="light" color="teal">
                          {choice.model} · {choice.effort}
                        </Badge>
                      ) : (
                        <Badge size="xs" variant="light" color="gray">
                          Baseline
                        </Badge>
                      )}
                      {agent.hasMemory && (
                        <button
                          type="button"
                          className="agent-memory-shortcut"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedAgent("coach");
                            setCoachSection("memory");
                          }}
                        >
                          <Brain size={12} /> Memory
                        </button>
                      )}
                    </div>
                    <div className="agent-card-foot">
                      <span>30d: {stats.calls} calls</span>
                      <span>
                        {stats.totalTokens > 0
                          ? `${formatCompactTokens(stats.totalTokens)} tok`
                          : "No usage"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <section
              className="agent-detail-panel"
              aria-label={`${selectedDef.name} workspace`}
            >
              <div className="agent-detail-head">
                <div className="agent-detail-title">
                  <div className="agent-detail-title-row">
                    <h3>{selectedDef.name}</h3>
                    {selectedDef.featureIds.map((fid) => {
                      const f = agentFeatures.find((item) => item.id === fid);
                      const choice = agentSettings?.features?.[fid];
                      return (
                        <Badge key={fid} size="sm" variant="light" color="gray">
                          {f?.label ?? fid}
                          {choice ? `: ${choice.model} (${choice.effort})` : ""}
                        </Badge>
                      );
                    })}
                  </div>
                  <p>{selectedDef.description}</p>
                </div>
                <div className="agent-detail-actions">
                  {selectedDef.hasMemory && (
                    <Button
                      size="xs"
                      variant={
                        coachSection === "memory" ? "filled" : "default"
                      }
                      color={coachSection === "memory" ? "teal" : undefined}
                      leftSection={<Brain size={14} />}
                      onClick={() =>
                        setCoachSection((s) =>
                          s === "memory" ? "overview" : "memory",
                        )
                      }
                    >
                      {coachSection === "memory"
                        ? "Back to overview"
                        : "Coach memory"}
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<Activity size={14} />}
                    onClick={() => openWorkflowsForAgent(selectedAgent)}
                  >
                    Inspect workflows
                  </Button>
                </div>
              </div>

              {selectedAgent === "coach" && (
                <div className="agent-coach-switch-bar">
                  <SectionSwitch
                    aria-label="Coach sections"
                    value={coachSection}
                    onChange={setCoachSection}
                    data={[
                      { value: "overview", label: "Overview & workflows" },
                      { value: "memory", label: "Memory" },
                    ]}
                  />
                  {coachSection === "overview" && (
                    <div className="agent-bg-pills">
                      <Badge
                        size="sm"
                        variant="light"
                        color={background.solvingAnalysis ? "teal" : "gray"}
                      >
                        Solving analysis:{" "}
                        {background.solvingAnalysis ? "On" : "Off"}
                      </Badge>
                      <Badge
                        size="sm"
                        variant="light"
                        color={background.preIntakeReview ? "teal" : "gray"}
                      >
                        Pre-intake review:{" "}
                        {background.preIntakeReview ? "On" : "Off"}
                      </Badge>
                    </div>
                  )}
                </div>
              )}

              {selectedAgent === "coach" && coachSection === "memory" ? (
                <CoachMemory onOpen={onOpenAttempt} embedded />
              ) : (
                <div className="agent-overview-body">
                  <div className="agent-stats-strip">
                    <div className="usage-stat">
                      <span className="usage-stat-label">Calls (30d)</span>
                      <strong className="usage-stat-value">
                        {selectedStats.calls.toLocaleString()}
                      </strong>
                      <span className="usage-stat-detail">
                        {selectedStats.successRate}% succeeded
                        {selectedStats.failedCalls > 0
                          ? ` · ${selectedStats.failedCalls} failed`
                          : ""}
                      </span>
                    </div>
                    <div className="usage-stat">
                      <span className="usage-stat-label">Tokens (30d)</span>
                      <strong className="usage-stat-value">
                        {formatCompactTokens(selectedStats.totalTokens)}
                      </strong>
                      <span className="usage-stat-detail">
                        {formatCompactTokens(selectedStats.inputTokens)} in ·{" "}
                        {formatCompactTokens(selectedStats.outputTokens)} out
                      </span>
                    </div>
                    <div className="usage-stat">
                      <span className="usage-stat-label">Cache efficiency</span>
                      <strong className="usage-stat-value">
                        {selectedStats.cacheHitRate}%
                      </strong>
                      <span className="usage-stat-detail">
                        {formatCompactTokens(selectedStats.cachedInputTokens)}{" "}
                        cached input
                      </span>
                    </div>
                    <div className="usage-stat">
                      <span className="usage-stat-label">Avg latency</span>
                      <strong className="usage-stat-value">
                        {selectedStats.calls > 0
                          ? formatDurationMs(selectedStats.avgDurationMs)
                          : "-"}
                      </strong>
                      <span className="usage-stat-detail">
                        {formatDurationMs(selectedStats.durationMs)} total
                      </span>
                    </div>
                  </div>

                  <AgentBlueprintGraphic agentId={selectedAgent} />

                  <div className="agent-recent-section">
                    <div className="agent-recent-head">
                      <h4>Recent {selectedDef.name.toLowerCase()} workflows</h4>
                      <button
                        type="button"
                        className="agent-view-all-link"
                        onClick={() => openWorkflowsForAgent(selectedAgent)}
                      >
                        Open in Workflows <ChevronRight size={14} />
                      </button>
                    </div>
                    {!selectedRecent && (
                      <p className="usage-empty">Loading recent workflows…</p>
                    )}
                    {selectedRecent && selectedRecent.runs.length === 0 && (
                      <p className="usage-empty">
                        No recorded workflows for {selectedDef.name} yet.
                      </p>
                    )}
                    {selectedRecent && selectedRecent.runs.length > 0 && (
                      <div className="agent-recent-list">
                        {selectedRecent.runs.slice(0, 5).map((run) => {
                          const fam =
                            selectedRecent.familySummaries?.[run.rootId];
                          const meta = workflowMeta(run.role);
                          return (
                            <button
                              type="button"
                              key={run.id}
                              className="agent-recent-row"
                              onClick={() =>
                                openWorkflowsForAgent(selectedAgent, run.id)
                              }
                            >
                              <div className="agent-recent-main">
                                <strong>{meta.label}</strong>
                                <span>
                                  {shortTime(run.startedAt)} ·{" "}
                                  {formatDurationMs(elapsedMs(run))}
                                  {fam
                                    ? ` · ${fam.runCount} ${fam.runCount === 1 ? "step" : "steps"}`
                                    : ""}
                                  {fam && fam.totalTokens > 0
                                    ? ` · ${formatCompactTokens(fam.totalTokens)} tok`
                                    : ""}
                                </span>
                              </div>
                              <div className="agent-recent-right">
                                <Badge
                                  size="xs"
                                  variant="light"
                                  color={
                                    run.status === "succeeded"
                                      ? "teal"
                                      : run.status === "running"
                                        ? "blue"
                                        : "red"
                                  }
                                >
                                  {run.status}
                                </Badge>
                                <ChevronRight size={15} />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </section>
          </div>
        </PageTabPanel>

        <PageTabPanel value="workflows">
          <WorkflowTracesView
            profileName={profileName}
            initialId={initialTraceId}
            onSelect={onSelectTrace}
            initialWorkflowFilter={workflowFilterRoles}
            filterSyncKey={workflowFilterKey}
          />
        </PageTabPanel>

        <PageTabPanel value="usage">
          <UsageDiagnostics />
        </PageTabPanel>

        <PageTabPanel value="flags">
          <ReviewFlags initialId={initialFlagId} />
        </PageTabPanel>
      </PageTabs>
    </div>
  );
}
