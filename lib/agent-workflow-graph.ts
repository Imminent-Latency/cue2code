import type { AgentFeature } from "./agent-settings";
import type {
  TraceEvent,
  TraceRun,
  TraceStatus,
  UsageTotals,
  UsageWindowSummary,
} from "./agent-trace-types";

export type AgentId =
  | "coach"
  | "auditor"
  | "focused"
  | "reference"
  | "evaluator"
  | "planner";

export type StageTone =
  | "workflow"
  | "analysis"
  | "research"
  | "model"
  | "audit"
  | "evaluator";

export type BlueprintNode = {
  id: string;
  label: string;
  sublabel?: string;
  tone: StageTone;
  x: number;
  y: number;
  w?: number;
  h?: number;
};

export type BlueprintEdge = {
  from: string;
  to: string;
  dashed?: boolean;
  label?: string;
};

export type AgentBlueprint = {
  width: number;
  height: number;
  nodes: BlueprintNode[];
  edges: BlueprintEdge[];
};

export type AgentDefinition = {
  id: AgentId;
  name: string;
  tagline: string;
  description: string;
  featureIds: readonly AgentFeature[];
  primaryFeatureId: AgentFeature;
  usageFeatures: readonly string[];
  usageStages?: readonly string[];
  workflowRoles: readonly string[];
  recentKind?: string;
  hasMemory: boolean;
  tools: readonly string[];
  blueprint: AgentBlueprint;
};

