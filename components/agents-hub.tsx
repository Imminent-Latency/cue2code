"use client";
import { useCallback, useEffect, useState } from "react";
import { Button, Select } from "@mantine/core";
import {
  Activity,
  Award,
  BookOpenCheck,
  ChevronRight,
  Compass,
  MessagesSquare,
  ShieldCheck,
  SlidersHorizontal,
  Target,
} from "lucide-react";
import CoachMemory, {
  COACH_MEMORY_SECTION_LABELS,
  type CoachMemorySection,
} from "./coach-memory";
import { WorkflowTracesView } from "./agent-diagnostics";
import UsageDiagnostics from "./usage-diagnostics";
import ReviewFlags from "./review-flags";
import { AiFeedbackView } from "./feedback";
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
  extractRunTotalTokens,
  formatCompactTokens,
  formatDurationMs,
  getAgentDefinition,
  stageMeta,
  summarizeAgentUsage,
  workflowMeta,
  type AgentId,
} from "@/lib/agent-workflow-graph";

export type AgentsTab = "agents" | "workflows" | "usage" | "flags" | "feedback";
export const AGENTS_TAB_LABELS: Record<AgentsTab, string> = {
  agents: "Agents",
  workflows: "Workflows",
  usage: "Usage",
  flags: "Reports",
  feedback: "AI feedback",
};

const AGENT_ICONS: Record<AgentId, typeof MessagesSquare> = {
  coach: MessagesSquare,
  auditor: ShieldCheck,
  focused: Target,
  reference: BookOpenCheck,
  evaluator: Award,
  planner: Compass,
};

const shortTime = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

