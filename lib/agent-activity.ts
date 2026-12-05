import type { TraceStore } from "./agent-traces";
import type { TraceRun, TraceEvent } from "./agent-trace-types";
import type {
  AgentActivityData,
  AgentActivityStep,
} from "./agent-activity-types";
const names: Record<string, string> = {
  read_evidence: "Inspecting the recording",
  run_notebook: "Inspecting the recording",
  resolve_java_symbol: "Checking Java symbols",
  read_java_reference: "Reading Java documentation",
  read_cpp_reference: "Reading C++ documentation",
  read_java_source: "Reading Java source",
  search_java_reference: "Searching Java references",
  read_secondary_reference: "Reading a secondary reference",
  find_skill_evidence: "Reviewing practice evidence",
  suggest_coaching_preference: "Proposing a coaching preference",
  search_problems: "Searching problems",
  inspect_problem: "Checking a problem",
};
function toolActivityLabel(tool: string): string {
  if (names[tool]) return names[tool]!;
  const refMatch = /^read_([a-z0-9_]+)_reference$/i.exec(tool);
  if (refMatch) {
    const rawLang = refMatch[1]!;
    const pretty =
      rawLang.toLowerCase() === "cpp"
        ? "C++"
        : rawLang.charAt(0).toUpperCase() + rawLang.slice(1);
    return `Reading ${pretty} documentation`;
  }
  return tool;
}