export const AGENT_ROSTER: readonly AgentDefinition[] = [
  {
    id: "coach",
    name: "Reflection Coach",
    tagline: "Solving analysis, question review & reflection turns",
    description:
      "Indexes recording milestones upfront, orchestrates 3-stage Question Review, leads slim post-attempt reflection turns, and honors your saved Coach memory.",
    featureIds: ["reflection"],
    primaryFeatureId: "reflection",
    usageFeatures: ["reflection", "pre-intake", "background-solving"],
    workflowRoles: ["reflect", "prepare", "solving analysis"],
    hasMemory: true,
    tools: ["recording_index", "parallel_tools", "notebook", "memory"],
    blueprint: {
      width: 680,
      height: 158,
      nodes: [
        {
          id: "solve",
          label: "Solving analysis",
          sublabel: "Milestones",
          tone: "analysis",
          x: 16,
          y: 48,
        },
        {
          id: "plan",
          label: "Index & planner",
          sublabel: "Recording map",
          tone: "workflow",
          x: 176,
          y: 48,
        },
        {
          id: "evidence",
          label: "Parallel analysts",
          sublabel: "Read-only batch",
          tone: "research",
          x: 336,
          y: 16,
        },
        {
          id: "judge",
          label: "Coverage judge",
          sublabel: "Sanitize refs",
          tone: "analysis",
          x: 336,
          y: 86,
        },
        {
          id: "reply",
          label: "Slim coach turn",
          sublabel: "Memory + tone",
          tone: "model",
          x: 496,
          y: 16,
        },
        {
          id: "audit",
          label: "Verification audit",
          sublabel: "Hydrator + 2-tier",
          tone: "audit",
          x: 496,
          y: 86,
        },
      ],
      edges: [
        { from: "solve", to: "plan" },
        { from: "plan", to: "evidence" },
        { from: "evidence", to: "judge" },
        { from: "judge", to: "reply" },
        { from: "reply", to: "audit", dashed: true },
        { from: "audit", to: "reply", dashed: true },
      ],
    },
  },
  {
    id: "auditor",
    name: "Evidence Auditor",
    tagline: "Two-tier claim verification & anti-goalpost guard",
    description:
      "Runs Stage-A deterministic EvidenceHydrator (<5ms) followed by a bounded-tool stateful Stage-B LLM Auditor (max 3 rounds) to verify reflection claims without moving goalposts.",
    featureIds: ["auditor"],
    primaryFeatureId: "auditor",
    usageFeatures: [],
    usageStages: ["audit"],
    workflowRoles: ["reflect"],
    recentKind: "audit",
    hasMemory: false,
    tools: ["evidence_hydrator", "replay_seq", "diff_seqs", "verify_trace_math"],
    blueprint: {
      width: 680,
      height: 120,
      nodes: [
        {
          id: "draft",
          label: "Coach draft",
          sublabel: "Slim turn output",
          tone: "workflow",
          x: 16,
          y: 30,
        },
        {
          id: "hydrator",
          label: "Stage A hydrator",
          sublabel: "<5ms receipts",
          tone: "research",
          x: 180,
          y: 30,
        },
        {
          id: "auditor",
          label: "Stage B auditor",
          sublabel: "2-tier + tools",
          tone: "audit",
          x: 344,
          y: 30,
        },
        {
          id: "gate",
          label: "Progress gate",
          sublabel: "Pass or repair",
          tone: "model",
          x: 508,
          y: 30,
        },
      ],
      edges: [
        { from: "draft", to: "hydrator" },
        { from: "hydrator", to: "auditor" },
        { from: "auditor", to: "gate" },
        { from: "gate", to: "draft", dashed: true },
      ],
    },
  },
  {
    id: "focused",
    name: "Focused Coach",
    tagline: "Targeted concept coaching from debrief exercises",
    description:
      "Guides focused follow-up practice around a debrief exercise rubric with bounded recording context, deterministic understanding validation, and saved Coach memory.",
    featureIds: ["coaching"],
    primaryFeatureId: "coaching",
    usageFeatures: ["coaching"],
    workflowRoles: ["coach"],
    hasMemory: true,
    tools: ["attempt_context", "rubric_validator", "memory"],
    blueprint: {
      width: 520,
      height: 120,
      nodes: [
        {
          id: "exercise",
          label: "Debrief exercise",
          sublabel: "Rubric & prompt",
          tone: "workflow",
          x: 16,
          y: 30,
        },
        {
          id: "context",
          label: "Attempt & code",
          sublabel: "Bounded tools",
          tone: "research",
          x: 184,
          y: 30,
        },
        {
          id: "reply",
          label: "Focused reply",
          sublabel: "Rubric validator",
          tone: "model",
          x: 352,
          y: 30,
        },
      ],
      edges: [
        { from: "exercise", to: "context" },
        { from: "context", to: "reply" },
      ],
    },
  },
  {
    id: "reference",
    name: "Promptbook",
    tagline: "Language-agnostic Java 25 & C++23 API lookups",
    description:
      "Answers targeted API and syntax questions in LeetCode and AoC using parallel doc prefetch and deterministic URL & anti-spoiler guards with zero LLM audit latency.",
    featureIds: ["reference"],
    primaryFeatureId: "reference",
    usageFeatures: ["java-help"],
    workflowRoles: ["java help"],
    hasMemory: false,
    tools: ["local_doc_index", "provider_docs", "url_spoiler_guard"],
    blueprint: {
      width: 680,
      height: 120,
      nodes: [
        {
          id: "ask",
          label: "Editor question",
          sublabel: "Java 25 / C++23",
          tone: "workflow",
          x: 16,
          y: 30,
        },
        {
          id: "prefetch",
          label: "Doc prefetch",
          sublabel: "LocalDocIndex",
          tone: "research",
          x: 180,
          y: 30,
        },
        {
          id: "reply",
          label: "Reference reply",
          sublabel: "Parallel fetch",
          tone: "model",
          x: 344,
          y: 30,
        },
        {
          id: "guard",
          label: "Policy guard",
          sublabel: "URL & anti-spoiler",
          tone: "audit",
          x: 508,
          y: 30,
        },
      ],
      edges: [
        { from: "ask", to: "prefetch" },
        { from: "prefetch", to: "reply" },
        { from: "reply", to: "guard" },
        { from: "guard", to: "reply", dashed: true },
      ],
    },
  },
  {
    id: "evaluator",
    name: "Skill Evaluator",
    tagline: "Async reflection debriefs & zero-tool rating attribution",
    description:
      "Synthesizes post-reflection takeaways and targeted exercises asynchronously, and attributes completed attempts across 13 skill domains using verified facts with deterministic guards.",
    featureIds: ["evaluation"],
    primaryFeatureId: "evaluation",
    usageFeatures: ["evaluation"],
    workflowRoles: ["rating attribution", "evaluate", "debrief"],
    hasMemory: false,
    tools: ["debrief_synthesizer", "verified_facts", "deterministic_guard"],
    blueprint: {
      width: 680,
      height: 120,
      nodes: [
        {
          id: "attempt",
          label: "Attempt & check-in",
          sublabel: "Verified facts",
          tone: "workflow",
          x: 16,
          y: 30,
        },
        {
          id: "debrief",
          label: "Debrief & rating",
          sublabel: "Zero-audit turns",
          tone: "evaluator",
          x: 180,
          y: 30,
        },
        {
          id: "guard",
          label: "Schema & receipt",
          sublabel: "Deterministic guard",
          tone: "audit",
          x: 344,
          y: 30,
        },
        {
          id: "update",
          label: "Takeaways & ledger",
          sublabel: "13-domain ratings",
          tone: "model",
          x: 508,
          y: 30,
        },
      ],
      edges: [
        { from: "attempt", to: "debrief" },
        { from: "debrief", to: "guard" },
        { from: "guard", to: "update" },
      ],
    },
  },
  {
    id: "planner",
    name: "Problem Planner",
    tagline: "Zero-tool next-problem steering tuned to skill ratings",
    description:
      "Inspects your 13-domain ratings and spaced-recall queue, steers the next problem in a single zero-tool turn, and enforces deterministic catalog and anti-spoiler guards.",
    featureIds: ["planning"],
    primaryFeatureId: "planning",
    usageFeatures: ["planning"],
    workflowRoles: ["problem prescription", "prescription"],
    hasMemory: false,
    tools: ["rating_profile", "zero_tool_steer", "spoiler_guard"],
    blueprint: {
      width: 520,
      height: 120,
      nodes: [
        {
          id: "ratings",
          label: "Ratings & recall",
          sublabel: "Domains + queue",
          tone: "evaluator",
          x: 16,
          y: 30,
        },
        {
          id: "steer",
          label: "Prescription steer",
          sublabel: "Zero-tool turn",
          tone: "model",
          x: 184,
          y: 30,
        },
        {
          id: "guard",
          label: "Catalog & guard",
          sublabel: "Anti-spoiler",
          tone: "audit",
          x: 352,
          y: 30,
        },
      ],
      edges: [
        { from: "ratings", to: "steer" },
        { from: "steer", to: "guard" },
      ],
    },
  },
] as const;