// Cards show the model's own name; the provider path is in the title and in
// the detail panel's configuration line.
const modelName = (model: string) => model.split("/").pop() || model;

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
  onSelectFlag?: (id: string) => void;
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
  onSelectFlag,
  onOpenAttempt,
  onConfigureModels,
}: AgentsHubProps) {
  const [selectedAgent, setSelectedAgent] = useState<AgentId>("coach");
  const [coachSection, setCoachSection] = useState<
    "overview" | CoachMemorySection
  >("overview");
  const [agentSettings, setAgentSettings] = useState<AgentSettingsDto>();
  const [usageSummary, setUsageSummary] = useState<UsageSummary>();
  const [recentByAgent, setRecentByAgent] = useState<
    Partial<Record<AgentId, RecentListing>>
  >({});
  const [workflowFilterRoles, setWorkflowFilterRoles] = useState<string[]>([]);
  const [workflowFilterKey, setWorkflowFilterKey] = useState(0);
  const [usageScope, setUsageScope] = useState<"active" | "all">("active");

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
    const params = def.recentKind
      ? new URLSearchParams({ kind: def.recentKind })
      : new URLSearchParams({
          roots: "1",
          roles: def.workflowRoles.join(","),
        });
    const res: RecentListing = await api(`/api/diagnostics?${params}`);
    setRecentByAgent((prev) => ({ ...prev, [agentId]: res }));
  }, []);

  useEffect(() => {
    setCoachSection("overview");
  }, [selectedAgent]);

  useEffect(() => {
    if (tab !== "agents") return;
    let live = true;
    const def = getAgentDefinition(selectedAgent);
    const params = def.recentKind
      ? new URLSearchParams({ kind: def.recentKind })
      : new URLSearchParams({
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
  const selectedModel =
    agentSettings?.features?.[selectedDef.primaryFeatureId]?.model;
  const selectedStats = summarizeAgentUsage(
    thirtyDayWindow,
    selectedAgent,
    usageScope === "active" && selectedModel ? selectedModel : undefined,
  );
  const selectedAllStats = summarizeAgentUsage(thirtyDayWindow, selectedAgent);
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
          { value: "feedback", label: AGENTS_TAB_LABELS.feedback },
        ]}
      >
        <PageTabPanel value="agents">
          <div className="agents-roster-shell">
            <div className="agents-roster-toolbar">
              <Select
                aria-label="Agent usage scope"
                className="diag-filter diag-filter-wide"
                size="xs"
                allowDeselect={false}
                value={usageScope}
                onChange={(v) => v && setUsageScope(v as "active" | "all")}
                data={[
                  { value: "active", label: "Current model (30d)" },
                  { value: "all", label: "All models (30d)" },
                ]}
              />
              <span className="agents-roster-hint">
                Tokens split as uncached in · cache hit · out
              </span>
            </div>
            <div
              className="agent-roster"
              role="radiogroup"
              aria-label="Platform agents"
            >
              {AGENT_ROSTER.map((agent) => {
                const Icon = AGENT_ICONS[agent.id];
                const isSelected = selectedAgent === agent.id;
                const choice =
                  agentSettings?.features?.[agent.primaryFeatureId];
                const activeModel = choice?.model;
                const stats = summarizeAgentUsage(
                  thirtyDayWindow,
                  agent.id,
                  usageScope === "active" && activeModel
                    ? activeModel
                    : undefined,
                );
                const allModelStats = summarizeAgentUsage(
                  thirtyDayWindow,
                  agent.id,
                );
                const earlierLine =
                  usageScope === "active" &&
                  activeModel &&
                  allModelStats.calls > stats.calls
                    ? ` (All models: ${allModelStats.calls} calls, ${allModelStats.totalTokens.toLocaleString()} tok)`
                    : "";
                const footTitle =
                  stats.totalTokens > 0
                    ? `${stats.uncachedInputTokens.toLocaleString()} uncached input · ${stats.cachedInputTokens.toLocaleString()} cache hit · ${stats.outputTokens.toLocaleString()} output${earlierLine}`
                    : `Last 30 days${earlierLine}`;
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
                        <Icon size={16} />
                      </span>
                      <div className="agent-card-title-group">
                        <h3>{agent.name}</h3>
                        <p>{agent.tagline}</p>
                        <span
                          className={`agent-card-model${choice ? "" : " is-baseline"}`}
                          title={
                            choice
                              ? `${choice.model} · ${choice.effort} effort`
                              : undefined
                          }
                        >
                          {choice
                            ? `${modelName(choice.model)} · ${choice.effort}`
                            : "Baseline"}
                        </span>
                      </div>
                    </div>
                    <div className="agent-card-foot" title={footTitle}>
                      <div className="agent-card-foot-top">
                        <span>
                          {usageScope === "active" && activeModel
                            ? "Model 30d"
                            : "All 30d"}
                          : {stats.calls}{" "}
                          {stats.calls === 1 ? "call" : "calls"}
                        </span>
                        <span>
                          {stats.totalTokens > 0
                            ? `${formatCompactTokens(stats.totalTokens)} tok`
                            : "No usage"}
                        </span>
                      </div>
                      {stats.totalTokens > 0 ? (
                        <span className="agent-card-tok-split">
                          {formatCompactTokens(stats.uncachedInputTokens)} in ·{" "}
                          {formatCompactTokens(stats.cachedInputTokens)} cached ·{" "}
                          {formatCompactTokens(stats.outputTokens)} out
                        </span>
                      ) : (
                        usageScope === "active" &&
                        activeModel &&
                        allModelStats.calls > 0 && (
                          <span className="agent-card-tok-split">
                            {allModelStats.calls}{" "}
                            {allModelStats.calls === 1 ? "call" : "calls"} (
                            {formatCompactTokens(allModelStats.totalTokens)} tok)
                            on earlier models
                          </span>
                        )
                      )}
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
                  <h3>{selectedDef.name}</h3>
                  <p>{selectedDef.description}</p>
                  <ul
                    className="agent-detail-meta"
                    aria-label={`${selectedDef.name} configuration`}
                  >
                    {selectedDef.featureIds.map((fid) => {
                      const f = agentFeatures.find((item) => item.id === fid);
                      const choice = agentSettings?.features?.[fid];
                      return (
                        <li key={fid}>
                          <span className="agent-detail-meta-label">
                            {f?.label ?? fid}
                          </span>{" "}
                          {choice
                            ? `${choice.model} (${choice.effort})`
                            : "Baseline"}
                        </li>
                      );
                    })}
                    {selectedAgent === "coach" &&
                      (
                        [
                          ["Solving analysis", background.solvingAnalysis],
                          ["Pre-intake review", background.preIntakeReview],
                        ] as const
                      ).map(([label, on]) => (
                        <li key={label}>
                          <span className="agent-detail-meta-label">
                            {label}
                          </span>{" "}
                          <span className={on ? "is-on" : "is-off"}>
                            {on ? "On" : "Off"}
                          </span>
                        </li>
                      ))}
                  </ul>
                </div>
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<Activity size={14} />}
                  onClick={() => openWorkflowsForAgent(selectedAgent)}
                >
                  Inspect workflows
                </Button>
              </div>

              {selectedDef.hasMemory && (
                <SectionSwitch
                  aria-label="Coach sections"
                  value={coachSection}
                  onChange={setCoachSection}
                  data={[
                    { value: "overview", label: "Overview" },
                    ...(["preferences", "evidence", "used"] as const).map(
                      (v) => ({
                        value: v,
                        label: COACH_MEMORY_SECTION_LABELS[v],
                      }),
                    ),
                  ]}
                />
              )}

              {selectedDef.hasMemory && coachSection !== "overview" ? (
                <CoachMemory
                  onOpen={onOpenAttempt}
                  embedded
                  section={coachSection}
                />
              ) : (
                <div className="agent-overview-body">
                  <div className="agent-overview-grid">
                    <div className="agent-stats-strip">
                      <div className="usage-stat">
                        <span className="usage-stat-label">Calls (30d)</span>
                        <strong className="usage-stat-value">
                          {selectedStats.calls.toLocaleString()}
                        </strong>
                        <span className="usage-stat-detail">
                          {selectedStats.calls === 0
                            ? usageScope === "active" &&
                              selectedModel &&
                              selectedAllStats.calls > 0
                              ? `${selectedAllStats.calls} on earlier models`
                              : "No calls in 30 days"
                            : `${selectedStats.successRate}% succeeded${
                                selectedStats.failedCalls > 0
                                  ? ` · ${selectedStats.failedCalls} failed`
                                  : ""
                              }`}
                        </span>
                      </div>
                      <div
                        className="usage-stat"
                        title={
                          selectedStats.totalTokens > 0
                            ? `${selectedStats.uncachedInputTokens.toLocaleString()} uncached input · ${selectedStats.cachedInputTokens.toLocaleString()} cache hit · ${selectedStats.outputTokens.toLocaleString()} output${
                                selectedStats.reasoningTokens > 0
                                  ? ` (${selectedStats.reasoningTokens.toLocaleString()} reasoning)`
                                  : ""
                              }`
                            : undefined
                        }
                      >
                        <span className="usage-stat-label">Tokens (30d)</span>
                        <strong className="usage-stat-value">
                          {formatCompactTokens(selectedStats.totalTokens)}
                        </strong>
                        <span className="usage-stat-detail">
                          {selectedStats.totalTokens > 0
                            ? `${formatCompactTokens(selectedStats.uncachedInputTokens)} in · ${formatCompactTokens(selectedStats.cachedInputTokens)} cached · ${formatCompactTokens(selectedStats.outputTokens)} out`
                            : "No tokens in 30 days"}
                        </span>
                      </div>
                      <div className="usage-stat">
                        <span className="usage-stat-label">Cache hits</span>
                        <strong className="usage-stat-value">
                          {selectedStats.calls > 0
                            ? `${selectedStats.cacheHitRate}%`
                            : "—"}
                        </strong>
                        <span className="usage-stat-detail">
                          {selectedStats.calls > 0
                            ? `${formatCompactTokens(selectedStats.cachedInputTokens)} of ${formatCompactTokens(selectedStats.inputTokens)} input`
                            : "No input yet"}
                        </span>
                      </div>
                      <div className="usage-stat">
                        <span className="usage-stat-label">Avg latency</span>
                        <strong className="usage-stat-value">
                          {selectedStats.calls > 0
                            ? formatDurationMs(selectedStats.avgDurationMs)
                            : "—"}
                        </strong>
                        <span className="usage-stat-detail">
                          {selectedStats.calls > 0
                            ? `${formatDurationMs(selectedStats.durationMs)} total`
                            : "No timings yet"}
                        </span>
                      </div>
                    </div>
                    <AgentBlueprintGraphic agentId={selectedAgent} />
                  </div>

                  <div className="agent-recent-section">
                    <div className="agent-recent-head">
                      <h4>
                        Recent {selectedDef.name.toLowerCase()}{" "}
                        {selectedDef.recentKind ? "runs" : "workflows"}
                      </h4>
                      <button
                        type="button"
                        className="agent-view-all-link"
                        onClick={() => openWorkflowsForAgent(selectedAgent)}
                      >
                        Open in Workflows <ChevronRight size={14} />
                      </button>
                    </div>
                    {!selectedRecent && (
                      <p className="usage-empty">
                        Loading recent{" "}
                        {selectedDef.recentKind ? "runs" : "workflows"}…
                      </p>
                    )}
                    {selectedRecent && selectedRecent.runs.length === 0 && (
                      <p className="usage-empty">
                        No recorded{" "}
                        {selectedDef.recentKind ? "runs" : "workflows"} for{" "}
                        {selectedDef.name} yet.
                      </p>
                    )}
                    {selectedRecent && selectedRecent.runs.length > 0 && (
                      <div className="agent-recent-list">
                        {selectedRecent.runs.slice(0, 5).map((run) => {
                          const isStageRun = Boolean(selectedDef.recentKind);
                          const fam = isStageRun
                            ? undefined
                            : selectedRecent.familySummaries?.[run.rootId];
                          const label = isStageRun
                            ? stageMeta(run).label
                            : workflowMeta(run.role).label;
                          const runTokens = isStageRun
                            ? extractRunTotalTokens(run.usage)
                            : 0;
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
                                <strong>{label}</strong>
                                <span className="agent-recent-meta">
                                  {shortTime(run.startedAt)} ·{" "}
                                  {formatDurationMs(elapsedMs(run))}
                                  {isStageRun && run.model
                                    ? ` · ${run.model}`
                                    : ""}
                                  {isStageRun && runTokens > 0
                                    ? ` · ${formatCompactTokens(runTokens)} tok`
                                    : ""}
                                  {fam
                                    ? ` · ${fam.runCount} ${fam.runCount === 1 ? "step" : "steps"}`
                                    : ""}
                                  {fam && fam.totalTokens > 0
                                    ? ` · ${formatCompactTokens(fam.totalTokens)} tok`
                                    : ""}
                                </span>
                              </div>
                              <div className="agent-recent-right">
                                <span
                                  className={`agent-run-status is-${run.status}`}
                                >
                                  {run.status}
                                </span>
                                <ChevronRight size={16} />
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
          <ReviewFlags initialId={initialFlagId} onSelect={onSelectFlag} />
        </PageTabPanel>

        <PageTabPanel value="feedback">
          <AiFeedbackView />
        </PageTabPanel>
      </PageTabs>
    </div>
  );
}
