"use client";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Group, Modal, Select, Stack } from "@mantine/core";
import { Download, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import ReviewFlags from "./review-flags";
import UsageDiagnostics from "./usage-diagnostics";
import { WorkflowTraceVisuals } from "./workflow-trace-visuals";
import { SectionSwitch } from "./ui";
import { useManagedToast } from "./overlay-toast";
import { api } from "@/lib/browser";
import {
  formatCompactTokens,
  stageMeta,
  workflowMeta,
  WORKFLOW_DEFINITIONS,
} from "@/lib/agent-workflow-graph";
import type {
  TraceRun,
  TraceDetail,
  TraceEvent,
  WorkflowFamilySummary,
} from "@/lib/agent-trace-types";
import QuestionReviewDetails from "./question-review-details";
import { questionReviewSchema } from "@/lib/question-review";
import { formatDuration } from "@/lib/timecode";
import CoachText from "./coach-text";

type Listing = {
  runs: TraceRun[];
  total: number;
  roles: string[];
  rootRoles?: string[];
  familySummaries?: Record<string, WorkflowFamilySummary>;
  retentionDays: number | null;
  warning: string | null;
};
const EVENT_BATCH = 10;
const AGENT_GROUP = "__agent-group";
const time = (at: number) => new Date(at).toLocaleString();
const shortTime = (at: number) =>
  new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
// Seconds with one decimal below a minute, timecode from a minute up.
const elapsed = (r: TraceRun) =>
  formatDuration((r.endedAt ?? Date.now()) - r.startedAt, { msBelow: 0 });
function State({ run, size }: { run: TraceRun; size?: "xs" | "sm" }) {
  return (
    <Badge
      size={size ?? "sm"}
      className="diag-status"
      color={
        run.status === "succeeded"
          ? "teal"
          : run.status === "running"
            ? "blue"
            : "red"
      }
      variant="light"
    >
      {run.status}
    </Badge>
  );
}
export type DiagnosticsTab = "runs" | "usage" | "flags";
export default function AgentDiagnostics({
  profileName,
  initialId,
  initialFlag,
  initialTab,
  onSelect,
  onTabChange,
}: {
  profileName?: string;
  initialId?: string;
  initialFlag?: string;
  initialTab?: DiagnosticsTab;
  onSelect?: (id: string) => void;
  onTabChange?: (tab: DiagnosticsTab) => void;
}) {
  const [tab, setTab] = useState<DiagnosticsTab>(
    initialTab ?? (initialFlag ? "flags" : "runs"),
  );
  return (
    <div className="settings-subpage diagnostic-tabs">
      <SectionSwitch
        aria-label="Diagnostics view"
        value={tab}
        onChange={(next) => {
          setTab(next);
          onTabChange?.(next);
        }}
        data={[
          { value: "runs", label: "Agent runs" },
          { value: "usage", label: "Usage" },
          { value: "flags", label: "Review flags" },
        ]}
      />
      {tab === "runs" && (
        <WorkflowTracesView
          profileName={profileName}
          initialId={initialId}
          onSelect={onSelect}
        />
      )}
      {tab === "usage" && <UsageDiagnostics />}
      {tab === "flags" && <ReviewFlags initialId={initialFlag} />}
    </div>
  );
}
export function WorkflowTracesView({
  profileName,
  initialId,
  onSelect,
  initialWorkflowFilter,
  filterSyncKey,
}: {
  profileName?: string;
  initialId?: string;
  onSelect?: (id: string) => void;
  initialWorkflowFilter?: string[];
  filterSyncKey?: number;
}) {
  const [listing, setListing] = useState<Listing>();
  const [detail, setDetail] = useState<TraceDetail>();
  const [selected, setSelectedState] = useState(initialId ?? "");
  const [viewMode, setViewMode] = useState<"workflows" | "all">("workflows");
  const [workflowRoles, setWorkflowRoles] = useState<string[]>(
    initialWorkflowFilter ?? [],
  );
  useEffect(() => {
    setSelectedState(initialId ?? "");
    if (initialId && (!filterSyncKey || filterSyncKey === 0)) {
      setWorkflowRoles([]);
    }
  }, [initialId]);
  useEffect(() => {
    if (filterSyncKey && filterSyncKey > 0) {
      setViewMode("workflows");
      setWorkflowRoles(initialWorkflowFilter ?? []);
      setOffset(0);
    }
  }, [filterSyncKey, initialWorkflowFilter]);
  function setSelected(id: string) {
    setSelectedState(id);
    onSelect?.(id);
  }
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [mode, setMode] = useState("");
  const [rawEvents, setRawEvents] = useState(false);
  const [showAllEvents, setShowAllEvents] = useState(false);
  useEffect(() => setShowAllEvents(false), [selected, rawEvents]);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"all" | "selected" | null>(null);
  const [retention, setRetention] = useState<string | null>(null);
  const load = useCallback(async () => {
    const params = new URLSearchParams({ offset: String(offset) });
    if (viewMode === "workflows") {
      params.set("roots", "1");
      if (workflowRoles.length > 0)
        params.set("roles", workflowRoles.join(","));
    } else if (role) {
      params.set("role", role);
    }
    if (status) params.set("status", status);
    if (mode) params.set("mode", mode);
    setListing(await api(`/api/diagnostics?${params}`));
  }, [offset, viewMode, workflowRoles, role, status, mode]);
  useEffect(() => {
    let live = true;
    const refresh = () => {
      void load().catch((e) => {
        if (live) setError(e.message);
      });
    };
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [load]);
  useEffect(() => {
    if (!selected) {
      setDetail(undefined);
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    setDetail((prev) => (prev?.run.id === selected ? prev : undefined));
    setError("");
    const refresh = async () => {
      try {
        const data: TraceDetail = await api(
          `/api/diagnostics?id=${selected}${rawEvents ? "&raw=1" : ""}`,
        );
        if (!live) return;
        setDetail(data);
        if (data.family.some((r) => r.status === "running"))
          timer = setTimeout(refresh, 2500);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    };
    void refresh();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [selected, rawEvents]);
  async function action(fn: () => Promise<void>) {
    setError("");
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function download(id?: string) {
    const data = await api(`/api/diagnostics?export=1${id ? `&id=${id}` : ""}`);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    const slug = String(profileName ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const suffix = slug && slug !== "default" ? `-${slug}` : "";
    const a = document.createElement("a");
    a.href = url;
    a.download = `cue2code-agent-traces${suffix}-${id ?? new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const activeFamily = detail?.family.some((r) => r.status === "running");
  const workflowOptions = (() => {
    const knownOrder = WORKFLOW_DEFINITIONS.map((d) => d.role);
    const seen = new Set<string>(listing?.rootRoles ?? []);
    const ordered: string[] = [];
    for (const r of knownOrder) {
      if (seen.has(r) || workflowRoles.includes(r)) {
        ordered.push(r);
        seen.delete(r);
      }
    }
    for (const r of seen) ordered.push(r);
    return ordered;
  })();
  const noRuns = listing?.runs.length === 0 && !selected;
  const isMultiRoleFilter =
    viewMode === "workflows" && workflowRoles.length > 1;
  const visibleEvents =
    detail && !showAllEvents
      ? detail.events.slice(0, EVENT_BATCH)
      : (detail?.events ?? []);
  const diagAlertMessage = error || listing?.warning || "";
  useManagedToast(
    "agent-diag-error",
    diagAlertMessage
      ? {
          variant: "error",
          role: "alert",
          contentKey: diagAlertMessage,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss diagnostics error",
          onDismiss: () => setError(""),
          content: diagAlertMessage,
        }
      : null,
  );
  return (
    <section className="diagnostics-page diag-view">
      <div className="diag-toolbar">
        <div className="diag-filter-row" role="group" aria-label="Filter runs">
          <SectionSwitch
            aria-label="Trace list granularity"
            value={viewMode}
            onChange={(next) => {
              setViewMode(next);
              setOffset(0);
            }}
            data={[
              { value: "workflows", label: "Workflows" },
              { value: "all", label: "All runs" },
            ]}
          />
          {viewMode === "workflows" && (
            <Select
              aria-label="Filter workflows by category"
              className="diag-filter diag-filter-wide"
              value={isMultiRoleFilter ? AGENT_GROUP : (workflowRoles[0] ?? "")}
              allowDeselect={false}
              data={[
                { value: "", label: "All workflows" },
                ...workflowOptions.map((wfRole) => ({
                  value: wfRole,
                  label: workflowMeta(wfRole).shortLabel,
                })),
                ...(isMultiRoleFilter
                  ? [
                      {
                        value: AGENT_GROUP,
                        label: `Agent group (${workflowRoles.length})`,
                      },
                    ]
                  : []),
              ]}
              onChange={(v) => {
                if (v === AGENT_GROUP) return;
                setWorkflowRoles(v ? [v] : []);
                setOffset(0);
              }}
            />
          )}
          {viewMode === "all" && (
            <Select
              aria-label="Agent"
              className="diag-filter diag-filter-wide"
              value={role || null}
              placeholder="All agents"
              clearable
              data={listing?.roles ?? []}
              onChange={(v) => {
                setRole(v ?? "");
                setOffset(0);
              }}
            />
          )}
          <Select
            aria-label="Status"
            className="diag-filter"
            value={status || null}
            placeholder="All statuses"
            clearable
            data={[
              "running",
              "succeeded",
              "failed",
              "interrupted",
              "timed-out",
            ]}
            onChange={(v) => {
              setStatus(v ?? "");
              setOffset(0);
            }}
          />
          <Select
            aria-label="Data"
            className="diag-filter"
            value={mode || null}
            placeholder="Practice & test"
            clearable
            data={["practice", "test"]}
            onChange={(v) => {
              setMode(v ?? "");
              setOffset(0);
            }}
          />
        </div>
        <div className="diag-filters">
          <Button
            variant="default"
            leftSection={<RefreshCw size={16} />}
            onClick={() => void action(load)}
            disabled={busy}
          >
            Refresh
          </Button>
          <Button
            variant="default"
            leftSection={<Download size={16} />}
            onClick={() => void action(() => download())}
            disabled={busy}
          >
            Export all
          </Button>
        </div>
      </div>
      <div className={`diagnostics-grid${noRuns ? " is-empty" : ""}`}>
        <aside
          className="diagnostic-list"
          aria-label={viewMode === "workflows" ? "Workflows" : "Agent runs"}
        >
          <p className="diagnostic-count">
            {listing?.total ?? 0}{" "}
            {viewMode === "workflows" ? "workflows" : "runs"} · newest first
          </p>
          <div className="diagnostic-list-body">
            {!listing && <p className="diag-empty-line">Loading runs…</p>}
            {listing?.runs.length === 0 && (
              <p className="diag-empty-line">
                No {viewMode === "workflows" ? "workflows" : "runs"} recorded
                yet. The next agent request will appear here.
              </p>
            )}
            {listing?.runs.map((r) => {
              const fam = listing.familySummaries?.[r.rootId];
              const isSelectedRun =
                selected === r.id ||
                (viewMode === "workflows" && detail?.run.rootId === r.id);
              const title =
                viewMode === "workflows"
                  ? workflowMeta(r.role).label
                  : stageMeta(r).label;
              const famModels = fam?.models?.length ? fam.models : [];
              const modelLabel = r.model
                ? r.model
                : famModels.length > 1
                  ? `${famModels.slice(0, 2).join(" + ")}${famModels.length > 2 ? ` +${famModels.length - 2}` : ""}`
                  : (famModels[0] ?? "Workflow");
              const famLabel =
                fam && viewMode === "workflows"
                  ? `${fam.runCount} ${fam.runCount === 1 ? "step" : "steps"}${
                      fam.totalTokens > 0
                        ? ` · ${formatCompactTokens(fam.totalTokens)} tok`
                        : ""
                    }${fam.failedCount > 0 ? ` · ${fam.failedCount} issue` : ""}`
                  : "";
              const modelDetail = `${modelLabel}${r.effort ? ` · ${r.effort}` : ""}${
                r.mode !== "practice" ? ` · ${r.mode}` : ""
              }`;
              const allModelsTitle =
                !r.model && famModels.length > 2
                  ? `${modelDetail} [${famModels.join(", ")}]`
                  : modelDetail;
              return (
                <button
                  type="button"
                  key={r.id}
                  className={`diagnostic-run ${isSelectedRun ? "selected" : ""}`}
                  aria-current={isSelectedRun ? "true" : undefined}
                  title={`${r.role} · ${r.kind} · ${r.mode} · ${time(r.startedAt)} · ${allModelsTitle}${famLabel ? ` · ${famLabel}` : ""}`}
                  onClick={() => setSelected(r.id)}
                >
                  <span className="diagnostic-run-head">
                    <strong>{title}</strong>
                    <State run={r} size="xs" />
                  </span>
                  <small className="diagnostic-run-meta">
                    {shortTime(r.startedAt)} · {elapsed(r)} ·{" "}
                    {famLabel ? (
                      <span className="diagnostic-run-fam">{famLabel} · </span>
                    ) : null}
                    {modelDetail}
                  </small>
                </button>
              );
            })}
          </div>
          {(offset > 0 || offset + 50 < (listing?.total ?? 0)) && (
            <Group justify="space-between" className="diagnostic-list-footer">
              <Button
                variant="subtle"
                size="xs"
                disabled={!offset}
                onClick={() => setOffset(Math.max(0, offset - 50))}
              >
                Previous
              </Button>
              <Button
                variant="subtle"
                size="xs"
                disabled={offset + 50 >= (listing?.total ?? 0)}
                onClick={() => setOffset(offset + 50)}
              >
                Next
              </Button>
            </Group>
          )}
        </aside>
        {!noRuns && (
          <article
            className="diagnostic-detail"
            aria-label="Run details"
            data-report-region="agent-run"
            data-report-label={detail ? `Agent run: ${detail.run.role}` : "Agent run details"}
            data-report-trace-id={detail?.run.id}
            data-report-attempt-id={detail?.run.attemptId ?? undefined}
          >
            {!detail ? (
              <p className="diag-detail-empty">
                {selected && !error
                  ? "Loading run…"
                  : "Select a run to inspect its inputs, events, and outcome."}
              </p>
            ) : (
              <>
                <div className="diag-detail-head">
                  <h3>{detail.run.role}</h3>
                  <State run={detail.run} />
                </div>
                <p className="diag-detail-meta">
                  {detail.run.kind} · {detail.run.mode} · {elapsed(detail.run)}{" "}
                  · {time(detail.run.startedAt)}
                  <br />
                  {detail.run.model ?? "Application workflow"}
                  {detail.run.effort ? ` · ${detail.run.effort} effort` : ""}
                </p>
                <small className="diagnostic-id">
                  Run {detail.run.id}
                  {detail.run.attemptId
                    ? ` · Attempt ${detail.run.attemptId}`
                    : ""}
                  {detail.run.subjectId
                    ? ` · Request ${detail.run.subjectId}`
                    : ""}
                </small>
                {detail.run.error && (
                  <p className="diagnostic-error">{detail.run.error}</p>
                )}
                {detail.run.usage ? (
                  <p className="diag-detail-usage">
                    {detail.run.usage.totalTokens.toLocaleString()} tokens ·{" "}
                    {detail.run.usage.inputTokens.toLocaleString()} input ·{" "}
                    {detail.run.usage.outputTokens.toLocaleString()} output.
                    Latest cumulative total for this model run; child calls are
                    separate.
                  </p>
                ) : (
                  <p className="diag-detail-usage">
                    Token usage{" "}
                    {detail.run.kind === "workflow"
                      ? "is recorded on its model calls."
                      : "was not reported by the runtime."}
                  </p>
                )}
                <Group gap="xs" className="diag-detail-actions">
                  <Button
                    variant="default"
                    size="xs"
                    leftSection={<Download size={14} />}
                    onClick={() => void action(() => download(detail.run.id))}
                  >
                    Export run & related calls
                  </Button>
                  <Button
                    color="red"
                    variant="subtle"
                    size="xs"
                    disabled={activeFamily || busy}
                    onClick={() => setConfirm("selected")}
                  >
                    Clear this run family
                  </Button>
                </Group>
                <WorkflowTraceVisuals
                  detail={detail}
                  selectedId={selected}
                  onSelect={setSelected}
                />
                <h4 className="diag-detail-section">Related calls</h4>
                <div className="diagnostic-family">
                  {detail.family.map((r) => (
                    <Button
                      key={r.id}
                      size="xs"
                      variant={r.id === selected ? "light" : "subtle"}
                      onClick={() => setSelected(r.id)}
                    >
                      {r.parentId ? "↳ " : ""}
                      {stageMeta(r).label}
                      {r.model ? ` · ${r.model}` : ""} · {r.status}
                    </Button>
                  ))}
                </div>
                <div className="diagnostic-events-header">
                  <div>
                    <h4>Recorded events</h4>
                    {detail.rawEventCount !== undefined &&
                      detail.view === "condensed" &&
                      detail.rawEventCount > detail.events.length && (
                        <small className="diagnostic-events-meta">
                          Showing {detail.events.length} condensed items from{" "}
                          {detail.rawEventCount.toLocaleString()} raw events
                        </small>
                      )}
                    {detail.view === "raw" && (
                      <small className="diagnostic-events-meta">
                        Showing all {detail.events.length.toLocaleString()} raw
                        events
                      </small>
                    )}
                  </div>
                  {(rawEvents ||
                    (detail.rawEventCount ?? detail.events.length) >
                      detail.events.length) && (
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => setRawEvents((v) => !v)}
                    >
                      {rawEvents
                        ? "Condensed view"
                        : `Raw events (${(detail.rawEventCount ?? detail.events.length).toLocaleString()})`}
                    </Button>
                  )}
                </div>
                {detail.events
                  .filter((e) => e.kind === "questions.review")
                  .map((e) => {
                    const parsed = questionReviewSchema.safeParse(e.data);
                    return parsed.success ? (
                      <QuestionReviewDetails key={e.seq} review={parsed.data} />
                    ) : null;
                  })}
                <div className="diagnostic-events">
                  {visibleEvents.map((e) => (
                    <details
                      className="diagnostic-event"
                      key={`${e.seq}-${e.kind}`}
                    >
                      <summary>
                        <span className="diagnostic-event-title">
                          <strong>
                            {e.seqLabel ?? e.seq}. {e.kind}
                          </strong>
                          {e.summary && (
                            <span className="diagnostic-event-summary">
                              <CoachText inline>{e.summary}</CoachText>
                            </span>
                          )}
                        </span>
                        <small className="diagnostic-event-time">
                          +{((e.at - detail.run.startedAt) / 1000).toFixed(2)}s
                        </small>
                      </summary>
                      <DiagnosticEventBody
                        event={e}
                        raw={detail.view === "raw"}
                      />
                    </details>
                  ))}
                  {detail.events.length > EVENT_BATCH && (
                    <button
                      type="button"
                      className="earlier-show-all"
                      aria-expanded={showAllEvents}
                      onClick={() => setShowAllEvents((v) => !v)}
                    >
                      {showAllEvents
                        ? "Show fewer"
                        : `Show all ${detail.events.length.toLocaleString()} (${(detail.events.length - EVENT_BATCH).toLocaleString()} more)`}
                    </button>
                  )}
                </div>
              </>
            )}
          </article>
        )}
      </div>
      <div className="diagnostic-storage">
        <details className="diagnostic-storage-about">
          <summary>
            <ShieldCheck size={16} aria-hidden="true" />
            About these logs
          </summary>
          <p>
            These logs include code and conversations. They are separate from
            your practice history and snapshots. Authentication details and
            private model reasoning are excluded. Earlier activity cannot be
            reconstructed.
          </p>
          <p>
            Expired runs are removed as complete families. Running requests are
            preserved. Clearing logs does not change learning evidence,
            conversations, settings, or saved snapshots.
          </p>
        </details>
        <Group gap="xs" className="diagnostic-storage-controls">
          <span className="diagnostic-storage-label" aria-hidden="true">
            Keep completed logs
          </span>
          <Select
            aria-label="Keep completed logs"
            size="xs"
            className="diag-filter"
            value={listing ? String(listing.retentionDays ?? "forever") : null}
            data={[
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
              { value: "365", label: "1 year" },
              { value: "forever", label: "Until I clear them" },
            ]}
            onChange={(v) => {
              if (v) setRetention(v);
            }}
          />
          <Button
            color="red"
            variant="subtle"
            size="xs"
            leftSection={<Trash2 size={14} />}
            disabled={busy}
            onClick={() => setConfirm("all")}
          >
            Clear completed logs
          </Button>
        </Group>
      </div>
      <Modal
        opened={confirm !== null}
        onClose={() => setConfirm(null)}
        title="Clear diagnostic logs?"
        centered
      >
        <Stack>
          <p>
            {confirm === "selected"
              ? "Remove this entire run family, including related research and audit calls?"
              : "Remove all completed run families? Active runs will stay."}{" "}
            Export first if you want to revisit these logs. Your practice data
            stays intact.
          </p>
          <Group justify="end">
            <Button variant="default" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={busy}
              onClick={() =>
                void action(async () => {
                  await api("/api/diagnostics", {
                    action: "clear",
                    confirmed: true,
                    ...(confirm === "selected" ? { id: selected } : {}),
                  });
                  setSelected("");
                  setDetail(undefined);
                  setOffset(0);
                  setConfirm(null);
                })
              }
            >
              Clear logs
            </Button>
          </Group>
        </Stack>
      </Modal>
      <Modal
        opened={retention !== null}
        onClose={() => setRetention(null)}
        title="Change log retention?"
        centered
      >
        <Stack>
          <p>
            {retention === "forever"
              ? "Keep future diagnostic logs until you clear them."
              : `Completed run families older than ${retention} days will be deleted now and automatically in the future.`}{" "}
            Practice history and snapshots are unaffected.
          </p>
          <Group justify="end">
            <Button variant="default" onClick={() => setRetention(null)}>
              Cancel
            </Button>
            <Button
              loading={busy}
              onClick={() =>
                void action(async () => {
                  await api("/api/diagnostics", {
                    action: "retention",
                    days: retention === "forever" ? null : Number(retention),
                  });
                  setSelected("");
                  setDetail(undefined);
                  setRetention(null);
                })
              }
            >
              Save retention
            </Button>
          </Group>
        </Stack>
      </Modal>
    </section>
  );
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function formatBlock(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function DiagnosticEventBody({
  event,
  raw,
}: {
  event: TraceEvent;
  raw?: boolean;
}) {
  if (raw || !isRecord(event.data)) {
    return <pre>{JSON.stringify(event.data, null, 2)}</pre>;
  }

  const d = event.data;

  if (event.kind === "audit.hydrator") {
    const hydratedSeqs = Array.isArray(d.hydratedSeqs) ? d.hydratedSeqs : [];
    const unavailableSeqs = Array.isArray(d.unavailableSeqs) ? d.unavailableSeqs : [];
    const blockingCount = typeof d.blockingCount === "number" ? d.blockingCount : 0;
    const advisoryCount = typeof d.advisoryCount === "number" ? d.advisoryCount : 0;
    const dur =
      typeof d.durationMs === "number" ? `${d.durationMs}ms` : undefined;
    return (
      <div className="diagnostic-event-sections">
        <div className="diagnostic-section-note">
          {[
            d.pass !== undefined ? `Stage-A pass ${d.pass}` : "Stage-A hydrator",
            `${hydratedSeqs.length} hydrated seq${hydratedSeqs.length === 1 ? "" : "s"}`,
            blockingCount > 0 ? `${blockingCount} blocking` : "0 blocking",
            advisoryCount > 0 ? `${advisoryCount} advisory` : "",
            dur,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
        {hydratedSeqs.length > 0 && (
          <>
            <div className="diagnostic-section-label">Hydrated sequences</div>
            <pre>{JSON.stringify(hydratedSeqs)}</pre>
          </>
        )}
        {unavailableSeqs.length > 0 && (
          <>
            <div className="diagnostic-section-label">Unavailable sequences</div>
            <pre className="diagnostic-error">{JSON.stringify(unavailableSeqs)}</pre>
          </>
        )}
        <details className="diagnostic-subblock">
          <summary>Raw payload</summary>
          <pre>{JSON.stringify(d, null, 2)}</pre>
        </details>
      </div>
    );
  }

  if (event.kind === "audit.result") {
    const blockingIssues = Array.isArray(d.issues) ? d.issues : [];
    const advisoryIssues = Array.isArray(d.advisoryIssues)
      ? d.advisoryIssues
      : [];
    const blockingCount =
      typeof d.blockingCount === "number"
        ? d.blockingCount
        : blockingIssues.length;
    const advisoryCount =
      typeof d.advisoryCount === "number"
        ? d.advisoryCount
        : advisoryIssues.length;
    const dgCount =
      typeof d.goalpostDowngradedCount === "number"
        ? d.goalpostDowngradedCount
        : 0;
    return (
      <div className="diagnostic-event-sections">
        <div className="diagnostic-section-note">
          {[
            d.pass !== undefined ? `Stage-B pass ${d.pass}` : "Stage-B audit",
            d.ok === true ? "Approved" : "Rejected",
            `${blockingCount} blocking`,
            `${advisoryCount} advisory`,
            dgCount > 0 ? `${dgCount} goalpost downgraded` : "",
            typeof d.toolRounds === "number"
              ? `${d.toolRounds} tool round${d.toolRounds === 1 ? "" : "s"}`
              : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
        {blockingIssues.length > 0 && (
          <>
            <div className="diagnostic-section-label">Blocking issues</div>
            <pre className="diagnostic-error">
              {JSON.stringify(blockingIssues, null, 2)}
            </pre>
          </>
        )}
        {advisoryIssues.length > 0 && (
          <>
            <div className="diagnostic-section-label">Advisory issues</div>
            <pre>{JSON.stringify(advisoryIssues, null, 2)}</pre>
          </>
        )}
        <details className="diagnostic-subblock">
          <summary>Raw payload</summary>
          <pre>{JSON.stringify(d, null, 2)}</pre>
        </details>
      </div>
    );
  }

  if (event.kind === "tool.batch.started") {
    const round = typeof d.round === "number" ? d.round : 0;
    const count = typeof d.count === "number" ? d.count : 0;
    const parallelCount =
      typeof d.parallelCount === "number" ? d.parallelCount : 0;
    const serialCount = typeof d.serialCount === "number" ? d.serialCount : 0;
    return (
      <div className="diagnostic-event-sections">
        <div className="diagnostic-section-note">
          {`Round ${round} · ${count} call${count === 1 ? "" : "s"} (${parallelCount} parallel, ${serialCount} serial)`}
        </div>
        <details className="diagnostic-subblock">
          <summary>Raw payload</summary>
          <pre>{JSON.stringify(d, null, 2)}</pre>
        </details>
      </div>
    );
  }

  if (event.kind === "question-review.index") {
    const milestones =
      typeof d.milestones === "number" ? d.milestones : undefined;
    const phases = typeof d.phases === "number" ? d.phases : undefined;
    const totalEvents =
      typeof d.totalEvents === "number" ? d.totalEvents : undefined;
    const jobCount = typeof d.jobCount === "number" ? d.jobCount : undefined;
    const durationMs =
      typeof d.durationMs === "number" ? `${d.durationMs}ms` : undefined;
    return (
      <div className="diagnostic-event-sections">
        <div className="diagnostic-section-note">
          {[
            "RecordingIndex",
            milestones !== undefined ? `${milestones} milestones` : "",
            phases !== undefined ? `${phases} phases` : "",
            totalEvents !== undefined ? `${totalEvents} events` : "",
            jobCount !== undefined ? `${jobCount} jobs` : "",
            durationMs,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
        <details className="diagnostic-subblock">
          <summary>Index summary</summary>
          <pre>{JSON.stringify(d, null, 2)}</pre>
        </details>
      </div>
    );
  }

  if (event.kind === "question-review.sanitized") {
    const notes = Array.isArray(d.notes)
      ? d.notes
      : Array.isArray(d.changes)
        ? d.changes
        : [];
    const count =
      typeof d.count === "number" ? d.count : notes.length;
    return (
      <div className="diagnostic-event-sections">
        <div className="diagnostic-section-note">
          {[
            typeof d.stage === "string" ? d.stage : "Question review receipt sanitizer",
            `${count} sanitization adjustment${count === 1 ? "" : "s"}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
        {notes.length > 0 && (
          <>
            <div className="diagnostic-section-label">Adjustments</div>
            <pre>{JSON.stringify(notes, null, 2)}</pre>
          </>
        )}
        <details className="diagnostic-subblock">
          <summary>Raw payload</summary>
          <pre>{JSON.stringify(d, null, 2)}</pre>
        </details>
      </div>
    );
  }

  if (event.kind === "tool.call") {
    return (
      <div className="diagnostic-event-sections">
        <div className="diagnostic-section-label">Arguments</div>
        <pre>{formatBlock(d.arguments ?? {})}</pre>
        {d.error !== undefined && (
          <>
            <div className="diagnostic-section-label">Error</div>
            <pre className="diagnostic-error">{formatBlock(d.error)}</pre>
          </>
        )}
        {d.output !== undefined && (
          <>
            <div className="diagnostic-section-label">Output</div>
            <pre>{formatBlock(d.output)}</pre>
          </>
        )}
        {d.abandoned && (
          <div className="diagnostic-section-note">
            Tool call did not complete before the turn ended ({d.durationMs}ms).
          </div>
        )}
      </div>
    );
  }

  if (
    (event.kind === "message.completed" || event.kind === "message.stream") &&
    (d.output !== undefined || typeof d.text === "string")
  ) {
    const stream = isRecord(d.stream) ? d.stream : undefined;
    const streamInfo = stream
      ? `Streamed in ${stream.chunks} message.delta chunks (${((stream.durationMs ?? 0) / 1000).toFixed(2)}s · events #${stream.seqRange?.[0]}–${stream.seqRange?.[1]})`
      : typeof d.chunks === "number"
        ? `Partial stream · ${d.chunks} message.delta chunks (${((d.durationMs ?? 0) / 1000).toFixed(2)}s)`
        : null;
    return (
      <div className="diagnostic-event-sections">
        {streamInfo && (
          <div className="diagnostic-section-note">{streamInfo}</div>
        )}
        {d.output !== undefined ? (
          <pre>{formatBlock(d.output)}</pre>
        ) : (
          <CoachText>{d.text}</CoachText>
        )}
      </div>
    );
  }

  if (
    event.kind === "reasoning.summary.completed" ||
    event.kind === "reasoning.summary.stream"
  ) {
    const summaryParts = Array.isArray(d.summary)
      ? d.summary.filter((s): s is string => typeof s === "string")
      : [];
    const summaryText = summaryParts.length
      ? summaryParts.join("\n\n")
      : typeof d.text === "string"
        ? d.text
        : "";
    if (summaryText.trim()) {
      return (
        <div className="diagnostic-event-sections">
          <div className="agent-thinking-summary">
            <CoachText>{summaryText}</CoachText>
          </div>
        </div>
      );
    }
  }

  if (event.kind === "request" && typeof d.instructions === "string") {
    const { instructions, ...rest } = d;
    return (
      <div className="diagnostic-event-sections">
        <details className="diagnostic-subblock">
          <summary>
            Prompt instructions ({instructions.length.toLocaleString()} chars)
          </summary>
          <pre>{instructions}</pre>
        </details>
        <div className="diagnostic-section-label">Input &amp; schema</div>
        <pre>{JSON.stringify(rest, null, 2)}</pre>
      </div>
    );
  }

  if (
    event.kind === "thread.configuration" &&
    typeof d.baseInstructions === "string"
  ) {
    const { baseInstructions, ...rest } = d;
    return (
      <div className="diagnostic-event-sections">
        <details className="diagnostic-subblock">
          <summary>
            Base instructions ({baseInstructions.length.toLocaleString()} chars)
          </summary>
          <pre>{baseInstructions}</pre>
        </details>
        <div className="diagnostic-section-label">Session parameters</div>
        <pre>{JSON.stringify(rest, null, 2)}</pre>
      </div>
    );
  }

  return <pre>{JSON.stringify(d, null, 2)}</pre>;
}
