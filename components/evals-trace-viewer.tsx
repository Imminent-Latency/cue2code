"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Select, TextInput } from "@mantine/core";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Download,
  FileWarning,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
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
    <Badge component="span" size="xs" variant="light" color={color}>
      {status}
    </Badge>
  );
}

function asText(value: unknown, pretty = true): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, pretty ? 2 : undefined) ?? "";
  } catch {
    return String(value);
  }
}

function firstLine(text: string | undefined, fromEnd = false): string {
  if (!text) return "";
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  return (fromEnd ? lines[lines.length - 1] : lines[0]) ?? "";
}

/** Steps whose body can be hidden behind the card head. */
function isCollapsible(step: EvalTraceStep): boolean {
  switch (step.type) {
    case "python-cell":
    case "tool-call":
    case "reply":
      return true;
    case "audit":
    case "hydrator":
    case "validation-error":
      return step.issues.length > 0;
    default:
      return false;
  }
}

/** Default view: failures and the agent's replies open, routine calls folded to one line. */
function defaultExpanded(step: EvalTraceStep): boolean {
  switch (step.type) {
    case "python-cell":
      return !step.ok;
    case "audit":
    case "hydrator":
      return !step.ok;
    case "reply":
      return true;
    default:
      return false;
  }
}

/** One-line summary shown in the card head while the body is folded. */
function stepPreview(step: EvalTraceStep): { text: string; tone?: "err" } | null {
  switch (step.type) {
    case "python-cell":
      if (!step.ok && step.traceback) return { text: firstLine(step.traceback, true), tone: "err" };
      return { text: firstLine(step.code) };
    case "tool-call":
      if (!step.ok && step.error) return { text: firstLine(step.error), tone: "err" };
      return { text: asText(step.arguments, false) };
    case "audit":
    case "hydrator":
      return step.issues[0] ? { text: firstLine(step.issues[0].message) } : null;
    case "validation-error":
      return { text: `${step.issues.length} issue${step.issues.length === 1 ? "" : "s"}` };
    case "reply":
      return { text: firstLine(step.message) };
    default:
      return null;
  }
}

function IssueList({ issues }: { issues: Extract<EvalTraceStep, { type: "audit" }>["issues"] }) {
  return (
    <div className="eval-audit-issues">
      {issues.map((iss, idx) => (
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
              <span className="eval-seq-chips">seq: {iss.sequences.join(", ")}</span>
            )}
          </div>
          <CoachText>{iss.message}</CoachText>
          {iss.repairHint && (
            <small className="eval-muted">
              Hint: <CoachText inline>{iss.repairHint}</CoachText>
            </small>
          )}
        </div>
      ))}
    </div>
  );
}

function StepHead({
  step,
  expanded,
  onToggle,
  icon,
  title,
  badges,
  meta,
}: {
  step: EvalTraceStep;
  expanded: boolean;
  onToggle: () => void;
  icon?: ReactNode;
  title: ReactNode;
  badges?: ReactNode;
  meta?: ReactNode;
}) {
  const collapsible = isCollapsible(step);
  const preview = collapsible && !expanded ? stepPreview(step) : null;
  const inner = (
    <>
      <span className="eval-step-title">
        {icon}
        <strong>{title}</strong>
        {badges}
      </span>
      {preview?.text ? (
        <span
          className={`eval-step-preview${preview.tone === "err" ? " is-err" : ""}`}
          title={preview.text.slice(0, 600)}
        >
          {preview.text}
        </span>
      ) : (
        <span className="eval-step-spacer" />
      )}
      {meta && <span className="eval-step-meta">{meta}</span>}
      {collapsible && (
        <ChevronDown size={14} className={`eval-step-chevron${expanded ? " is-open" : ""}`} />
      )}
    </>
  );
  if (!collapsible) return <div className="eval-step-head">{inner}</div>;
  return (
    <button
      type="button"
      className="eval-step-head is-toggle"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      {inner}
    </button>
  );
}

