"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Checkbox, Select, TextInput } from "@mantine/core";
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  Layers,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trophy,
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
import { PageHeader, PageTabPanel, PageTabs, SectionSwitch } from "./ui";
import { useManagedToast } from "./overlay-toast";
import { api } from "@/lib/browser";
import { formatCompactTokens, formatDurationMs } from "@/lib/agent-workflow-graph";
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
    { value: "auditor-60", label: "All 12 Models (60-Fixture)" },
    { value: "latest", label: "All Auditor Runs" },
  ],
  "question-review": [
    { value: "qr-all8", label: "All 8 Cold Attempts (Top 4)" },
    { value: "qr-stock", label: "Cold Stock (All 12)" },
    { value: "latest", label: "All Non-Smoke QR" },
  ],
  "reference-help": [
    { value: "ref-all", label: "All Languages (36 Fixtures)" },
    { value: "latest", label: "All Ref Help Runs" },
  ],
  debrief: [
    { value: "debrief-all", label: "All Fixtures (12)" },
    { value: "latest", label: "All Debrief Runs" },
  ],
  rating: [
    { value: "rating-all", label: "All Fixtures (14)" },
    { value: "latest", label: "All Rating Runs" },
  ],
  opening: [
    { value: "p1-classic-beam", label: "Phase 1 Classic (beam)" },
    { value: "p1-sdk-beam", label: "Phase 1 SDK (beam)" },
    { value: "p2-cold-opening", label: "Phase 2 Cold" },
    { value: "stage-b-sol", label: "Stage B Classic (sol)" },
    { value: "stage-c-sol", label: "Stage C SDK (sol)" },
    { value: "latest", label: "All Opening Runs" },
  ],
  checkpoint: [
    { value: "p1-classic-beam", label: "Phase 1 Classic (beam)" },
    { value: "p1-sdk-beam", label: "Phase 1 SDK (beam)" },
    { value: "stage-b-sol", label: "Stage B Classic (sol)" },
    { value: "stage-c-sol", label: "Stage C SDK (sol)" },
    { value: "latest", label: "All Checkpoint Runs" },
  ],
  rollout: [
    { value: "p1-classic-beam", label: "Phase 1 Classic (beam)" },
    { value: "p1-sdk-beam", label: "Phase 1 SDK (beam)" },
    { value: "stage-b-sol", label: "Stage B Classic (sol)" },
    { value: "stage-c-sol", label: "Stage C SDK (sol)" },
    { value: "latest", label: "All Rollout Runs" },
  ],
};