export function getAgentDefinition(agentId: AgentId): AgentDefinition {
  return AGENT_ROSTER.find((a) => a.id === agentId) ?? AGENT_ROSTER[0];
}

export type WorkflowMeta = {
  role: string;
  label: string;
  shortLabel: string;
  agentId: AgentId;
  description: string;
};

export const WORKFLOW_DEFINITIONS: readonly WorkflowMeta[] = [
  {
    role: "reflect",
    label: "Reflection",
    shortLabel: "Reflection",
    agentId: "coach",
    description:
      "Interactive reflection turns with evidence review and verification audits.",
  },
  {
    role: "prepare",
    label: "Pre-intake review",
    shortLabel: "Pre-intake",
    agentId: "coach",
    description:
      "Background evidence and question review prepared during intake.",
  },
  {
    role: "solving analysis",
    label: "Solving analysis",
    shortLabel: "Solving analysis",
    agentId: "coach",
    description: "Milestone summaries and doc checks while you code.",
  },
  {
    role: "java help",
    label: "Reference help",
    shortLabel: "Reference help",
    agentId: "reference",
    description:
      "In-editor Java 25 / C++23 reference lookups with verification.",
  },
  {
    role: "problem prescription",
    label: "Problem prescription",
    shortLabel: "Problem planner",
    agentId: "planner",
    description:
      "Next-problem selection based on ratings and recall cadence.",
  },
  {
    role: "rating attribution",
    label: "Rating attribution",
    shortLabel: "Rating attribution",
    agentId: "evaluator",
    description:
      "Post-attempt domain attribution and skill rating updates.",
  },
  {
    role: "coach",
    label: "Focused coaching",
    shortLabel: "Coaching",
    agentId: "focused",
    description: "Targeted concept conversation.",
  },
  {
    role: "evaluate",
    label: "Assessment feedback",
    shortLabel: "Feedback",
    agentId: "evaluator",
    description: "Structured post-assessment evaluation.",
  },
  {
    role: "debrief",
    label: "Assessment debrief",
    shortLabel: "Debrief",
    agentId: "evaluator",
    description: "Async post-reflection takeaways and targeted exercise synthesis.",
  },
];

