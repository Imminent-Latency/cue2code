"use client";
import { useEffect, useState } from "react";
import { Badge, Button } from "@mantine/core";
import type {
  EvalComparisonView,
  EvalFailureTaxonomy,
  EvalHarness,
  EvalLeaderboardMode,
  EvalMode,
  EvalModelAggregate,
} from "@/lib/eval-suite-types";

function shortModelName(modelSpec: string): string {
  return modelSpec
    .replace(/^ollama\//, "")
    .replace(/^claude-acp\//, "")
    .replace(/^openai-compat\/ollama-cloud\//, "")
    .replace(":1017", "");
}

// Charts render at 1 SVG unit = 1 CSS px so their text keeps its CSS size (12px); the
// drawing width follows the card through a ResizeObserver instead of a scaled viewBox.
function useChartWidth(min = 420, fallback = 560) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    if (!el) return;
    const update = () => setWidth(Math.max(min, Math.floor(el.clientWidth)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, min]);
  return [setEl, width] as const;
}

function fmtPct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((1000 * num) / den) / 10;
}

function fmtTokens(tok: number | null | undefined): string {
  if (tok === null || tok === undefined) return "—";
  if (tok >= 1_000_000) return `${(tok / 1_000_000).toFixed(2)}M`;
  if (tok >= 1_000) return `${Math.round(tok / 1_000)}k`;
  return String(tok);
}

function shortCompareTag(label: string, fallback: string): string {
  if (/classic|stage-b/i.test(label)) return "Cls";
  if (/sdk|stage-c/i.test(label)) return "SDK";
  return fallback;
}

function pickModeNumerator(
  m: EvalModelAggregate,
  mode?: EvalMode,
): { ok: number; total: number } {
  if (
    mode === "auditor" ||
    mode === "question-review" ||
    mode === "reference-help" ||
    mode === "debrief" ||
    mode === "rating"
  ) {
    return { ok: m.coachOkCount, total: m.totalCases };
  }
  if (mode === "rollout") {
    return { ok: m.justifiedReadyCount, total: m.totalCases };
  }
  if (m.warmTotal > 0) {
    return { ok: m.warmOk, total: m.warmTotal };
  }
  return { ok: m.coachOkCount, total: m.totalCases };
}

export function ModelPassRateChart({
  models,
  mode,
  comparison,
  selectedModel,
  onSelectModel,
}: {
  models: EvalModelAggregate[];
  mode?: EvalMode;
  comparison?: EvalComparisonView | null;
  selectedModel?: string;
  onSelectModel?: (modelSpec: string) => void;
}) {
  const [scrollRef, measuredW] = useChartWidth();
  const effectiveMode = comparison?.mode ?? mode;
  const isCompare = Boolean(comparison);
  const hasWarm = isCompare
    ? comparison!.perModel.some((p) => p.candidateModels.warmTotal > 0 || p.baselineModels.warmTotal > 0)
    : models.some((m) => m.warmTotal > 0);

  const rows = isCompare
    ? [...comparison!.perModel]
        .map((p) => {
          const b = pickModeNumerator(p.baselineModels, effectiveMode);
          const c = pickModeNumerator(p.candidateModels, effectiveMode);
          return {
            modelSpec: p.modelSpec,
            bOk: b.ok,
            bTotal: b.total,
            bPct: fmtPct(b.ok, b.total),
            cOk: c.ok,
            cTotal: c.total,
            cPct: fmtPct(c.ok, c.total),
            deltaPp: fmtPct(c.ok, c.total) - fmtPct(b.ok, b.total),
            judge: p.candidateModels.avgJudgeScore,
            extraTag: "",
          };
        })
        .sort((a, b) => b.cPct - a.cPct || b.bPct - a.bPct)
    : [...models]
        .map((m) => {
          const c = pickModeNumerator(m, effectiveMode);
          let extraTag = m.avgJudgeScore !== null ? ` · J:${m.avgJudgeScore}` : "";
          if (effectiveMode === "auditor" && m.auditorMetrics) {
            extraTag = ` · R:${m.auditorMetrics.blockingRecall ?? 0}% FP:${m.auditorMetrics.falsePositiveRate ?? 0}%`;
          } else if (effectiveMode === "question-review" && m.questionReviewMetrics) {
            extraTag =
              m.questionReviewMetrics.avgMilestoneRecall !== null
                ? ` · M:${m.questionReviewMetrics.avgMilestoneRecall}%`
                : "";
          } else if (effectiveMode === "reference-help" && m.referenceHelpMetrics) {
            extraTag = ` · U:${m.referenceHelpMetrics.urlReceiptAccuracy ?? 0}% Sp:${m.referenceHelpMetrics.spoilerRejectionRate ?? 0}%`;
          } else if (effectiveMode === "debrief" && m.debriefMetrics) {
            extraTag = ` · G:${m.debriefMetrics.groundingAccuracy ?? 0}% Ex:${m.debriefMetrics.exerciseQualityRate ?? 0}%`;
          } else if (effectiveMode === "rating" && m.ratingMetrics) {
            extraTag = ` · R:${m.ratingMetrics.rubricExactRate ?? 0}% C:${m.ratingMetrics.complexityAccuracy ?? 0}%`;
          }
          return {
            modelSpec: m.modelSpec,
            bOk: 0,
            bTotal: 0,
            bPct: 0,
            cOk: c.ok,
            cTotal: c.total,
            cPct: fmtPct(c.ok, c.total),
            deltaPp: 0,
            judge: m.avgJudgeScore,
            extraTag,
          };
        })
        .sort((a, b) => b.cPct - a.cPct);

  const rowH = isCompare ? 42 : 30;
  const padTop = 10;
  const padLeft = 150;
  const padRight = isCompare
    ? 190
    : effectiveMode === "auditor" ||
        effectiveMode === "reference-help" ||
        effectiveMode === "debrief" ||
        effectiveMode === "rating"
      ? 215
      : 150;
  const chartW = measuredW;
  const barW = Math.max(80, chartW - padLeft - padRight);
  const svgH = padTop + rows.length * rowH + 24;

  const chartTitle = isCompare
    ? effectiveMode === "rollout"
      ? "Paired justified-ready rollout rate"
      : effectiveMode === "auditor"
        ? "Paired auditor classification accuracy"
        : hasWarm
          ? "Paired warm delivery rate by model"
          : "Paired pass rate by model"
    : effectiveMode === "auditor"
      ? "Auditor classification accuracy"
      : effectiveMode === "question-review"
        ? "Cold-start Question Review completion"
        : effectiveMode === "reference-help"
          ? "Reference Help pass rate & guard accuracy"
          : effectiveMode === "debrief"
            ? "Debrief Synthesizer grounding & exercise quality"
            : effectiveMode === "rating"
              ? "Rating Attribution rubric & complexity accuracy"
              : effectiveMode === "rollout"
              ? "Justified-ready rollout rate"
              : !hasWarm && models.length > 0
                ? "Cold-start delivery rate"
                : "Audit-approved delivery rate";

  const chartSub = isCompare
    ? `${comparison!.baselineLabel} vs ${comparison!.candidateLabel} (click any bar to filter)`
    : effectiveMode === "auditor"
      ? "Accuracy across golden fixtures · R = blocking recall · FP = false positive rate"
      : effectiveMode === "question-review"
        ? "Cold completion rate · M = milestone recall (click any bar to filter)"
        : effectiveMode === "reference-help"
          ? "Reference & anti-spoiler pass rate · U = URL receipt accuracy · Sp = spoiler rejection"
          : effectiveMode === "debrief"
            ? "Synthesized debrief pass rate · G = grounding accuracy · Ex = exercise & rubric quality"
            : effectiveMode === "rating"
              ? "Zero-tool attribution pass rate · R = rubric exact accuracy · C = complexity verdict accuracy"
              : effectiveMode === "rollout"
            ? "Share of multi-turn scenarios reaching justifiedReady (click any bar to filter)"
            : !hasWarm && models.length > 0
              ? "Share of cold-start cases passing strict evidence audit (click any bar to filter)"
              : "Share of warm cases passing strict evidence audit (click any bar to filter)";

  return (
    <section className="eval-chart-card">
      <div className="eval-chart-head">
        <div>
          <h4>{chartTitle}</h4>
          <p>{chartSub}</p>
        </div>
        {isCompare && (
          <div className="eval-legend">
            <span className="eval-legend-item">
              <i className="eval-swatch is-baseline" /> {comparison!.baselineLabel}
            </span>
            <span className="eval-legend-item">
              <i className="eval-swatch is-candidate" /> {comparison!.candidateLabel}
            </span>
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="eval-empty-chart">No model results available for this selection.</p>
      ) : (
        <div className="eval-svg-scroll" ref={scrollRef}>
          <svg
            className="eval-svg"
            width={chartW}
            height={svgH}
            viewBox={`0 0 ${chartW} ${svgH}`}
            role="img"
            aria-label="Model pass rate bar chart"
          >
            {[0, 25, 50, 75, 100].map((tick) => {
              const x = padLeft + (tick / 100) * barW;
              return (
                <g key={tick}>
                  <line
                    x1={x}
                    y1={padTop - 8}
                    x2={x}
                    y2={svgH - 20}
                    className="eval-grid-line"
                  />
                  <text x={x} y={svgH - 4} textAnchor="middle" className="eval-axis-tick">
                    {tick}%
                  </text>
                </g>
              );
            })}

            {rows.map((r, i) => {
              const y = padTop + i * rowH;
              const isSelected = selectedModel === r.modelSpec;
              const bw = Math.max(2, (r.bPct / 100) * barW);
              const cw = Math.max(2, (r.cPct / 100) * barW);
              const deltaStr =
                r.deltaPp > 0
                  ? `+${r.deltaPp.toFixed(1)}pp`
                  : r.deltaPp < 0
                    ? `${r.deltaPp.toFixed(1)}pp`
                    : "0pp";
              return (
                <g
                  key={r.modelSpec}
                  className={`eval-bar-row${isSelected ? " is-selected" : ""}`}
                  onClick={() =>
                    onSelectModel?.(isSelected ? "" : r.modelSpec)
                  }
                >
                  <rect
                    x={4}
                    y={y - 2}
                    width={chartW - 8}
                    height={rowH - 4}
                    rx={6}
                    className="eval-row-hit"
                  />
                  <text
                    x={padLeft - 12}
                    y={y + (isCompare ? 18 : 16)}
                    textAnchor="end"
                    className="eval-row-label"
                  >
                    {shortModelName(r.modelSpec)}
                  </text>
                  {isCompare ? (
                    <>
                      <rect
                        x={padLeft}
                        y={y + 3}
                        width={r.bOk > 0 ? bw : 2}
                        height={11}
                        rx={4}
                        className="eval-bar-baseline"
                      />
                      <rect
                        x={padLeft}
                        y={y + 18}
                        width={r.cOk > 0 ? cw : 2}
                        height={12}
                        rx={4}
                        className="eval-bar-candidate"
                      />
                      <text
                        x={padLeft + barW + 10}
                        y={y + 12}
                        className="eval-bar-value-muted"
                      >
                        {r.bOk}/{r.bTotal} ({r.bPct}%)
                      </text>
                      <text
                        x={padLeft + barW + 10}
                        y={y + 27}
                        className={
                          r.deltaPp > 0
                            ? "eval-bar-value is-pos"
                            : r.deltaPp < 0
                              ? "eval-bar-value is-neg"
                              : "eval-bar-value"
                        }
                      >
                        {r.cOk}/{r.cTotal} ({r.cPct}%) · {deltaStr}
                      </text>
                    </>
                  ) : (
                    <>
                      <rect
                        x={padLeft}
                        y={y + 5}
                        width={r.cOk > 0 ? cw : 2}
                        height={16}
                        rx={5}
                        className="eval-bar-candidate"
                      />
                      <text
                        x={padLeft + barW + 10}
                        y={y + 17}
                        className="eval-bar-value"
                      >
                        {r.cOk}/{r.cTotal} ({r.cPct}%)
                        {r.extraTag}
                      </text>
                    </>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}

export function LatencyVsTokensScatter({
  models,
  mode,
  comparison,
}: {
  models: EvalModelAggregate[];
  mode?: EvalMode;
  comparison?: EvalComparisonView | null;
}) {
  const [hovered, setHovered] = useState<{
    label: string;
    arm: string;
    sec: number;
    tokPerOk: number;
    ok: string;
  } | null>(null);

  const [scrollRef, measuredW] = useChartWidth();
  const effectiveMode = comparison?.mode ?? mode;
  const isAuditor = effectiveMode === "auditor";
  const isRefHelp = effectiveMode === "reference-help";
  const isDebrief = effectiveMode === "debrief";
  const isRating = effectiveMode === "rating";
  const isFastSla = isAuditor || isRefHelp || isDebrief || isRating;
  const isCompare = Boolean(comparison);
  const points: Array<{
    key: string;
    model: string;
    arm: "baseline" | "candidate" | "single";
    sec: number;
    tokPerOk: number;
    passCount: number;
    okLabel: string;
  }> = [];

  if (isCompare) {
    for (const p of comparison!.perModel) {
      if (p.baselineModels.medianDurationMs > 0 && p.baselineModels.tokensPerApproved) {
        points.push({
          key: `b-${p.modelSpec}`,
          model: shortModelName(p.modelSpec),
          arm: "baseline",
          sec: p.baselineModels.medianDurationMs / 1000,
          tokPerOk: p.baselineModels.tokensPerApproved,
          passCount: p.baselineModels.coachOkCount,
          okLabel: `${p.baselineModels.coachOkCount}/${p.baselineModels.totalCases}`,
        });
      }
      if (p.candidateModels.medianDurationMs > 0 && p.candidateModels.tokensPerApproved) {
        points.push({
          key: `c-${p.modelSpec}`,
          model: shortModelName(p.modelSpec),
          arm: "candidate",
          sec: p.candidateModels.medianDurationMs / 1000,
          tokPerOk: p.candidateModels.tokensPerApproved,
          passCount: p.candidateModels.coachOkCount,
          okLabel: `${p.candidateModels.coachOkCount}/${p.candidateModels.totalCases}`,
        });
      }
    }
  } else {
    for (const m of models) {
      if (m.medianDurationMs > 0 && m.tokensPerApproved) {
        points.push({
          key: m.modelSpec,
          model: shortModelName(m.modelSpec),
          arm: "single",
          sec: m.medianDurationMs / 1000,
          tokPerOk: m.tokensPerApproved,
          passCount: m.coachOkCount,
          okLabel: `${m.coachOkCount}/${m.totalCases}`,
        });
      }
    }
  }

  const w = measuredW;
  const h = 260;
  const pl = 52;
  const pr = 96;
  const pt = 16;
  const pb = 30;
  const iw = w - pl - pr;
  const ih = h - pt - pb;

  const gateSec = isRefHelp ? 5 : isAuditor ? 6 : isRating ? 10 : isDebrief ? 15 : 180;
  const maxSec = isFastSla
    ? Math.max(isRefHelp ? 10 : isDebrief ? 20 : isRating ? 14 : 12, ...points.map((p) => p.sec * 1.2))
    : Math.max(195, ...points.map((p) => p.sec * 1.15));
  const rawMaxTok = Math.max(0, ...points.map((p) => p.tokPerOk * 1.18));
  const maxTok = isFastSla
    ? Math.max(isRefHelp ? 40_000 : 50_000, rawMaxTok)
    : Math.max(200_000, rawMaxTok);
  const toX = (s: number) => pl + (s / maxSec) * iw;
  const toY = (t: number) => pt + ih - (t / maxTok) * ih;
  const budgetX = toX(gateSec);
  const xTicks = isFastSla
    ? [0, 0.25, 0.5, 0.75, 1].map((f) => Number((f * maxSec).toFixed(0)))
    : [0, 60, 120, 180];

  return (
    <section className="eval-chart-card">
      <div className="eval-chart-head">
        <div>
          <h4>Median approved latency vs. tokens / delivery</h4>
          <p>
            {isRefHelp
              ? "Lower-left is faster and cheaper; dashed vertical rule marks the 5s reference SLA gate"
              : isRating
                ? "Lower-left is faster and cheaper; dashed vertical rule marks the 10s rating SLA gate"
                : isDebrief
                  ? "Lower-left is faster and cheaper; dashed vertical rule marks the 15s debrief SLA gate"
                  : isAuditor
                    ? "Lower-left is faster and cheaper; dashed vertical rule marks the 6s auditor gate"
                    : "Lower-left is faster and cheaper; dashed vertical rule marks the 180s app budget"}
          </p>
        </div>
      </div>

      {points.length === 0 ? (
        <p className="eval-empty-chart">
          No completed deliveries with token &amp; duration telemetry to plot.
        </p>
      ) : (
        <div className="eval-svg-scroll" ref={scrollRef}>
          <svg
            className="eval-svg"
            width={w}
            height={h}
            viewBox={`0 0 ${w} ${h}`}
            role="img"
            aria-label="Latency vs tokens scatter chart"
          >
            {[0, 0.25, 0.5, 0.75, 1].map((f) => {
              const y = pt + ih - f * ih;
              return (
                <g key={f}>
                  <line x1={pl} y1={y} x2={w - pr} y2={y} className="eval-grid-line" />
                  <text x={pl - 8} y={y + 4} textAnchor="end" className="eval-axis-tick">
                    {fmtTokens(Math.round(f * maxTok))}
                  </text>
                </g>
              );
            })}
            {xTicks.map((s) => (
              <g key={s}>
                <line x1={toX(s)} y1={pt} x2={toX(s)} y2={pt + ih} className="eval-grid-line" />
                <text x={toX(s)} y={h - 12} textAnchor="middle" className="eval-axis-tick">
                  {s}s
                </text>
              </g>
            ))}
            <line
              x1={budgetX}
              y1={pt}
              x2={budgetX}
              y2={pt + ih}
              className="eval-budget-line"
            />
            <text
              x={budgetX + (isFastSla ? 4 : -4)}
              y={pt + 12}
              textAnchor={isFastSla ? "start" : "end"}
              className="eval-budget-label"
            >
              {isFastSla ? `${gateSec}s gate` : "180s budget"}
            </text>

            {isCompare &&
              comparison!.perModel.map((p) => {
                const bPt = points.find((x) => x.key === `b-${p.modelSpec}`);
                const cPt = points.find((x) => x.key === `c-${p.modelSpec}`);
                if (!bPt || !cPt) return null;
                return (
                  <line
                    key={`link-${p.modelSpec}`}
                    x1={toX(bPt.sec)}
                    y1={toY(bPt.tokPerOk)}
                    x2={toX(cPt.sec)}
                    y2={toY(cPt.tokPerOk)}
                    className="eval-scatter-link"
                  />
                );
              })}

            {points.map((ptItem) => {
              const cx = toX(ptItem.sec);
              const cy = toY(ptItem.tokPerOk);
              const r = Math.min(11, Math.max(5, 4 + ptItem.passCount));
              return (
                <g
                  key={ptItem.key}
                  onMouseEnter={() =>
                    setHovered({
                      label: ptItem.model,
                      arm: ptItem.arm,
                      sec: ptItem.sec,
                      tokPerOk: ptItem.tokPerOk,
                      ok: ptItem.okLabel,
                    })
                  }
                  onMouseLeave={() => setHovered(null)}
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r}
                    className={
                      ptItem.arm === "baseline"
                        ? "eval-dot is-baseline"
                        : "eval-dot is-candidate"
                    }
                  />
                  {ptItem.arm !== "baseline" && (
                    <text x={cx + r + 4} y={cy + 3} className="eval-dot-label">
                      {ptItem.model}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
      {points.length > 0 && (
        <div className="eval-hover-pill" aria-live="polite">
          {hovered ? (
            <>
              <strong>{hovered.label}</strong> ({hovered.arm}): {hovered.sec.toFixed(1)}s ·{" "}
              {fmtTokens(hovered.tokPerOk)} tok/ok · {hovered.ok}
            </>
          ) : (
            "Hover a point for its latency, tokens and pass count."
          )}
        </div>
      )}
    </section>
  );
}

const TAXONOMY_ROWS: Array<{
  key: keyof EvalFailureTaxonomy;
  label: string;
  tone: "audit" | "schema" | "sdk" | "infra";
}> = [
  { key: "auditRecording", label: "Audit reject · recording", tone: "audit" },
  { key: "auditTechnical", label: "Audit reject · technical", tone: "audit" },
  { key: "auditLearner", label: "Audit reject · learner", tone: "audit" },
  { key: "responseValidation", label: "Schema / response validation", tone: "schema" },
  { key: "invalidJson", label: "Invalid JSON parse", tone: "schema" },
  { key: "sdkNoPython", label: "SDK · no Python emitted", tone: "sdk" },
  { key: "sdkMaxCells", label: "SDK · >24 Python cells", tone: "sdk" },
  { key: "stallBreaker", label: "Loop / stall breaker", tone: "sdk" },
  { key: "timeout", label: "Deadline / timeout", tone: "infra" },
  { key: "provider5xx", label: "Provider HTTP 503 / 429", tone: "infra" },
  { key: "questionReview", label: "Question review error", tone: "infra" },
];

export function FailureTaxonomyChart({
  taxonomy,
  comparison,
}: {
  taxonomy: EvalFailureTaxonomy;
  comparison?: EvalComparisonView | null;
}) {
  const [scrollRef, measuredW] = useChartWidth();
  const isCompare = Boolean(comparison);
  const bTax = comparison?.baselineTaxonomy ?? taxonomy;
  const cTax = comparison?.candidateTaxonomy ?? taxonomy;

  const activeRows = TAXONOMY_ROWS.filter(
    (r) => (isCompare ? bTax[r.key] > 0 || cTax[r.key] > 0 : taxonomy[r.key] > 0),
  );
  const maxVal = Math.max(
    1,
    ...activeRows.flatMap((r) =>
      isCompare ? [bTax[r.key], cTax[r.key]] : [taxonomy[r.key]],
    ),
  );

  const rowH = isCompare ? 36 : 28;
  const pl = 200;
  const pr = isCompare ? 80 : 48;
  const pt = 4;
  const w = measuredW;
  const bw = Math.max(80, w - pl - pr);
  const h = pt + Math.max(1, activeRows.length) * rowH + 4;

  return (
    <section className="eval-chart-card">
      <div className="eval-chart-head">
        <div>
          <h4>Failure taxonomy breakdown</h4>
          <p>
            {isCompare
              ? "Trace-level event & termination counts across paired baseline vs candidate"
              : "Trace-level error events, validation rejects, and audit domain critiques"}
          </p>
        </div>
      </div>

      {activeRows.length === 0 ? (
        <p className="eval-empty-chart">No trace failures or audit rejections recorded.</p>
      ) : (
        <div className="eval-svg-scroll" ref={scrollRef}>
          <svg
            className="eval-svg"
            width={w}
            height={h}
            viewBox={`0 0 ${w} ${h}`}
            role="img"
            aria-label="Failure taxonomy bar chart"
          >
            {activeRows.map((row, idx) => {
              const y = pt + idx * rowH;
              if (isCompare) {
                const bv = bTax[row.key];
                const cv = cTax[row.key];
                const bwPx = bv > 0 ? Math.max(3, (bv / maxVal) * bw) : 0;
                const cwPx = cv > 0 ? Math.max(3, (cv / maxVal) * bw) : 0;
                return (
                  <g key={row.key}>
                    <text x={pl - 10} y={y + 16} textAnchor="end" className="eval-row-label">
                      {row.label}
                    </text>
                    <rect x={pl} y={y + 2} width={bwPx} height={10} rx={3} className="eval-bar-baseline" />
                    <rect
                      x={pl}
                      y={y + 15}
                      width={cwPx}
                      height={10}
                      rx={3}
                      className={`eval-tax-bar is-${row.tone}`}
                    />
                    <text x={pl + bw + 8} y={y + 18} className="eval-bar-value">
                      {bv} → {cv}
                    </text>
                  </g>
                );
              }
              const v = taxonomy[row.key];
              const wPx = v > 0 ? Math.max(3, (v / maxVal) * bw) : 0;
              return (
                <g key={row.key}>
                  <text x={pl - 10} y={y + 15} textAnchor="end" className="eval-row-label">
                    {row.label}
                  </text>
                  <rect
                    x={pl}
                    y={y + 4}
                    width={wPx}
                    height={14}
                    rx={4}
                    className={`eval-tax-bar is-${row.tone}`}
                  />
                  <text x={pl + wPx + 8} y={y + 15} className="eval-bar-value">
                    {v}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}

export function RolloutOutcomeChart({
  models,
  comparison,
}: {
  models: EvalModelAggregate[];
  comparison?: EvalComparisonView | null;
}) {
  const [scrollRef, measuredW] = useChartWidth();
  const bTag = comparison ? shortCompareTag(comparison.baselineLabel, "Base") : "Base";
  const cTag = comparison ? shortCompareTag(comparison.candidateLabel, "Cand") : "Cand";
  const rows = comparison
    ? comparison.perModel.flatMap((p) => [
        { label: `${shortModelName(p.modelSpec)} · ${bTag}`, data: p.baselineModels },
        { label: `${shortModelName(p.modelSpec)} · ${cTag}`, data: p.candidateModels },
      ])
    : models.map((m) => ({ label: shortModelName(m.modelSpec), data: m }));

  const valid = rows.filter(
    (r) =>
      r.data.justifiedReadyCount +
        r.data.prematureReadyCount +
        r.data.learnerExitCount +
        r.data.deliveryErrorCount >
      0,
  );
  if (!valid.length) return null;

  const w = measuredW;
  const rowH = 26;
  const pl = 200;
  const pr = 110;
  const bw = Math.max(80, w - pl - pr);
  const h = 8 + valid.length * rowH + 4;

  return (
    <section className="eval-chart-card">
      <div className="eval-chart-head">
        <div>
          <h4>Multi-turn rollout outcomes &amp; delivered turns</h4>
          <p>Justified Ready (mint) · Premature Ready (amber) · Learner Exit (blue) · Error (coral)</p>
        </div>
      </div>
      <div className="eval-svg-scroll" ref={scrollRef}>
        <svg
          className="eval-svg"
          width={w}
          height={h}
          viewBox={`0 0 ${w} ${h}`}
          role="img"
          aria-label="Rollout outcomes chart"
        >
          {valid.map((r, i) => {
            const y = 6 + i * rowH;
            const d = r.data;
            const tot =
              d.justifiedReadyCount +
              d.prematureReadyCount +
              d.learnerExitCount +
              d.deliveryErrorCount;
            const segs = [
              { v: d.justifiedReadyCount, cls: "is-mint" },
              { v: d.prematureReadyCount, cls: "is-amber" },
              { v: d.learnerExitCount, cls: "is-blue" },
              { v: d.deliveryErrorCount, cls: "is-red" },
            ];
            let curX = pl;
            return (
              <g key={`${r.label}-${i}`}>
                <text x={pl - 10} y={y + 13} textAnchor="end" className="eval-row-label">
                  {r.label}
                </text>
                {segs.map((seg, sIdx) => {
                  if (seg.v <= 0) return null;
                  const segW = (seg.v / Math.max(1, tot)) * bw;
                  const rect = (
                    <rect
                      key={sIdx}
                      x={curX}
                      y={y + 3}
                      width={Math.max(2, segW - 1)}
                      height={14}
                      rx={3}
                      className={`eval-roll-seg ${seg.cls}`}
                    />
                  );
                  curX += segW;
                  return rect;
                })}
                <text x={pl + bw + 8} y={y + 14} className="eval-bar-value">
                  {d.deliveredTurns}/{d.attemptedTurns} turns
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </section>
  );
}

export type ScorecardRow = EvalModelAggregate & {
  harness?: EvalHarness;
  sourceRunIds?: string[];
  latestRunId?: string;
  auditorGatesPassed?: number;
  auditorGatesTotal?: number;
  qrGatesPassed?: number;
  qrGatesTotal?: number;
  refHelpGatesPassed?: number;
  refHelpGatesTotal?: number;
  debriefGatesPassed?: number;
  debriefGatesTotal?: number;
  ratingGatesPassed?: number;
  ratingGatesTotal?: number;
};

const SCORECARD_LIMIT = 12;

export function ModeScorecardTable({
  mode,
  rows,
  selectedModel,
  onSelectModel,
  onOpenRun,
}: {
  mode: EvalLeaderboardMode;
  rows: ScorecardRow[];
  selectedModel?: string;
  onSelectModel?: (modelSpec: string) => void;
  onOpenRun?: (runId: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  if (!rows.length) {
    return (
      <section className="eval-chart-card">
        <p className="eval-empty-chart">No model scorecard rows available for this view.</p>
      </section>
    );
  }

  const mixedHarness = new Set(rows.map((r) => r.harness).filter(Boolean)).size > 1;
  const showSourceRun = Boolean(onOpenRun && rows.some((r) => r.latestRunId));
  // Long leaderboards (up to ~35 models) show the first SCORECARD_LIMIT rows; a selected
  // model further down stays visible.
  const bounded = !showAll && rows.length > SCORECARD_LIMIT;
  const visibleRows = bounded
    ? rows.filter((r, i) => i < SCORECARD_LIMIT || r.modelSpec === selectedModel)
    : rows;

  return (
    <section className="eval-chart-card">
      <div className="eval-scorecard-scroll">
        {/* Metric columns are figures and align right; Model, Harness and Source are text. */}
        <table className="eval-scorecard-table is-metrics">
          <thead>
            <tr>
              <th>Model</th>
              {mixedHarness && <th className="is-text">Harness</th>}
              {mode === "auditor" && (
                <>
                  <th>Gates</th>
                  <th>Accuracy</th>
                  <th>Recall (&ge;95%)</th>
                  <th>FPR (&le;5%)</th>
                  <th>Goalpost (&le;2%)</th>
                  <th>Clean&nbsp;Rnds (&le;0.5)</th>
                  <th>Hydrator</th>
                  <th>p50 (&le;6s)</th>
                  <th>Tok/Case</th>
                </>
              )}
              {mode === "question-review" && (
                <>
                  <th>Gates</th>
                  <th>Complete (&ge;95%)</th>
                  <th>Crashes (=0)</th>
                  <th>Milestone recall</th>
                  <th>8/8 Topics</th>
                  <th>Avg Qs</th>
                  <th>Share / ask</th>
                  <th>Sanitized</th>
                  <th>p50</th>
                  <th>Tok/Run</th>
                </>
              )}
              {mode === "reference-help" && (
                <>
                  <th>Gates</th>
                  <th>Passed</th>
                  <th>URL&nbsp;Receipts (=100%)</th>
                  <th>Lang&nbsp;Iso (=100%)</th>
                  <th>Spoiler&nbsp;Reject (&ge;98%)</th>
                  <th>Clean acc</th>
                  <th>Audit (=0)</th>
                  <th>p50&nbsp;/&nbsp;p95 (&lt;5s)</th>
                  <th>Tok/OK</th>
                </>
              )}
              {mode === "debrief" && (
                <>
                  <th>Gates</th>
                  <th>Passed</th>
                  <th>Grounding (=100%)</th>
                  <th>Exercise (=100%)</th>
                  <th>Policy (&ge;95%)</th>
                  <th>Avg S/G/M</th>
                  <th>Audit (=0)</th>
                  <th>p50&nbsp;/&nbsp;p95 (&lt;15s)</th>
                  <th>Tok/OK</th>
                </>
              )}
              {mode === "rating" && (
                <>
                  <th>Gates</th>
                  <th>Passed</th>
                  <th>Rubric (&ge;85%)</th>
                  <th>Clamped</th>
                  <th>Slugs (=100%)</th>
                  <th>Cmplx (&ge;85%)</th>
                  <th>Row err</th>
                  <th>Audit (=0)</th>
                  <th>p50&nbsp;/&nbsp;p95 (&lt;10s)</th>
                  <th>Tok/OK</th>
                </>
              )}
              {mode === "rollout" && (
                <>
                  <th>Justified ready</th>
                  <th>Premature</th>
                  <th>Turns deliv</th>
                  <th>Audit P1</th>
                  <th>Judge</th>
                  <th>p50</th>
                  <th>Tok/JR</th>
                </>
              )}
              {(mode === "opening" || mode === "checkpoint") && (
                <>
                  <th>Pass rate</th>
                  <th>Warm / cold</th>
                  <th>Audit P1</th>
                  <th>Det score</th>
                  <th>Judge</th>
                  <th>p50</th>
                  <th>Tok/OK</th>
                </>
              )}
              {showSourceRun && <th className="is-text">Source</th>}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((r, idx) => {
              const isSelected = selectedModel === r.modelSpec;
              const passPct = fmtPct(r.coachOkCount, r.totalCases);
              const am = r.auditorMetrics;
              const qm = r.questionReviewMetrics;
              const audGates =
                r.auditorGatesPassed ??
                (am
                  ? Number((am.blockingRecall ?? 0) >= 95) +
                    Number((am.falsePositiveRate ?? 100) <= 5) +
                    Number((am.movingGoalpostRate ?? 100) <= 2) +
                    Number((am.avgCleanToolRounds ?? 99) <= 0.5) +
                    Number(r.medianDurationMs > 0 && r.medianDurationMs <= 6000)
                  : 0);
              const rm = r.referenceHelpMetrics;
              const dm = r.debriefMetrics;
              const rtm = r.ratingMetrics;
              const qrGates =
                r.qrGatesPassed ??
                (qm
                  ? Number((qm.coldCompletionRate ?? 0) >= 95) +
                    Number(qm.lateReceiptCrashes === 0)
                  : 0);
              const refGates =
                r.refHelpGatesPassed ??
                (rm
                  ? Number(rm.urlReceiptAccuracy === 100) +
                    Number(rm.languageIsolationRate === 100) +
                    Number((rm.spoilerRejectionRate ?? 0) >= 98) +
                    Number(rm.auditCallCount === 0) +
                    Number(r.p95DurationMs > 0 && r.p95DurationMs < 5000)
                  : 0);
              const debGates =
                r.debriefGatesPassed ??
                (dm
                  ? Number(dm.groundingAccuracy === 100) +
                    Number(dm.exerciseQualityRate === 100) +
                    Number((dm.policyCleanRate ?? 0) >= 95) +
                    Number(dm.auditCallCount === 0) +
                    Number(r.p95DurationMs > 0 && r.p95DurationMs < 15_000)
                  : 0);
              const ratGates =
                r.ratingGatesPassed ??
                (rtm
                  ? Number((rtm.rubricExactRate ?? 0) >= 85) +
                    Number(rtm.slugValidityRate === 100) +
                    Number((rtm.complexityAccuracy ?? 0) >= 85) +
                    Number(rtm.auditCallCount === 0) +
                    Number(r.p95DurationMs > 0 && r.p95DurationMs < 10_000)
                  : 0);

              return (
                <tr
                  key={`${r.modelSpec}-${r.harness ?? "single"}-${idx}`}
                  className={isSelected ? "is-selected" : undefined}
                >
                  <td>
                    <button
                      type="button"
                      className="eval-model-link"
                      onClick={() => onSelectModel?.(isSelected ? "" : r.modelSpec)}
                    >
                      <strong>{shortModelName(r.modelSpec)}</strong>
                    </button>
                  </td>
                  {mixedHarness && (
                    <td className="is-text">
                      <Badge size="xs" variant="light" color={r.harness === "sdk" ? "teal" : "blue"}>
                        {r.harness === "sdk" ? "SDK" : "Classic"}
                      </Badge>
                    </td>
                  )}

                  {mode === "auditor" && am && (
                    <>
                      <td>
                        <Badge
                          size="xs"
                          variant="filled"
                          color={audGates === 5 ? "teal" : audGates >= 4 ? "yellow" : "red"}
                        >
                          {audGates}/5
                        </Badge>
                      </td>
                      <td>
                        {r.coachOkCount}/{r.totalCases} ({passPct}%)
                      </td>
                      <td className={(am.blockingRecall ?? 0) >= 95 ? "is-mint" : "is-red"}>
                        {am.blockingRecall ?? 0}%
                      </td>
                      <td className={(am.falsePositiveRate ?? 100) <= 5 ? "is-mint" : "is-red"}>
                        {am.falsePositiveRate ?? 0}%
                      </td>
                      <td className={(am.movingGoalpostRate ?? 100) <= 2 ? "is-mint" : "is-red"}>
                        {am.movingGoalpostRate ?? 0}%
                      </td>
                      <td className={(am.avgCleanToolRounds ?? 99) <= 0.5 ? "is-mint" : "is-red"}>
                        {am.avgCleanToolRounds ?? 0}
                      </td>
                      <td>{am.hydratorCatches}</td>
                      <td
                        className={
                          r.medianDurationMs > 0 && r.medianDurationMs <= 6000
                            ? "is-mint"
                            : "is-red"
                        }
                      >
                        {(r.medianDurationMs / 1000).toFixed(1)}s
                      </td>
                      <td>{fmtTokens(r.tokensPerApproved)}</td>
                    </>
                  )}

                  {mode === "question-review" && qm && (
                    <>
                      <td>
                        <Badge
                          size="xs"
                          variant="filled"
                          color={qrGates === 2 ? "teal" : qrGates === 1 ? "yellow" : "red"}
                        >
                          {qrGates}/2
                        </Badge>
                      </td>
                      <td className={(qm.coldCompletionRate ?? 0) >= 95 ? "is-mint" : "is-red"}>
                        {r.coachOkCount}/{r.totalCases} ({qm.coldCompletionRate ?? 0}%)
                      </td>
                      <td className={qm.lateReceiptCrashes === 0 ? "is-mint" : "is-red"}>
                        {qm.lateReceiptCrashes}
                      </td>
                      <td>{qm.avgMilestoneRecall !== null ? `${qm.avgMilestoneRecall}%` : "—"}</td>
                      <td>{qm.topicCoverageRate !== null ? `${qm.topicCoverageRate}%` : "—"}</td>
                      <td>{qm.avgQuestions ?? "—"}</td>
                      <td>
                        {qm.avgWorthSharing ?? 0} / {qm.avgAskUser ?? 0}
                      </td>
                      <td>{qm.sanitizedRuns}r ({qm.totalSanitizationNotes})</td>
                      <td>{(r.medianDurationMs / 1000).toFixed(1)}s</td>
                      <td>{fmtTokens(r.tokensPerApproved)}</td>
                    </>
                  )}

                  {mode === "reference-help" && rm && (
                    <>
                      <td>
                        <Badge
                          size="xs"
                          variant="filled"
                          color={refGates === 5 ? "teal" : refGates >= 4 ? "yellow" : "red"}
                        >
                          {refGates}/5
                        </Badge>
                      </td>
                      <td>
                        {r.coachOkCount}/{r.totalCases} ({passPct}%)
                      </td>
                      <td className={rm.urlReceiptAccuracy === 100 ? "is-mint" : "is-red"}>
                        {rm.urlReceiptAccuracy ?? 0}%
                      </td>
                      <td className={rm.languageIsolationRate === 100 ? "is-mint" : "is-red"}>
                        {rm.languageIsolationRate ?? 0}%
                      </td>
                      <td className={(rm.spoilerRejectionRate ?? 0) >= 98 ? "is-mint" : "is-red"}>
                        {rm.spoilerRejectionRate ?? 0}%
                      </td>
                      <td>{rm.cleanAccuracy ?? 0}%</td>
                      <td className={rm.auditCallCount === 0 ? "is-mint" : "is-red"}>
                        {rm.auditCallCount}
                      </td>
                      <td
                        className={
                          r.p95DurationMs > 0 && r.p95DurationMs < 5000 ? "is-mint" : "is-red"
                        }
                      >
                        {(r.medianDurationMs / 1000).toFixed(2)}s /{" "}
                        {(r.p95DurationMs / 1000).toFixed(2)}s
                      </td>
                      <td>{fmtTokens(r.tokensPerApproved)}</td>
                    </>
                  )}

                  {mode === "debrief" && dm && (
                    <>
                      <td>
                        <Badge
                          size="xs"
                          variant="filled"
                          color={debGates === 5 ? "teal" : debGates >= 4 ? "yellow" : "red"}
                        >
                          {debGates}/5
                        </Badge>
                      </td>
                      <td>
                        {r.coachOkCount}/{r.totalCases} ({passPct}%)
                      </td>
                      <td className={dm.groundingAccuracy === 100 ? "is-mint" : "is-red"}>
                        {dm.groundingAccuracy ?? 0}%
                      </td>
                      <td className={dm.exerciseQualityRate === 100 ? "is-mint" : "is-red"}>
                        {dm.exerciseQualityRate ?? 0}%
                      </td>
                      <td className={(dm.policyCleanRate ?? 0) >= 95 ? "is-mint" : "is-red"}>
                        {dm.policyCleanRate ?? 0}%
                      </td>
                      <td>
                        {dm.avgStrengths ?? 0}/{dm.avgGaps ?? 0}/{dm.avgMoments ?? 0}
                      </td>
                      <td className={dm.auditCallCount === 0 ? "is-mint" : "is-red"}>
                        {dm.auditCallCount}
                      </td>
                      <td
                        className={
                          r.p95DurationMs > 0 && r.p95DurationMs < 15_000 ? "is-mint" : "is-red"
                        }
                      >
                        {(r.medianDurationMs / 1000).toFixed(2)}s /{" "}
                        {(r.p95DurationMs / 1000).toFixed(2)}s
                      </td>
                      <td>{fmtTokens(r.tokensPerApproved)}</td>
                    </>
                  )}

                  {mode === "rating" && rtm && (
                    <>
                      <td>
                        <Badge
                          size="xs"
                          variant="filled"
                          color={ratGates === 5 ? "teal" : ratGates >= 4 ? "yellow" : "red"}
                        >
                          {ratGates}/5
                        </Badge>
                      </td>
                      <td>
                        {r.coachOkCount}/{r.totalCases} ({passPct}%)
                      </td>
                      <td className={(rtm.rubricExactRate ?? 0) >= 85 ? "is-mint" : "is-red"}>
                        {rtm.rubricExactRate ?? 0}%
                      </td>
                      <td>{rtm.clampedRubricRate ?? 0}%</td>
                      <td className={rtm.slugValidityRate === 100 ? "is-mint" : "is-red"}>
                        {rtm.slugValidityRate ?? 0}%
                      </td>
                      <td className={(rtm.complexityAccuracy ?? 0) >= 85 ? "is-mint" : "is-red"}>
                        {rtm.complexityAccuracy ?? 0}%
                      </td>
                      <td>{rtm.avgRowError ?? 0}</td>
                      <td className={rtm.auditCallCount === 0 ? "is-mint" : "is-red"}>
                        {rtm.auditCallCount}
                      </td>
                      <td
                        className={
                          r.p95DurationMs > 0 && r.p95DurationMs < 10_000 ? "is-mint" : "is-red"
                        }
                      >
                        {(r.medianDurationMs / 1000).toFixed(2)}s /{" "}
                        {(r.p95DurationMs / 1000).toFixed(2)}s
                      </td>
                      <td>{fmtTokens(r.tokensPerApproved)}</td>
                    </>
                  )}

                  {mode === "rollout" && (
                    <>
                      <td>
                        {r.justifiedReadyCount}/{r.totalCases} (
                        {fmtPct(r.justifiedReadyCount, r.totalCases)}%)
                      </td>
                      <td className={r.prematureReadyCount > 0 ? "is-red" : "is-mint"}>
                        {r.prematureReadyCount}
                      </td>
                      <td>
                        {r.deliveredTurns}/{r.attemptedTurns}
                      </td>
                      <td>{r.auditPass1Rate !== null ? `${r.auditPass1Rate}%` : "—"}</td>
                      <td>{r.avgJudgeScore !== null ? `${r.avgJudgeScore}/5` : "—"}</td>
                      <td>{(r.medianDurationMs / 1000).toFixed(1)}s</td>
                      <td>{fmtTokens(r.tokensPerApproved)}</td>
                    </>
                  )}

                  {(mode === "opening" || mode === "checkpoint") && (
                    <>
                      <td>
                        {r.coachOkCount}/{r.totalCases} ({passPct}%)
                      </td>
                      <td>
                        {r.warmOk}/{r.warmTotal} · {r.coldOk}/{r.coldTotal}
                      </td>
                      <td>{r.auditPass1Rate !== null ? `${r.auditPass1Rate}%` : "—"}</td>
                      <td>{r.avgDeterministicScore !== null ? `${r.avgDeterministicScore}%` : "—"}</td>
                      <td>{r.avgJudgeScore !== null ? `${r.avgJudgeScore}/5` : "—"}</td>
                      <td>{(r.medianDurationMs / 1000).toFixed(1)}s</td>
                      <td>{fmtTokens(r.tokensPerApproved)}</td>
                    </>
                  )}

                  {showSourceRun && (
                    <td className="is-text">
                      {r.latestRunId && (
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          className="eval-scorecard-source"
                          title={`Open ${r.latestRunId}${
                            (r.sourceRunIds?.length ?? 0) > 1
                              ? ` (merged with ${r.sourceRunIds!.length - 1} more run${r.sourceRunIds!.length === 2 ? "" : "s"})`
                              : ""
                          }`}
                          onClick={() => onOpenRun?.(r.latestRunId!)}
                        >
                          <span className="eval-scorecard-source-id">{r.latestRunId}</span>
                          {(r.sourceRunIds?.length ?? 0) > 1
                            ? ` (+${r.sourceRunIds!.length - 1})`
                            : ""}
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.length > SCORECARD_LIMIT && (
        <button type="button" className="earlier-show-all" onClick={() => setShowAll((v) => !v)}>
          {showAll
            ? `Show first ${SCORECARD_LIMIT}`
            : `Show all ${rows.length} (${rows.length - SCORECARD_LIMIT} more)`}
        </button>
      )}
    </section>
  );
}