function truncatePreview(text: string, max = 180): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}
function summarizeIssues(issues: unknown): string | undefined {
  if (typeof issues === "string") {
    const trimmed = issues.trim();
    return trimmed ? truncatePreview(trimmed) : undefined;
  }
  if (!Array.isArray(issues) || !issues.length) return undefined;
  const parts = issues
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") {
        const msg =
          typeof (item as any).message === "string"
            ? (item as any).message.trim()
            : typeof (item as any).kind === "string"
              ? (item as any).kind.trim()
              : "";
        return msg;
      }
      return "";
    })
    .filter(Boolean);
  if (!parts.length) return undefined;
  return truncatePreview(parts.slice(0, 2).join(" · "));
}
function summarizeStageResult(kind: string, value: any): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (kind === "question-generation") {
    if (Array.isArray(value.questions) && value.questions.length) {
      const qs = value.questions
        .map((q: any) =>
          typeof q?.question === "string" ? q.question.trim() : "",
        )
        .filter(Boolean)
        .slice(0, 2);
      if (qs.length) return truncatePreview(`Investigating: ${qs.join(" · ")}`);
    }
    if (Array.isArray(value.refreshIds) && value.refreshIds.length) {
      const ids = value.refreshIds
        .map((id: unknown) => (typeof id === "string" ? id.trim() : ""))
        .filter(Boolean);
      if (ids.length) return truncatePreview(`Refreshing: ${ids.join(", ")}`);
    }
  } else if (kind === "question-analysis") {
    if (Array.isArray(value.answers) && value.answers.length) {
      const first = value.answers.find(
        (a: any) => typeof a?.answer === "string" && a.answer.trim(),
      );
      if (first) return truncatePreview(first.answer);
    }
  } else if (kind === "question-judgment") {
    if (Array.isArray(value.verdicts) && value.verdicts.length) {
      const first = value.verdicts.find(
        (v: any) => typeof v?.answer === "string" && v.answer.trim(),
      );
      const count = value.verdicts.length;
      const prefix = `Verified ${count} finding${count === 1 ? "" : "s"}`;
      return first
        ? truncatePreview(`${prefix}: ${first.answer}`)
        : prefix;
    }
  } else if (kind === "model") {
    if (
      typeof value.coachingSelectionNote === "string" &&
      value.coachingSelectionNote.trim()
    ) {
      return truncatePreview(value.coachingSelectionNote);
    }
  }
  return undefined;
}
function readableToolResult(result: any) {
  if (!Array.isArray(result?.contentItems)) return result;
  const content = result.contentItems.map((item: any) => {
    if (item.type !== "inputText") return item;
    try {
      return JSON.parse(item.text);
    } catch {
      return item.text;
    }
  });
  return {
    success: result.success,
    result: content.length === 1 ? content[0] : content,
  };
}
export function projectActivity(
  runs: (TraceRun & { events: TraceEvent[] })[],
  details = true,
): AgentActivityData | null {
  if (!runs.length) return null;
  const root = runs.find((r) => r.id === r.rootId) ?? runs[0];
  const steps: AgentActivityStep[] = [];
  const audits = new Map(
    runs.flatMap((r) =>
      r.events
        .filter((e) => e.kind === "audit.result")
        .map((e) => {
          const d = e.data as any;
          return [d.traceId, { ok: d.ok, issues: d.issues }] as const;
        }),
    ),
  );
  for (const run of runs) {
    const reviewStage = (
      {
        "solving-analysis": "Recording solving progress",
        "question-generation": "Finding worthwhile questions",
        "question-analysis": "Answering questions from evidence",
        "question-judgment": "Verifying findings and coverage",
      } as Record<string, string>
    )[run.kind];
    let stageStep: AgentActivityStep | null = null;
    if (reviewStage) {
      stageStep = {
        id: `${run.id}:stage`,
        kind: "stage",
        label: reviewStage,
        state:
          run.status === "running"
            ? "running"
            : run.status === "succeeded"
              ? "complete"
              : "failed",
        at: run.startedAt,
        durationMs:
          run.endedAt != null
            ? Math.max(0, run.endedAt - run.startedAt)
            : undefined,
      };
      steps.push(stageStep);
    }
    if (run.kind === "audit") {
      const auditData = audits.get(run.id);
      const auditPreview =
        details && auditData && auditData.ok === false
          ? summarizeIssues(auditData.issues)
          : undefined;
      steps.push({
        id: `${run.id}:audit`,
        kind: "audit",
        label: "Checking the response",
        state:
          run.status === "running"
            ? "running"
            : run.status === "succeeded"
              ? "complete"
              : "failed",
        at: run.startedAt,
        ...(details && auditData ? { output: auditData } : {}),
        ...(auditPreview ? { preview: auditPreview } : {}),
        durationMs:
          run.endedAt != null
            ? Math.max(0, run.endedAt - run.startedAt)
            : undefined,
      });
    }
    const tools = new Map<string, AgentActivityStep>();
    const reasoning = new Map<
      string,
      { step: AgentActivityStep; parts: Map<number, string> }
    >();
    let activeTurnStep: AgentActivityStep | null = null;
    let pendingRevisionStep: AgentActivityStep | null = null;
    let lastTurnOrRevisionStep: AgentActivityStep | null = null;
    let retriedAfterIssue = false;
    let fallbackNote: string | undefined;
    let turnCount = 0;
    const isNested = () =>
      Boolean(reviewStage || activeTurnStep || run.kind === "audit");
    for (const e of run.events) {
      const d = e.data as any;
      if (run.kind === "model" && e.kind === "model.fallback") {
        if (activeTurnStep?.state === "running") {
          activeTurnStep.state = "interrupted";
          activeTurnStep.durationMs = Math.max(0, e.at - activeTurnStep.at);
          if (details && d.from && d.to) {
            activeTurnStep.preview = truncatePreview(
              `Switched from ${d.from} to ${d.to}`,
            );
          }
        }
        activeTurnStep = null;
        retriedAfterIssue = true;
        fallbackNote = d.to
          ? truncatePreview(
              `Using ${d.to}${d.reason ? ` (${d.reason})` : ""}`,
            )
          : undefined;
      } else if (e.kind === "validation.failed") {
        if (run.kind === "model" && activeTurnStep?.state === "running") {
          activeTurnStep.state = "complete";
          activeTurnStep.durationMs = Math.max(0, e.at - activeTurnStep.at);
        }
        const issuePreview = details
          ? summarizeIssues(d.issues ?? d.stage)
          : undefined;
        const step: AgentActivityStep = {
          id: `${run.id}:${e.seq}`,
          kind: "revision",
          label: "Revising the response",
          state: "running",
          at: e.at,
          ...(details ? { output: d.issues ?? d.stage } : {}),
          ...(issuePreview ? { preview: issuePreview } : {}),
        };
        steps.push(step);
        if (run.kind === "model") {
          pendingRevisionStep = step;
          activeTurnStep = step;
          lastTurnOrRevisionStep = step;
        }
      } else if (run.kind === "model" && e.kind === "turn.started") {
        turnCount += 1;
        if (pendingRevisionStep) {
          activeTurnStep = pendingRevisionStep;
          pendingRevisionStep = null;
        } else {
          if (activeTurnStep?.state === "running") {
            activeTurnStep.state = "interrupted";
            activeTurnStep.durationMs = Math.max(0, e.at - activeTurnStep.at);
          }
          const step: AgentActivityStep = {
            id: `${run.id}:turn:${d.ordinal ?? turnCount}`,
            kind: "stage",
            label: retriedAfterIssue
              ? "Retrying response draft"
              : turnCount > 1
                ? "Continuing response draft"
                : "Drafting the response",
            state: "running",
            at: turnCount === 1 ? run.startedAt : e.at,
            ...(details && fallbackNote ? { preview: fallbackNote } : {}),
          };
          steps.push(step);
          activeTurnStep = step;
          lastTurnOrRevisionStep = step;
          retriedAfterIssue = false;
          fallbackNote = undefined;
        }
      } else if (run.kind === "model" && e.kind === "turn.idle_stall") {
        if (activeTurnStep?.state === "running") {
          activeTurnStep.state = "interrupted";
          activeTurnStep.durationMs = Math.max(0, e.at - activeTurnStep.at);
          if (details) {
            activeTurnStep.preview = truncatePreview(
              `Stalled after ${Math.round((d.idleMs ?? 0) / 1000)}s — retrying`,
            );
          }
        }
        activeTurnStep = null;
        retriedAfterIssue = true;
      } else if (
        run.kind === "model" &&
        (e.kind === "turn.timeout" || e.kind === "turn.interrupted")
      ) {
        if (activeTurnStep?.state === "running") {
          activeTurnStep.state =
            e.kind === "turn.timeout" ? "failed" : "interrupted";
          activeTurnStep.durationMs = Math.max(0, e.at - activeTurnStep.at);
        }
        activeTurnStep = null;
      } else if (run.kind === "model" && e.kind === "turn.completed") {
        if (activeTurnStep?.state === "running") {
          const turnStatus = d.turn?.status ?? d.status;
          activeTurnStep.state =
            !turnStatus || turnStatus === "completed"
              ? "complete"
              : turnStatus === "interrupted"
                ? "interrupted"
                : "failed";
          activeTurnStep.durationMs = Math.max(0, e.at - activeTurnStep.at);
        }
        activeTurnStep = null;
      } else if (e.kind === "result") {
        if (details) {
          const summaryPreview = summarizeStageResult(run.kind, d.value);
          if (summaryPreview) {
            if (stageStep && !stageStep.preview) {
              stageStep.preview = summaryPreview;
            } else if (
              lastTurnOrRevisionStep &&
              !lastTurnOrRevisionStep.preview
            ) {
              lastTurnOrRevisionStep.preview = summaryPreview;
            }
          }
        }
      } else if (e.kind === "tool.started") {
        const purposePreview =
          details &&
          typeof d.arguments?.purpose === "string" &&
          d.arguments.purpose.trim()
            ? truncatePreview(d.arguments.purpose)
            : undefined;
        const step: AgentActivityStep = {
          id: `${run.id}:tool:${d.callId}`,
          kind: "tool",
          label: toolActivityLabel(String(d.tool)),
          state: "running",
          at: e.at,
          ...(isNested() ? { nested: true } : {}),
          ...(purposePreview ? { preview: purposePreview } : {}),
          ...(details ? { input: d.arguments } : {}),
        };
        tools.set(String(d.callId), step);
        steps.push(step);
      } else if (e.kind === "tool.completed" || e.kind === "tool.abandoned") {
        const step = tools.get(String(d.callId));
        if (step) {
          step.state =
            e.kind === "tool.abandoned"
              ? "interrupted"
              : d.result?.success === false || d.error
                ? "failed"
                : "complete";
          step.durationMs = d.durationMs;
          if (details) step.output = readableToolResult(d.result ?? d.error);
        }
      } else if (e.kind === "search.started" || e.kind === "search.completed") {
        const id = `${run.id}:search:${d.item?.id}`;
        let step = steps.find((s) => s.id === id);
        if (!step) {
          step = {
            id,
            kind: "search",
            label: "Searching documentation",
            state: "running",
            at: e.at,
            ...(isNested() ? { nested: true } : {}),
          };
          steps.push(step);
        }
        if (e.kind === "search.completed") {
          step.state = "complete";
          step.durationMs = Math.max(0, e.at - step.at);
        }
        if (details) step.output = d.item;
      } else if (
        e.kind === "reasoning.summary.delta" ||
        e.kind === "reasoning.summary.completed"
      ) {
        const id = `${run.id}:reasoning:${d.itemId}`;
        let entry = reasoning.get(id);
        if (!entry) {
          entry = {
            step: {
              id,
              kind: "reasoning",
              label: "Thinking summary",
              state: "running",
              at: e.at,
              ...(isNested() ? { nested: true } : {}),
            },
            parts: new Map(),
          };
          reasoning.set(id, entry);
          steps.push(entry.step);
        }
        if (e.kind === "reasoning.summary.completed") {
          entry.parts = new Map((d.summary as string[]).map((s, i) => [i, s]));
          entry.step.state = "complete";
          entry.step.durationMs = Math.max(0, e.at - entry.step.at);
        } else
          entry.parts.set(
            d.summaryIndex,
            (entry.parts.get(d.summaryIndex) ?? "") + d.delta,
          );
        if (details)
          entry.step.text = [...entry.parts]
            .sort((a, b) => a[0] - b[0])
            .map((p) => p[1])
            .join("\n\n");
      } else if (e.kind === "runtime.error")
        steps.push({
          id: `${run.id}:${e.seq}`,
          kind: "error",
          label: d.willRetry
            ? "Retrying a request"
            : "Request encountered a problem",
          state: d.willRetry ? "running" : "failed",
          at: e.at,
          ...(details ? { output: d.error?.message } : {}),
        });
    }
    if (run.status !== "running")
      for (const step of steps.filter(
        (s) => s.id.startsWith(run.id) && s.state === "running",
      )) {
        step.state = run.status === "succeeded" ? "complete" : "interrupted";
        if (step.durationMs === undefined && run.endedAt != null) {
          step.durationMs = Math.max(0, run.endedAt - step.at);
        }
      }
  }
  steps.sort((a, b) => a.at - b.at);
  const active = steps.findLast(
    (s) => s.state === "running" && s.kind !== "reasoning",
  );
  const status = runs.some((r) => r.status === "running")
    ? "running"
    : root.status;
  const label =
    status === "running"
      ? (active?.label ?? "Thinking…")
      : status === "succeeded"
        ? "View reply activity"
        : status === "timed-out"
          ? "Request timed out"
          : status === "interrupted"
            ? "Request interrupted"
            : "Request did not finish";
  let liveReasoning: AgentActivityData["liveReasoning"] | undefined;
  if (details) {
    const runningReasoning = steps.findLast(
      (s) => s.kind === "reasoning" && s.state === "running" && !!s.text?.trim(),
    );
    if (runningReasoning?.text) {
      liveReasoning = {
        text: truncatePreview(runningReasoning.text, 240),
        source: "reasoning",
        running: true,
      };
    } else {
      const candidate = steps.findLast(
        (s) =>
          (s.kind === "reasoning" && !!s.text?.trim()) || !!s.preview?.trim(),
      );
      if (candidate) {
        const text =
          candidate.kind === "reasoning" ? candidate.text! : candidate.preview!;
        liveReasoning = {
          text: truncatePreview(text, 240),
          source: candidate.kind === "reasoning" ? "reasoning" : "stage",
          running: candidate.state === "running",
        };
      }
    }
  }
  return {
    traceId: root.id,
    status,
    label,
    startedAt: root.startedAt,
    endedAt: status === "running" ? null : root.endedAt,
    serverNow: Date.now(),
    steps,
    detailsHidden: !details,
    hasReasoningSummary: steps.some((s) => s.kind === "reasoning"),
    ...(liveReasoning ? { liveReasoning } : {}),
  };
}
export function readActivity(
  db: TraceStore,
  query: {
    traceId?: string;
    attemptId: string;
    feature: "reflection" | "coaching" | "java-help";
    subjectId?: string;
    since?: number;
    details?: boolean;
  },
  allowDetails = true,
) {
  db.recover();
  let row: any;
  const roles =
    query.feature === "reflection"
      ? ["prepare", "reflect"]
      : query.feature === "coaching"
        ? ["coach"]
        : ["java help"];
  if (query.traceId)
    row = db.db
      .prepare("SELECT * FROM agent_runs WHERE id=? AND attemptId=?")
      .get(query.traceId, query.attemptId);
  else {
    row = db.db
      .prepare(
        `SELECT * FROM agent_runs WHERE attemptId=? AND kind='workflow' AND role IN (${roles.map(() => "?").join(",")}) ${query.subjectId ? "AND subjectId=?" : ""} AND (status='running' OR startedAt>=?) ORDER BY startedAt DESC,rowid DESC LIMIT 1`,
      )
      .get(
        query.attemptId,
        ...roles,
        ...(query.subjectId ? [query.subjectId] : []),
        query.since ?? 0,
      );
  }
  if (!row) return null;
  const root = db.db
    .prepare("SELECT role,subjectId FROM agent_runs WHERE id=?")
    .get(row.rootId);
  const modelRole =
    query.feature === "reflection"
      ? "reflection coach"
      : query.feature === "java-help"
        ? "java reference"
        : "coach";
  if (
    !root ||
    ![...roles, modelRole].includes(String(root.role)) ||
    (query.subjectId && root.subjectId !== query.subjectId)
  )
    return null;
  const runs = db.db
    .prepare("SELECT * FROM agent_runs WHERE rootId=? ORDER BY startedAt,rowid")
    .all(row.rootId)
    .map((r) => ({
      ...db.decode(r),
      events: db.db
        .prepare(
          "SELECT seq,at,kind,data FROM agent_events WHERE runId=? AND (kind LIKE 'tool.%' OR kind LIKE 'search.%' OR kind LIKE 'reasoning.summary.%' OR kind IN ('validation.failed','runtime.error','audit.result','turn.started','turn.completed','turn.idle_stall','turn.timeout','turn.interrupted','model.fallback','result')) ORDER BY seq",
        )
        .all(r.id)
        .map((e: any) => ({ ...e, data: JSON.parse(e.data) })),
    }));
  return projectActivity(runs, allowDetails && !!query.details);
}