function titleCaseRole(role: string): string {
  return role
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function workflowMeta(role: string): WorkflowMeta {
  const normalized = role.trim().toLowerCase();
  if (normalized === "prescription") {
    return (
      WORKFLOW_DEFINITIONS.find((d) => d.role === "problem prescription") ?? {
        role,
        label: "Problem prescription",
        shortLabel: "Problem planner",
        agentId: "planner",
        description:
          "Next-problem selection based on ratings and recall cadence.",
      }
    );
  }
  const match = WORKFLOW_DEFINITIONS.find((d) => d.role === normalized);
  if (match) return match;
  const titled = titleCaseRole(role) || "Workflow";
  return {
    role,
    label: titled,
    shortLabel: titled,
    agentId: "coach",
    description: "Recorded agent workflow.",
  };
}

export function stageMeta(run: Pick<TraceRun, "role" | "kind">): {
  label: string;
  tone: StageTone;
  isContainer: boolean;
} {
  const kind = run.kind;
  const role = run.role.toLowerCase();
  if (kind === "workflow") {
    return {
      label: workflowMeta(run.role).label,
      tone: "workflow",
      isContainer: true,
    };
  }
  if (kind === "question-review") {
    return {
      label: "Question review",
      tone: "workflow",
      isContainer: true,
    };
  }
  if (kind === "question-generation") {
    return {
      label: "Question planner",
      tone: "analysis",
      isContainer: false,
    };
  }
  if (kind === "question-analysis") {
    return {
      label: "Evidence analyst",
      tone: "analysis",
      isContainer: false,
    };
  }
  if (kind === "question-judgment") {
    return {
      label: "Coverage judge",
      tone: "analysis",
      isContainer: false,
    };
  }
  if (kind === "solving-analysis") {
    return {
      label: "Solving analyzer",
      tone: "analysis",
      isContainer: false,
    };
  }
  if (kind === "research") {
    return {
      label: "Doc research",
      tone: "research",
      isContainer: false,
    };
  }
  if (kind === "audit") {
    return {
      label: "Audit",
      tone: "audit",
      isContainer: false,
    };
  }
  if (kind === "rating-attribution") {
    return {
      label: "Rating attribution",
      tone: "evaluator",
      isContainer: false,
    };
  }
  if (kind === "reference-help") {
    return {
      label: "Promptbook reply",
      tone: "model",
      isContainer: false,
    };
  }
  if (kind === "evaluation-reply") {
    return {
      label: "Debrief reply",
      tone: "evaluator",
      isContainer: false,
    };
  }
  if (kind === "model") {
    if (role.includes("reference")) {
      return { label: "Reference reply", tone: "model", isContainer: false };
    }
    if (role.includes("planner")) {
      return { label: "Problem picker", tone: "model", isContainer: false };
    }
    if (role.includes("evaluator")) {
      return { label: "Debrief reply", tone: "evaluator", isContainer: false };
    }
    if (role.includes("coach")) {
      return { label: "Coach reply", tone: "model", isContainer: false };
    }
    return {
      label: titleCaseRole(run.role) || "Model call",
      tone: "model",
      isContainer: false,
    };
  }
  return {
    label: titleCaseRole(kind) || titleCaseRole(run.role) || "Step",
    tone: "model",
    isContainer: false,
  };
}

export function extractRunTotalTokens(
  usage: Record<string, number> | null | undefined,
): number {
  if (!usage) return 0;
  const total = Number(usage.totalTokens ?? usage.total_tokens ?? 0);
  if (Number.isFinite(total) && total > 0) return Math.round(total);
  const input = Number(usage.inputTokens ?? usage.input_tokens ?? 0);
  const output = Number(usage.outputTokens ?? usage.output_tokens ?? 0);
  const sum =
    (Number.isFinite(input) ? input : 0) +
    (Number.isFinite(output) ? output : 0);
  return sum > 0 ? Math.round(sum) : 0;
}

export function formatCompactTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return "0";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
  return String(Math.round(tokens));
}

export function formatDurationMs(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  if (safe < 1000) return `${safe}ms`;
  if (safe < 60_000) return `${(safe / 1000).toFixed(1)}s`;
  const mins = Math.floor(safe / 60_000);
  const remSec = Math.round((safe % 60_000) / 1000);
  if (remSec === 60) return `${mins + 1}m 0s`;
  return `${mins}m ${remSec}s`;
}

export type GraphNode = {
  id: string;
  parentId: string | null;
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  subtitle: string;
  role: string;
  kind: string;
  tone: StageTone;
  status: TraceStatus;
  isContainer: boolean;
  startOffsetMs: number;
  durationMs: number;
  tokens: number;
  tokenSharePct: number;
  model: string | null;
  effort: string | null;
  error: string | null;
};

export type GraphEdge = {
  from: string;
  to: string;
  path: string;
  dashed: boolean;
};

export type WorkflowGraphSummary = {
  totalDurationMs: number;
  totalTokens: number;
  stepCount: number;
  modelCallCount: number;
  auditCount: number;
  failedCount: number;
  runningCount: number;
  maxParallelism: number;
};

export type WorkflowGraphLayout = {
  rootId: string;
  width: number;
  height: number;
  nodes: GraphNode[];
  edges: GraphEdge[];
  summary: WorkflowGraphSummary;
};

