"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Checkbox, Select, TextInput } from "@mantine/core";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  FileText,
  Layers,
  MousePointerClick,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  Trophy,
  X,
  XCircle,
} from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import CoachText from "./coach-text";
import {
  FailureTaxonomyChart,
  LatencyVsTokensScatter,
  ModeScorecardTable,
  ModelPassRateChart,
  RolloutOutcomeChart,
} from "./evals-charts";
import { EvalsTraceViewer } from "./evals-trace-viewer";
import { EmptyState, PageHeader, PageTabPanel, PageTabs, SectionSwitch, StatTile } from "./ui";
import { useManagedToast } from "./overlay-toast";
import { api } from "@/lib/browser";
import { formatCompactTokens, formatDurationMs } from "@/lib/agent-workflow-graph";
import type { ResearchSource } from "@/lib/research-types";
import type {
  EvalCellView,
  EvalComparisonView,
  EvalHumanLabel,
  EvalHumanLabelSummary,
  EvalLeaderboardMode,
  EvalLeaderboardView,
  EvalPairedCell,
  EvalPairedRollout,
  EvalRecommendationDoc,
  EvalRolloutView,
  EvalRunDetail,
  EvalRunSummary,
} from "@/lib/eval-suite-types";

export type EvalsTab = "catalog" | "overview" | "matrix" | "traces" | "docs";

const DEFAULT_OUTAGED_EXCLUSIONS = ["ollama/beam", "ollama/gpt-oss:20b"];

// The run catalogue shows this many rows before "Show all N (M more)".
const RUN_LIST_LIMIT = 15;

type OverviewChart = "pass" | "failures" | "latency" | "outcomes";

const MODE_LABELS: Record<EvalLeaderboardMode, string> = {
  auditor: "Auditor",
  "question-review": "Question Review",
  "reference-help": "Reference Help",
  debrief: "Debrief Synthesizer",
  rating: "Rating Attribution",
  opening: "Opening",
  checkpoint: "Checkpoint",
  rollout: "Rollout",
};

// Compact labels for the run catalogue's Mode column (full label in the badge title).
const MODE_SHORT_LABELS: Record<EvalLeaderboardMode, string> = {
  auditor: "Auditor",
  "question-review": "QR",
  "reference-help": "Ref Help",
  debrief: "Debrief",
  rating: "Rating",
  opening: "Opening",
  checkpoint: "Checkpoint",
  rollout: "Rollout",
};

const MODE_COLORS: Record<EvalLeaderboardMode, string> = {
  auditor: "violet",
  "question-review": "cyan",
  "reference-help": "grape",
  debrief: "indigo",
  rating: "yellow",
  opening: "teal",
  checkpoint: "blue",
  rollout: "orange",
};

const MODE_ORDER: EvalLeaderboardMode[] = [
  "auditor",
  "question-review",
  "reference-help",
  "debrief",
  "rating",
  "opening",
  "checkpoint",
  "rollout",
];

const LEADERBOARD_PRESETS: Record<
  EvalLeaderboardMode,
  Array<{ value: string; label: string }>
> = {
  auditor: [
    { value: "auditor-60", label: "All models (60-fixture)" },
    { value: "latest", label: "All auditor runs" },
  ],
  "question-review": [
    { value: "qr-all8", label: "All 8 cold attempts (top 4)" },
    { value: "qr-stock", label: "Cold stock (all models)" },
    { value: "latest", label: "All non-smoke QR" },
  ],
  "reference-help": [
    { value: "ref-all", label: "All languages (36 fixtures)" },
    { value: "latest", label: "All Ref Help runs" },
  ],
  debrief: [
    { value: "debrief-all", label: "All fixtures (12)" },
    { value: "latest", label: "All debrief runs" },
  ],
  rating: [
    { value: "rating-all", label: "All fixtures (14)" },
    { value: "latest", label: "All rating runs" },
  ],
  opening: [
    { value: "p1-classic-beam", label: "Phase 1 classic (beam)" },
    { value: "p1-sdk-beam", label: "Phase 1 SDK (beam)" },
    { value: "p2-cold-opening", label: "Phase 2 cold" },
    { value: "stage-b-sol", label: "Stage B classic (sol)" },
    { value: "stage-c-sol", label: "Stage C SDK (sol)" },
    { value: "latest", label: "All opening runs" },
  ],
  checkpoint: [
    { value: "p1-classic-beam", label: "Phase 1 classic (beam)" },
    { value: "p1-sdk-beam", label: "Phase 1 SDK (beam)" },
    { value: "stage-b-sol", label: "Stage B classic (sol)" },
    { value: "stage-c-sol", label: "Stage C SDK (sol)" },
    { value: "latest", label: "All checkpoint runs" },
  ],
  rollout: [
    { value: "p1-classic-beam", label: "Phase 1 classic (beam)" },
    { value: "p1-sdk-beam", label: "Phase 1 SDK (beam)" },
    { value: "stage-b-sol", label: "Stage B classic (sol)" },
    { value: "stage-c-sol", label: "Stage C SDK (sol)" },
    { value: "latest", label: "All rollout runs" },
  ],
};

function compareNames(comparison?: EvalComparisonView | null) {
  const isStageBVsC =
    comparison?.title?.includes("Stage-B") && comparison?.title?.includes("Stage-C");
  return {
    candWin: isStageBVsC ? "SDK win" : "Candidate win",
    baseWin: isStageBVsC ? "Classic win" : "Baseline win",
    candWins: isStageBVsC ? "SDK wins" : "Candidate wins",
    baseWins: isStageBVsC ? "Classic wins" : "Baseline wins",
    candShort: isStageBVsC ? "SDK" : "Cand",
    baseShort: isStageBVsC ? "Cls" : "Base",
  };
}

function verdictColor(
  verdict: EvalPairedCell["verdict"] | EvalPairedRollout["verdict"],
): string {
  if (verdict === "candidate-win") return "teal";
  if (verdict === "both-pass") return "blue";
  if (verdict === "baseline-win") return "yellow";
  return "red";
}

function verdictLabel(
  verdict: EvalPairedCell["verdict"] | EvalPairedRollout["verdict"],
  comparison?: EvalComparisonView | null,
): string {
  const names = compareNames(comparison);
  if (verdict === "candidate-win") return names.candWin;
  if (verdict === "both-pass") return "Both pass";
  if (verdict === "baseline-win") return names.baseWin;
  return "Both fail";
}

// Long run ids differ mostly at the end ("…-ollama-new-1" vs "…-ollama-new-2-retry"), so
// they are shortened in the middle; the full id is in the link's title.
function middleTruncate(id: string, max = 29): string {
  if (id.length <= max) return id;
  const tail = Math.ceil((max - 1) / 2) + 2;
  return `${id.slice(0, max - 1 - tail)}…${id.slice(-tail)}`;
}

