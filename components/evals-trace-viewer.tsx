"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Select, TextInput } from "@mantine/core";
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Download,
  FileWarning,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import CoachText from "./coach-text";
import { SectionSwitch } from "./ui";
import { useManagedToast } from "./overlay-toast";
import { WorkflowTraceVisuals } from "./workflow-trace-visuals";
import { api } from "@/lib/browser";
import { formatCompactTokens, formatDurationMs } from "@/lib/agent-workflow-graph";
import type { TraceEvent } from "@/lib/agent-trace-types";
import type {
  EvalTraceListItem,
  EvalTraceResponse,
  EvalTraceStep,
} from "@/lib/eval-suite-types";

function StatusBadge({ status }: { status: string }) {
  const color =
    status === "succeeded"
      ? "teal"
      : status === "running"
        ? "blue"
        : status === "timed-out"
          ? "yellow"
          : "red";
  return (
    <Badge size="xs" variant="light" color={color}>
      {status}
    </Badge>
  );
}

function StepCard({ step }: { step: EvalTraceStep }) {
  const [expanded, setExpanded] = useState(step.type !== "python-cell" || !step.ok);

  if (step.type === "python-cell") {
    return (
      <div className={`eval-step-card is-python${step.ok ? "" : " is-err"}`}>
        <div className="eval-step-head" onClick={() => setExpanded((v) => !v)}>
          <div className="eval-step-title">
            <Terminal size={15} />
            <strong>Python Cell #{step.index}</strong>
            <span className="eval-step-seq">seq {step.seqLabel}</span>
            <Badge size="xs" variant="light" color={step.ok ? "teal" : "red"}>
              {step.ok ? "OK" : "ROLLED BACK"}
            </Badge>
          </div>
          <span className="eval-step-dur">{formatDurationMs(step.durationMs)}</span>
        </div>
        <pre className="eval-code-block">{step.code}</pre>
        {step.traceback && (
          <div className="eval-traceback-box">
            <strong>Python Traceback</strong>
            <pre>{step.traceback}</pre>
          </div>
        )}
        {(step.stdout || step.result !== undefined) && expanded && (
          <div className="eval-step-io">
            {step.stdout && (
              <div>
                <span className="eval-io-label">stdout</span>
                <pre className="eval-io-pre">{step.stdout}</pre>
              </div>
            )}
            {step.result !== undefined && (
              <div>
                <span className="eval-io-label">return value</span>
                <pre className="eval-io-pre">
                  {typeof step.result === "string"
                    ? step.result
                    : JSON.stringify(step.result, null, 2)}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (step.type === "tool-call") {
    return (
      <div className={`eval-step-card is-tool${step.ok ? "" : " is-err"}`}>
        <div className="eval-step-head" onClick={() => setExpanded((v) => !v)}>
          <div className="eval-step-title">
            <Wrench size={14} />
            <strong>{step.tool}</strong>
            <span className="eval-step-seq">seq {step.seqLabel}</span>
            <Badge size="xs" variant="light" color={step.ok ? "blue" : "red"}>
              {step.ok ? "ok" : "error"}
            </Badge>
          </div>
          <span className="eval-step-dur">{formatDurationMs(step.durationMs)}</span>
        </div>
        {expanded && (
          <div className="eval-step-io">
            <span className="eval-io-label">arguments</span>
            <pre className="eval-io-pre">
              {typeof step.arguments === "string"
                ? step.arguments
                : JSON.stringify(step.arguments, null, 2)}
            </pre>
            {step.error && (
              <div className="eval-traceback-box">
                <strong>Error</strong>
                <pre>{step.error}</pre>
              </div>
            )}
            {step.output !== undefined && (
              <>
                <span className="eval-io-label">output</span>
                <pre className="eval-io-pre">
                  {typeof step.output === "string"
                    ? step.output
                    : JSON.stringify(step.output, null, 2)}
                </pre>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  if (step.type === "audit") {
    return (
      <div className={`eval-step-card is-audit ${step.ok ? "is-pass" : "is-reject"}`}>
        <div className="eval-step-head">
          <div className="eval-step-title">
            {step.ok ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}
            <strong>Evidence Audit · Pass {step.pass}</strong>
            <Badge size="xs" variant="filled" color={step.ok ? "teal" : "red"}>
              {step.ok ? "APPROVED" : `REJECTED (${step.issues.length})`}
            </Badge>
          </div>
          <span className="eval-step-seq">#{step.seq}</span>
        </div>
        {step.issues.length > 0 && (
          <div className="eval-audit-issues">
            {step.issues.map((iss, idx) => (
              <div key={idx} className="eval-audit-issue">
                <div className="eval-audit-issue-meta">
                  <Badge size="xs" variant="light" color="yellow">
                    {iss.domain}
                  </Badge>
                  <Badge size="xs" variant="outline" color="gray">
                    {iss.kind}
                  </Badge>
                  {iss.fieldPath && (
                    <Badge size="xs" variant="outline" color="blue">
                      {iss.fieldPath}
                    </Badge>
                  )}
                  {iss.sequences.length > 0 && (
                    <span className="eval-seq-chips">
                      seq: {iss.sequences.join(", ")}
                    </span>
                  )}
                </div>
                <p>{iss.message}</p>
                {iss.repairHint && (
                  <small className="eval-muted">Hint: {iss.repairHint}</small>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (step.type === "validation-error" || step.type === "stall") {
    return (
      <div className="eval-step-card is-warn">
        <div className="eval-step-head">
          <div className="eval-step-title">
            <FileWarning size={15} />
            <strong>
              {step.type === "stall"
                ? `Stall breaker: ${step.reason}`
                : `Validation failed: ${step.stage}`}
            </strong>
          </div>
          <span className="eval-step-seq">#{step.seq}</span>
        </div>
        {step.type === "validation-error" && step.issues.length > 0 && (
          <pre className="eval-io-pre">{JSON.stringify(step.issues, null, 2)}</pre>
        )}
      </div>
    );
  }

  if (step.type === "reply") {
    return (
      <div className="eval-step-card is-reply">
        <div className="eval-step-head">
          <div className="eval-step-title">
            <CheckCircle2 size={16} />
            <strong>
              {step.phase === "phase2" ? "Phase-2 Learner Reply & Checks" : "Final Coach Output"}
            </strong>
            {step.status && (
              <Badge
                size="xs"
                variant="light"
                color={step.status === "ready" ? "teal" : "blue"}
              >
                status={step.status}
              </Badge>
            )}
          </div>
        </div>
        <div className="eval-reply-body">
          <CoachText>{step.message}</CoachText>
        </div>
        {step.summary && (
          <p className="eval-reply-summary">
            <strong>Summary:</strong> {step.summary}
          </p>
        )}
        {step.checks && (
          <div className="eval-checks-grid">
            {(["approach", "timeComplexity", "spaceComplexity"] as const).map((k) => {
              const chk = step.checks?.[k];
              if (!chk) return null;
              return (
                <div key={k} className="eval-check-pill-card">
                  <div className="eval-check-pill-head">
                    <span>{k}</span>
                    <Badge
                      size="xs"
                      variant="light"
                      color={
                        chk.status === "explained"
                          ? "teal"
                          : chk.status === "inferred"
                            ? "blue"
                            : chk.status === "needs-practice"
                              ? "red"
                              : "yellow"
                      }
                    >
                      {chk.status}
                    </Badge>
                  </div>
                  <p>{chk.assessment}</p>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (step.type === "stage-header") {
    return (
      <div className="eval-step-card is-stage-header">
        <div className="eval-step-head">
          <div className="eval-step-title">
            <strong>{step.stage}</strong>
            <Badge size="xs" variant="outline" color="gray">
              {step.kind}
            </Badge>
            <StatusBadge status={step.status} />
            {step.model && <span className="eval-step-seq">{step.model}</span>}
          </div>
          <span className="eval-step-dur">
            {formatDurationMs(step.durationMs)} · {formatCompactTokens(step.totalTokens)}
          </span>
        </div>
      </div>
    );
  }

  if (step.type === "hydrator") {
    return (
      <div className={`eval-step-card is-hydrator ${step.ok ? "is-pass" : "is-reject"}`}>
        <div className="eval-step-head">
          <div className="eval-step-title">
            {step.ok ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}
            <strong>Stage-A Hydrator Check</strong>
            <Badge size="xs" variant="filled" color={step.ok ? "teal" : "red"}>
              {step.ok ? "CLEAN" : `BLOCKED (${step.issueCount})`}
            </Badge>
            {typeof step.receiptCount === "number" && (
              <span className="eval-step-seq">{step.receiptCount} receipts</span>
            )}
          </div>
          <span className="eval-step-seq">#{step.seq}</span>
        </div>
        {step.issues.length > 0 && (
          <div className="eval-audit-issues">
            {step.issues.map((iss, idx) => (
              <div key={idx} className="eval-audit-issue">
                <div className="eval-audit-issue-meta">
                  <Badge size="xs" variant="light" color="yellow">
                    {iss.domain}
                  </Badge>
                  <Badge size="xs" variant="outline" color="gray">
                    {iss.kind}
                  </Badge>
                  {iss.sequences.length > 0 && (
                    <span className="eval-seq-chips">
                      seq: {iss.sequences.join(", ")}
                    </span>
                  )}
                </div>
                <p>{iss.message}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (step.type === "question-summary") {
    return (
      <div className="eval-step-card is-question-summary">
        <div className="eval-step-head">
          <div className="eval-step-title">
            <CheckCircle2 size={15} />
            <strong>
              {step.kind === "coverage"
                ? "Question Review · Coverage Check"
                : "Question Review · Final Receipt"}
            </strong>
            {typeof step.questionCount === "number" && (
              <Badge size="xs" variant="light" color="blue">
                {step.questionCount} questions
              </Badge>
            )}
            {typeof step.topicCoverageCount === "number" && (
              <Badge
                size="xs"
                variant="light"
                color={step.topicCoverageCount >= 8 ? "teal" : "yellow"}
              >
                {step.topicCoverageCount}/8 topics
              </Badge>
            )}
            {typeof step.coverageComplete === "boolean" && (
              <Badge
                size="xs"
                variant="filled"
                color={step.coverageComplete ? "teal" : "yellow"}
              >
                {step.coverageComplete ? "complete" : "incomplete"}
              </Badge>
            )}
          </div>
          <span className="eval-step-seq">#{step.seq}</span>
        </div>
        {step.summary && <p className="eval-reply-summary">{step.summary}</p>}
        {step.missingTopics && step.missingTopics.length > 0 && (
          <p className="eval-muted">Missing: {step.missingTopics.join(", ")}</p>
        )}
      </div>
    );
  }

  return (
    <div className="eval-step-card is-fatal">
      <div className="eval-step-head">
        <div className="eval-step-title">
          <AlertTriangle size={15} />
          <strong>Run Error</strong>
        </div>
      </div>
      <p className="eval-fatal-msg">{step.message}</p>
    </div>
  );
}

function RawEventAccordion({
  events,
  startedAt,
}: {
  events: TraceEvent[];
  startedAt: number;
}) {
  return (
    <div className="eval-events-list">
      {events.map((e) => (
        <details className="diagnostic-event" key={`${e.seq}-${e.kind}`}>
          <summary>
            <span className="diagnostic-event-title">
              <strong>
                {e.seqLabel ?? e.seq}. {e.kind}
              </strong>
              {e.summary && (
                <span className="diagnostic-event-summary">{e.summary}</span>
              )}
            </span>
            <small className="diagnostic-event-time">
              +{((e.at - startedAt) / 1000).toFixed(2)}s
            </small>
          </summary>
          <pre>
            {typeof e.data === "string"
              ? e.data
              : JSON.stringify(e.data, null, 2)}
          </pre>
        </details>
      ))}
    </div>
  );
}

export function EvalsTraceViewer({
  runId,
  initialTraceId,
  hasTracesDb,
  onSelectTrace,
}: {
  runId: string;
  initialTraceId?: string | null;
  hasTracesDb: boolean;
  onSelectTrace?: (traceId: string) => void;
}) {
  const [traces, setTraces] = useState<EvalTraceListItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>(initialTraceId ?? "");
  const [activeStageId, setActiveStageId] = useState<string>(initialTraceId ?? "");
  const [resp, setResp] = useState<EvalTraceResponse | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [subView, setSubView] = useState<"story" | "map" | "events">("story");
  const [rawEvents, setRawEvents] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (initialTraceId) {
      setSelectedId(initialTraceId);
      setActiveStageId(initialTraceId);
    }
  }, [initialTraceId]);

  const loadList = useCallback(async () => {
    if (!runId || !hasTracesDb) {
      setTraces([]);
      return;
    }
    setLoadingList(true);
    setError("");
    try {
      const data = await api(
        `/api/evals/trace?run=${encodeURIComponent(runId)}&list=1`,
      );
      const list: EvalTraceListItem[] = data.traces ?? [];
      setTraces(list);
      setSelectedId((prev) => {
        if (initialTraceId) return initialTraceId;
        if (prev && list.some((t) => t.id === prev)) return prev;
        return list[0]?.id ?? "";
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingList(false);
    }
  }, [runId, hasTracesDb, initialTraceId]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) return;
    setActiveStageId(selectedId);
  }, [selectedId]);

  useEffect(() => {
    const targetId = activeStageId || selectedId;
    if (!runId || !targetId || !hasTracesDb) {
      setResp(null);
      return;
    }
    let live = true;
    setLoadingDetail(true);
    setError("");
    void api(
      `/api/evals/trace?run=${encodeURIComponent(runId)}&id=${encodeURIComponent(targetId)}${rawEvents ? "&raw=1" : ""}`,
    )
      .then((data: EvalTraceResponse) => {
        if (live) setResp(data);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (live) setLoadingDetail(false);
      });
    return () => {
      live = false;
    };
  }, [runId, activeStageId, selectedId, rawEvents, hasTracesDb]);

  const filteredTraces = useMemo(() => {
    const q = search.trim().toLowerCase();
    return traces.filter((t) => {
      if (statusFilter && t.status !== statusFilter) return false;
      if (q) {
        const hay = `${t.model} ${t.caseLabel ?? ""} ${t.error ?? ""} ${t.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [traces, search, statusFilter]);

  function exportJson() {
    if (!resp) return;
    const blob = new Blob([JSON.stringify(resp, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${runId}-${resp.detail.run.id.slice(0, 8)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  useManagedToast(
    "evals-trace-error",
    hasTracesDb && error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss eval trace error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );

  if (!hasTracesDb) {
    return (
      <div className="eval-empty-panel">
        <Code2 size={20} />
        <p>This eval run directory does not include a `traces.sqlite` database.</p>
      </div>
    );
  }

  const totalFamTokens =
    resp?.digest.stageUsage.reduce((s, u) => s + u.totalTokens, 0) ?? 0;

  return (
    <div className="eval-trace-layout">
      <aside className="eval-trace-sidebar">
        <div className="eval-trace-filters">
          <TextInput
            placeholder="Filter model, case, error…"
            leftSection={<Search size={14} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            size="xs"
          />
          <Select
            size="xs"
            value={statusFilter || "all"}
            onChange={(v) => setStatusFilter(!v || v === "all" ? "" : v)}
            data={[
              { value: "all", label: `All (${traces.length})` },
              { value: "succeeded", label: "Succeeded" },
              { value: "failed", label: "Failed" },
              { value: "timed-out", label: "Timed out" },
            ]}
          />
        </div>
        <div className="eval-trace-list">
          {loadingList && traces.length === 0 ? (
            <p className="eval-muted">Loading traces…</p>
          ) : filteredTraces.length === 0 ? (
            <p className="eval-muted">No matching traces.</p>
          ) : (
            filteredTraces.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`eval-trace-item${selectedId === item.id ? " is-active" : ""}`}
                onClick={() => {
                  setSelectedId(item.id);
                  onSelectTrace?.(item.id);
                }}
              >
                <div className="eval-trace-item-top">
                  <strong>{item.model.replace(/^ollama\//, "")}</strong>
                  <StatusBadge status={item.status} />
                </div>
                <div className="eval-trace-item-sub">
                  <span>{item.caseLabel ?? item.id.slice(0, 8)}</span>
                </div>
                <div className="eval-trace-item-meta">
                  <span>{formatDurationMs(item.durationMs)}</span>
                  <span>{formatCompactTokens(item.totalTokens)}</span>
                  {item.auditPasses > 0 && (
                    <span className={item.auditPassed ? "is-mint" : "is-red"}>
                      A:{item.auditPasses}
                      {item.auditPassed ? "✓" : "✗"}
                    </span>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </aside>

      <div className="eval-trace-main">
        {!resp ? (
          <div className="eval-empty-panel">
            <p>{loadingDetail ? "Loading trace…" : "Select a trace from the list to inspect."}</p>
          </div>
        ) : (
          <>
            <header className="eval-trace-header">
              <div>
                <div className="eval-trace-badges">
                  <StatusBadge status={resp.detail.run.status} />
                  <Badge
                    size="xs"
                    variant="light"
                    color={resp.digest.harness === "sdk" ? "teal" : "blue"}
                  >
                    {resp.digest.harness === "sdk" ? "Python SDK" : "Classic"}
                  </Badge>
                  <Badge size="xs" variant="outline" color="gray">
                    {resp.detail.run.role} · {resp.detail.run.kind}
                  </Badge>
                </div>
                <h3>{resp.detail.run.model || "Workflow"}</h3>
                <p className="eval-trace-sub">
                  Duration{" "}
                  {formatDurationMs(
                    Math.max(
                      0,
                      (resp.detail.run.endedAt ?? Date.now()) -
                        resp.detail.run.startedAt,
                    ),
                  )}{" "}
                  · Total family tokens {totalFamTokens.toLocaleString()} ·{" "}
                  {resp.detail.family.length} stage run(s)
                </p>
              </div>
              <div className="eval-trace-controls">
                <SectionSwitch
                  aria-label="Trace inspection mode"
                  value={subView}
                  onChange={setSubView}
                  data={[
                    { value: "story", label: "Story" },
                    { value: "map", label: "Workflow map" },
                    { value: "events", label: "Event log" },
                  ]}
                />
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<Download size={13} />}
                  onClick={exportJson}
                >
                  Export JSON
                </Button>
              </div>
            </header>

            {resp.digest.stageUsage.length > 0 && (
              <div className="eval-stage-bar-wrap">
                <div className="eval-stage-bar">
                  {resp.digest.stageUsage.map((st) => {
                    const pct =
                      totalFamTokens > 0
                        ? Math.max(4, Math.round((100 * st.totalTokens) / totalFamTokens))
                        : 0;
                    if (!st.totalTokens) return null;
                    return (
                      <div
                        key={st.key}
                        className={`eval-stage-seg is-${st.key}`}
                        style={{ width: `${pct}%` }}
                        title={`${st.label}: ${st.totalTokens.toLocaleString()} tokens (${formatDurationMs(st.durationMs)})`}
                      />
                    );
                  })}
                </div>
                <div className="eval-stage-pills">
                  {resp.digest.stageUsage.map((st) => (
                    <span key={st.key} className="eval-stage-pill">
                      <i className={`eval-dot-mini is-${st.key}`} />
                      {st.label}: {formatCompactTokens(st.totalTokens)} ({st.calls}x ·{" "}
                      {formatDurationMs(st.durationMs)})
                    </span>
                  ))}
                </div>
              </div>
            )}

            {subView === "story" && (
              <div className="eval-story-feed">
                {resp.digest.steps.length === 0 ? (
                  <p className="eval-muted">
                    No Python cells, tool calls, or audit steps found on this stage; switch to Event log or Workflow map.
                  </p>
                ) : (
                  resp.digest.steps.map((step, i) => (
                    <StepCard key={i} step={step} />
                  ))
                )}
              </div>
            )}

            {subView === "map" && (
              <div className="eval-map-wrap">
                <WorkflowTraceVisuals
                  detail={resp.detail}
                  selectedId={activeStageId}
                  onSelect={(id) => setActiveStageId(id)}
                />
                <div className="diagnostic-family">
                  {resp.detail.family.map((r) => (
                    <Button
                      key={r.id}
                      size="xs"
                      variant={r.id === activeStageId ? "light" : "subtle"}
                      onClick={() => setActiveStageId(r.id)}
                    >
                      {r.parentId ? "↳ " : ""}
                      {r.role} · {r.kind} · {r.status}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            {subView === "events" && (
              <div className="eval-events-wrap">
                <div className="eval-events-toolbar">
                  <small className="eval-muted">
                    Showing {resp.detail.events.length} events (
                    {rawEvents ? "raw" : "condensed"})
                  </small>
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => setRawEvents((v) => !v)}
                  >
                    {rawEvents ? "Condensed view" : "Raw events"}
                  </Button>
                </div>
                <RawEventAccordion
                  events={resp.detail.events}
                  startedAt={resp.detail.run.startedAt}
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