function StepCard({
  step,
  expanded,
  onToggle,
}: {
  step: EvalTraceStep;
  expanded: boolean;
  onToggle: () => void;
}) {
  const head = (props: Omit<Parameters<typeof StepHead>[0], "step" | "expanded" | "onToggle">) => (
    <StepHead step={step} expanded={expanded} onToggle={onToggle} {...props} />
  );

  if (step.type === "python-cell") {
    return (
      <div className={`eval-step-card is-python${step.ok ? "" : " is-err"}`}>
        {head({
          icon: <Terminal size={16} />,
          title: `Python Cell #${step.index}`,
          badges: (
            <Badge component="span" size="xs" variant="light" color={step.ok ? "teal" : "red"}>
              {step.ok ? "OK" : "ROLLED BACK"}
            </Badge>
          ),
          meta: (
            <>
              <span>seq {step.seqLabel}</span>
              <span>{formatDurationMs(step.durationMs)}</span>
            </>
          ),
        })}
        {expanded && (
          <>
            <pre className="eval-code-block">{step.code}</pre>
            {step.traceback && (
              <div className="eval-traceback-box">
                <strong>Python Traceback</strong>
                <pre>{step.traceback}</pre>
              </div>
            )}
            {(step.stdout || step.result !== undefined) && (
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
                    <pre className="eval-io-pre">{asText(step.result)}</pre>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  if (step.type === "tool-call") {
    return (
      <div className={`eval-step-card is-tool${step.ok ? "" : " is-err"}`}>
        {head({
          icon: <Wrench size={14} />,
          title: step.tool,
          badges: (
            <Badge component="span" size="xs" variant="light" color={step.ok ? "blue" : "red"}>
              {step.ok ? "ok" : "error"}
            </Badge>
          ),
          meta: (
            <>
              <span>seq {step.seqLabel}</span>
              <span>{formatDurationMs(step.durationMs)}</span>
            </>
          ),
        })}
        {expanded && (
          <div className="eval-step-io">
            {step.error && (
              <div className="eval-traceback-box">
                <strong>Error</strong>
                <pre>{step.error}</pre>
              </div>
            )}
            <div>
              <span className="eval-io-label">arguments</span>
              <pre className="eval-io-pre">{asText(step.arguments)}</pre>
            </div>
            {step.output !== undefined && (
              <div>
                <span className="eval-io-label">output</span>
                <pre className="eval-io-pre">{asText(step.output)}</pre>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  if (step.type === "audit") {
    return (
      <div className={`eval-step-card is-audit ${step.ok ? "is-pass" : "is-reject"}`}>
        {head({
          icon: step.ok ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />,
          title: `Evidence Audit · Pass ${step.pass}`,
          badges: (
            <Badge component="span" size="xs" variant="filled" color={step.ok ? "teal" : "red"}>
              {step.ok ? "Approved" : `Rejected (${step.issues.length})`}
            </Badge>
          ),
          meta: <span>#{step.seq}</span>,
        })}
        {expanded && step.issues.length > 0 && <IssueList issues={step.issues} />}
      </div>
    );
  }

  if (step.type === "validation-error" || step.type === "stall") {
    return (
      <div className="eval-step-card is-warn">
        {head({
          icon: <FileWarning size={16} />,
          title:
            step.type === "stall"
              ? `Stall breaker: ${step.reason}`
              : `Validation failed: ${step.stage}`,
          meta: <span>#{step.seq}</span>,
        })}
        {expanded && step.type === "validation-error" && step.issues.length > 0 && (
          <pre className="eval-io-pre">{JSON.stringify(step.issues, null, 2)}</pre>
        )}
      </div>
    );
  }

  if (step.type === "reply") {
    return (
      <div className="eval-step-card is-reply">
        {head({
          icon: <CheckCircle2 size={16} />,
          title: step.phase === "phase2" ? "Phase-2 learner reply & checks" : "Final coach output",
          badges: step.status ? (
            <Badge
              component="span"
              size="xs"
              variant="light"
              color={step.status === "ready" ? "teal" : "blue"}
            >
              status={step.status}
            </Badge>
          ) : null,
        })}
        {expanded && (
          <>
            <div className="eval-reply-body">
              <CoachText>{step.message}</CoachText>
            </div>
            {step.summary && (
              <p className="eval-reply-summary">
                <strong>Summary:</strong> <CoachText inline>{step.summary}</CoachText>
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
                      <CoachText>{chk.assessment}</CoachText>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  if (step.type === "stage-header") {
    return (
      <div className="eval-step-card is-stage-header">
        {head({
          title: step.stage,
          badges: (
            <>
              <Badge component="span" size="xs" variant="outline" color="gray">
                {step.kind}
              </Badge>
              <StatusBadge status={step.status} />
              {step.model && <span className="eval-step-model">{step.model}</span>}
            </>
          ),
          meta: (
            <span>
              {formatDurationMs(step.durationMs)} · {formatCompactTokens(step.totalTokens)}
            </span>
          ),
        })}
      </div>
    );
  }

  if (step.type === "hydrator") {
    return (
      <div className={`eval-step-card is-hydrator ${step.ok ? "is-pass" : "is-reject"}`}>
        {head({
          icon: step.ok ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />,
          title: "Stage-A hydrator check",
          badges: (
            <>
              <Badge component="span" size="xs" variant="filled" color={step.ok ? "teal" : "red"}>
                {step.ok ? "Clean" : `Blocked (${step.issueCount})`}
              </Badge>
              {typeof step.receiptCount === "number" && (
                <span className="eval-step-model">{step.receiptCount} receipts</span>
              )}
            </>
          ),
          meta: <span>#{step.seq}</span>,
        })}
        {expanded && step.issues.length > 0 && <IssueList issues={step.issues} />}
      </div>
    );
  }

  if (step.type === "question-summary") {
    return (
      <div className="eval-step-card is-question-summary">
        {head({
          icon: <CheckCircle2 size={16} />,
          title:
            step.kind === "coverage"
              ? "Question Review · coverage check"
              : "Question Review · final receipt",
          badges: (
            <>
              {typeof step.questionCount === "number" && (
                <Badge component="span" size="xs" variant="light" color="blue">
                  {step.questionCount} questions
                </Badge>
              )}
              {typeof step.topicCoverageCount === "number" && (
                <Badge
                  component="span"
                  size="xs"
                  variant="light"
                  color={step.topicCoverageCount >= 8 ? "teal" : "yellow"}
                >
                  {step.topicCoverageCount}/8 topics
                </Badge>
              )}
              {typeof step.coverageComplete === "boolean" && (
                <Badge
                  component="span"
                  size="xs"
                  variant="filled"
                  color={step.coverageComplete ? "teal" : "yellow"}
                >
                  {step.coverageComplete ? "complete" : "incomplete"}
                </Badge>
              )}
            </>
          ),
          meta: <span>#{step.seq}</span>,
        })}
        {step.summary && <CoachText className="eval-reply-summary">{step.summary}</CoachText>}
        {step.missingTopics && step.missingTopics.length > 0 && (
          <p className="eval-muted">Missing: {step.missingTopics.join(", ")}</p>
        )}
      </div>
    );
  }

  return (
    <div className="eval-step-card is-fatal">
      {head({ icon: <AlertTriangle size={16} />, title: "Run error" })}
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
                <span className="diagnostic-event-summary">
                  <CoachText inline>{e.summary}</CoachText>
                </span>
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
  // Per-step open/closed overrides on top of defaultExpanded(); reset whenever a new trace loads.
  const [stepOpen, setStepOpen] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setStepOpen({});
  }, [resp]);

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

  // Keep the selected trace visible inside the bounded list (deep links can point far down it).
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>(".eval-trace-item.is-active");
    if (!list || !active) return;
    const top = active.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + active.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = Math.max(0, top - 8);
    }
  }, [selectedId, filteredTraces]);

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
        <p>
          This eval run directory does not include a <code>traces.sqlite</code> database.
        </p>
      </div>
    );
  }

  const totalFamTokens =
    resp?.digest.stageUsage.reduce((s, u) => s + u.totalTokens, 0) ?? 0;
  const steps = resp?.digest.steps ?? [];
  const isStepOpen = (i: number) => stepOpen[i] ?? defaultExpanded(steps[i]);
  const collapsibleIdx = steps.flatMap((s, i) => (isCollapsible(s) ? [i] : []));
  const allOpen = collapsibleIdx.length > 0 && collapsibleIdx.every(isStepOpen);
  const toolCount = steps.filter((s) => s.type === "tool-call" || s.type === "python-cell").length;
  const failCount = steps.filter(
    (s) =>
      s.type === "error" ||
      s.type === "validation-error" ||
      s.type === "stall" ||
      ("ok" in s && !s.ok),
  ).length;
  const stageRuns = resp?.detail.family.length ?? 0;
  const filtering = Boolean(search.trim() || statusFilter);

  function setAllSteps(open: boolean) {
    setStepOpen(Object.fromEntries(collapsibleIdx.map((i) => [i, open])));
  }

  return (
    <div className="eval-trace-layout">
      <aside className="eval-trace-sidebar" aria-label="Traces">
        <div className="eval-trace-filters">
          <TextInput
            placeholder="Filter model, case, error…"
            aria-label="Filter traces"
            leftSection={<Search size={14} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            size="xs"
          />
          <Select
            size="xs"
            aria-label="Trace status"
            value={statusFilter || "all"}
            onChange={(v) => setStatusFilter(!v || v === "all" ? "" : v)}
            data={[
              { value: "all", label: `All (${traces.length})` },
              { value: "succeeded", label: "Succeeded" },
              { value: "failed", label: "Failed" },
              { value: "timed-out", label: "Timed out" },
            ]}
          />
          {filtering && (
            <small className="eval-trace-count">
              {filteredTraces.length} of {traces.length} traces
            </small>
          )}
        </div>
        <div className="eval-trace-list" ref={listRef}>
          {loadingList && traces.length === 0 ? (
            <p className="eval-muted">Loading traces…</p>
          ) : filteredTraces.length === 0 ? (
            <p className="eval-muted">No matching traces.</p>
          ) : (
            filteredTraces.map((item) => {
              const label = item.caseLabel ?? item.id.slice(0, 8);
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={selectedId === item.id ? "true" : undefined}
                  className={`eval-trace-item${selectedId === item.id ? " is-active" : ""}`}
                  onClick={() => {
                    setSelectedId(item.id);
                    onSelectTrace?.(item.id);
                  }}
                >
                  <span className="eval-trace-item-top">
                    <strong title={item.model}>{item.model.replace(/^ollama\//, "")}</strong>
                    <StatusBadge status={item.status} />
                  </span>
                  <span className="eval-trace-item-sub" title={label}>
                    {label}
                  </span>
                  <span className="eval-trace-item-meta">
                    <span>{formatDurationMs(item.durationMs)}</span>
                    <span>{formatCompactTokens(item.totalTokens)}</span>
                    {item.auditPasses > 0 && (
                      <span className={item.auditPassed ? "is-mint" : "is-red"}>
                        A:{item.auditPasses}
                        {item.auditPassed ? <Check size={14} aria-label="passed" /> : <X size={14} aria-label="failed" />}
                      </span>
                    )}
                  </span>
                </button>
              );
            })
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
              <h3 className="eval-trace-title" title={resp.detail.run.model || undefined}>
                {resp.detail.run.model || "Workflow"}
              </h3>
              <div className="eval-trace-sub">
                <StatusBadge status={resp.detail.run.status} />
                <Badge
                  component="span"
                  size="xs"
                  variant="light"
                  color={resp.digest.harness === "sdk" ? "teal" : "blue"}
                >
                  {resp.digest.harness === "sdk" ? "Python SDK" : "Classic"}
                </Badge>
                <span>
                  {resp.detail.run.role} · {resp.detail.run.kind} · Duration{" "}
                  {formatDurationMs(
                    Math.max(
                      0,
                      (resp.detail.run.endedAt ?? Date.now()) -
                        resp.detail.run.startedAt,
                    ),
                  )}{" "}
                  · {totalFamTokens.toLocaleString()} family tokens · {stageRuns} stage{" "}
                  {stageRuns === 1 ? "run" : "runs"}
                </span>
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
                  leftSection={<Download size={14} />}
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

            {subView === "story" && steps.length > 0 && (
              <div className="eval-trace-subbar">
                <small className="eval-muted">
                  {steps.length} {steps.length === 1 ? "step" : "steps"}
                  {toolCount > 0 && ` · ${toolCount} ${toolCount === 1 ? "call" : "calls"}`}
                  {failCount > 0 && ` · ${failCount} failed`}
                </small>
                {collapsibleIdx.length > 0 && (
                  <Button size="xs" variant="subtle" onClick={() => setAllSteps(!allOpen)}>
                    {allOpen ? "Collapse all" : "Expand all"}
                  </Button>
                )}
              </div>
            )}

            {subView === "events" && (
              <div className="eval-trace-subbar">
                <small className="eval-muted">
                  Showing {resp.detail.events.length} events (
                  {rawEvents ? "raw" : "condensed"})
                </small>
                <Button size="xs" variant="default" onClick={() => setRawEvents((v) => !v)}>
                  {rawEvents ? "Condensed view" : "Raw events"}
                </Button>
              </div>
            )}

            <div className="eval-trace-scroll">
              {subView === "story" && (
                <div className="eval-story-feed">
                  {steps.length === 0 ? (
                    <p className="eval-muted">
                      No Python cells, tool calls, or audit steps found on this stage; switch to Event log or Workflow map.
                    </p>
                  ) : (
                    steps.map((step, i) => (
                      <StepCard
                        key={i}
                        step={step}
                        expanded={isStepOpen(i)}
                        onToggle={() => setStepOpen((prev) => ({ ...prev, [i]: !isStepOpen(i) }))}
                      />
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
                <RawEventAccordion
                  events={resp.detail.events}
                  startedAt={resp.detail.run.startedAt}
                />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