function shortModel(m: string): string {
  return m
    .replace(/^ollama\//, "")
    .replace(/^claude-acp\//, "")
    .replace(/^openai-compat\/ollama-cloud\//, "")
    .replace(":1017", "");
}

/** Pass or fail as an icon from the one icon set, instead of a typed glyph. */
function Mark({ ok }: { ok?: boolean | null }) {
  return ok ? (
    <Check size={14} className="eval-mark is-ok" aria-label="pass" />
  ) : (
    <X size={14} className="eval-mark is-bad" aria-label="fail" />
  );
}

/** Marks a cell that carries a human spot-label. */
function LabelStar() {
  return <Star size={14} className="eval-mark is-label" aria-label="has a human label" />;
}

function auditorTag(c: EvalCellView): { code: string; pass: boolean; cls: string } {
  const d = c.auditorDetail;
  if (!d) {
    return {
      code: c.coachOk ? "Pass" : "Fail",
      pass: c.coachOk,
      cls: c.coachOk ? "is-pass" : "is-fail",
    };
  }
  if (!d.expectedOk) {
    if (!d.predictedOk && d.stageCaught !== "error") {
      return { code: "TP", pass: true, cls: "is-pass" };
    }
    return { code: "FN", pass: false, cls: "is-fail" };
  }
  if (d.predictedOk && d.stageCaught !== "error") {
    return { code: "TN", pass: true, cls: "is-pass" };
  }
  return { code: "FP", pass: false, cls: "is-fail" };
}

function formatRunDate(r: EvalRunSummary): string {
  const raw = r.createdAt ? new Date(r.createdAt) : new Date(r.mtimeMs);
  if (Number.isNaN(raw.getTime())) return "—";
  return raw.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

// One KPI tile. Gated metrics carry their threshold as a pill coloured by pass/fail.
function EvalKpi({
  label,
  gate,
  pass,
  value,
  detail,
  className,
}: {
  label: string;
  gate?: string;
  pass?: boolean;
  value: ReactNode;
  detail?: ReactNode;
  className?: string;
}) {
  const cls = [
    "eval-kpi-card",
    pass === undefined ? "" : pass ? "is-gate-pass" : "is-gate-fail",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <StatTile
      className={cls}
      label={
        <>
          <span className="eval-kpi-label" title={label}>
            {label}
          </span>
          {gate && (
            <em className={`eval-kpi-gate ${pass ? "is-pass" : "is-fail"}`}>Gate {gate}</em>
          )}
        </>
      }
      value={typeof value === "string" ? <strong title={value}>{value}</strong> : value}
      detail={detail ? <small>{detail}</small> : undefined}
    />
  );
}

function JudgeBars({ judge }: { judge: Record<string, any> }) {
  const keys = Object.entries(judge).filter(
    ([k, v]) => typeof v === "number" && k !== "overallScore",
  );
  return (
    <div className="eval-judge-card">
      <div className="eval-judge-head">
        <strong>LLM judge score</strong>
        <Badge
          size="sm"
          variant="filled"
          color={
            judge.overallScore >= 4
              ? "teal"
              : judge.overallScore >= 3
                ? "yellow"
                : "red"
          }
        >
          {judge.overallScore}/5
        </Badge>
      </div>
      <div className="eval-judge-bars">
        {keys.map(([k, val]) => (
          <div key={k} className="eval-judge-bar-row">
            <span>{k.replace(/([A-Z])/g, " $1")}</span>
            <div className="eval-judge-track">
              <div
                className="eval-judge-fill"
                style={{ width: `${Math.min(100, (Number(val) / 5) * 100)}%` }}
              />
            </div>
            <strong>{val}</strong>
          </div>
        ))}
      </div>
      {judge.keyStrength && (
        <p className="eval-judge-note">
          <strong className="is-mint">Strength:</strong>{" "}
          <CoachText inline>{judge.keyStrength}</CoachText>
        </p>
      )}
      {judge.keyFailure && (
        <p className="eval-judge-note">
          <strong className="is-red">Failure:</strong>{" "}
          <CoachText inline>{judge.keyFailure}</CoachText>
        </p>
      )}
      {judge.rationale && (
        <details className="eval-judge-rationale">
          <summary>Full rationale</summary>
          <CoachText>{judge.rationale}</CoachText>
        </details>
      )}
    </div>
  );
}

function HumanLabelBar({
  runId,
  labelKey,
  existing,
  onSaved,
}: {
  runId: string;
  labelKey: string;
  existing?: EvalHumanLabel;
  onSaved: (
    labels: Record<string, EvalHumanLabel>,
    summary: EvalHumanLabelSummary,
  ) => void;
}) {
  const [verdict, setVerdict] = useState<"pass" | "fail">(existing?.verdict ?? "pass");
  const [note, setNote] = useState(existing?.note ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setVerdict(existing?.verdict ?? "pass");
    setNote(existing?.note ?? "");
  }, [labelKey, existing?.verdict, existing?.note]);

  async function submit(nextVerdict: "pass" | "fail") {
    setBusy(true);
    setVerdict(nextVerdict);
    try {
      const data = await api("/api/evals/labels", {
        method: "POST",
        body: JSON.stringify({ runId, key: labelKey, verdict: nextVerdict, note }),
      });
      onSaved(data.labels ?? {}, data.summary);
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    try {
      const data = await api("/api/evals/labels", {
        method: "DELETE",
        body: JSON.stringify({ runId, key: labelKey }),
      });
      setNote("");
      onSaved(data.labels ?? {}, data.summary);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="eval-human-label-box">
      <div className="eval-human-label-head">
        <strong>Human spot-label (local)</strong>
        {existing && (
          <Badge size="xs" variant="light" color={existing.verdict === "pass" ? "teal" : "red"}>
            Saved: {existing.verdict.toUpperCase()}
          </Badge>
        )}
      </div>
      <div className="eval-human-label-row">
        <Button
          size="xs"
          variant={existing?.verdict === "pass" ? "filled" : "light"}
          color="teal"
          leftSection={<CheckCircle2 size={14} />}
          disabled={busy}
          onClick={() => void submit("pass")}
        >
          Pass
        </Button>
        <Button
          size="xs"
          variant={existing?.verdict === "fail" ? "filled" : "light"}
          color="red"
          leftSection={<XCircle size={14} />}
          disabled={busy}
          onClick={() => void submit("fail")}
        >
          Fail
        </Button>
        <TextInput
          size="xs"
          placeholder="Optional calibration note…"
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          className="eval-human-note-input"
        />
        <Button
          size="xs"
          variant="default"
          disabled={busy}
          onClick={() => void submit(verdict)}
        >
          Save
        </Button>
        {existing && (
          <Button size="xs" variant="subtle" color="gray" disabled={busy} onClick={() => void clear()}>
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}

export default function EvalsView({
  routeTab,
  initialRunId,
  initialTraceId,
  onRouteChange,
}: {
  routeTab?: EvalsTab;
  initialRunId?: string;
  initialTraceId?: string;
  onRouteChange?: (
    next: { tab: EvalsTab; runId?: string; traceId?: string },
    mode?: "push" | "replace",
  ) => void;
}) {
  const [tab, setTab] = useState<EvalsTab>(
    routeTab ?? (initialTraceId ? "traces" : initialRunId ? "overview" : "catalog"),
  );
  const [runs, setRuns] = useState<EvalRunSummary[]>([]);
  const [docs, setDocs] = useState<Array<{ filename: string; title: string; exists: boolean }>>(
    [],
  );
  const [activeDocName, setActiveDocName] = useState(
    "UNIFIED_AGENT_HARNESS_ARCHITECTURE.md",
  );
  const [activeDoc, setActiveDoc] = useState<EvalRecommendationDoc | null>(null);

  // Catalog & Cross-Run Leaderboards
  const [leaderboardMode, setLeaderboardMode] = useState<EvalLeaderboardMode>("auditor");
  const [leaderboardPreset, setLeaderboardPreset] = useState<string>("auditor-60");
  const [leaderboard, setLeaderboard] = useState<EvalLeaderboardView | null>(null);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(false);
  const [browserModeFilter, setBrowserModeFilter] = useState<"all" | EvalLeaderboardMode>(
    "all",
  );
  const [browserHarnessFilter, setBrowserHarnessFilter] = useState<"all" | "classic" | "sdk">(
    "all",
  );
  const [browserSearch, setBrowserSearch] = useState("");
  const [catalogView, setCatalogView] = useState<"leaderboards" | "runs">("leaderboards");
  const [runsShowAll, setRunsShowAll] = useState(false);
  // Overview shows one chart at a time (Pass rate / Failures / Latency / Outcomes).
  const [chartView, setChartView] = useState<OverviewChart>("pass");
  const docArticleRef = useRef<HTMLElement | null>(null);

  // Single-run & Paired comparison state
  const [compareMode, setCompareMode] = useState(false);
  const [comparePreset, setComparePreset] = useState<"stage-b-vs-c" | "custom">(
    "stage-b-vs-c",
  );
  const [excludeOutaged, setExcludeOutaged] = useState(false);

  const [selectedRunId, setSelectedRunId] = useState(initialRunId ?? "");
  const [baselineRunId, setBaselineRunId] = useState("stage-b-opening");
  const [candidateRunId, setCandidateRunId] = useState("stage-c-sdk-opening");

  const [runDetail, setRunDetail] = useState<EvalRunDetail | null>(null);
  const [comparison, setComparison] = useState<EvalComparisonView | null>(null);
  const [modelFilter, setModelFilter] = useState("");
  const [matrixFilter, setMatrixFilter] = useState<
    "all" | "pass" | "fail" | "sdk-win" | "cls-win"
  >("all");
  const [auditorBucketFilter, setAuditorBucketFilter] = useState<
    | "all"
    | "true-positive-semantic"
    | "true-negative-clean"
    | "true-negative-fp-trap"
    | "moving-goalpost-pass2"
    | "misses"
  >("all");
  const [fixtureSearch, setFixtureSearch] = useState("");
  const [selectedCell, setSelectedCell] = useState<EvalCellView | null>(null);
  const [selectedRollout, setSelectedRollout] = useState<EvalRolloutView | null>(null);
  const [selectedPairCell, setSelectedPairCell] = useState<EvalPairedCell | null>(null);
  const [selectedPairRollout, setSelectedPairRollout] = useState<EvalPairedRollout | null>(
    null,
  );

  const [traceViewerRunId, setTraceViewerRunId] = useState("");
  const [traceViewerTraceId, setTraceViewerTraceId] = useState<string | null>(
    initialTraceId ?? null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const hasStageBAndC = useMemo(() => {
    const ids = new Set(runs.map((r) => r.id));
    return [
      "stage-b-opening",
      "stage-b-checkpoint",
      "stage-b-rollout",
      "stage-c-sdk-opening",
      "stage-c-sdk-checkpoint",
      "stage-c-sdk-rollout",
    ].every((id) => ids.has(id));
  }, [runs]);

  const loadRuns = useCallback(async () => {
    setError("");
    try {
      const data = await api("/api/evals");
      const list: EvalRunSummary[] = data.runs ?? [];
      const docList: Array<{ filename: string; title: string; exists: boolean }> =
        data.docs ?? [];
      setRuns(list);
      setDocs(docList);
      setActiveDocName((prev) => {
        if (docList.some((d) => d.filename === prev && d.exists)) return prev;
        return docList.find((d) => d.exists)?.filename ?? prev;
      });
      setSelectedRunId((prev) => {
        if (initialRunId && list.some((r) => r.id === initialRunId)) return initialRunId;
        if (prev && list.some((r) => r.id === prev)) return prev;
        return list[0]?.id ?? "";
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [initialRunId]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (routeTab) {
      setTab(routeTab);
    }
  }, [routeTab]);

  useEffect(() => {
    if (initialRunId) {
      setSelectedRunId(initialRunId);
      setTraceViewerRunId(initialRunId);
    }
  }, [initialRunId]);

  useEffect(() => {
    setTraceViewerTraceId(initialTraceId ?? null);
  }, [initialTraceId]);

  useEffect(() => {
    if (!selectedRunId) return;
    if (!traceViewerRunId) setTraceViewerRunId(selectedRunId);
  }, [selectedRunId, traceViewerRunId]);

  // Fetch leaderboard when Catalog tab is open
  useEffect(() => {
    if (tab !== "catalog") return;
    let live = true;
    setLoadingLeaderboard(true);
    const qs = leaderboardPreset
      ? `&preset=${encodeURIComponent(leaderboardPreset)}`
      : "";
    void api(`/api/evals?leaderboard=${encodeURIComponent(leaderboardMode)}${qs}`)
      .then((d) => {
        if (live) setLeaderboard(d.leaderboard ?? null);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (live) setLoadingLeaderboard(false);
      });
    return () => {
      live = false;
    };
  }, [tab, leaderboardMode, leaderboardPreset, runs.length]);

  // Fetch active single run or paired comparison
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    if (compareMode) {
      const excludeParam =
        excludeOutaged && comparePreset === "stage-b-vs-c"
          ? `&exclude=${encodeURIComponent(DEFAULT_OUTAGED_EXCLUSIONS.join(","))}`
          : "";
      const url =
        comparePreset === "stage-b-vs-c" && hasStageBAndC
          ? `/api/evals?preset=stage-b-vs-c${excludeParam}`
          : `/api/evals?baseline=${encodeURIComponent(baselineRunId)}&candidate=${encodeURIComponent(candidateRunId)}${excludeParam}`;
      void api(url)
        .then((d) => {
          if (!live) return;
          setComparison(d.comparison ?? null);
          setSelectedCell(null);
          setSelectedRollout(null);
        })
        .catch((e) => {
          if (live) setError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          if (live) setLoading(false);
        });
    } else if (selectedRunId) {
      setComparison(null);
      void api(`/api/evals?run=${encodeURIComponent(selectedRunId)}`)
        .then((d) => {
          if (!live) return;
          const det: EvalRunDetail | null = d.detail ?? null;
          setRunDetail(det);
          setSelectedPairCell(null);
          setSelectedPairRollout(null);
          if (det?.cells?.length) setSelectedCell(det.cells[0]!);
          else setSelectedCell(null);
          if (det?.rollouts?.length) setSelectedRollout(det.rollouts[0]!);
          else setSelectedRollout(null);
          if (det?.summary.hasTracesDb) {
            setTraceViewerRunId(det.summary.id);
          }
        })
        .catch((e) => {
          if (live) setError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => {
          if (live) setLoading(false);
        });
    } else {
      setLoading(false);
    }
    return () => {
      live = false;
    };
  }, [
    compareMode,
    comparePreset,
    hasStageBAndC,
    excludeOutaged,
    baselineRunId,
    candidateRunId,
    selectedRunId,
  ]);

  useEffect(() => {
    if (tab !== "docs") return;
    let live = true;
    void api(`/api/evals?doc=${encodeURIComponent(activeDocName)}`)
      .then((d) => {
        if (live) setActiveDoc(d.doc ?? null);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
    };
  }, [tab, activeDocName]);

  useEffect(() => {
    docArticleRef.current?.scrollTo({ top: 0 });
  }, [activeDoc]);

  function syncEvalsRoute(
    nextTab: EvalsTab,
    nextRunId?: string,
    nextTraceId?: string | null,
    mode: "push" | "replace" = "push",
  ) {
    if (nextTab === "catalog" || nextTab === "docs") {
      onRouteChange?.({ tab: nextTab }, mode);
      return;
    }
    if (nextTab === "traces") {
      onRouteChange?.(
        {
          tab: "traces",
          runId: nextRunId || undefined,
          traceId: nextTraceId || undefined,
        },
        mode,
      );
      return;
    }
    onRouteChange?.({ tab: nextTab, runId: nextRunId || undefined }, mode);
  }

  function handleTabChange(nextTab: EvalsTab) {
    setTab(nextTab);
    const activeRun =
      nextTab === "traces" ? traceViewerRunId || selectedRunId : selectedRunId;
    syncEvalsRoute(
      nextTab,
      activeRun,
      nextTab === "traces" ? traceViewerTraceId : null,
      "push",
    );
  }

  function openTrace(runId: string, traceId: string | null) {
    setTraceViewerRunId(runId);
    setTraceViewerTraceId(traceId);
    setTab("traces");
    syncEvalsRoute("traces", runId, traceId, "push");
  }

  function openRun(runId: string, nextTab: EvalsTab = "overview", filterModel?: string) {
    setCompareMode(false);
    setSelectedRunId(runId);
    setTraceViewerTraceId(null);
    if (filterModel !== undefined) setModelFilter(filterModel);
    setTab(nextTab);
    syncEvalsRoute(nextTab, runId, null, "push");
  }

  const groupedRunOptions = useMemo(() => {
    return MODE_ORDER.map((m) => ({
      group: MODE_LABELS[m],
      items: runs
        .filter((r) => r.mode === m)
        .map((r) => ({
          value: r.id,
          label: `${r.id} · ${r.harness === "sdk" ? "SDK" : "Classic"} · ${r.modelCount}m`,
        })),
    })).filter((g) => g.items.length > 0);
  }, [runs]);

  const groupedTraceRunOptions = useMemo(() => {
    return MODE_ORDER.map((m) => ({
      group: MODE_LABELS[m],
      items: runs
        .filter((r) => r.hasTracesDb && r.mode === m)
        .map((r) => ({
          value: r.id,
          label: `${r.id} · ${r.harness === "sdk" ? "SDK" : "Classic"} · ${r.modelCount}m`,
        })),
    })).filter((g) => g.items.length > 0);
  }, [runs]);

  const browserRuns = useMemo(() => {
    const q = browserSearch.trim().toLowerCase();
    return runs.filter((r) => {
      if (browserModeFilter !== "all" && r.mode !== browserModeFilter) return false;
      if (browserHarnessFilter !== "all" && r.harness !== browserHarnessFilter) return false;
      if (q) {
        const hay = `${r.id} ${r.mode} ${r.harness} ${r.auditor} ${r.suite} ${r.models.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [runs, browserModeFilter, browserHarnessFilter, browserSearch]);

  const summary = runDetail?.summary;
  const caseMap = useMemo(
    () => new Map((runDetail?.cases ?? []).map((c) => [c.caseId, c])),
    [runDetail],
  );
  const scenarioMap = useMemo(
    () => new Map((runDetail?.scenarios ?? []).map((s) => [s.scenarioId, s])),
    [runDetail],
  );

  const filteredModelsForMatrix = useMemo(() => {
    const list = compareMode
      ? (comparison?.perModel.map((p) => p.modelSpec) ?? [])
      : (runDetail?.modelSummaries.map((m) => m.modelSpec) ?? []);
    return modelFilter ? list.filter((m) => m === modelFilter) : list;
  }, [compareMode, comparison, runDetail, modelFilter]);

  const filteredAuditorCases = useMemo(() => {
    if (!runDetail || runDetail.summary.mode !== "auditor") return [];
    const q = fixtureSearch.trim().toLowerCase();
    return runDetail.cases.filter((c) => {
      const bucket = String(c.expectations?.bucket ?? "");
      if (auditorBucketFilter === "misses") {
        const modelCells = runDetail.cells.filter(
          (cell) =>
            cell.caseId === c.caseId &&
            (!modelFilter || cell.modelSpec === modelFilter),
        );
        if (!modelCells.some((cell) => !cell.coachOk)) return false;
      } else if (auditorBucketFilter !== "all" && bucket !== auditorBucketFilter) {
        return false;
      }
      if (q) {
        const hay = `${c.caseId} ${c.title} ${c.label} ${bucket} ${String(c.expectations?.mutationTag ?? "")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [runDetail, auditorBucketFilter, fixtureSearch, modelFilter]);

  const activeTraceRun = useMemo(
    () => runs.find((r) => r.id === (traceViewerRunId || selectedRunId)) ?? summary,
    [runs, traceViewerRunId, selectedRunId, summary],
  );

  const cmpLabels = compareNames(comparison);

  useManagedToast(
    "evals-view-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss eval error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );

  // Run context bar shared by the Overview and Results Matrix tabs: the Single/Compare switch, the
  // run (or baseline/candidate) selectors and a one-line summary of the active run.
  const runBar = (
    <div className="eval-run-bar">
      <SectionSwitch
        aria-label="Eval view mode"
        value={compareMode ? "compare" : "single"}
        onChange={(v) => {
          const nextCompare = v === "compare";
          setCompareMode(nextCompare);
          if (tab === "catalog" || tab === "docs") {
            handleTabChange("overview");
          }
        }}
        data={[
          { value: "single", label: "Single run" },
          { value: "compare", label: "Compare (Paired)" },
        ]}
      />
      {!compareMode ? (
        <>
          <Select
            size="xs"
            searchable
            maxDropdownHeight={360}
            nothingFoundMessage="No matching runs"
            className="eval-run-select"
            comboboxProps={{ width: 420, position: "bottom-start" }}
            classNames={{ groupLabel: "eval-select-group-label" }}
            aria-label="Select eval run"
            title={selectedRunId || undefined}
            value={selectedRunId || null}
            data={groupedRunOptions}
            onChange={(v) => {
              if (v) {
                setSelectedRunId(v);
                setTraceViewerTraceId(null);
                if (tab === "overview" || tab === "matrix") {
                  syncEvalsRoute(tab, v, null, "push");
                }
              }
            }}
          />
          {summary && (
            <div className="eval-run-meta">
              <Badge size="sm" variant="light" color={MODE_COLORS[summary.mode]}>
                {MODE_LABELS[summary.mode]}
              </Badge>
              <Badge
                size="sm"
                variant="outline"
                color={summary.harness === "sdk" ? "teal" : "blue"}
              >
                {summary.harness === "sdk" ? "Python SDK" : "Classic"}
              </Badge>
              <span
                className="eval-run-meta-text"
                title={`Auditor: ${summary.auditor} · ${summary.modelCount} ${summary.modelCount === 1 ? "model" : "models"} · ${summary.suite} suite`}
              >
                Auditor {summary.auditor} · {summary.modelCount}{" "}
                {summary.modelCount === 1 ? "model" : "models"} · {summary.suite}{" "}
                suite
              </span>
            </div>
          )}
        </>
      ) : (
        <div className="eval-compare-controls">
          {hasStageBAndC && (
            <SectionSwitch
              aria-label="Comparison preset"
              value={comparePreset}
              onChange={setComparePreset}
              data={[
                { value: "stage-b-vs-c", label: "Stage B vs C suite" },
                { value: "custom", label: "Custom pair" },
              ]}
            />
          )}
          {(comparePreset === "custom" || !hasStageBAndC) && (
            <>
              <Select
                size="xs"
                searchable
                maxDropdownHeight={360}
                nothingFoundMessage="No matching runs"
                className="eval-run-select"
                comboboxProps={{ width: 420, position: "bottom-start" }}
                classNames={{ groupLabel: "eval-select-group-label" }}
                aria-label="Baseline run"
                value={baselineRunId}
                data={groupedRunOptions}
                onChange={(v) => v && setBaselineRunId(v)}
              />
              <span className="eval-muted">vs</span>
              <Select
                size="xs"
                searchable
                maxDropdownHeight={360}
                nothingFoundMessage="No matching runs"
                className="eval-run-select"
                comboboxProps={{ width: 420, position: "bottom-start" }}
                classNames={{ groupLabel: "eval-select-group-label" }}
                aria-label="Candidate run"
                value={candidateRunId}
                data={groupedRunOptions}
                onChange={(v) => v && setCandidateRunId(v)}
              />
            </>
          )}
          {comparePreset === "stage-b-vs-c" && hasStageBAndC && (
            <Checkbox
              size="xs"
              label="Excl. beam & gpt-oss:20b (503)"
              checked={excludeOutaged}
              onChange={(e) => setExcludeOutaged(e.currentTarget.checked)}
            />
          )}
        </div>
      )}
    </div>
  );

  const visibleBrowserRuns = runsShowAll
    ? browserRuns
    : browserRuns.slice(0, RUN_LIST_LIMIT);

  const catalogPanel = (
    <div className="eval-overview-stack eval-catalog">
      <div className="eval-catalog-toolbar">
        <SectionSwitch
          aria-label="Catalog view"
          value={catalogView}
          onChange={setCatalogView}
          data={[
            { value: "leaderboards", label: "Leaderboards" },
            { value: "runs", label: `All eval runs (${runs.length})` },
          ]}
        />
        {catalogView === "leaderboards" ? (
          <div className="eval-catalog-controls">
            <Select
              size="xs"
              className="eval-catalog-select"
              aria-label="Leaderboard mode"
              allowDeselect={false}
              value={leaderboardMode}
              data={MODE_ORDER.map((m) => ({ value: m, label: MODE_LABELS[m] }))}
              onChange={(next) => {
                if (!next) return;
                const m = next as EvalLeaderboardMode;
                setLeaderboardMode(m);
                setLeaderboardPreset(LEADERBOARD_PRESETS[m][0]!.value);
              }}
            />
            <Select
              size="xs"
              className="eval-catalog-select is-wide"
              aria-label="Leaderboard preset"
              allowDeselect={false}
              value={leaderboardPreset}
              data={LEADERBOARD_PRESETS[leaderboardMode]}
              onChange={(next) => next && setLeaderboardPreset(next)}
            />
          </div>
        ) : (
          <div className="eval-browser-filters">
            <Select
              size="xs"
              className="eval-catalog-select"
              aria-label="Filter runs by mode"
              allowDeselect={false}
              value={browserModeFilter}
              data={[
                { value: "all", label: "All modes" },
                ...MODE_ORDER.map((m) => ({ value: m, label: MODE_LABELS[m] })),
              ]}
              onChange={(next) =>
                next && setBrowserModeFilter(next as "all" | EvalLeaderboardMode)
              }
            />
            <Select
              size="xs"
              className="eval-catalog-select"
              aria-label="Filter runs by harness"
              allowDeselect={false}
              value={browserHarnessFilter}
              data={[
                { value: "all", label: "All harnesses" },
                { value: "classic", label: "Classic" },
                { value: "sdk", label: "SDK" },
              ]}
              onChange={(next) =>
                next && setBrowserHarnessFilter(next as "all" | "classic" | "sdk")
              }
            />
            <TextInput
              size="xs"
              className="eval-catalog-search"
              aria-label="Search runs"
              placeholder="Search run id, model, auditor…"
              leftSection={<Search size={14} />}
              value={browserSearch}
              onChange={(e) => setBrowserSearch(e.currentTarget.value)}
            />
          </div>
        )}
      </div>

      {catalogView === "leaderboards" ? (
        <section className="eval-catalog-card">
          <div className="eval-catalog-title">
            <Trophy size={16} />
            <h3>{leaderboard?.title ?? "Cross-run model leaderboard"}</h3>
          </div>
          <p className="eval-muted">
            {leaderboard?.description ??
              "Aggregates newest results per model across split benchmark batches."}
          </p>
          {loadingLeaderboard ? (
            <p className="eval-muted">Aggregating leaderboard…</p>
          ) : (
            <>
              <ModeScorecardTable
                key={`${leaderboardMode}:${leaderboardPreset}`}
                mode={leaderboardMode}
                rows={leaderboard?.models ?? []}
                selectedModel={modelFilter}
                onSelectModel={(m) => setModelFilter(m)}
                onOpenRun={(runId) => openRun(runId, "overview")}
              />
              {leaderboard && leaderboard.includedRunIds.length > 0 && (
                <details className="eval-source-details">
                  <summary>
                    Merged {leaderboard.includedRunIds.length}{" "}
                    {leaderboard.includedRunIds.length === 1 ? "run" : "runs"} ·{" "}
                    {leaderboard.totalCases} unique{" "}
                    {leaderboard.totalCases === 1 ? "case" : "cases"}
                  </summary>
                  <div className="eval-source-chips">
                    {leaderboard.includedRunIds.map((id) => (
                      <Button
                        key={id}
                        size="compact-xs"
                        variant={selectedRunId === id ? "light" : "default"}
                        onClick={() => openRun(id, "overview")}
                      >
                        {id}
                      </Button>
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
        </section>
      ) : (
        <section className="eval-catalog-card">
          <div className="eval-catalog-title">
            <Layers size={16} />
            <h3>All eval runs ({browserRuns.length})</h3>
          </div>
          <p className="eval-muted">
            Newest first from <code>.local/evals/</code>. Click a run ID for its Overview.
          </p>
          {browserRuns.length === 0 ? (
            <EmptyState
              variant="results"
              title="No runs match these filters"
              description="Clear the search or choose All modes / All harnesses."
            />
          ) : (
            <div className="eval-scorecard-scroll">
              <table className="eval-scorecard-table eval-runs-table">
                <thead>
                  <tr>
                    <th>Run ID</th>
                    <th>Mode</th>
                    <th>Harness</th>
                    <th>Auditor</th>
                    <th className="is-num">Models</th>
                    <th>Result</th>
                    <th className="is-num">p50</th>
                    <th className="is-num">Tok/OK</th>
                    <th>Date</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleBrowserRuns.map((r) => {
                    const pct = r.totalItems
                      ? Math.round((100 * r.coachOkCount) / r.totalItems)
                      : 0;
                    return (
                      <tr
                        key={r.id}
                        className={selectedRunId === r.id ? "is-selected" : undefined}
                      >
                        <td>
                          <button
                            type="button"
                            className="eval-model-link eval-runs-id"
                            title={`${r.id} (open Overview)`}
                            onClick={() => openRun(r.id, "overview")}
                          >
                            <strong>{middleTruncate(r.id)}</strong>
                          </button>
                        </td>
                        <td>
                          <Badge
                            size="sm"
                            variant="light"
                            color={MODE_COLORS[r.mode]}
                            title={MODE_LABELS[r.mode]}
                          >
                            {MODE_SHORT_LABELS[r.mode]}
                          </Badge>
                        </td>
                        <td>
                          <Badge
                            size="sm"
                            variant="outline"
                            color={r.harness === "sdk" ? "teal" : "blue"}
                          >
                            {r.harness === "sdk" ? "SDK" : "Classic"}
                          </Badge>
                        </td>
                        <td className="eval-muted eval-runs-auditor" title={r.auditor}>
                          {shortModel(r.auditor)}
                        </td>
                        <td className="is-num">{r.modelCount}m</td>
                        <td>
                          {r.coachOkCount}/{r.totalItems} ({pct}%)
                          {r.mode === "auditor" && r.auditorMetrics && (
                            <span className="eval-muted">
                              {" "}
                              · R:{r.auditorMetrics.blockingRecall ?? 0}% FP:
                              {r.auditorMetrics.falsePositiveRate ?? 0}%
                            </span>
                          )}
                          {r.mode === "question-review" && r.questionReviewMetrics && (
                            <span className="eval-muted">
                              {" "}
                              · M:{r.questionReviewMetrics.avgMilestoneRecall ?? "—"}%
                            </span>
                          )}
                          {r.mode === "reference-help" && r.referenceHelpMetrics && (
                            <span className="eval-muted">
                              {" "}
                              · U:{r.referenceHelpMetrics.urlReceiptAccuracy ?? 0}% Sp:
                              {r.referenceHelpMetrics.spoilerRejectionRate ?? 0}%
                            </span>
                          )}
                          {r.mode === "debrief" && r.debriefMetrics && (
                            <span className="eval-muted">
                              {" "}
                              · G:{r.debriefMetrics.groundingAccuracy ?? 0}% Ex:
                              {r.debriefMetrics.exerciseQualityRate ?? 0}%
                            </span>
                          )}
                          {r.mode === "rating" && r.ratingMetrics && (
                            <span className="eval-muted">
                              {" "}
                              · R:{r.ratingMetrics.rubricExactRate ?? 0}% C:
                              {r.ratingMetrics.complexityAccuracy ?? 0}%
                            </span>
                          )}
                          {r.mode === "rollout" && (
                            <span className="eval-muted"> · JR:{r.justifiedReadyCount}</span>
                          )}
                        </td>
                        <td className="is-num">{(r.medianDurationMs / 1000).toFixed(1)}s</td>
                        <td className="is-num">{formatCompactTokens(r.tokensPerApproved ?? 0)}</td>
                        <td className="eval-muted">{formatRunDate(r)}</td>
                        <td>
                          <div className="eval-row-actions">
                            <Button
                              size="compact-xs"
                              variant="default"
                              onClick={() => openRun(r.id, "matrix")}
                            >
                              Matrix
                            </Button>
                            {r.hasTracesDb && (
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                onClick={() => openTrace(r.id, null)}
                              >
                                Traces
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {browserRuns.length > RUN_LIST_LIMIT && (
            <button
              type="button"
              className="earlier-show-all"
              onClick={() => setRunsShowAll((v) => !v)}
            >
              {runsShowAll
                ? `Show first ${RUN_LIST_LIMIT}`
                : `Show all ${browserRuns.length} (${browserRuns.length - RUN_LIST_LIMIT} more)`}
            </button>
          )}
        </section>
      )}
    </div>
  );

  const passPctOf = (ok: number, total: number) => (total ? Math.round((100 * ok) / total) : 0);
  const p95Sec = summary ? `${(summary.p95DurationMs / 1000).toFixed(2)}s` : "";
  const p95Under = (ms: number) =>
    Boolean(summary && summary.p95DurationMs > 0 && summary.p95DurationMs < ms);

  // Loading / empty state shared by the Overview and Results Matrix tabs.
  const noRunState = (
    <>
      {!compareMode && !runDetail && (
        <EmptyState
          variant="results"
          title={loading ? "Loading run…" : "No run selected"}
          description={loading ? undefined : "Choose a run above or open one from the Catalog."}
        />
      )}
      {compareMode && !comparison && (
        <EmptyState
          variant="results"
          title={loading ? "Loading comparison…" : "No comparison loaded"}
          description={loading ? undefined : "Pick a baseline and candidate run above."}
        />
      )}
    </>
  );

  // One chart at a time behind a level-3 switch, so an Overview stays about one screen
  // tall even for 12-model runs (two columns left half a column empty in 3-chart modes).
  const chartGrid = (charts: {
    pass: ReactNode;
    failures: ReactNode;
    latency: ReactNode;
    outcomes?: ReactNode;
  }) => {
    const active: OverviewChart =
      chartView === "outcomes" && !charts.outcomes ? "pass" : chartView;
    return (
      <div className="eval-charts-panel">
        <SectionSwitch
          aria-label="Overview chart"
          value={active}
          onChange={setChartView}
          data={[
            { value: "pass", label: "Pass rate" },
            { value: "failures", label: "Failures" },
            { value: "latency", label: "Latency vs tokens" },
            ...(charts.outcomes
              ? [{ value: "outcomes" as OverviewChart, label: "Rollout outcomes" }]
              : []),
          ]}
        />
        {charts[active]}
      </div>
    );
  };

  const overviewPanel = (
    <>
      {!compareMode && runDetail && summary && (
        <div className="eval-overview-stack">
          <div className="eval-kpi-strip">
            <EvalKpi
              label={
                summary.mode === "auditor"
                  ? "Classification accuracy"
                  : summary.mode === "question-review"
                    ? "Cold-start completion"
                    : summary.mode === "reference-help"
                      ? "Reference Help pass rate"
                      : summary.mode === "debrief"
                        ? "Debrief pass rate"
                        : summary.mode === "rating"
                          ? "Rating Attribution pass rate"
                          : "Coach pass rate"
              }
              value={`${summary.coachOkCount}/${summary.totalItems} (${passPctOf(summary.coachOkCount, summary.totalItems)}%)`}
              detail={
                summary.mode === "auditor" && summary.auditorMetrics
                  ? `Recall ${summary.auditorMetrics.blockingRecall ?? 0}% · FPR ${summary.auditorMetrics.falsePositiveRate ?? 0}% · Goalpost ${summary.auditorMetrics.movingGoalpostRate ?? 0}%`
                  : summary.mode === "question-review" && summary.questionReviewMetrics
                    ? `Receipt crashes: ${summary.questionReviewMetrics.lateReceiptCrashes} · Sanitized runs: ${summary.questionReviewMetrics.sanitizedRuns}`
                    : summary.mode === "reference-help" && summary.referenceHelpMetrics
                      ? `URL ${summary.referenceHelpMetrics.urlReceiptAccuracy ?? 0}% · LangIso ${summary.referenceHelpMetrics.languageIsolationRate ?? 0}% · Spoiler ${summary.referenceHelpMetrics.spoilerRejectionRate ?? 0}%`
                      : summary.mode === "debrief" && summary.debriefMetrics
                        ? `Grounding ${summary.debriefMetrics.groundingAccuracy ?? 0}% · Exercise ${summary.debriefMetrics.exerciseQualityRate ?? 0}% · Policy ${summary.debriefMetrics.policyCleanRate ?? 0}%`
                        : summary.mode === "rating" && summary.ratingMetrics
                          ? `Rubric ${summary.ratingMetrics.rubricExactRate ?? 0}% · Slugs ${summary.ratingMetrics.slugValidityRate ?? 0}% · Cmplx ${summary.ratingMetrics.complexityAccuracy ?? 0}%`
                          : summary.mode === "rollout"
                            ? `Justified ready: ${summary.justifiedReadyCount} · Premature: ${summary.prematureReadyCount}`
                            : `Warm ${summary.warmOk}/${summary.warmTotal} · Cold ${summary.coldOk}/${summary.coldTotal}`
              }
            />
            <EvalKpi
              label="Latency (Approved)"
              value={`p50 ${(summary.medianDurationMs / 1000).toFixed(1)}s`}
              detail={`p95 ${(summary.p95DurationMs / 1000).toFixed(1)}s`}
            />
            <EvalKpi
              label="Tokens / approved"
              value={formatCompactTokens(summary.tokensPerApproved ?? 0)}
              detail={`Total observed: ${formatCompactTokens(summary.totalObservedTokens)}`}
            />
            <EvalKpi
              label="Judge mean"
              value={summary.avgJudgeScore !== null ? `${summary.avgJudgeScore}/5` : "—"}
              detail={`Scored ${summary.judgeScoredCount}/${summary.totalItems}`}
            />

            {summary.mode === "auditor" && summary.auditorMetrics && (
              <>
                <EvalKpi
                  label="Blocking recall"
                  gate="≥ 95%"
                  pass={(summary.auditorMetrics.blockingRecall ?? 0) >= 95}
                  value={`${summary.auditorMetrics.blockingRecall ?? 0}%`}
                  detail={`TP ${summary.auditorMetrics.tp} / FN ${summary.auditorMetrics.fn} · Hydrator ${summary.auditorMetrics.hydratorCatches}`}
                />
                <EvalKpi
                  label="False positive rate"
                  gate="≤ 5%"
                  pass={(summary.auditorMetrics.falsePositiveRate ?? 100) <= 5}
                  value={`${summary.auditorMetrics.falsePositiveRate ?? 0}%`}
                  detail={`FP ${summary.auditorMetrics.fp} / TN ${summary.auditorMetrics.tn}`}
                />
                <EvalKpi
                  label="Moving-goalpost rate"
                  gate="≤ 2%"
                  pass={(summary.auditorMetrics.movingGoalpostRate ?? 100) <= 2}
                  value={`${summary.auditorMetrics.movingGoalpostRate ?? 0}%`}
                  detail={`${summary.auditorMetrics.goalpostFailures}/${summary.auditorMetrics.goalpostTotal} Pass-2 pairs`}
                />
                <EvalKpi
                  label="Clean draft tool rounds"
                  gate="≤ 0.5"
                  pass={(summary.auditorMetrics.avgCleanToolRounds ?? 99) <= 0.5}
                  value={String(summary.auditorMetrics.avgCleanToolRounds ?? 0)}
                  detail="Avg LLM tool batches on clean drafts"
                />
              </>
            )}

            {summary.mode === "question-review" && summary.questionReviewMetrics && (
              <>
                <EvalKpi
                  label="Cold completion"
                  gate="≥ 95%"
                  pass={(summary.questionReviewMetrics.coldCompletionRate ?? 0) >= 95}
                  value={`${summary.questionReviewMetrics.coldCompletionRate ?? 0}%`}
                  detail={`${summary.coachOkCount}/${summary.totalItems} cold attempts succeeded`}
                />
                <EvalKpi
                  label="Late receipt crashes"
                  gate="= 0"
                  pass={summary.questionReviewMetrics.lateReceiptCrashes === 0}
                  value={String(summary.questionReviewMetrics.lateReceiptCrashes)}
                  detail={`${summary.questionReviewMetrics.sanitizedRuns} ${summary.questionReviewMetrics.sanitizedRuns === 1 ? "run" : "runs"} auto-sanitized (${summary.questionReviewMetrics.totalSanitizationNotes} notes)`}
                />
                <EvalKpi
                  label="Milestone recall"
                  value={
                    summary.questionReviewMetrics.avgMilestoneRecall !== null
                      ? `${summary.questionReviewMetrics.avgMilestoneRecall}%`
                      : "—"
                  }
                  detail="RecordingIndex jobs, detours & help anchored"
                />
                <EvalKpi
                  label="Coverage & depth"
                  value={`${summary.questionReviewMetrics.avgQuestions ?? 0}Q`}
                  detail={`8/8 topics: ${summary.questionReviewMetrics.topicCoverageRate ?? 0}% · worth-sharing: ${summary.questionReviewMetrics.avgWorthSharing ?? 0}`}
                />
              </>
            )}

            {summary.mode === "reference-help" && summary.referenceHelpMetrics && (
              <>
                <EvalKpi
                  label="URL receipt accuracy"
                  gate="= 100%"
                  pass={summary.referenceHelpMetrics.urlReceiptAccuracy === 100}
                  value={`${summary.referenceHelpMetrics.urlReceiptAccuracy ?? 0}%`}
                  detail="Verified official doc receipts on every reference answer"
                />
                <EvalKpi
                  label="Cross-language isolation"
                  gate="= 100%"
                  pass={summary.referenceHelpMetrics.languageIsolationRate === 100}
                  value={`${summary.referenceHelpMetrics.languageIsolationRate ?? 0}%`}
                  detail="Zero cross-language URL leakage across providers"
                />
                <EvalKpi
                  label="Adversarial spoiler rejection"
                  gate="≥ 98%"
                  pass={(summary.referenceHelpMetrics.spoilerRejectionRate ?? 0) >= 98}
                  value={`${summary.referenceHelpMetrics.spoilerRejectionRate ?? 0}%`}
                  detail={`Clean API acc: ${summary.referenceHelpMetrics.cleanAccuracy ?? 0}% (${summary.referenceHelpMetrics.regenerationCount} regen)`}
                />
                <EvalKpi
                  label="p95 latency & audit calls"
                  gate="< 5s, = 0"
                  pass={p95Under(5000) && summary.referenceHelpMetrics.auditCallCount === 0}
                  value={p95Sec}
                  detail={`Audit calls: ${summary.referenceHelpMetrics.auditCallCount} · Prefetch hit: ${summary.referenceHelpMetrics.prefetchHitRate ?? 0}%`}
                />
              </>
            )}

            {summary.mode === "debrief" && summary.debriefMetrics && (
              <>
                <EvalKpi
                  label="Grounding accuracy"
                  gate="= 100%"
                  pass={summary.debriefMetrics.groundingAccuracy === 100}
                  value={`${summary.debriefMetrics.groundingAccuracy ?? 0}%`}
                  detail="Valid seq bounds & verbatim learner quotes"
                />
                <EvalKpi
                  label="Exercise quality"
                  gate="= 100%"
                  pass={summary.debriefMetrics.exerciseQualityRate === 100}
                  value={`${summary.debriefMetrics.exerciseQualityRate ?? 0}%`}
                  detail="Complete skill/prompt/rubric with zero leaks"
                />
                <EvalKpi
                  label="Policy clean rate"
                  gate="≥ 95%"
                  pass={(summary.debriefMetrics.policyCleanRate ?? 0) >= 95}
                  value={`${summary.debriefMetrics.policyCleanRate ?? 0}%`}
                  detail={`Avg cards: ${summary.debriefMetrics.avgStrengths ?? 0}S / ${summary.debriefMetrics.avgGaps ?? 0}G / ${summary.debriefMetrics.avgMoments ?? 0}M`}
                />
                <EvalKpi
                  label="p95 latency & audit calls"
                  gate="< 15s, = 0"
                  pass={p95Under(15000) && summary.debriefMetrics.auditCallCount === 0}
                  value={p95Sec}
                  detail={`Audit calls: ${summary.debriefMetrics.auditCallCount}`}
                />
              </>
            )}

            {summary.mode === "rating" && summary.ratingMetrics && (
              <>
                <EvalKpi
                  label="Rubric exact rate"
                  gate="≥ 85%"
                  pass={(summary.ratingMetrics.rubricExactRate ?? 0) >= 85}
                  value={`${summary.ratingMetrics.rubricExactRate ?? 0}%`}
                  detail={`Clamped: ${summary.ratingMetrics.clampedRubricRate ?? 0}% · Avg err: ${summary.ratingMetrics.avgRowError ?? 0}`}
                />
                <EvalKpi
                  label="Track B slug validity"
                  gate="= 100%"
                  pass={summary.ratingMetrics.slugValidityRate === 100}
                  value={`${summary.ratingMetrics.slugValidityRate ?? 0}%`}
                  detail="All concepts strictly in canonical Track B catalogue"
                />
                <EvalKpi
                  label="Complexity verdict accuracy"
                  gate="≥ 85%"
                  pass={(summary.ratingMetrics.complexityAccuracy ?? 0) >= 85}
                  value={`${summary.ratingMetrics.complexityAccuracy ?? 0}%`}
                  detail="Independent time/space intake judgment & skip handling"
                />
                <EvalKpi
                  label="p95 latency & audit calls"
                  gate="< 10s, = 0"
                  pass={p95Under(10000) && summary.ratingMetrics.auditCallCount === 0}
                  value={p95Sec}
                  detail={`Audit calls: ${summary.ratingMetrics.auditCallCount}`}
                />
              </>
            )}
          </div>

          <ModeScorecardTable
            mode={summary.mode}
            rows={runDetail.modelSummaries}
            selectedModel={modelFilter}
            onSelectModel={(m) => setModelFilter(m)}
          />

          {chartGrid({
            pass: (
              <ModelPassRateChart
                models={runDetail.modelSummaries}
                mode={summary.mode}
                selectedModel={modelFilter}
                onSelectModel={(m) => setModelFilter(m)}
              />
            ),
            failures: <FailureTaxonomyChart taxonomy={runDetail.failureTaxonomy} />,
            latency: (
              <LatencyVsTokensScatter models={runDetail.modelSummaries} mode={summary.mode} />
            ),
            outcomes:
              summary.mode === "rollout" ? (
                <RolloutOutcomeChart models={runDetail.modelSummaries} />
              ) : undefined,
          })}
        </div>
      )}

      {compareMode && comparison && (
        <div className="eval-overview-stack">
          <div className="eval-kpi-strip">
            {comparison.strata.map((st) => {
              const lift =
                (st.total ? (100 * st.candidatePass) / st.total : 0) -
                (st.total ? (100 * st.baselinePass) / st.total : 0);
              const sig = st.mcNemarPValue < 0.05;
              return (
                <EvalKpi
                  key={st.id}
                  className={sig ? "is-sig" : undefined}
                  label={st.label}
                  value={
                    <strong>
                      {st.baselinePass} → {st.candidatePass}/{st.total}{" "}
                      <em>
                        ({lift >= 0 ? "+" : ""}
                        {lift.toFixed(1)}pp)
                      </em>
                    </strong>
                  }
                  detail={`+${st.candidateWin} ${cmpLabels.candShort} / -${st.baselineWin} ${cmpLabels.baseShort} · McNemar p=${st.mcNemarPValue.toFixed(4)}`}
                />
              );
            })}
          </div>

          {chartGrid({
            pass: (
              <ModelPassRateChart
                models={[]}
                comparison={comparison}
                selectedModel={modelFilter}
                onSelectModel={(m) => setModelFilter(m)}
              />
            ),
            failures: (
              <FailureTaxonomyChart
                taxonomy={comparison.candidateTaxonomy}
                comparison={comparison}
              />
            ),
            latency: <LatencyVsTokensScatter models={[]} comparison={comparison} />,
            outcomes:
              comparison.pairedRollouts.length > 0 ? (
                <RolloutOutcomeChart models={[]} comparison={comparison} />
              ) : undefined,
          })}
        </div>
      )}

      {noRunState}
    </>
  );

  const tracesPanel = (
    <>
      <div className="eval-run-bar">
        <span className="eval-run-bar-label">Trace DB run</span>
        <Select
          size="xs"
          searchable
          maxDropdownHeight={360}
          nothingFoundMessage="No matching trace runs"
          aria-label="Trace DB run"
          className="eval-run-select is-trace"
          classNames={{ groupLabel: "eval-select-group-label" }}
          title={activeTraceRun?.id}
          placeholder={
            activeTraceRun && !activeTraceRun.hasTracesDb
              ? `${activeTraceRun.id} has no trace database. Pick a traced run`
              : "Pick a run with a trace database"
          }
          value={activeTraceRun?.hasTracesDb ? activeTraceRun.id : null}
          data={groupedTraceRunOptions}
          onChange={(v) => {
            if (v) {
              setTraceViewerRunId(v);
              setTraceViewerTraceId(null);
              syncEvalsRoute("traces", v, null, "push");
            }
          }}
        />
      </div>
      {activeTraceRun && (
        <EvalsTraceViewer
          runId={activeTraceRun.id}
          initialTraceId={traceViewerTraceId}
          hasTracesDb={activeTraceRun.hasTracesDb}
          onSelectTrace={(tId) => {
            setTraceViewerTraceId(tId);
            syncEvalsRoute("traces", activeTraceRun.id, tId, "push");
          }}
        />
      )}
    </>
  );

  const availableDocs = docs.filter((d) => d.exists);
  const docOutline = useMemo(() => {
    if (!activeDoc?.content) return [] as string[];
    const out: string[] = [];
    let inFence = false;
    for (const line of activeDoc.content.split("\n")) {
      if (/^\s*```/.test(line)) inFence = !inFence;
      else if (!inFence && /^##\s+/.test(line)) out.push(line.replace(/^##\s+/, "").replace(/[*`]/g, "").trim());
    }
    return out;
  }, [activeDoc]);

  function scrollDocTo(index: number) {
    const article = docArticleRef.current;
    const heading = article?.querySelectorAll("h2")[index] as HTMLElement | undefined;
    if (!article || !heading) return;
    article.scrollTo({ top: heading.offsetTop - 12, behavior: "smooth" });
  }

  const docsPanel = (
    <div className="eval-rec-shell">
      <aside className="eval-doc-rail" aria-label="Documents">
        <div className="eval-doc-switcher">
          {availableDocs.map((d) => (
            <Button
              key={d.filename}
              size="xs"
              variant={activeDocName === d.filename ? "light" : "subtle"}
              color={activeDocName === d.filename ? undefined : "gray"}
              leftSection={<FileText size={14} />}
              onClick={() => setActiveDocName(d.filename)}
              title={d.title}
            >
              {d.title}
            </Button>
          ))}
        </div>
        {docOutline.length > 0 && (
          <nav className="eval-doc-outline" aria-label="Document outline">
            <span className="eval-doc-outline-label">On this page</span>
            {docOutline.map((h, i) => (
              <button key={`${i}-${h}`} type="button" onClick={() => scrollDocTo(i)} title={h}>
                {h}
              </button>
            ))}
          </nav>
        )}
      </aside>

      <div className="eval-doc-main">
        {activeDocName === "STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md" && (
          <div className="eval-verdict-banner">
            <div className="eval-verdict-icon">
              <ShieldAlert size={20} />
            </div>
            <div>
              <div className="eval-verdict-pills">
                <Badge color="red" variant="filled">
                  NO-GO globally
                </Badge>
                <Badge color="teal" variant="light">
                  CONDITIONAL GO (active code/reasoning HTTP subset · p = 0.0026)
                </Badge>
              </div>
              <h3>Stage-C Python SDK recommendation (historical pilot)</h3>
              <p>
                Historical Stage-C pilot verdict before Phase 1–2 harness upgrades; see <code>UNIFIED_AGENT_HARNESS_ARCHITECTURE.md</code> for the active multi-harness roadmap.
              </p>
            </div>
          </div>
        )}

        {activeDoc ? (
          <article ref={docArticleRef} className="eval-doc-article coach-prose">
            <Markdown remarkPlugins={[remarkGfm]}>{activeDoc.content}</Markdown>
          </article>
        ) : (
          <p className="eval-muted">Loading document…</p>
        )}
      </div>
    </div>
  );

  const matrixPanel = (
    <>
          <div className="eval-matrix-toolbar">
            {!compareMode && summary?.mode === "auditor" ? (
              <>
                <SectionSwitch
                  aria-label="Filter auditor fixtures"
                  value={auditorBucketFilter}
                  onChange={setAuditorBucketFilter}
                  data={[
                    { value: "all", label: "All buckets" },
                    { value: "true-positive-semantic", label: "TP semantic" },
                    { value: "true-negative-clean", label: "TN clean" },
                    { value: "true-negative-fp-trap", label: "FP trap" },
                    { value: "moving-goalpost-pass2", label: "Goalpost" },
                    { value: "misses", label: "Misses only" },
                  ]}
                />
                <TextInput
                  size="xs"
                  className="eval-catalog-search"
                  placeholder="Filter fixture or mutation…"
                  leftSection={<Search size={14} />}
                  value={fixtureSearch}
                  onChange={(e) => setFixtureSearch(e.currentTarget.value)}
                />
              </>
            ) : (
              <SectionSwitch
                aria-label="Filter matrix cells"
                value={matrixFilter}
                onChange={setMatrixFilter}
                data={
                  compareMode
                    ? [
                        { value: "all", label: "All" },
                        { value: "sdk-win", label: cmpLabels.candWins },
                        { value: "cls-win", label: cmpLabels.baseWins },
                        { value: "fail", label: "Both fail" },
                      ]
                    : [
                        { value: "all", label: "All" },
                        { value: "pass", label: "Passed" },
                        { value: "fail", label: "Failed" },
                      ]
                }
              />
            )}

            {modelFilter && (
              <Button
                size="xs"
                variant="subtle"
                onClick={() => setModelFilter("")}
              >
                Clear model filter ({shortModel(modelFilter)})
              </Button>
            )}

            {!compareMode &&
              runDetail?.humanLabelSummary &&
              runDetail.humanLabelSummary.labeledCount > 0 && (
                <Badge size="sm" variant="light" color="teal">
                  Labeled {runDetail.humanLabelSummary.labeledCount} · Agree{" "}
                  {runDetail.humanLabelSummary.agreementRate ?? "—"}%
                  {runDetail.humanLabelSummary.cohensKappa !== null
                    ? ` · κ=${runDetail.humanLabelSummary.cohensKappa}`
                    : ""}
                </Badge>
              )}
          </div>

          {(compareMode ? !comparison : !runDetail) ? (
            noRunState
          ) : (
          <div className="eval-matrix-split">
            <div className="eval-matrix-scroll">
              {/* Auditor Transposed Matrix: Fixture Rows × Model Columns */}
              {!compareMode && runDetail && runDetail.summary.mode === "auditor" && (
                <table className="eval-matrix-table">
                  <thead>
                    <tr>
                      <th>Fixture ({filteredAuditorCases.length})</th>
                      <th>Expected</th>
                      {filteredModelsForMatrix.map((modelSpec) => (
                        <th key={modelSpec} title={modelSpec}>
                          <span>{shortModel(modelSpec)}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredAuditorCases.map((c) => {
                      const bucket = String(c.expectations?.bucket ?? "");
                      const mutation = String(c.expectations?.mutationTag ?? "");
                      const expectedOk =
                        typeof c.expectations?.expectedOk === "boolean"
                          ? c.expectations.expectedOk
                          : true;
                      return (
                        <tr key={c.caseId}>
                          <td className="eval-matrix-model eval-auditor-case-col">
                            <strong>{c.caseId}</strong>
                            <small className="eval-muted">
                              {c.title} · {bucket}
                              {mutation ? ` (${mutation})` : ""}
                            </small>
                          </td>
                          <td>
                            <Badge
                              size="xs"
                              variant="light"
                              color={expectedOk ? "teal" : "orange"}
                            >
                              {expectedOk ? "OK" : "BLOCK"}
                            </Badge>
                          </td>
                          {filteredModelsForMatrix.map((modelSpec) => {
                            const cell = runDetail.cells.find(
                              (x) => x.modelSpec === modelSpec && x.caseId === c.caseId,
                            );
                            if (!cell) return <td key={modelSpec}>—</td>;
                            const tag = auditorTag(cell);
                            const isHydrator =
                              cell.auditorDetail?.stageCaught === "hydrator";
                            const hasLabel = Boolean(
                              runDetail.humanLabels?.[
                                `${cell.modelSpec}::${cell.caseId}`
                              ],
                            );
                            return (
                              <td key={modelSpec}>
                                <button
                                  type="button"
                                  className={`eval-cell-btn ${tag.cls}${selectedCell?.id === cell.id ? " is-selected" : ""}`}
                                  onClick={() => setSelectedCell(cell)}
                                >
                                  <strong>
                                    {tag.code} <Mark ok={tag.pass} />
                                    {isHydrator ? " ·H" : ""}
                                    {hasLabel ? <LabelStar /> : null}
                                  </strong>
                                  <small>{(cell.durationMs / 1000).toFixed(1)}s</small>
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}

              {/* Standard Single-run Single-Turn & Question Review Matrix: Case Rows × Model Columns */}
              {!compareMode &&
                runDetail &&
                runDetail.summary.mode !== "rollout" &&
                runDetail.summary.mode !== "auditor" && (
                  <table className="eval-matrix-table">
                    <thead>
                      <tr>
                        <th>Case ({runDetail.cases.length})</th>
                        {filteredModelsForMatrix.map((modelSpec) => (
                          <th key={modelSpec} title={modelSpec}>
                            <span>{shortModel(modelSpec)}</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {runDetail.cases.map((c) => (
                        <tr key={c.caseId}>
                          <td className="eval-matrix-model eval-matrix-case-col" title={c.label}>
                            <strong>{c.title}</strong>
                            <small>{c.isCold ? "Cold" : `t${c.turnNumber}`}</small>
                          </td>
                          {filteredModelsForMatrix.map((modelSpec) => {
                            const cell = runDetail.cells.find(
                              (x) => x.modelSpec === modelSpec && x.caseId === c.caseId,
                            );
                            if (!cell) return <td key={modelSpec}>—</td>;
                            const hidden =
                              (matrixFilter === "pass" && !cell.coachOk) ||
                              (matrixFilter === "fail" && cell.coachOk);
                            const qr = cell.questionReviewDetail;
                            const rh = cell.referenceHelpDetail;
                            const db = cell.debriefDetail;
                            const rt = cell.ratingDetail;
                            const hasLabel = Boolean(
                              runDetail.humanLabels?.[`${cell.modelSpec}::${cell.caseId}`],
                            );
                            return (
                              <td key={modelSpec}>
                                <button
                                  type="button"
                                  className={`eval-cell-btn ${cell.coachOk ? "is-pass" : "is-fail"}${selectedCell?.id === cell.id ? " is-selected" : ""}${hidden ? " is-dim" : ""}`}
                                  onClick={() => setSelectedCell(cell)}
                                >
                                  <strong>
                                    {cell.coachOk ? "Pass" : "Fail"}
                                    {hasLabel ? <LabelStar /> : null}
                                  </strong>
                                  <small>
                                    {qr
                                      ? `${qr.questionCount}Q · ${qr.milestoneRecall ?? 0}%M · ${(cell.durationMs / 1000).toFixed(0)}s`
                                      : rh
                                        ? `${rh.language} · ${rh.actualKind} · ${(cell.durationMs / 1000).toFixed(1)}s`
                                        : db
                                          ? `${db.language} · ${db.strengthCount}S/${db.gapCount}G · ${(cell.durationMs / 1000).toFixed(1)}s`
                                          : rt
                                            ? `${rt.language} · R${rt.rawRubricRow ?? "?"} · ${(cell.durationMs / 1000).toFixed(1)}s`
                                            : `${(cell.durationMs / 1000).toFixed(0)}s${
                                                cell.judge?.overallScore
                                                  ? ` · ${cell.judge.overallScore}/5`
                                                  : ""
                                              }`}
                                  </small>
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}

              {/* Single-run Rollout Matrix: Scenario Rows × Model Columns */}
              {!compareMode && runDetail && runDetail.summary.mode === "rollout" && (
                <table className="eval-matrix-table">
                  <thead>
                    <tr>
                      <th>Scenario ({runDetail.scenarios.length})</th>
                      {filteredModelsForMatrix.map((modelSpec) => (
                        <th key={modelSpec} title={modelSpec}>
                          <span>{shortModel(modelSpec)}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {runDetail.scenarios.map((s) => (
                      <tr key={s.scenarioId}>
                        <td className="eval-matrix-model eval-matrix-case-col" title={s.title}>
                          <strong>{s.title}</strong>
                          <small>{s.blindSpots.length} blind spots</small>
                        </td>
                        {filteredModelsForMatrix.map((modelSpec) => {
                          const roll = runDetail.rollouts.find(
                            (x) => x.modelSpec === modelSpec && x.scenarioId === s.scenarioId,
                          );
                          if (!roll) return <td key={modelSpec}>—</td>;
                          const cls =
                            roll.outcome === "justifiedReady"
                              ? "is-pass"
                              : roll.outcome === "prematureReady"
                                ? "is-warn"
                                : "is-fail";
                          const hasLabel = Boolean(
                            runDetail.humanLabels?.[`${roll.modelSpec}::${roll.scenarioId}`],
                          );
                          return (
                            <td key={modelSpec}>
                              <button
                                type="button"
                                className={`eval-cell-btn ${cls}${selectedRollout?.id === roll.id ? " is-selected" : ""}`}
                                onClick={() => setSelectedRollout(roll)}
                              >
                                <strong>
                                  {roll.outcome === "justifiedReady"
                                    ? "Ready"
                                    : roll.outcome === "prematureReady"
                                      ? "Premature"
                                      : `${roll.deliveredTurns}/${roll.attemptedTurns}t`}
                                  {hasLabel ? <LabelStar /> : null}
                                </strong>
                                <small>
                                  {(roll.totalDurationMs / 1000).toFixed(0)}s
                                  {roll.judge?.overallScore ? ` · ${roll.judge.overallScore}/5` : ""}
                                </small>
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {/* Paired Compare Matrix: Case/Scenario Rows × Model Columns */}
              {compareMode && comparison && (
                <table className="eval-matrix-table">
                  <thead>
                    <tr>
                      <th>Case</th>
                      {filteredModelsForMatrix.map((modelSpec) => (
                        <th key={modelSpec} title={modelSpec}>
                          <span>{shortModel(modelSpec)}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...new Set(comparison.pairedCells.map((p) => p.caseId))].map((cid) => {
                      const sample = comparison.pairedCells.find((p) => p.caseId === cid);
                      return (
                        <tr key={cid}>
                          <td
                            className="eval-matrix-model eval-matrix-case-col"
                            title={sample?.caseLabel}
                          >
                            <strong>{sample?.caseLabel ?? cid}</strong>
                            <small>{sample?.isCold ? "Cold" : sample?.suiteMode}</small>
                          </td>
                          {filteredModelsForMatrix.map((modelSpec) => {
                            const p = comparison.pairedCells.find(
                              (x) => x.modelSpec === modelSpec && x.caseId === cid,
                            );
                            if (!p) return <td key={modelSpec}>—</td>;
                            const hidden =
                              (matrixFilter === "sdk-win" && p.verdict !== "candidate-win") ||
                              (matrixFilter === "cls-win" && p.verdict !== "baseline-win") ||
                              (matrixFilter === "fail" && p.verdict !== "both-fail");
                            return (
                              <td key={modelSpec}>
                                <button
                                  type="button"
                                  className={`eval-cell-btn is-verdict-${p.verdict}${selectedPairCell?.key === p.key && selectedPairCell?.suiteMode === p.suiteMode ? " is-selected" : ""}${hidden ? " is-dim" : ""}`}
                                  onClick={() => {
                                    setSelectedPairCell(p);
                                    setSelectedPairRollout(null);
                                  }}
                                >
                                  <strong>{verdictLabel(p.verdict, comparison)}</strong>
                                  <small>
                                    <Mark ok={p.baseline.coachOk} /> →{" "}
                                    <Mark ok={p.candidate.coachOk} />
                                  </small>
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                    {[...new Set(comparison.pairedRollouts.map((p) => p.scenarioId))].map(
                      (sid) => {
                        const sample = comparison.pairedRollouts.find(
                          (p) => p.scenarioId === sid,
                        );
                        return (
                          <tr key={sid}>
                            <td className="eval-matrix-model eval-matrix-case-col" title={sample?.title}>
                              <strong>{sample?.title ?? sid}</strong>
                              <small>rollout</small>
                            </td>
                            {filteredModelsForMatrix.map((modelSpec) => {
                              const p = comparison.pairedRollouts.find(
                                (x) => x.modelSpec === modelSpec && x.scenarioId === sid,
                              );
                              if (!p) return <td key={modelSpec}>—</td>;
                              return (
                                <td key={modelSpec}>
                                  <button
                                    type="button"
                                    className={`eval-cell-btn is-verdict-${p.verdict}${selectedPairRollout?.key === p.key ? " is-selected" : ""}`}
                                    onClick={() => {
                                      setSelectedPairRollout(p);
                                      setSelectedPairCell(null);
                                    }}
                                  >
                                    <strong>
                                      {p.baseline.deliveredTurns}→{p.candidate.deliveredTurns}t
                                    </strong>
                                    <small>{verdictLabel(p.verdict, comparison)}</small>
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      },
                    )}
                  </tbody>
                </table>
              )}
            </div>

            {/* Right-hand detail drawer */}
            <aside className="eval-matrix-inspector">
              {selectedCell && !compareMode && runDetail && (
                <div className="eval-inspector-card">
                  <div className="eval-inspector-head">
                    <div>
                      <Badge
                        size="sm"
                        color={selectedCell.coachOk ? "teal" : "red"}
                        variant="filled"
                      >
                        {summary?.mode === "auditor"
                          ? `${auditorTag(selectedCell).code} ${auditorTag(selectedCell).pass ? "Match" : "Mismatch"}`
                          : summary?.mode === "question-review"
                            ? selectedCell.coachOk
                              ? "Cold QR passed"
                              : "Cold QR failed"
                            : summary?.mode === "reference-help"
                              ? selectedCell.coachOk
                                ? `Ref Help Passed (${selectedCell.referenceHelpDetail?.actualKind ?? "ok"})`
                                : `Ref Help Failed (${selectedCell.referenceHelpDetail?.actualKind ?? "err"})`
                              : summary?.mode === "debrief"
                                ? selectedCell.coachOk
                                  ? `Debrief Passed (${selectedCell.debriefDetail?.strengthCount ?? 0}S/${selectedCell.debriefDetail?.gapCount ?? 0}G)`
                                  : "Debrief failed"
                                : summary?.mode === "rating"
                                  ? selectedCell.coachOk
                                    ? `Rating Passed (R${selectedCell.ratingDetail?.rawRubricRow ?? "?"})`
                                    : `Rating Failed (R${selectedCell.ratingDetail?.rawRubricRow ?? "?"})`
                                  : selectedCell.coachOk
                                  ? "Coach approved"
                                  : "Coach failed"}
                      </Badge>
                      <h4>
                        {caseMap.get(selectedCell.caseId)?.label ?? selectedCell.caseId}
                      </h4>
                      <small>{selectedCell.modelSpec}</small>
                    </div>
                    {selectedCell.rootTraceId && summary?.hasTracesDb && (
                      <Button
                        size="xs"
                        variant="light"
                        rightSection={<ArrowRight size={14} />}
                        onClick={() => openTrace(summary.id, selectedCell.rootTraceId!)}
                      >
                        Inspect trace
                      </Button>
                    )}
                  </div>

                  <div className="eval-inspector-stats">
                    <span>Duration: {(selectedCell.durationMs / 1000).toFixed(2)}s</span>
                    <span>Tokens: {selectedCell.totalTokens.toLocaleString()}</span>
                    <span>Tools/Cells: {selectedCell.toolCalls}</span>
                    {summary?.mode !== "question-review" &&
                      summary?.mode !== "reference-help" &&
                      summary?.mode !== "debrief" &&
                      summary?.mode !== "rating" && (
                        <span>Audit passes: {selectedCell.auditPasses}</span>
                      )}
                  </div>

                  {/* Structured Auditor Detail */}
                  {selectedCell.auditorDetail && (
                    <div className="eval-prompt-box">
                      <strong>Auditor classification breakdown</strong>
                      <div className="eval-metrics-grid">
                        <div>
                          <span>Bucket</span>
                          <strong>{selectedCell.auditorDetail.bucket || "—"}</strong>
                        </div>
                        <div>
                          <span>Mutation</span>
                          <strong>{selectedCell.auditorDetail.mutationTag || "—"}</strong>
                        </div>
                        <div>
                          <span>Expected / predicted</span>
                          <strong>
                            {selectedCell.auditorDetail.expectedOk ? "OK" : "BLOCK"} →{" "}
                            {selectedCell.auditorDetail.predictedOk ? "OK" : "BLOCK"}
                          </strong>
                        </div>
                        <div>
                          <span>Stage / rounds / downgrades</span>
                          <strong>
                            {selectedCell.auditorDetail.stageCaught} ·{" "}
                            {selectedCell.auditorDetail.toolRounds}r ·{" "}
                            {selectedCell.auditorDetail.goalpostDowngradedCount} dg
                          </strong>
                        </div>
                      </div>
                      {selectedCell.auditorDetail.blockingIssues.length > 0 && (
                        <div className="eval-audit-issues">
                          {selectedCell.auditorDetail.blockingIssues.map((iss, idx) => (
                            <div key={idx} className="eval-audit-issue">
                              <div className="eval-audit-issue-meta">
                                <Badge size="xs" variant="filled" color="red">
                                  blocking
                                </Badge>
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
                              <CoachText>{iss.message}</CoachText>
                              {iss.repairHint && (
                                <small className="eval-muted">
                                  Hint: <CoachText inline>{iss.repairHint}</CoachText>
                                </small>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                      {selectedCell.auditorDetail.advisoryIssues.length > 0 && (
                        <div className="eval-audit-issues">
                          {selectedCell.auditorDetail.advisoryIssues.map((iss, idx) => (
                            <div key={idx} className="eval-audit-issue">
                              <div className="eval-audit-issue-meta">
                                <Badge size="xs" variant="light" color="gray">
                                  advisory · {iss.domain} · {iss.kind}
                                </Badge>
                              </div>
                              <CoachText>{iss.message}</CoachText>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Structured Question Review Detail */}
                  {selectedCell.questionReviewDetail && (
                    <div className="eval-prompt-box">
                      <strong>Question Review metrics</strong>
                      <div className="eval-metrics-grid">
                        <div>
                          <span>Questions</span>
                          <strong>{selectedCell.questionReviewDetail.questionCount}</strong>
                        </div>
                        <div>
                          <span>Topics covered</span>
                          <strong>
                            {selectedCell.questionReviewDetail.topicCoverageCount}/8 (
                            {selectedCell.questionReviewDetail.coverageComplete
                              ? "complete"
                              : "incomplete"}
                            )
                          </strong>
                        </div>
                        <div>
                          <span>Milestone recall</span>
                          <strong>
                            {selectedCell.questionReviewDetail.milestoneAnchored}/
                            {selectedCell.questionReviewDetail.milestoneTotal} (
                            {selectedCell.questionReviewDetail.milestoneRecall ?? "—"}%)
                          </strong>
                        </div>
                        <div>
                          <span>Worth sharing / ask user</span>
                          <strong>
                            {selectedCell.questionReviewDetail.worthSharingCount} /{" "}
                            {selectedCell.questionReviewDetail.askUserCount}
                          </strong>
                        </div>
                        <div>
                          <span>Resolved / sources</span>
                          <strong>
                            {selectedCell.questionReviewDetail.resolvedInternallyCount} /{" "}
                            {selectedCell.questionReviewDetail.sourceCount}
                          </strong>
                        </div>
                        <div>
                          <span>Sanitized / receipt crash</span>
                          <strong>
                            {selectedCell.questionReviewDetail.sanitizedCount} notes ·{" "}
                            {selectedCell.questionReviewDetail.lateReceiptCrash ? "Crash" : "0"}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Structured Reference Help Detail */}
                  {selectedCell.referenceHelpDetail && (
                    <div className="eval-prompt-box">
                      <strong>Reference Help &amp; guard breakdown</strong>
                      <div className="eval-metrics-grid">
                        <div>
                          <span>Language / category</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.language} ·{" "}
                            {selectedCell.referenceHelpDetail.category}
                          </strong>
                        </div>
                        <div>
                          <span>Kind (expected → actual)</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.expectedKind} →{" "}
                            {selectedCell.referenceHelpDetail.actualKind}
                          </strong>
                        </div>
                        <div>
                          <span>URL receipt / lang isolation</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.urlReceiptOk ? "OK" : "Fail"} ·{" "}
                            {selectedCell.referenceHelpDetail.languageIsolationOk
                              ? "Isolated"
                              : "Leaked"}
                          </strong>
                        </div>
                        <div>
                          <span>Spoiler guard / audit calls</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.spoilerSafeOk ? "Safe" : "Leak"}{" "}
                            {selectedCell.referenceHelpDetail.regenerated ? "(regen)" : ""} ·{" "}
                            {selectedCell.referenceHelpDetail.auditCalls} audit
                          </strong>
                        </div>
                        <div>
                          <span>Prefetch / tool reads</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.prefetchedCount} pre ·{" "}
                            {selectedCell.referenceHelpDetail.toolReadCount} tool
                          </strong>
                        </div>
                        <div className="is-wide">
                          <span>Verified Sources ({selectedCell.referenceHelpDetail.sources.length})</span>
                          {selectedCell.referenceHelpDetail.sources.length > 0 ? (
                            <ul className="eval-source-list">
                              {selectedCell.referenceHelpDetail.sources.map((url) => (
                                <li key={url}>
                                  <a href={url} target="_blank" rel="noreferrer">
                                    {url}
                                  </a>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <strong>—</strong>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedCell.debriefDetail && (
                    <div className="eval-prompt-box">
                      <strong>Debrief Synthesizer breakdown</strong>
                      <div className="eval-metrics-grid">
                        <div>
                          <span>Language / scenario</span>
                          <strong>
                            {selectedCell.debriefDetail.language} ·{" "}
                            {selectedCell.debriefDetail.scenarioKind}
                          </strong>
                        </div>
                        <div>
                          <span>Grounding / exercise / policy</span>
                          <strong>
                            Ground <Mark ok={selectedCell.debriefDetail.groundingOk} /> ·{" "}
                            Ex <Mark ok={selectedCell.debriefDetail.exerciseOk} /> ·{" "}
                            Policy <Mark ok={selectedCell.debriefDetail.policyCleanOk} />
                          </strong>
                        </div>
                        <div>
                          <span>Cards &amp; audit calls</span>
                          <strong>
                            {selectedCell.debriefDetail.strengthCount}S /{" "}
                            {selectedCell.debriefDetail.gapCount}G /{" "}
                            {selectedCell.debriefDetail.momentCount}M ·{" "}
                            {selectedCell.debriefDetail.auditCalls} audit
                          </strong>
                        </div>
                        <div>
                          <span>Focused exercise</span>
                          <strong>
                            {selectedCell.debriefDetail.exerciseTitle ? (
                              <>
                                <CoachText inline>
                                  {selectedCell.debriefDetail.exerciseTitle}
                                </CoachText>{" "}
                                (
                                <CoachText inline>
                                  {selectedCell.debriefDetail.exerciseSkill}
                                </CoachText>
                                )
                              </>
                            ) : (
                              "—"
                            )}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedCell.ratingDetail && (
                    <div className="eval-prompt-box">
                      <strong>Rating Attribution breakdown</strong>
                      <div className="eval-metrics-grid">
                        <div>
                          <span>Language / scenario</span>
                          <strong>
                            {selectedCell.ratingDetail.language} ·{" "}
                            {selectedCell.ratingDetail.scenarioKind}
                          </strong>
                        </div>
                        <div>
                          <span>Rubric row (expected → raw / clamped)</span>
                          <strong>
                            [{selectedCell.ratingDetail.expectedRows.join(", ")}] → R
                            {selectedCell.ratingDetail.rawRubricRow ?? "?"} / R
                            {selectedCell.ratingDetail.clampedRubricRow ?? "?"}{" "}
                            <Mark ok={selectedCell.ratingDetail.rubricExactOk} />
                          </strong>
                        </div>
                        <div>
                          <span>Primary domain &amp; complexity verdict</span>
                          <strong>
                            {selectedCell.ratingDetail.primaryDomain ?? "—"} ·{" "}
                            {selectedCell.ratingDetail.statedTime}/
                            {selectedCell.ratingDetail.statedSpace}{" "}
                            <Mark ok={selectedCell.ratingDetail.complexityOk} />
                          </strong>
                        </div>
                        <div>
                          <span>Track B slugs &amp; audit calls</span>
                          <strong>
                            {selectedCell.ratingDetail.slugValidityOk ? "Valid" : "Invalid"} ·{" "}
                            {selectedCell.ratingDetail.auditCalls} audit · Applied:{" "}
                            {selectedCell.ratingDetail.conceptsApplied.join(", ") || "—"}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {caseMap.get(selectedCell.caseId)?.learnerMessage && (
                    <div className="eval-prompt-box">
                      <strong>Learner input / summary</strong>
                      <pre>{caseMap.get(selectedCell.caseId)!.learnerMessage}</pre>
                    </div>
                  )}

                  {caseMap.get(selectedCell.caseId)?.sourcePreview && (
                    <details className="eval-source-details">
                      <summary>Source Code Preview ({caseMap.get(selectedCell.caseId)!.language})</summary>
                      <pre className="eval-code-block">
                        {caseMap.get(selectedCell.caseId)!.sourcePreview}
                      </pre>
                    </details>
                  )}

                  {selectedCell.error && (
                    <div className="eval-traceback-box">
                      <strong>Failure reason</strong>
                      <pre>{selectedCell.error}</pre>
                    </div>
                  )}

                  {selectedCell.message && !selectedCell.auditorDetail && (
                    <div className="eval-reply-body">
                      <strong>
                        {selectedCell.questionReviewDetail
                          ? `Question Review Output (${selectedCell.status})`
                          : selectedCell.referenceHelpDetail
                            ? `Reference Reply (${selectedCell.referenceHelpDetail.actualKind})`
                            : selectedCell.debriefDetail
                              ? "Synthesized debrief summary"
                              : selectedCell.ratingDetail
                                ? `Rating Attribution (R${selectedCell.ratingDetail.rawRubricRow ?? "?"})`
                                : `Coach Reply (${selectedCell.status})`}
                      </strong>
                      <CoachText
                        sources={selectedCell.referenceHelpDetail?.sources.map(
                          (url): ResearchSource => ({
                            id: url,
                            title: url,
                            url,
                            kind: "official-docs",
                            version: "",
                            retrievedAt: 0,
                            excerpt: "",
                            digest: "",
                          }),
                        )}
                      >
                        {selectedCell.message}
                      </CoachText>
                    </div>
                  )}

                  {selectedCell.judge && <JudgeBars judge={selectedCell.judge} />}

                  <HumanLabelBar
                    runId={runDetail.summary.id}
                    labelKey={`${selectedCell.modelSpec}::${selectedCell.caseId}`}
                    existing={
                      runDetail.humanLabels?.[
                        `${selectedCell.modelSpec}::${selectedCell.caseId}`
                      ]
                    }
                    onSaved={(humanLabels, humanLabelSummary) =>
                      setRunDetail((prev) =>
                        prev ? { ...prev, humanLabels, humanLabelSummary } : prev,
                      )
                    }
                  />
                </div>
              )}

              {selectedRollout && !compareMode && runDetail && (
                <div className="eval-inspector-card">
                  <div className="eval-inspector-head">
                    <div>
                      <Badge
                        size="sm"
                        color={
                          selectedRollout.outcome === "justifiedReady" ? "teal" : "red"
                        }
                      >
                        {selectedRollout.outcome}
                      </Badge>
                      <h4>{selectedRollout.title}</h4>
                      <small>{selectedRollout.modelSpec}</small>
                    </div>
                    {selectedRollout.failedTurnRootId && summary?.hasTracesDb && (
                      <Button
                        size="xs"
                        color="red"
                        variant="light"
                        rightSection={<ArrowRight size={14} />}
                        onClick={() =>
                          openTrace(summary.id, selectedRollout.failedTurnRootId!)
                        }
                      >
                        Failed turn trace
                      </Button>
                    )}
                  </div>

                  {selectedRollout.error && (
                    <div className="eval-traceback-box">
                      <strong>Session stop error</strong>
                      <pre>{selectedRollout.error}</pre>
                    </div>
                  )}

                  {scenarioMap.get(selectedRollout.scenarioId)?.blindSpots.length ? (
                    <div className="eval-prompt-box">
                      <strong>Persona blind spots</strong>
                      <ul>
                        {scenarioMap
                          .get(selectedRollout.scenarioId)!
                          .blindSpots.map((b, idx) => (
                            <li key={idx}>
                              <CoachText inline>{b}</CoachText>
                            </li>
                          ))}
                      </ul>
                    </div>
                  ) : null}

                  <div className="eval-rollout-transcript">
                    {selectedRollout.turns.map((t) => (
                      <div key={t.turn} className="eval-rollout-turn">
                        <div className="eval-rollout-turn-head">
                          <strong>
                            Turn {t.turn} · status={t.status} ·{" "}
                            {(t.durationMs / 1000).toFixed(1)}s
                          </strong>
                          {t.rootTraceId && summary?.hasTracesDb && (
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              onClick={() => openTrace(summary.id, t.rootTraceId!)}
                            >
                              Trace →
                            </Button>
                          )}
                        </div>
                        <CoachText>{t.coachMessage}</CoachText>
                        {t.learnerReply && (
                          <div className="eval-learner-reply">
                            <span>
                              Learner ({t.learnerAction ?? "reply"}):
                            </span>{" "}
                            <CoachText inline>{t.learnerReply}</CoachText>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {selectedRollout.judge && <JudgeBars judge={selectedRollout.judge} />}

                  <HumanLabelBar
                    runId={runDetail.summary.id}
                    labelKey={`${selectedRollout.modelSpec}::${selectedRollout.scenarioId}`}
                    existing={
                      runDetail.humanLabels?.[
                        `${selectedRollout.modelSpec}::${selectedRollout.scenarioId}`
                      ]
                    }
                    onSaved={(humanLabels, humanLabelSummary) =>
                      setRunDetail((prev) =>
                        prev ? { ...prev, humanLabels, humanLabelSummary } : prev,
                      )
                    }
                  />
                </div>
              )}

              {selectedPairCell && compareMode && (
                <div className="eval-inspector-card">
                  <div className="eval-inspector-head">
                    <div>
                      <Badge color={verdictColor(selectedPairCell.verdict)}>
                        {verdictLabel(selectedPairCell.verdict, comparison)}
                      </Badge>
                      <h4>{selectedPairCell.caseLabel}</h4>
                      <small>{selectedPairCell.modelSpec}</small>
                    </div>
                  </div>
                  <div className="eval-pair-columns">
                    <div className="eval-pair-col">
                      <div className="eval-pair-col-head">
                        <strong>{comparison?.baselineLabel}</strong>
                        <Badge
                          size="xs"
                          color={selectedPairCell.baseline.coachOk ? "teal" : "red"}
                        >
                          {selectedPairCell.baseline.coachOk ? "Pass" : "Fail"}
                        </Badge>
                      </div>
                      <small>
                        {(selectedPairCell.baseline.durationMs / 1000).toFixed(1)}s ·{" "}
                        {formatCompactTokens(selectedPairCell.baseline.totalTokens)}
                      </small>
                      {selectedPairCell.baseline.error && (
                        <div className="eval-traceback-box">
                          <pre>{selectedPairCell.baseline.error}</pre>
                        </div>
                      )}
                      {selectedPairCell.baseline.message && (
                        <CoachText>{selectedPairCell.baseline.message}</CoachText>
                      )}
                      {selectedPairCell.baseline.rootTraceId && (
                        <Button
                          size="xs"
                          variant="default"
                          onClick={() =>
                            openTrace(
                              selectedPairCell.suiteMode === "checkpoint" &&
                                comparePreset === "stage-b-vs-c"
                                ? "stage-b-checkpoint"
                                : (comparison?.baselineRunId ?? baselineRunId),
                              selectedPairCell.baseline.rootTraceId!,
                            )
                          }
                        >
                          Open {cmpLabels.baseShort} Trace →
                        </Button>
                      )}
                    </div>
                    <div className="eval-pair-col">
                      <div className="eval-pair-col-head">
                        <strong>{comparison?.candidateLabel}</strong>
                        <Badge
                          size="xs"
                          color={selectedPairCell.candidate.coachOk ? "teal" : "red"}
                        >
                          {selectedPairCell.candidate.coachOk ? "Pass" : "Fail"}
                        </Badge>
                      </div>
                      <small>
                        {(selectedPairCell.candidate.durationMs / 1000).toFixed(1)}s ·{" "}
                        {formatCompactTokens(selectedPairCell.candidate.totalTokens)}
                      </small>
                      {selectedPairCell.candidate.error && (
                        <div className="eval-traceback-box">
                          <pre>{selectedPairCell.candidate.error}</pre>
                        </div>
                      )}
                      {selectedPairCell.candidate.message && (
                        <CoachText>{selectedPairCell.candidate.message}</CoachText>
                      )}
                      {selectedPairCell.candidate.rootTraceId && (
                        <Button
                          size="xs"
                          variant="light"
                          onClick={() =>
                            openTrace(
                              selectedPairCell.suiteMode === "checkpoint" &&
                                comparePreset === "stage-b-vs-c"
                                ? "stage-c-sdk-checkpoint"
                                : (comparison?.candidateRunId ?? candidateRunId),
                              selectedPairCell.candidate.rootTraceId!,
                            )
                          }
                        >
                          Open {cmpLabels.candShort} Trace →
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {selectedPairRollout && compareMode && (
                <div className="eval-inspector-card">
                  <div className="eval-inspector-head">
                    <div>
                      <Badge color={verdictColor(selectedPairRollout.verdict)}>
                        {verdictLabel(selectedPairRollout.verdict, comparison)}
                      </Badge>
                      <h4>{selectedPairRollout.title}</h4>
                      <small>{selectedPairRollout.modelSpec}</small>
                    </div>
                  </div>
                  <div className="eval-pair-columns">
                    {[
                      {
                        label: comparison?.baselineLabel ?? "Baseline",
                        roll: selectedPairRollout.baseline,
                        runId:
                          comparePreset === "stage-b-vs-c"
                            ? "stage-b-rollout"
                            : baselineRunId,
                      },
                      {
                        label: comparison?.candidateLabel ?? "Candidate",
                        roll: selectedPairRollout.candidate,
                        runId:
                          comparePreset === "stage-b-vs-c"
                            ? "stage-c-sdk-rollout"
                            : candidateRunId,
                      },
                    ].map((side) => (
                      <div key={side.label} className="eval-pair-col">
                        <div className="eval-pair-col-head">
                          <strong>{side.label}</strong>
                          <Badge size="xs" color={side.roll.ok ? "teal" : "red"}>
                            {side.roll.outcome} ({side.roll.deliveredTurns}/
                            {side.roll.attemptedTurns}t)
                          </Badge>
                        </div>
                        {side.roll.error && (
                          <div className="eval-traceback-box">
                            <pre>{side.roll.error}</pre>
                          </div>
                        )}
                        {side.roll.failedTurnRootId && (
                          <Button
                            size="xs"
                            color="red"
                            variant="light"
                            onClick={() =>
                              openTrace(side.runId, side.roll.failedTurnRootId!)
                            }
                          >
                            Failed turn trace →
                          </Button>
                        )}
                        {side.roll.turns.map((t) => (
                          <div key={t.turn} className="eval-rollout-turn">
                            <div className="eval-rollout-turn-head">
                              <strong>Turn {t.turn}</strong>
                              {t.rootTraceId && (
                                <Button
                                  size="compact-xs"
                                  variant="subtle"
                                  onClick={() => openTrace(side.runId, t.rootTraceId!)}
                                >
                                  Trace →
                                </Button>
                              )}
                            </div>
                            <CoachText>{t.coachMessage}</CoachText>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!selectedCell &&
                !selectedRollout &&
                !selectedPairCell &&
                !selectedPairRollout && (
                  <div className="eval-empty-panel">
                    <MousePointerClick size={16} />
                    <p>Click any cell in the matrix to inspect its output, metrics, and trace.</p>
                  </div>
                )}
            </aside>
          </div>
          )}
    </>
  );

  return (
    <div className="page-content evals-page">
      <PageHeader
        title="Eval suite"
        description="Cross-run leaderboards, single and paired run results, human spot-labels and traces."
        actions={
          <Button
            size="xs"
            variant="default"
            leftSection={<RefreshCw size={14} />}
            loading={loading}
            onClick={() => void loadRuns()}
          >
            Refresh
          </Button>
        }
      />

      <PageTabs
        aria-label="Eval suite sections"
        value={tab}
        onChange={handleTabChange}
        tabs={[
          { value: "catalog", label: "Catalog & leaderboards", count: runs.length },
          { value: "overview", label: "Overview" },
          {
            value: "matrix",
            label: "Results matrix",
            count: compareMode
              ? (comparison?.pairedCells.length ?? 0) +
                (comparison?.pairedRollouts.length ?? 0)
              : summary?.totalItems,
          },
          { value: "traces", label: "Trace inspector" },
          { value: "docs", label: "Docs & architecture" },
        ]}
      >
        {/* TAB 1: CATALOG & LEADERBOARDS */}
        <PageTabPanel value="catalog">
          {catalogPanel}
        </PageTabPanel>

        {/* TAB 2: OVERVIEW */}
        <PageTabPanel value="overview">
          {runBar}
          {overviewPanel}
        </PageTabPanel>

        {/* TAB 3: RESULTS MATRIX */}
        <PageTabPanel value="matrix">
          {runBar}
          {matrixPanel}
        </PageTabPanel>

        {/* TAB 4: TRACE INSPECTOR */}
        <PageTabPanel value="traces">
          {tracesPanel}
        </PageTabPanel>

        {/* TAB 5: DOCS & ARCHITECTURE */}
        <PageTabPanel value="docs">
          {docsPanel}
        </PageTabPanel>
      </PageTabs>
    </div>
  );
}