const NODE_W = 196;
const NODE_H = 66;
const COL_GAP = 54;
const ROW_GAP = 18;
const PAD_X = 20;
const PAD_Y = 20;

function orderFamilyRuns(family: TraceRun[]): {
  root: TraceRun | undefined;
  childrenByParent: Map<string, TraceRun[]>;
  ordered: TraceRun[];
} {
  if (family.length === 0) {
    return {
      root: undefined,
      childrenByParent: new Map(),
      ordered: [],
    };
  }
  const sorted = [...family].sort(
    (a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id),
  );
  const byId = new Map(sorted.map((r) => [r.id, r]));
  const root = sorted.find((r) => r.parentId === null) ?? sorted[0];
  const childrenByParent = new Map<string, TraceRun[]>();
  for (const run of sorted) {
    if (run.id === root.id) continue;
    const pid =
      run.parentId && byId.has(run.parentId) ? run.parentId : root.id;
    let list = childrenByParent.get(pid);
    if (!list) {
      list = [];
      childrenByParent.set(pid, list);
    }
    list.push(run);
  }
  return { root, childrenByParent, ordered: sorted };
}

function buildSiblingLabels(
  root: TraceRun,
  childrenByParent: Map<string, TraceRun[]>,
): Map<string, { label: string; tone: StageTone; isContainer: boolean }> {
  const labels = new Map<
    string,
    { label: string; tone: StageTone; isContainer: boolean }
  >();
  labels.set(root.id, stageMeta(root));

  for (const siblings of childrenByParent.values()) {
    const counts = new Map<string, number>();
    for (const s of siblings) {
      const k = `${s.kind}::${s.role}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const seen = new Map<string, number>();
    for (const s of siblings) {
      const meta = stageMeta(s);
      const k = `${s.kind}::${s.role}`;
      const total = counts.get(k) ?? 1;
      if (total > 1) {
        const n = (seen.get(k) ?? 0) + 1;
        seen.set(k, n);
        labels.set(s.id, {
          ...meta,
          label: `${meta.label} #${n}`,
        });
      } else {
        labels.set(s.id, meta);
      }
    }
  }
  return labels;
}

function computeMaxParallelism(family: TraceRun[], now: number): number {
  const leafRuns = family.filter((r) => !stageMeta(r).isContainer);
  const target = leafRuns.length > 0 ? leafRuns : family;
  if (target.length === 0) return 0;

  const points: { t: number; delta: number }[] = [];
  for (const r of target) {
    const start = r.startedAt;
    const end = Math.max(start + 1, r.endedAt ?? now);
    points.push({ t: start, delta: 1 });
    points.push({ t: end, delta: -1 });
  }
  // End events (-1) before Start events (+1) at identical millisecond timestamps
  // so strictly sequential handoffs count as 1 concurrent run, not 2.
  points.sort((a, b) => a.t - b.t || a.delta - b.delta);

  let current = 0;
  let peak = 0;
  for (const pt of points) {
    current += pt.delta;
    if (current > peak) peak = current;
  }
  return peak;
}

