"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Checkbox, Select } from "@mantine/core";
import {
  ArrowRight,
  FileText,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import CoachText from "./coach-text";
import {
  FailureTaxonomyChart,
  LatencyVsTokensScatter,
  ModelPassRateChart,
  RolloutOutcomeChart,
} from "./evals-charts";
import { EvalsTraceViewer } from "./evals-trace-viewer";
import { PageHeader, PageTabPanel, PageTabs, SectionSwitch } from "./ui";
import { api } from "@/lib/browser";
import { formatCompactTokens, formatDurationMs } from "@/lib/agent-workflow-graph";
import type {
  EvalCellView,
  EvalComparisonView,
  EvalPairedCell,
  EvalPairedRollout,
  EvalRecommendationDoc,
  EvalRolloutView,
  EvalRunDetail,
  EvalRunSummary,
} from "@/lib/eval-suite-types";

export type EvalsTab = "overview" | "matrix" | "traces" | "recommendation";

const DEFAULT_OUTAGED_EXCLUSIONS = ["ollama/beam", "ollama/gpt-oss:20b"];

function verdictColor(verdict: EvalPairedCell["verdict"] | EvalPairedRollout["verdict"]): string {
  if (verdict === "candidate-win") return "teal";
  if (verdict === "both-pass") return "blue";
  if (verdict === "baseline-win") return "yellow";
  return "red";
}

function verdictLabel(verdict: EvalPairedCell["verdict"] | EvalPairedRollout["verdict"]): string {
  if (verdict === "candidate-win") return "SDK Win";
  if (verdict === "both-pass") return "Both Pass";
  if (verdict === "baseline-win") return "Classic Win";
  return "Both Fail";
}

function shortModel(m: string): string {
  return m.replace(/^ollama\//, "").replace(":1017", "");
}

function JudgeBars({ judge }: { judge: Record<string, any> }) {
  const keys = Object.entries(judge).filter(
    ([k, v]) => typeof v === "number" && k !== "overallScore",
  );
  return (
    <div className="eval-judge-card">
      <div className="eval-judge-head">
        <strong>LLM Judge Score</strong>
        <Badge size="sm" variant="filled" color={judge.overallScore >= 4 ? "teal" : judge.overallScore >= 3 ? "yellow" : "red"}>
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

export default function EvalsView({
  initialRunId,
  initialTraceId,
  onSyncUrl,
}: {
  initialRunId?: string;
  initialTraceId?: string;
  onSyncUrl?: (runId?: string, traceId?: string) => void;
}) {
  const [tab, setTab] = useState<EvalsTab>(initialTraceId ? "traces" : "overview");
  const [runs, setRuns] = useState<EvalRunSummary[]>([]);
  const [docs, setDocs] = useState<Array<{ filename: string; title: string; exists: boolean }>>([]);
  const [activeDocName, setActiveDocName] = useState(
    "STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md",
  );
  const [activeDoc, setActiveDoc] = useState<EvalRecommendationDoc | null>(null);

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
  const [matrixFilter, setMatrixFilter] = useState<"all" | "pass" | "fail" | "sdk-win" | "cls-win">("all");
  const [selectedCell, setSelectedCell] = useState<EvalCellView | null>(null);
  const [selectedRollout, setSelectedRollout] = useState<EvalRolloutView | null>(null);
  const [selectedPairCell, setSelectedPairCell] = useState<EvalPairedCell | null>(null);
  const [selectedPairRollout, setSelectedPairRollout] = useState<EvalPairedRollout | null>(null);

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
      setRuns(list);
      setDocs(data.docs ?? []);
      setSelectedRunId((prev) => {
        if (initialRunId && list.some((r) => r.id === initialRunId)) return initialRunId;
        if (prev && list.some((r) => r.id === prev)) return prev;
        return (
          list.find((r) => r.id === "stage-c-sdk-opening")?.id ??
          list[0]?.id ??
          ""
        );
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [initialRunId]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (!selectedRunId) return;
    if (!traceViewerRunId) setTraceViewerRunId(selectedRunId);
    onSyncUrl?.(selectedRunId, traceViewerTraceId ?? undefined);
  }, [selectedRunId, traceViewerRunId, traceViewerTraceId, onSyncUrl]);

  // Fetch active single run or paired comparison
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    if (compareMode) {
      const excludeParam = excludeOutaged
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
    if (tab !== "recommendation") return;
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

  function openTrace(runId: string, traceId: string) {
    setTraceViewerRunId(runId);
    setTraceViewerTraceId(traceId);
    setTab("traces");
    onSyncUrl?.(runId, traceId);
  }

  const runOptions = useMemo(
    () =>
      runs.map((r) => ({
        value: r.id,
        label: `${r.id} (${r.mode} · ${r.harness === "sdk" ? "SDK" : "Classic"})`,
      })),
    [runs],
  );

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

  const activeTraceRun = useMemo(
    () => runs.find((r) => r.id === (traceViewerRunId || selectedRunId)) ?? summary,
    [runs, traceViewerRunId, selectedRunId, summary],
  );

  return (
    <div className="page-content evals-page">
      <PageHeader
        title="Eval Suite"
        description="Inspect paired benchmark results, latency/token trade-offs, failure taxonomies, and raw Coach/Auditor traces."
        actions={
          <div className="eval-header-actions">
            <SectionSwitch
              aria-label="Eval view mode"
              value={compareMode ? "compare" : "single"}
              onChange={(v) => setCompareMode(v === "compare")}
              data={[
                { value: "single", label: "Single run" },
                { value: "compare", label: "Compare (Paired)" },
              ]}
            />
            {!compareMode ? (
              <Select
                size="xs"
                className="eval-run-select"
                aria-label="Select eval run"
                value={selectedRunId || null}
                data={runOptions}
                onChange={(v) => {
                  if (v) {
                    setSelectedRunId(v);
                    setTraceViewerTraceId(null);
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
                      value={baselineRunId}
                      data={runOptions}
                      onChange={(v) => v && setBaselineRunId(v)}
                    />
                    <span className="eval-muted">vs</span>
                    <Select
                      size="xs"
                      value={candidateRunId}
                      data={runOptions}
                      onChange={(v) => v && setCandidateRunId(v)}
                    />
                  </>
                )}
                <Checkbox
                  size="xs"
                  label="Excl. beam & gpt-oss:20b (503)"
                  checked={excludeOutaged}
                  onChange={(e) => setExcludeOutaged(e.currentTarget.checked)}
                />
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

      {error && <p className="eval-error-banner">{error}</p>}

      <PageTabs
        aria-label="Eval Suite sections"
        value={tab}
        onChange={(next) => setTab(next)}
        tabs={[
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
          { value: "recommendation", label: "Recommendation" },
        ]}
      >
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
                  <div className="eval-kpi-card">
                    <span>Blocking Recall (Gate &ge; 95%)</span>
                    <strong>{summary.auditorMetrics.blockingRecall ?? 0}%</strong>
                    <small>
                      TP {summary.auditorMetrics.tp} / FN {summary.auditorMetrics.fn} · Hydrator{" "}
                      {summary.auditorMetrics.hydratorCatches}
                    </small>
                  </div>
                  <div className="eval-kpi-card">
                    <span>False Positive Rate (Gate &le; 5%)</span>
                    <strong>{summary.auditorMetrics.falsePositiveRate ?? 0}%</strong>
                    <small>
                      FP {summary.auditorMetrics.fp} / TN {summary.auditorMetrics.tn}
                    </small>
                  </div>
                  <div className="eval-kpi-card">
                    <span>Moving-Goalpost Rate (Gate &le; 2%)</span>
                    <strong>{summary.auditorMetrics.movingGoalpostRate ?? 0}%</strong>
                    <small>
                      {summary.auditorMetrics.goalpostFailures}/
                      {summary.auditorMetrics.goalpostTotal} Pass-2 pairs
                    </small>
                  </div>
                  <div className="eval-kpi-card">
                    <span>Clean Draft Tool Rounds (Gate &le; 0.5)</span>
                    <strong>{summary.auditorMetrics.avgCleanToolRounds ?? 0}</strong>
                    <small>Avg LLM tool batches on clean drafts</small>
                  </div>
                </div>
              )}

              {summary.mode === "question-review" && summary.questionReviewMetrics && (
                <div className="eval-kpi-strip">
                  <div className="eval-kpi-card">
                    <span>Cold Completion (Gate &ge; 95%)</span>
                    <strong>{summary.questionReviewMetrics.coldCompletionRate ?? 0}%</strong>
                    <small>
                      {summary.coachOkCount}/{summary.totalItems} cold attempts succeeded
                    </small>
                  </div>
                  <div className="eval-kpi-card">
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

              <div className="eval-charts-grid">
                <ModelPassRateChart
                  models={runDetail.modelSummaries}
                  selectedModel={modelFilter}
                  onSelectModel={(m) => setModelFilter(m)}
                />
                <LatencyVsTokensScatter models={runDetail.modelSummaries} />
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
                        +{st.candidateWin} SDK / -{st.baselineWin} Cls · McNemar p=
                        {st.mcNemarPValue.toFixed(4)}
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

        <PageTabPanel value="matrix">
          <div className="eval-matrix-toolbar">
            <SectionSwitch
              aria-label="Filter matrix cells"
              value={matrixFilter}
              onChange={setMatrixFilter}
              data={
                compareMode
                  ? [
                      { value: "all", label: "All" },
                      { value: "sdk-win", label: "SDK Wins" },
                      { value: "cls-win", label: "Classic Wins" },
                      { value: "fail", label: "Both Fail" },
                    ]
                  : [
                      { value: "all", label: "All" },
                      { value: "pass", label: "Passed" },
                      { value: "fail", label: "Failed" },
                    ]
              }
            />
            {modelFilter && (
              <Button
                size="xs"
                variant="subtle"
                onClick={() => setModelFilter("")}
              >
                Clear model filter ({shortModel(modelFilter)})
              </Button>
            )}
          </div>

          <div className="eval-matrix-split">
            <div className="eval-matrix-scroll">
              {/* Single-run Single-Turn Matrix */}
              {!compareMode && runDetail && runDetail.summary.mode !== "rollout" && (
                <table className="eval-matrix-table">
                  <thead>
                    <tr>
                      <th>Model</th>
                      {runDetail.cases.map((c) => (
                        <th key={c.caseId} title={c.label}>
                          <span>{c.title.slice(0, 18)}</span>
                          <small>
                            {c.isCold ? "COLD" : `t${c.turnNumber}`}
                          </small>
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
                          return (
                            <td key={c.caseId}>
                              <button
                                type="button"
                                className={`eval-cell-btn ${cell.coachOk ? "is-pass" : "is-fail"}${selectedCell?.id === cell.id ? " is-selected" : ""}${hidden ? " is-dim" : ""}`}
                                onClick={() => setSelectedCell(cell)}
                              >
                                <strong>{cell.coachOk ? "PASS" : "FAIL"}</strong>
                                <small>
                                  {(cell.durationMs / 1000).toFixed(0)}s
                                  {cell.judge?.overallScore
                                    ? ` · ${cell.judge.overallScore}/5`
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
                                <strong>{verdictLabel(p.verdict)}</strong>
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
                                  <small>{verdictLabel(p.verdict)}</small>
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
              {selectedCell && !compareMode && (
                <div className="eval-inspector-card">
                  <div className="eval-inspector-head">
                    <div>
                      <Badge
                        size="sm"
                        color={selectedCell.coachOk ? "teal" : "red"}
                        variant="filled"
                      >
                        {selectedCell.coachOk ? "Coach Approved" : "Coach Failed"}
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
                    <span>Duration: {(selectedCell.durationMs / 1000).toFixed(1)}s</span>
                    <span>Tokens: {selectedCell.totalTokens.toLocaleString()}</span>
                    <span>Tools/Cells: {selectedCell.toolCalls}</span>
                    <span>Audit passes: {selectedCell.auditPasses}</span>
                  </div>

                  {caseMap.get(selectedCell.caseId)?.learnerMessage && (
                    <div className="eval-prompt-box">
                      <strong>Learner Input</strong>
                      <pre>{caseMap.get(selectedCell.caseId)!.learnerMessage}</pre>
                    </div>
                  )}

                  {selectedCell.error && (
                    <div className="eval-traceback-box">
                      <strong>Failure Reason</strong>
                      <pre>{selectedCell.error}</pre>
                    </div>
                  )}

                  {selectedCell.message && (
                    <div className="eval-reply-body">
                      <strong>Coach Reply ({selectedCell.status})</strong>
                      <CoachText>{selectedCell.message}</CoachText>
                    </div>
                  )}

                  {selectedCell.judge && <JudgeBars judge={selectedCell.judge} />}
                </div>
              )}

              {selectedRollout && !compareMode && (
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
                </div>
              )}

              {selectedPairCell && compareMode && (
                <div className="eval-inspector-card">
                  <div className="eval-inspector-head">
                    <div>
                      <Badge color={verdictColor(selectedPairCell.verdict)}>
                        {verdictLabel(selectedPairCell.verdict)}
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
                          Open Classic Trace →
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
                          Open SDK Trace →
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
                        {verdictLabel(selectedPairRollout.verdict)}
                      </Badge>
                      <h4>{selectedPairRollout.title}</h4>
                      <small>{selectedPairRollout.modelSpec}</small>
                    </div>
                  </div>
                  <div className="eval-pair-columns">
                    {[
                      {
                        label: comparison?.baselineLabel ?? "Classic",
                        roll: selectedPairRollout.baseline,
                        runId:
                          comparePreset === "stage-b-vs-c"
                            ? "stage-b-rollout"
                            : baselineRunId,
                      },
                      {
                        label: comparison?.candidateLabel ?? "SDK",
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
                    <p>Click any cell in the matrix to inspect its reply, judge rubric, and trace.</p>
                  </div>
                )}
            </aside>
          </div>
        </PageTabPanel>

        <PageTabPanel value="traces">
          <div className="eval-trace-toolbar">
            <Select
              size="xs"
              label="Trace DB Run"
              className="eval-run-select"
              value={activeTraceRun?.id ?? null}
              data={runs
                .filter((r) => r.hasTracesDb)
                .map((r) => ({ value: r.id, label: `${r.id} (${r.harness})` }))}
              onChange={(v) => {
                if (v) {
                  setTraceViewerRunId(v);
                  setTraceViewerTraceId(null);
                }
              }}
            />
          </div>
          {activeTraceRun && (
            <EvalsTraceViewer
              runId={activeTraceRun.id}
              initialTraceId={traceViewerTraceId}
              hasTracesDb={activeTraceRun.hasTracesDb}
            />
          )}
        </PageTabPanel>

        <PageTabPanel value="recommendation">
          <div className="eval-rec-shell">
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
                <h3>Stage-C Python SDK Recommendation</h3>
                <p>
                  Keep Improved Classic as default; use Stage-C SDK only as a model-routed opt-in after tightening <code>prematureReady</code> calibration and reviewing <code>gpt-6.2-sol</code> audit critiques.
                </p>
              </div>
            </div>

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
              <p className="eval-muted">Loading recommendation document…</p>
            )}
          </div>
        </PageTabPanel>
      </PageTabs>
    </div>
  );
}