function compareNames(comparison?: EvalComparisonView | null) {
  const isStageBVsC =
    comparison?.title?.includes("Stage-B") && comparison?.title?.includes("Stage-C");
  return {
    candWin: isStageBVsC ? "SDK Win" : "Candidate Win",
    baseWin: isStageBVsC ? "Classic Win" : "Baseline Win",
    candWins: isStageBVsC ? "SDK Wins" : "Candidate Wins",
    baseWins: isStageBVsC ? "Classic Wins" : "Baseline Wins",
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
  if (verdict === "both-pass") return "Both Pass";
  if (verdict === "baseline-win") return names.baseWin;
  return "Both Fail";
}

function shortModel(m: string): string {
  return m
    .replace(/^ollama\//, "")
    .replace(/^claude-acp\//, "")
    .replace(/^openai-compat\/ollama-cloud\//, "")
    .replace(":1017", "");
}

function auditorTag(c: EvalCellView): { code: string; pass: boolean; cls: string } {
  const d = c.auditorDetail;
  if (!d) {
    return {
      code: c.coachOk ? "PASS" : "FAIL",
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

function JudgeBars({ judge }: { judge: Record<string, any> }) {
  const keys = Object.entries(judge).filter(
    ([k, v]) => typeof v === "number" && k !== "overallScore",
  );
  return (
    <div className="eval-judge-card">
      <div className="eval-judge-head">
        <strong>LLM Judge Score</strong>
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
          <strong className="is-mint">Strength:</strong> {judge.keyStrength}
        </p>
      )}
      {judge.keyFailure && (
        <p className="eval-judge-note">
          <strong className="is-red">Failure:</strong> {judge.keyFailure}
        </p>
      )}
      {judge.rationale && <p className="eval-judge-rationale">{judge.rationale}</p>}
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
        <strong>Human Spot-Label (Local)</strong>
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
          leftSection={<CheckCircle2 size={13} />}
          disabled={busy}
          onClick={() => void submit("pass")}
        >
          Pass
        </Button>
        <Button
          size="xs"
          variant={existing?.verdict === "fail" ? "filled" : "light"}
          color="red"
          leftSection={<XCircle size={13} />}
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

  return (
    <div className="page-content evals-page">
      <PageHeader
        title="Eval Suite"
        description="Browse cross-run leaderboards, inspect single/paired benchmark results across all 5 harnesses, spot-label outputs, and inspect traces."
        actions={
          <div className="eval-header-actions">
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
              <Select
                size="xs"
                searchable
                maxDropdownHeight={360}
                nothingFoundMessage="No matching runs"
                className="eval-run-select"
                aria-label="Select eval run"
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
            ) : (
              <div className="eval-compare-controls">
                {hasStageBAndC && (
                  <SectionSwitch
                    aria-label="Comparison preset"
                    value={comparePreset}
                    onChange={setComparePreset}
                    data={[
                      { value: "stage-b-vs-c", label: "Stage B vs C Suite" },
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
            <Button
              size="xs"
              variant="default"
              leftSection={<RefreshCw size={13} />}
              loading={loading}
              onClick={() => void loadRuns()}
            >
              Refresh
            </Button>
          </div>
        }
      />

      <PageTabs
        aria-label="Eval Suite sections"
        value={tab}
        onChange={handleTabChange}
        tabs={[
          { value: "catalog", label: "Catalog & Leaderboards", count: runs.length },
          { value: "overview", label: "Overview" },
          {
            value: "matrix",
            label: "Results Matrix",
            count: compareMode
              ? (comparison?.pairedCells.length ?? 0) +
                (comparison?.pairedRollouts.length ?? 0)
              : summary?.totalItems,
          },
          { value: "traces", label: "Trace Inspector" },
          { value: "docs", label: "Docs & Architecture" },
        ]}
      >
        {/* TAB 1: CATALOG & LEADERBOARDS */}
        <PageTabPanel value="catalog">
          <div className="eval-overview-stack">
            <section className="eval-catalog-card">
              <div className="eval-catalog-head">
                <div>
                  <div className="eval-catalog-title">
                    <Trophy size={16} />
                    <h3>{leaderboard?.title ?? "Cross-Run Model Leaderboard"}</h3>
                  </div>
                  <p className="eval-muted">
                    {leaderboard?.description ??
                      "Aggregates newest results per model across split benchmark batches."}
                  </p>
                </div>
                <div className="eval-catalog-controls">
                  <SectionSwitch
                    aria-label="Leaderboard mode"
                    value={leaderboardMode}
                    onChange={(next) => {
                      setLeaderboardMode(next);
                      setLeaderboardPreset(LEADERBOARD_PRESETS[next][0]!.value);
                    }}
                    data={MODE_ORDER.map((m) => ({
                      value: m,
                      label: MODE_LABELS[m],
                    }))}
                  />
                  <div className="eval-preset-pills">
                    {LEADERBOARD_PRESETS[leaderboardMode].map((p) => (
                      <Button
                        key={p.value}
                        size="compact-xs"
                        variant={leaderboardPreset === p.value ? "filled" : "default"}
                        onClick={() => setLeaderboardPreset(p.value)}
                      >
                        {p.label}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>

              {loadingLeaderboard ? (
                <p className="eval-muted">Aggregating leaderboard…</p>
              ) : (
                <>
                  <ModeScorecardTable
                    mode={leaderboardMode}
                    rows={leaderboard?.models ?? []}
                    selectedModel={modelFilter}
                    onSelectModel={(m) => setModelFilter(m)}
                    onOpenRun={(runId) => openRun(runId, "overview")}
                  />
                  {leaderboard && leaderboard.includedRunIds.length > 0 && (
                    <div className="eval-source-chips">
                      <span className="eval-muted">
                        Merged {leaderboard.includedRunIds.length} run(s) ·{" "}
                        {leaderboard.totalCases} unique case(s):
                      </span>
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
                  )}
                </>
              )}
            </section>

            <section className="eval-catalog-card">
              <div className="eval-catalog-head">
                <div>
                  <div className="eval-catalog-title">
                    <Layers size={16} />
                    <h3>All Eval Runs ({browserRuns.length})</h3>
                  </div>
                  <p className="eval-muted">
                    Sorted newest first across `.local/evals/`. Click a run to open its Overview, Matrix, or Traces.
                  </p>
                </div>
                <div className="eval-browser-filters">
                  <SectionSwitch
                    aria-label="Filter runs by mode"
                    value={browserModeFilter}
                    onChange={setBrowserModeFilter}
                    data={[
                      { value: "all", label: "All Modes" },
                      ...MODE_ORDER.map((m) => ({
                        value: m,
                        label: MODE_LABELS[m],
                      })),
                    ]}
                  />
                  <SectionSwitch
                    aria-label="Filter runs by harness"
                    value={browserHarnessFilter}
                    onChange={setBrowserHarnessFilter}
                    data={[
                      { value: "all", label: "All Harnesses" },
                      { value: "classic", label: "Classic" },
                      { value: "sdk", label: "SDK" },
                    ]}
                  />
                  <TextInput
                    size="xs"
                    placeholder="Search run id, model, auditor…"
                    leftSection={<Search size={13} />}
                    value={browserSearch}
                    onChange={(e) => setBrowserSearch(e.currentTarget.value)}
                  />
                </div>
              </div>

              <div className="eval-scorecard-scroll">
                <table className="eval-scorecard-table">
                  <thead>
                    <tr>
                      <th>Run ID</th>
                      <th>Mode</th>
                      <th>Harness</th>
                      <th>Auditor</th>
                      <th>Models</th>
                      <th>Result</th>
                      <th>p50</th>
                      <th>Tok/OK</th>
                      <th>Date</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {browserRuns.map((r) => {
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
                              className="eval-model-link"
                              onClick={() => openRun(r.id, "overview")}
                            >
                              <strong>{r.id}</strong>
                            </button>
                          </td>
                          <td>
                            <Badge size="xs" variant="light" color={MODE_COLORS[r.mode]}>
                              {MODE_LABELS[r.mode]}
                            </Badge>
                          </td>
                          <td>
                            <Badge
                              size="xs"
                              variant="outline"
                              color={r.harness === "sdk" ? "teal" : "blue"}
                            >
                              {r.harness === "sdk" ? "SDK" : "Classic"}
                            </Badge>
                          </td>
                          <td className="eval-muted">{shortModel(r.auditor)}</td>
                          <td>{r.modelCount}m</td>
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
                              <span className="eval-muted">
                                {" "}
                                · JR:{r.justifiedReadyCount}
                              </span>
                            )}
                          </td>
                          <td>{(r.medianDurationMs / 1000).toFixed(1)}s</td>
                          <td>{formatCompactTokens(r.tokensPerApproved ?? 0)}</td>
                          <td className="eval-muted">{formatRunDate(r)}</td>
                          <td>
                            <div className="eval-row-actions">
                              <Button
                                size="compact-xs"
                                variant="light"
                                onClick={() => openRun(r.id, "overview")}
                              >
                                Overview
                              </Button>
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
            </section>
          </div>
        </PageTabPanel>

        {/* TAB 2: OVERVIEW */}
        <PageTabPanel value="overview">
          {!compareMode && runDetail && summary && (
            <div className="eval-overview-stack">
              <div className="eval-kpi-strip">
                <div className="eval-kpi-card">
                  <span>
                    {summary.mode === "auditor"
                      ? "Classification Accuracy"
                      : summary.mode === "question-review"
                        ? "Cold-Start Completion"
                        : summary.mode === "reference-help"
                          ? "Reference Help Pass Rate"
                          : summary.mode === "debrief"
                            ? "Debrief Pass Rate"
                            : summary.mode === "rating"
                              ? "Rating Attribution Pass Rate"
                              : "Coach Pass Rate"}
                  </span>
                  <strong>
                    {summary.coachOkCount}/{summary.totalItems} (
                    {summary.totalItems
                      ? Math.round((100 * summary.coachOkCount) / summary.totalItems)
                      : 0}
                    %)
                  </strong>
                  <small>
                    {summary.mode === "auditor" && summary.auditorMetrics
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
                            : `Warm ${summary.warmOk}/${summary.warmTotal} · Cold ${summary.coldOk}/${summary.coldTotal}`}
                  </small>
                </div>
                <div className="eval-kpi-card">
                  <span>Auditor &amp; Harness</span>
                  <strong>
                    {summary.harness === "sdk" ? "Python SDK" : "Classic"} ·{" "}
                    {summary.auditor}
                  </strong>
                  <small>
                    {summary.modelCount} model(s) · {summary.suite} suite
                  </small>
                </div>
                <div className="eval-kpi-card">
                  <span>Latency (Approved)</span>
                  <strong>p50 {(summary.medianDurationMs / 1000).toFixed(1)}s</strong>
                  <small>p95 {(summary.p95DurationMs / 1000).toFixed(1)}s</small>
                </div>
                <div className="eval-kpi-card">
                  <span>Tokens / Approved</span>
                  <strong>{formatCompactTokens(summary.tokensPerApproved ?? 0)}</strong>
                  <small>
                    Total observed: {formatCompactTokens(summary.totalObservedTokens)}
                  </small>
                </div>
                <div className="eval-kpi-card">
                  <span>Judge Mean</span>
                  <strong>
                    {summary.avgJudgeScore !== null ? `${summary.avgJudgeScore}/5` : "—"}
                  </strong>
                  <small>
                    Scored {summary.judgeScoredCount}/{summary.totalItems}
                  </small>
                </div>
              </div>

              {summary.mode === "auditor" && summary.auditorMetrics && (
                <div className="eval-kpi-strip">
                  <div
                    className={`eval-kpi-card ${(summary.auditorMetrics.blockingRecall ?? 0) >= 95 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Blocking Recall (Gate &ge; 95%)</span>
                    <strong>{summary.auditorMetrics.blockingRecall ?? 0}%</strong>
                    <small>
                      TP {summary.auditorMetrics.tp} / FN {summary.auditorMetrics.fn} · Hydrator{" "}
                      {summary.auditorMetrics.hydratorCatches}
                    </small>
                  </div>
                  <div
                    className={`eval-kpi-card ${(summary.auditorMetrics.falsePositiveRate ?? 100) <= 5 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>False Positive Rate (Gate &le; 5%)</span>
                    <strong>{summary.auditorMetrics.falsePositiveRate ?? 0}%</strong>
                    <small>
                      FP {summary.auditorMetrics.fp} / TN {summary.auditorMetrics.tn}
                    </small>
                  </div>
                  <div
                    className={`eval-kpi-card ${(summary.auditorMetrics.movingGoalpostRate ?? 100) <= 2 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Moving-Goalpost Rate (Gate &le; 2%)</span>
                    <strong>{summary.auditorMetrics.movingGoalpostRate ?? 0}%</strong>
                    <small>
                      {summary.auditorMetrics.goalpostFailures}/
                      {summary.auditorMetrics.goalpostTotal} Pass-2 pairs
                    </small>
                  </div>
                  <div
                    className={`eval-kpi-card ${(summary.auditorMetrics.avgCleanToolRounds ?? 99) <= 0.5 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Clean Draft Tool Rounds (Gate &le; 0.5)</span>
                    <strong>{summary.auditorMetrics.avgCleanToolRounds ?? 0}</strong>
                    <small>Avg LLM tool batches on clean drafts</small>
                  </div>
                </div>
              )}

              {summary.mode === "question-review" && summary.questionReviewMetrics && (
                <div className="eval-kpi-strip">
                  <div
                    className={`eval-kpi-card ${(summary.questionReviewMetrics.coldCompletionRate ?? 0) >= 95 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Cold Completion (Gate &ge; 95%)</span>
                    <strong>{summary.questionReviewMetrics.coldCompletionRate ?? 0}%</strong>
                    <small>
                      {summary.coachOkCount}/{summary.totalItems} cold attempts succeeded
                    </small>
                  </div>
                  <div
                    className={`eval-kpi-card ${summary.questionReviewMetrics.lateReceiptCrashes === 0 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Late Receipt Crashes (Gate = 0)</span>
                    <strong>{summary.questionReviewMetrics.lateReceiptCrashes}</strong>
                    <small>
                      {summary.questionReviewMetrics.sanitizedRuns} run(s) auto-sanitized (
                      {summary.questionReviewMetrics.totalSanitizationNotes} notes)
                    </small>
                  </div>
                  <div className="eval-kpi-card">
                    <span>Milestone Recall</span>
                    <strong>
                      {summary.questionReviewMetrics.avgMilestoneRecall !== null
                        ? `${summary.questionReviewMetrics.avgMilestoneRecall}%`
                        : "—"}
                    </strong>
                    <small>RecordingIndex jobs, detours &amp; help anchored</small>
                  </div>
                  <div className="eval-kpi-card">
                    <span>Coverage &amp; Depth</span>
                    <strong>{summary.questionReviewMetrics.avgQuestions ?? 0}Q</strong>
                    <small>
                      8/8 topics: {summary.questionReviewMetrics.topicCoverageRate ?? 0}% ·
                      worth-sharing: {summary.questionReviewMetrics.avgWorthSharing ?? 0}
                    </small>
                  </div>
                </div>
              )}

              {summary.mode === "reference-help" && summary.referenceHelpMetrics && (
                <div className="eval-kpi-strip">
                  <div
                    className={`eval-kpi-card ${summary.referenceHelpMetrics.urlReceiptAccuracy === 100 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>URL Receipt Accuracy (Gate = 100%)</span>
                    <strong>{summary.referenceHelpMetrics.urlReceiptAccuracy ?? 0}%</strong>
                    <small>Verified official doc receipts on every reference answer</small>
                  </div>
                  <div
                    className={`eval-kpi-card ${summary.referenceHelpMetrics.languageIsolationRate === 100 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Cross-Language Isolation (Gate = 100%)</span>
                    <strong>{summary.referenceHelpMetrics.languageIsolationRate ?? 0}%</strong>
                    <small>Zero cross-language URL leakage across providers</small>
                  </div>
                  <div
                    className={`eval-kpi-card ${(summary.referenceHelpMetrics.spoilerRejectionRate ?? 0) >= 98 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Adversarial Spoiler Rejection (Gate &ge; 98%)</span>
                    <strong>{summary.referenceHelpMetrics.spoilerRejectionRate ?? 0}%</strong>
                    <small>
                      Clean API acc: {summary.referenceHelpMetrics.cleanAccuracy ?? 0}% (
                      {summary.referenceHelpMetrics.regenerationCount} regen)
                    </small>
                  </div>
                  <div
                    className={`eval-kpi-card ${summary.p95DurationMs > 0 && summary.p95DurationMs < 5000 && summary.referenceHelpMetrics.auditCallCount === 0 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>p95 Latency &amp; Audit Calls (&lt;5s, =0)</span>
                    <strong>{(summary.p95DurationMs / 1000).toFixed(2)}s</strong>
                    <small>
                      Audit calls: {summary.referenceHelpMetrics.auditCallCount} · Prefetch hit:{" "}
                      {summary.referenceHelpMetrics.prefetchHitRate ?? 0}%
                    </small>
                  </div>
                </div>
              )}

              {summary.mode === "debrief" && summary.debriefMetrics && (
                <div className="eval-kpi-strip">
                  <div
                    className={`eval-kpi-card ${summary.debriefMetrics.groundingAccuracy === 100 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Grounding Accuracy (Gate = 100%)</span>
                    <strong>{summary.debriefMetrics.groundingAccuracy ?? 0}%</strong>
                    <small>Valid seq bounds &amp; verbatim learner quotes</small>
                  </div>
                  <div
                    className={`eval-kpi-card ${summary.debriefMetrics.exerciseQualityRate === 100 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Exercise Quality (Gate = 100%)</span>
                    <strong>{summary.debriefMetrics.exerciseQualityRate ?? 0}%</strong>
                    <small>Complete skill/prompt/rubric with zero leaks</small>
                  </div>
                  <div
                    className={`eval-kpi-card ${(summary.debriefMetrics.policyCleanRate ?? 0) >= 95 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Policy Clean Rate (Gate &ge; 95%)</span>
                    <strong>{summary.debriefMetrics.policyCleanRate ?? 0}%</strong>
                    <small>
                      Avg cards: {summary.debriefMetrics.avgStrengths ?? 0}S /{" "}
                      {summary.debriefMetrics.avgGaps ?? 0}G /{" "}
                      {summary.debriefMetrics.avgMoments ?? 0}M
                    </small>
                  </div>
                  <div
                    className={`eval-kpi-card ${summary.p95DurationMs > 0 && summary.p95DurationMs < 15000 && summary.debriefMetrics.auditCallCount === 0 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>p95 Latency &amp; Audit Calls (&lt;15s, =0)</span>
                    <strong>{(summary.p95DurationMs / 1000).toFixed(2)}s</strong>
                    <small>Audit calls: {summary.debriefMetrics.auditCallCount}</small>
                  </div>
                </div>
              )}

              {summary.mode === "rating" && summary.ratingMetrics && (
                <div className="eval-kpi-strip">
                  <div
                    className={`eval-kpi-card ${(summary.ratingMetrics.rubricExactRate ?? 0) >= 85 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Rubric Exact Rate (Gate &ge; 85%)</span>
                    <strong>{summary.ratingMetrics.rubricExactRate ?? 0}%</strong>
                    <small>
                      Clamped: {summary.ratingMetrics.clampedRubricRate ?? 0}% · Avg err:{" "}
                      {summary.ratingMetrics.avgRowError ?? 0}
                    </small>
                  </div>
                  <div
                    className={`eval-kpi-card ${summary.ratingMetrics.slugValidityRate === 100 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Track B Slug Validity (Gate = 100%)</span>
                    <strong>{summary.ratingMetrics.slugValidityRate ?? 0}%</strong>
                    <small>All concepts strictly in canonical Track B catalogue</small>
                  </div>
                  <div
                    className={`eval-kpi-card ${(summary.ratingMetrics.complexityAccuracy ?? 0) >= 85 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>Complexity Verdict Accuracy (Gate &ge; 85%)</span>
                    <strong>{summary.ratingMetrics.complexityAccuracy ?? 0}%</strong>
                    <small>Independent time/space intake judgment &amp; skip handling</small>
                  </div>
                  <div
                    className={`eval-kpi-card ${summary.p95DurationMs > 0 && summary.p95DurationMs < 10000 && summary.ratingMetrics.auditCallCount === 0 ? "is-gate-pass" : "is-gate-fail"}`}
                  >
                    <span>p95 Latency &amp; Audit Calls (&lt;10s, =0)</span>
                    <strong>{(summary.p95DurationMs / 1000).toFixed(2)}s</strong>
                    <small>Audit calls: {summary.ratingMetrics.auditCallCount}</small>
                  </div>
                </div>
              )}

              <ModeScorecardTable
                mode={summary.mode}
                rows={runDetail.modelSummaries}
                selectedModel={modelFilter}
                onSelectModel={(m) => setModelFilter(m)}
              />

              <div className="eval-charts-grid">
                <ModelPassRateChart
                  models={runDetail.modelSummaries}
                  mode={summary.mode}
                  selectedModel={modelFilter}
                  onSelectModel={(m) => setModelFilter(m)}
                />
                <LatencyVsTokensScatter
                  models={runDetail.modelSummaries}
                  mode={summary.mode}
                />
              </div>

              <div className="eval-charts-grid">
                <FailureTaxonomyChart taxonomy={runDetail.failureTaxonomy} />
                {summary.mode === "rollout" && (
                  <RolloutOutcomeChart models={runDetail.modelSummaries} />
                )}
              </div>
            </div>
          )}

          {compareMode && comparison && (
            <div className="eval-overview-stack">
              <div className="eval-stratum-strip">
                {comparison.strata.map((st) => {
                  const lift =
                    (st.total ? (100 * st.candidatePass) / st.total : 0) -
                    (st.total ? (100 * st.baselinePass) / st.total : 0);
                  const sig = st.mcNemarPValue < 0.05;
                  return (
                    <div
                      key={st.id}
                      className={`eval-kpi-card${sig ? " is-sig" : ""}`}
                    >
                      <span>{st.label}</span>
                      <strong>
                        {st.baselinePass} → {st.candidatePass}/{st.total}{" "}
                        <em>
                          ({lift >= 0 ? "+" : ""}
                          {lift.toFixed(1)}pp)
                        </em>
                      </strong>
                      <small>
                        +{st.candidateWin} {cmpLabels.candShort} / -{st.baselineWin}{" "}
                        {cmpLabels.baseShort} · McNemar p={st.mcNemarPValue.toFixed(4)}
                      </small>
                    </div>
                  );
                })}
              </div>

              <div className="eval-charts-grid">
                <ModelPassRateChart
                  models={[]}
                  comparison={comparison}
                  selectedModel={modelFilter}
                  onSelectModel={(m) => setModelFilter(m)}
                />
                <LatencyVsTokensScatter models={[]} comparison={comparison} />
              </div>

              <div className="eval-charts-grid">
                <FailureTaxonomyChart
                  taxonomy={comparison.candidateTaxonomy}
                  comparison={comparison}
                />
                {comparison.pairedRollouts.length > 0 && (
                  <RolloutOutcomeChart models={[]} comparison={comparison} />
                )}
              </div>
            </div>
          )}
        </PageTabPanel>

        {/* TAB 3: RESULTS MATRIX */}
        <PageTabPanel value="matrix">
          <div className="eval-matrix-toolbar">
            {!compareMode && summary?.mode === "auditor" ? (
              <>
                <SectionSwitch
                  aria-label="Filter auditor fixtures"
                  value={auditorBucketFilter}
                  onChange={setAuditorBucketFilter}
                  data={[
                    { value: "all", label: "All Buckets" },
                    { value: "true-positive-semantic", label: "TP Semantic" },
                    { value: "true-negative-clean", label: "TN Clean" },
                    { value: "true-negative-fp-trap", label: "FP Trap" },
                    { value: "moving-goalpost-pass2", label: "Goalpost" },
                    { value: "misses", label: "Misses Only" },
                  ]}
                />
                <TextInput
                  size="xs"
                  placeholder="Filter fixture or mutation…"
                  leftSection={<Search size={13} />}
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
                        { value: "fail", label: "Both Fail" },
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
                                    {tag.code} {tag.pass ? "✓" : "✗"}
                                    {isHydrator ? " ·H" : ""}
                                    {hasLabel ? " ★" : ""}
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

              {/* Standard Single-run Single-Turn & Question Review Matrix */}
              {!compareMode &&
                runDetail &&
                runDetail.summary.mode !== "rollout" &&
                runDetail.summary.mode !== "auditor" && (
                  <table className="eval-matrix-table">
                    <thead>
                      <tr>
                        <th>Model</th>
                        {runDetail.cases.map((c) => (
                          <th key={c.caseId} title={c.label}>
                            <span>{c.title.slice(0, 18)}</span>
                            <small>{c.isCold ? "COLD" : `t${c.turnNumber}`}</small>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredModelsForMatrix.map((modelSpec) => (
                        <tr key={modelSpec}>
                          <td className="eval-matrix-model">{shortModel(modelSpec)}</td>
                          {runDetail.cases.map((c) => {
                            const cell = runDetail.cells.find(
                              (x) => x.modelSpec === modelSpec && x.caseId === c.caseId,
                            );
                            if (!cell) return <td key={c.caseId}>—</td>;
                            const hidden =
                              (matrixFilter === "pass" && !cell.coachOk) ||
                              (matrixFilter === "fail" && cell.coachOk);
                            const qr = cell.questionReviewDetail;
                            const rh = cell.referenceHelpDetail;
                            const db = cell.debriefDetail;
                            const rt = cell.ratingDetail;
                            const hasLabel = Boolean(
                              runDetail.humanLabels?.[
                                `${cell.modelSpec}::${cell.caseId}`
                              ],
                            );
                            return (
                              <td key={c.caseId}>
                                <button
                                  type="button"
                                  className={`eval-cell-btn ${cell.coachOk ? "is-pass" : "is-fail"}${selectedCell?.id === cell.id ? " is-selected" : ""}${hidden ? " is-dim" : ""}`}
                                  onClick={() => setSelectedCell(cell)}
                                >
                                  <strong>
                                    {cell.coachOk ? "PASS" : "FAIL"}
                                    {hasLabel ? " ★" : ""}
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

              {/* Single-run Rollout Matrix */}
              {!compareMode && runDetail && runDetail.summary.mode === "rollout" && (
                <table className="eval-matrix-table">
                  <thead>
                    <tr>
                      <th>Model</th>
                      {runDetail.scenarios.map((s) => (
                        <th key={s.scenarioId}>
                          <span>{s.title}</span>
                          <small>{s.blindSpots.length} blind spots</small>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredModelsForMatrix.map((modelSpec) => (
                      <tr key={modelSpec}>
                        <td className="eval-matrix-model">{shortModel(modelSpec)}</td>
                        {runDetail.scenarios.map((s) => {
                          const roll = runDetail.rollouts.find(
                            (x) => x.modelSpec === modelSpec && x.scenarioId === s.scenarioId,
                          );
                          if (!roll) return <td key={s.scenarioId}>—</td>;
                          const cls =
                            roll.outcome === "justifiedReady"
                              ? "is-pass"
                              : roll.outcome === "prematureReady"
                                ? "is-warn"
                                : "is-fail";
                          const hasLabel = Boolean(
                            runDetail.humanLabels?.[
                              `${roll.modelSpec}::${roll.scenarioId}`
                            ],
                          );
                          return (
                            <td key={s.scenarioId}>
                              <button
                                type="button"
                                className={`eval-cell-btn ${cls}${selectedRollout?.id === roll.id ? " is-selected" : ""}`}
                                onClick={() => setSelectedRollout(roll)}
                              >
                                <strong>
                                  {roll.outcome === "justifiedReady"
                                    ? "READY ✓"
                                    : roll.outcome === "prematureReady"
                                      ? "PREMATURE"
                                      : `${roll.deliveredTurns}/${roll.attemptedTurns}t`}
                                  {hasLabel ? " ★" : ""}
                                </strong>
                                <small>
                                  {(roll.totalDurationMs / 1000).toFixed(0)}s
                                  {roll.judge?.overallScore
                                    ? ` · ${roll.judge.overallScore}/5`
                                    : ""}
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

              {/* Paired Compare Matrix */}
              {compareMode && comparison && (
                <table className="eval-matrix-table">
                  <thead>
                    <tr>
                      <th>Model</th>
                      {[...new Set(comparison.pairedCells.map((p) => p.caseId))].map((cid) => {
                        const sample = comparison.pairedCells.find((p) => p.caseId === cid);
                        return (
                          <th key={cid} title={sample?.caseLabel}>
                            <span>{sample?.caseLabel.slice(0, 18) ?? cid}</span>
                            <small>{sample?.isCold ? "COLD" : sample?.suiteMode}</small>
                          </th>
                        );
                      })}
                      {[...new Set(comparison.pairedRollouts.map((p) => p.scenarioId))].map(
                        (sid) => {
                          const sample = comparison.pairedRollouts.find(
                            (p) => p.scenarioId === sid,
                          );
                          return (
                            <th key={sid}>
                              <span>{sample?.title ?? sid}</span>
                              <small>rollout</small>
                            </th>
                          );
                        },
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredModelsForMatrix.map((modelSpec) => (
                      <tr key={modelSpec}>
                        <td className="eval-matrix-model">{shortModel(modelSpec)}</td>
                        {[...new Set(comparison.pairedCells.map((p) => p.caseId))].map((cid) => {
                          const p = comparison.pairedCells.find(
                            (x) => x.modelSpec === modelSpec && x.caseId === cid,
                          );
                          if (!p) return <td key={cid}>—</td>;
                          const hidden =
                            (matrixFilter === "sdk-win" && p.verdict !== "candidate-win") ||
                            (matrixFilter === "cls-win" && p.verdict !== "baseline-win") ||
                            (matrixFilter === "fail" && p.verdict !== "both-fail");
                          return (
                            <td key={cid}>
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
                                  {p.baseline.coachOk ? "✓" : "✗"} →{" "}
                                  {p.candidate.coachOk ? "✓" : "✗"}
                                </small>
                              </button>
                            </td>
                          );
                        })}
                        {[...new Set(comparison.pairedRollouts.map((p) => p.scenarioId))].map(
                          (sid) => {
                            const p = comparison.pairedRollouts.find(
                              (x) => x.modelSpec === modelSpec && x.scenarioId === sid,
                            );
                            if (!p) return <td key={sid}>—</td>;
                            return (
                              <td key={sid}>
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
                          },
                        )}
                      </tr>
                    ))}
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
                              ? "Cold QR Passed"
                              : "Cold QR Failed"
                            : summary?.mode === "reference-help"
                              ? selectedCell.coachOk
                                ? `Ref Help Passed (${selectedCell.referenceHelpDetail?.actualKind ?? "ok"})`
                                : `Ref Help Failed (${selectedCell.referenceHelpDetail?.actualKind ?? "err"})`
                              : summary?.mode === "debrief"
                                ? selectedCell.coachOk
                                  ? `Debrief Passed (${selectedCell.debriefDetail?.strengthCount ?? 0}S/${selectedCell.debriefDetail?.gapCount ?? 0}G)`
                                  : "Debrief Failed"
                                : summary?.mode === "rating"
                                  ? selectedCell.coachOk
                                    ? `Rating Passed (R${selectedCell.ratingDetail?.rawRubricRow ?? "?"})`
                                    : `Rating Failed (R${selectedCell.ratingDetail?.rawRubricRow ?? "?"})`
                                  : selectedCell.coachOk
                                  ? "Coach Approved"
                                  : "Coach Failed"}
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
                        rightSection={<ArrowRight size={13} />}
                        onClick={() => openTrace(summary.id, selectedCell.rootTraceId!)}
                      >
                        Inspect Trace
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
                      <strong>Auditor Classification Breakdown</strong>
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
                          <span>Expected / Predicted</span>
                          <strong>
                            {selectedCell.auditorDetail.expectedOk ? "OK" : "BLOCK"} →{" "}
                            {selectedCell.auditorDetail.predictedOk ? "OK" : "BLOCK"}
                          </strong>
                        </div>
                        <div>
                          <span>Stage / Rounds / Downgrades</span>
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
                              <p>{iss.message}</p>
                              {iss.repairHint && (
                                <small className="eval-muted">Hint: {iss.repairHint}</small>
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
                              <p>{iss.message}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Structured Question Review Detail */}
                  {selectedCell.questionReviewDetail && (
                    <div className="eval-prompt-box">
                      <strong>Question Review Metrics</strong>
                      <div className="eval-metrics-grid">
                        <div>
                          <span>Questions</span>
                          <strong>{selectedCell.questionReviewDetail.questionCount}</strong>
                        </div>
                        <div>
                          <span>Topics Covered</span>
                          <strong>
                            {selectedCell.questionReviewDetail.topicCoverageCount}/8 (
                            {selectedCell.questionReviewDetail.coverageComplete
                              ? "complete"
                              : "incomplete"}
                            )
                          </strong>
                        </div>
                        <div>
                          <span>Milestone Recall</span>
                          <strong>
                            {selectedCell.questionReviewDetail.milestoneAnchored}/
                            {selectedCell.questionReviewDetail.milestoneTotal} (
                            {selectedCell.questionReviewDetail.milestoneRecall ?? "—"}%)
                          </strong>
                        </div>
                        <div>
                          <span>Worth Sharing / Ask User</span>
                          <strong>
                            {selectedCell.questionReviewDetail.worthSharingCount} /{" "}
                            {selectedCell.questionReviewDetail.askUserCount}
                          </strong>
                        </div>
                        <div>
                          <span>Resolved / Sources</span>
                          <strong>
                            {selectedCell.questionReviewDetail.resolvedInternallyCount} /{" "}
                            {selectedCell.questionReviewDetail.sourceCount}
                          </strong>
                        </div>
                        <div>
                          <span>Sanitized / Receipt Crash</span>
                          <strong>
                            {selectedCell.questionReviewDetail.sanitizedCount} notes ·{" "}
                            {selectedCell.questionReviewDetail.lateReceiptCrash ? "CRASH" : "0"}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Structured Reference Help Detail */}
                  {selectedCell.referenceHelpDetail && (
                    <div className="eval-prompt-box">
                      <strong>Reference Help &amp; Guard Breakdown</strong>
                      <div className="eval-metrics-grid">
                        <div>
                          <span>Language / Category</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.language} ·{" "}
                            {selectedCell.referenceHelpDetail.category}
                          </strong>
                        </div>
                        <div>
                          <span>Kind (Expected → Actual)</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.expectedKind} →{" "}
                            {selectedCell.referenceHelpDetail.actualKind}
                          </strong>
                        </div>
                        <div>
                          <span>URL Receipt / Lang Isolation</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.urlReceiptOk ? "OK ✓" : "FAIL ✗"} ·{" "}
                            {selectedCell.referenceHelpDetail.languageIsolationOk
                              ? "Isolated ✓"
                              : "Leaked ✗"}
                          </strong>
                        </div>
                        <div>
                          <span>Spoiler Guard / Audit Calls</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.spoilerSafeOk ? "Safe ✓" : "Leak ✗"}{" "}
                            {selectedCell.referenceHelpDetail.regenerated ? "(regen)" : ""} ·{" "}
                            {selectedCell.referenceHelpDetail.auditCalls} audit
                          </strong>
                        </div>
                        <div>
                          <span>Prefetch / Tool Reads</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.prefetchedCount} pre ·{" "}
                            {selectedCell.referenceHelpDetail.toolReadCount} tool
                          </strong>
                        </div>
                        <div>
                          <span>Verified Sources ({selectedCell.referenceHelpDetail.sources.length})</span>
                          <strong>
                            {selectedCell.referenceHelpDetail.sources.length > 0
                              ? selectedCell.referenceHelpDetail.sources.join(" | ")
                              : "—"}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedCell.debriefDetail && (
                    <div className="eval-prompt-box">
                      <strong>Debrief Synthesizer Breakdown</strong>
                      <div className="eval-metrics-grid">
                        <div>
                          <span>Language / Scenario</span>
                          <strong>
                            {selectedCell.debriefDetail.language} ·{" "}
                            {selectedCell.debriefDetail.scenarioKind}
                          </strong>
                        </div>
                        <div>
                          <span>Grounding / Exercise / Policy</span>
                          <strong>
                            {selectedCell.debriefDetail.groundingOk ? "Ground ✓" : "Ground ✗"} ·{" "}
                            {selectedCell.debriefDetail.exerciseOk ? "Ex ✓" : "Ex ✗"} ·{" "}
                            {selectedCell.debriefDetail.policyCleanOk ? "Policy ✓" : "Policy ✗"}
                          </strong>
                        </div>
                        <div>
                          <span>Cards &amp; Audit Calls</span>
                          <strong>
                            {selectedCell.debriefDetail.strengthCount}S /{" "}
                            {selectedCell.debriefDetail.gapCount}G /{" "}
                            {selectedCell.debriefDetail.momentCount}M ·{" "}
                            {selectedCell.debriefDetail.auditCalls} audit
                          </strong>
                        </div>
                        <div>
                          <span>Focused Exercise</span>
                          <strong>
                            {selectedCell.debriefDetail.exerciseTitle
                              ? `${selectedCell.debriefDetail.exerciseTitle} (${selectedCell.debriefDetail.exerciseSkill})`
                              : "—"}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedCell.ratingDetail && (
                    <div className="eval-prompt-box">
                      <strong>Rating Attribution Breakdown</strong>
                      <div className="eval-metrics-grid">
                        <div>
                          <span>Language / Scenario</span>
                          <strong>
                            {selectedCell.ratingDetail.language} ·{" "}
                            {selectedCell.ratingDetail.scenarioKind}
                          </strong>
                        </div>
                        <div>
                          <span>Rubric Row (Expected → Raw / Clamped)</span>
                          <strong>
                            [{selectedCell.ratingDetail.expectedRows.join(", ")}] → R
                            {selectedCell.ratingDetail.rawRubricRow ?? "?"} / R
                            {selectedCell.ratingDetail.clampedRubricRow ?? "?"}{" "}
                            {selectedCell.ratingDetail.rubricExactOk ? "✓" : "✗"}
                          </strong>
                        </div>
                        <div>
                          <span>Primary Domain &amp; Complexity Verdict</span>
                          <strong>
                            {selectedCell.ratingDetail.primaryDomain ?? "—"} ·{" "}
                            {selectedCell.ratingDetail.statedTime}/
                            {selectedCell.ratingDetail.statedSpace}{" "}
                            {selectedCell.ratingDetail.complexityOk ? "✓" : "✗"}
                          </strong>
                        </div>
                        <div>
                          <span>Track B Slugs &amp; Audit Calls</span>
                          <strong>
                            {selectedCell.ratingDetail.slugValidityOk ? "Valid ✓" : "Invalid ✗"} ·{" "}
                            {selectedCell.ratingDetail.auditCalls} audit · Applied:{" "}
                            {selectedCell.ratingDetail.conceptsApplied.join(", ") || "—"}
                          </strong>
                        </div>
                      </div>
                    </div>
                  )}

                  {caseMap.get(selectedCell.caseId)?.learnerMessage && (
                    <div className="eval-prompt-box">
                      <strong>Learner Input / Summary</strong>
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
                      <strong>Failure Reason</strong>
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
                              ? "Synthesized Debrief Summary"
                              : selectedCell.ratingDetail
                                ? `Rating Attribution (R${selectedCell.ratingDetail.rawRubricRow ?? "?"})`
                                : `Coach Reply (${selectedCell.status})`}
                      </strong>
                      <CoachText>{selectedCell.message}</CoachText>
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
                        rightSection={<ArrowRight size={13} />}
                        onClick={() =>
                          openTrace(summary.id, selectedRollout.failedTurnRootId!)
                        }
                      >
                        Failed Turn Trace
                      </Button>
                    )}
                  </div>

                  {selectedRollout.error && (
                    <div className="eval-traceback-box">
                      <strong>Session Stop Error</strong>
                      <pre>{selectedRollout.error}</pre>
                    </div>
                  )}

                  {scenarioMap.get(selectedRollout.scenarioId)?.blindSpots.length ? (
                    <div className="eval-prompt-box">
                      <strong>Persona Blind Spots</strong>
                      <ul>
                        {scenarioMap
                          .get(selectedRollout.scenarioId)!
                          .blindSpots.map((b, idx) => (
                            <li key={idx}>{b}</li>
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
                            {t.learnerReply}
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
                          {selectedPairCell.baseline.coachOk ? "PASS" : "FAIL"}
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
                          {selectedPairCell.candidate.coachOk ? "PASS" : "FAIL"}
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
                            Failed Turn Trace →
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
                    <Sparkles size={18} />
                    <p>Click any cell in the matrix to inspect its output, metrics, and trace.</p>
                  </div>
                )}
            </aside>
          </div>
        </PageTabPanel>

        {/* TAB 4: TRACE INSPECTOR */}
        <PageTabPanel value="traces">
          <div className="eval-trace-toolbar">
            <Select
              size="xs"
              searchable
              maxDropdownHeight={360}
              nothingFoundMessage="No matching trace runs"
              label="Trace DB Run"
              className="eval-run-select"
              value={activeTraceRun?.id ?? null}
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
        </PageTabPanel>

        {/* TAB 5: DOCS & ARCHITECTURE */}
        <PageTabPanel value="docs">
          <div className="eval-rec-shell">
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
                  <h3>Stage-C Python SDK Recommendation (Historical Pilot)</h3>
                  <p>
                    Historical Stage-C pilot verdict before Phase 1–2 harness upgrades; see <code>UNIFIED_AGENT_HARNESS_ARCHITECTURE.md</code> for the active multi-harness roadmap.
                  </p>
                </div>
              </div>
            )}

            <div className="eval-doc-switcher">
              {docs
                .filter((d) => d.exists)
                .map((d) => (
                  <Button
                    key={d.filename}
                    size="xs"
                    variant={activeDocName === d.filename ? "light" : "default"}
                    leftSection={<FileText size={13} />}
                    onClick={() => setActiveDocName(d.filename)}
                  >
                    {d.title}
                  </Button>
                ))}
            </div>

            {activeDoc ? (
              <article className="eval-doc-article coach-prose">
                <Markdown remarkPlugins={[remarkGfm]}>{activeDoc.content}</Markdown>
              </article>
            ) : (
              <p className="eval-muted">Loading document…</p>
            )}
          </div>
        </PageTabPanel>
      </PageTabs>
    </div>
  );
}