export function buildWorkflowGraph(
  family: TraceRun[],
  now = Date.now(),
): WorkflowGraphLayout {
  const { root, childrenByParent, ordered } = orderFamilyRuns(family);
  if (!root) {
    return {
      rootId: "",
      width: 400,
      height: 120,
      nodes: [],
      edges: [],
      summary: {
        totalDurationMs: 0,
        totalTokens: 0,
        stepCount: 0,
        modelCallCount: 0,
        auditCount: 0,
        failedCount: 0,
        runningCount: 0,
        maxParallelism: 0,
      },
    };
  }

  const labelMap = buildSiblingLabels(root, childrenByParent);
  const origin = Math.min(...ordered.map((r) => r.startedAt));
  const horizon = Math.max(origin + 1, ...ordered.map((r) => r.endedAt ?? now));
  const totalDurationMs = Math.max(0, horizon - origin);

  let nonContainerTokens = 0;
  let fallbackContainerTokens = 0;
  let modelCallCount = 0;
  let auditCount = 0;
  let failedCount = 0;
  let runningCount = 0;

  for (const r of ordered) {
    const meta = labelMap.get(r.id) ?? stageMeta(r);
    const tok = extractRunTotalTokens(r.usage);
    if (meta.isContainer) {
      fallbackContainerTokens += tok;
    } else {
      nonContainerTokens += tok;
      modelCallCount++;
    }
    if (r.kind === "audit") auditCount++;
    if (
      r.status === "failed" ||
      r.status === "interrupted" ||
      r.status === "timed-out"
    ) {
      failedCount++;
    } else if (r.status === "running") {
      runningCount++;
    }
  }

  const totalTokens =
    ordered.length === 1 && nonContainerTokens === 0
      ? fallbackContainerTokens
      : nonContainerTokens;

  const posMap = new Map<string, { depth: number; x: number; y: number }>();
  let nextSlot = 0;
  let maxDepth = 0;

  function place(nodeId: string, depth: number): number {
    if (depth > maxDepth) maxDepth = depth;
    const kids = childrenByParent.get(nodeId) ?? [];
    const x = PAD_X + depth * (NODE_W + COL_GAP);
    if (kids.length === 0) {
      const y = PAD_Y + nextSlot * (NODE_H + ROW_GAP);
      nextSlot++;
      posMap.set(nodeId, { depth, x, y });
      return y;
    }
    const childYs = kids.map((k) => place(k.id, depth + 1));
    const y = (childYs[0] + childYs[childYs.length - 1]) / 2;
    posMap.set(nodeId, { depth, x, y });
    return y;
  }

  place(root.id, 0);

  const nodes: GraphNode[] = [];
  const nodeById = new Map<string, GraphNode>();

  function collect(nodeId: string, actualParentId: string | null) {
    const run = ordered.find((r) => r.id === nodeId);
    const pos = posMap.get(nodeId);
    if (!run || !pos) return;
    const meta = labelMap.get(nodeId) ?? stageMeta(run);
    const tokens = extractRunTotalTokens(run.usage);
    const durationMs = Math.max(0, (run.endedAt ?? now) - run.startedAt);
    const tokenSharePct =
      totalTokens > 0 && (!meta.isContainer || ordered.length === 1)
        ? Math.min(100, Math.round((tokens / totalTokens) * 100))
        : 0;
    const subtitleParts = [
      run.model ?? (meta.isContainer ? "Workflow container" : run.kind),
      run.effort ?? undefined,
    ].filter(Boolean);

    const gNode: GraphNode = {
      id: run.id,
      parentId: actualParentId,
      depth: pos.depth,
      x: pos.x,
      y: pos.y,
      w: NODE_W,
      h: NODE_H,
      label: meta.label,
      subtitle: subtitleParts.join(" · "),
      role: run.role,
      kind: run.kind,
      tone: meta.tone,
      status: run.status,
      isContainer: meta.isContainer,
      startOffsetMs: Math.max(0, run.startedAt - origin),
      durationMs,
      tokens,
      tokenSharePct,
      model: run.model,
      effort: run.effort,
      error: run.error,
    };
    nodes.push(gNode);
    nodeById.set(gNode.id, gNode);

    const kids = childrenByParent.get(nodeId) ?? [];
    for (const k of kids) {
      collect(k.id, nodeId);
    }
  }

  collect(root.id, null);

  const edges: GraphEdge[] = [];
  for (const node of nodes) {
    if (!node.parentId) continue;
    const parent = nodeById.get(node.parentId);
    if (!parent) continue;
    const x1 = parent.x + parent.w;
    const y1 = parent.y + parent.h / 2;
    const x2 = node.x;
    const y2 = node.y + node.h / 2;
    const cx = (x1 + x2) / 2;
    const path = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
    edges.push({
      from: parent.id,
      to: node.id,
      path,
      dashed: node.tone === "audit" || node.tone === "research",
    });
  }

  const width = PAD_X * 2 + (maxDepth + 1) * NODE_W + maxDepth * COL_GAP;
  const rows = Math.max(1, nextSlot);
  const height = PAD_Y * 2 + rows * NODE_H + (rows - 1) * ROW_GAP;

  return {
    rootId: root.id,
    width,
    height,
    nodes,
    edges,
    summary: {
      totalDurationMs,
      totalTokens,
      stepCount: ordered.length,
      modelCallCount,
      auditCount,
      failedCount,
      runningCount,
      maxParallelism: computeMaxParallelism(ordered, now),
    },
  };
}

export type WaterfallMarker = {
  seq: number;
  kind: string;
  label: string;
  pct: number;
  tone: "tool" | "warn" | "error" | "done" | "audit";
};

export type WaterfallRow = {
  id: string;
  depth: number;
  label: string;
  role: string;
  kind: string;
  tone: StageTone;
  status: TraceStatus;
  isContainer: boolean;
  startOffsetMs: number;
  durationMs: number;
  startPct: number;
  widthPct: number;
  tokens: number;
  model: string | null;
  markers: WaterfallMarker[];
};

export type WorkflowWaterfallLayout = {
  totalDurationMs: number;
  ticks: { pct: number; label: string }[];
  rows: WaterfallRow[];
};

function clampPct(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

function markerForEvent(
  event: TraceEvent,
  origin: number,
  totalDurationMs: number,
): WaterfallMarker | null {
  const kind = event.kind;
  const data =
    event.data && typeof event.data === "object" && !Array.isArray(event.data)
      ? (event.data as Record<string, unknown>)
      : undefined;
  let tone: WaterfallMarker["tone"] | null = null;
  if (kind === "tool.call" || kind === "tool.started" || kind === "tool.batch.started") {
    tone = "tool";
  } else if (kind === "audit.hydrator") {
    tone = Number(data?.blockingCount ?? 0) > 0 ? "warn" : "audit";
  } else if (kind === "audit.result") {
    tone =
      data?.ok === false || Number(data?.goalpostDowngradedCount ?? 0) > 0
        ? "warn"
        : "audit";
  } else if (kind === "question-review.index") {
    tone = "audit";
  } else if (
    kind === "validation.failed" ||
    kind === "audit.failed" ||
    kind === "question-review.sanitized" ||
    kind === "tool.stall_breaker"
  ) {
    tone = "warn";
  } else if (kind === "error" || kind === "turn.failed") {
    tone = "error";
  } else if (kind === "message.completed") {
    tone = "done";
  }
  if (!tone) return null;

  const pct = clampPct(((event.at - origin) / totalDurationMs) * 100);
  return {
    seq: event.seq,
    kind,
    label: event.summary ? `${kind}: ${event.summary}` : kind,
    pct,
    tone,
  };
}

export function buildWorkflowWaterfall(
  family: TraceRun[],
  eventsByRunId: Record<string, TraceEvent[]> = {},
  now = Date.now(),
): WorkflowWaterfallLayout {
  const { root, childrenByParent, ordered } = orderFamilyRuns(family);
  if (!root) {
    return {
      totalDurationMs: 0,
      ticks: [
        { pct: 0, label: "0ms" },
        { pct: 100, label: "0ms" },
      ],
      rows: [],
    };
  }

  const labelMap = buildSiblingLabels(root, childrenByParent);
  const origin = Math.min(...ordered.map((r) => r.startedAt));
  const horizon = Math.max(origin + 1, ...ordered.map((r) => r.endedAt ?? now));
  const totalDurationMs = Math.max(1, horizon - origin);

  const rows: WaterfallRow[] = [];
  function walk(node: TraceRun, depth: number) {
    const meta = labelMap.get(node.id) ?? stageMeta(node);
    const startOffsetMs = Math.max(0, node.startedAt - origin);
    const durationMs = Math.max(0, (node.endedAt ?? now) - node.startedAt);
    const startPct = clampPct((startOffsetMs / totalDurationMs) * 100);
    const rawWidthPct = (Math.max(1, durationMs) / totalDurationMs) * 100;
    const widthPct = Math.max(0, Math.min(100 - startPct, rawWidthPct));
    const events = eventsByRunId[node.id] ?? [];
    const markers = events
      .map((e) => markerForEvent(e, origin, totalDurationMs))
      .filter((m): m is WaterfallMarker => m !== null);

    rows.push({
      id: node.id,
      depth,
      label: meta.label,
      role: node.role,
      kind: node.kind,
      tone: meta.tone,
      status: node.status,
      isContainer: meta.isContainer,
      startOffsetMs,
      durationMs,
      startPct,
      widthPct,
      tokens: extractRunTotalTokens(node.usage),
      model: node.model,
      markers,
    });

    const kids = childrenByParent.get(node.id) ?? [];
    for (const k of kids) walk(k, depth + 1);
  }

  walk(root, 0);

  const ticks = [0, 25, 50, 75, 100].map((pct) => ({
    pct,
    label:
      pct === 0 ? "0s" : formatDurationMs(Math.round((totalDurationMs * pct) / 100)),
  }));

  return { totalDurationMs, ticks, rows };
}

export type AgentUsageStats = UsageTotals & {
  uncachedInputTokens: number;
  successRate: number;
  cacheHitRate: number;
  avgDurationMs: number;
};

export function summarizeAgentUsage(
  window: UsageWindowSummary | undefined,
  agentId: AgentId,
  model?: string,
): AgentUsageStats {
  const acc: UsageTotals = {
    calls: 0,
    succeededCalls: 0,
    failedCalls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    durationMs: 0,
  };
  const addBucket = (bucket: UsageTotals) => {
    acc.calls += bucket.calls;
    acc.succeededCalls += bucket.succeededCalls;
    acc.failedCalls += bucket.failedCalls;
    acc.inputTokens += bucket.inputTokens;
    acc.cachedInputTokens += bucket.cachedInputTokens;
    acc.outputTokens += bucket.outputTokens;
    acc.reasoningTokens += bucket.reasoningTokens;
    acc.totalTokens += bucket.totalTokens;
    acc.durationMs += bucket.durationMs;
  };
  if (window?.byAgentModel !== undefined) {
    for (const bucket of window.byAgentModel) {
      if (bucket.agentId !== agentId) continue;
      if (model !== undefined && bucket.model !== model) continue;
      addBucket(bucket);
    }
  } else if (window && model === undefined) {
    const def = getAgentDefinition(agentId);
    const useStages = Boolean(def.usageStages && def.usageStages.length > 0);
    const targetKeys = new Set(useStages ? def.usageStages : def.usageFeatures);
    const buckets = useStages ? window.byStage : window.byFeature;
    for (const bucket of buckets) {
      if (!targetKeys.has(bucket.key)) continue;
      addBucket(bucket);
    }
  }
  const clampedCached = Math.min(
    acc.inputTokens,
    Math.max(0, acc.cachedInputTokens),
  );
  const uncachedInputTokens = Math.max(0, acc.inputTokens - clampedCached);
  return {
    ...acc,
    uncachedInputTokens,
    successRate:
      acc.calls > 0 ? Math.round((acc.succeededCalls / acc.calls) * 100) : 0,
    cacheHitRate:
      acc.inputTokens > 0
        ? Math.min(100, Math.round((clampedCached / acc.inputTokens) * 100))
        : 0,
    avgDurationMs: acc.calls > 0 ? Math.round(acc.durationMs / acc.calls) : 0,
  };
}

export type TokenComposition = {
  uncachedInputTokens: number;
  cachedInputTokens: number;
  visibleOutputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  uncachedInputPct: number;
  cachedInputPct: number;
  visibleOutputPct: number;
  reasoningPct: number;
  cacheHitRate: number;
  successRate: number;
  avgDurationMs: number;
};

export function tokenComposition(totals: UsageTotals): TokenComposition {
  const cachedInputTokens = Math.min(
    totals.inputTokens,
    Math.max(0, totals.cachedInputTokens),
  );
  const uncachedInputTokens = Math.max(0, totals.inputTokens - cachedInputTokens);
  const reasoningTokens = Math.min(
    totals.outputTokens,
    Math.max(0, totals.reasoningTokens),
  );
  const visibleOutputTokens = Math.max(0, totals.outputTokens - reasoningTokens);
  const denom =
    uncachedInputTokens +
    cachedInputTokens +
    visibleOutputTokens +
    reasoningTokens;

  let uncachedInputPct = 0;
  let cachedInputPct = 0;
  let visibleOutputPct = 0;
  let reasoningPct = 0;

  if (denom > 0) {
    const raw = [
      (uncachedInputTokens / denom) * 100,
      (cachedInputTokens / denom) * 100,
      (visibleOutputTokens / denom) * 100,
      (reasoningTokens / denom) * 100,
    ];
    const floored = raw.map((v) => Math.floor(v));
    let remainder = 100 - floored.reduce((a, b) => a + b, 0);
    const order = raw
      .map((v, i) => ({ i, frac: v - Math.floor(v), val: v }))
      .sort((a, b) => b.frac - a.frac || b.val - a.val);
    for (const item of order) {
      if (remainder <= 0) break;
      floored[item.i]++;
      remainder--;
    }
    [uncachedInputPct, cachedInputPct, visibleOutputPct, reasoningPct] =
      floored;
  }

  return {
    uncachedInputTokens,
    cachedInputTokens,
    visibleOutputTokens,
    reasoningTokens,
    totalTokens: totals.totalTokens,
    uncachedInputPct,
    cachedInputPct,
    visibleOutputPct,
    reasoningPct,
    cacheHitRate:
      totals.inputTokens > 0
        ? Math.min(
            100,
            Math.round((cachedInputTokens / totals.inputTokens) * 100),
          )
        : 0,
    successRate:
      totals.calls > 0
        ? Math.round((totals.succeededCalls / totals.calls) * 100)
        : 0,
    avgDurationMs:
      totals.calls > 0 ? Math.round(totals.durationMs / totals.calls) : 0,
  };
}
