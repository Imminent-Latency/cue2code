"use client";
import { useState } from "react";
import type {
  EvalComparisonView,
  EvalFailureTaxonomy,
  EvalModelAggregate,
} from "@/lib/eval-suite-types";

function shortModelName(modelSpec: string): string {
  return modelSpec
    .replace(/^ollama\//, "")
    .replace(/^claude-acp\//, "")
    .replace(/^openai-compat\/ollama-cloud\//, "")
    .replace(":1017", "");
}

function fmtPct(num: number, den: number): number {
  if (den <= 0) return 0;
  return Math.round((1000 * num) / den) / 10;
}

function fmtTokens(tok: number | null): string {
  if (tok === null || tok === undefined) return "—";
  if (tok >= 1_000_000) return `${(tok / 1_000_000).toFixed(2)}M`;
  if (tok >= 1_000) return `${Math.round(tok / 1_000)}k`;
  return String(tok);
}

export function ModelPassRateChart({
  models,
  comparison,
  selectedModel,
  onSelectModel,
}: {
  models: EvalModelAggregate[];
  comparison?: EvalComparisonView | null;
  selectedModel?: string;
  onSelectModel?: (modelSpec: string) => void;
}) {
  const isCompare = Boolean(comparison);
  const rows = isCompare
    ? [...comparison!.perModel]
        .map((p) => {
          const bTotal = p.baselineModels.warmTotal || p.baselineModels.totalCases;
          const bOk = p.baselineModels.warmTotal
            ? p.baselineModels.warmOk
            : p.baselineModels.coachOkCount;
          const cTotal = p.candidateModels.warmTotal || p.candidateModels.totalCases;
          const cOk = p.candidateModels.warmTotal
            ? p.candidateModels.warmOk
            : p.candidateModels.coachOkCount;
          return {
            modelSpec: p.modelSpec,
            bOk,
            bTotal,
            bPct: fmtPct(bOk, bTotal),
            cOk,
            cTotal,
            cPct: fmtPct(cOk, cTotal),
            deltaPp: fmtPct(cOk, cTotal) - fmtPct(bOk, bTotal),
            judge: p.candidateModels.avgJudgeScore,
          };
        })
        .sort((a, b) => b.cPct - a.cPct || b.bPct - a.bPct)
    : [...models]
        .map((m) => {
          const total = m.warmTotal || m.totalCases;
          const ok = m.warmTotal ? m.warmOk : m.coachOkCount;
          return {
            modelSpec: m.modelSpec,
            bOk: 0,
            bTotal: 0,
            bPct: 0,
            cOk: ok,
            cTotal: total,
            cPct: fmtPct(ok, total),
            deltaPp: 0,
            judge: m.avgJudgeScore,
          };
        })
        .sort((a, b) => b.cPct - a.cPct);

  const rowH = isCompare ? 42 : 34;
  const padTop = 26;
  const padLeft = 178;
  const padRight = 148;
  const chartW = 720;
  const barW = chartW - padLeft - padRight;
  const svgH = padTop + rows.length * rowH + 22;

  return (
    <section className="eval-chart-card">
      <div className="eval-chart-head">
        <div>
          <h4>{isCompare ? "Paired warm delivery rate by model" : "Audit-approved delivery rate"}</h4>
          <p>
            {isCompare
              ? `${comparison!.baselineLabel} vs ${comparison!.candidateLabel} (click any bar to filter)`
              : "Share of warm cases passing strict evidence audit (click any bar to filter)"}
          </p>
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
        <div className="eval-svg-scroll">
          <svg
            className="eval-svg"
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
                        {r.judge !== null ? ` · J:${r.judge}` : ""}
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
  comparison,
}: {
  models: EvalModelAggregate[];
  comparison?: EvalComparisonView | null;
}) {
  const [hovered, setHovered] = useState<{
    label: string;
    arm: string;
    sec: number;
    tokPerOk: number;
    ok: string;
  } | null>(null);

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

  const w = 540;
  const h = 280;
  const pl = 66;
  const pr = 26;
  const pt = 22;
  const pb = 38;
  const iw = w - pl - pr;
  const ih = h - pt - pb;

  const maxSec = Math.max(195, ...points.map((p) => p.sec * 1.15));
  const maxTok = Math.max(1_000_000, ...points.map((p) => p.tokPerOk * 1.15));
  const toX = (s: number) => pl + (s / maxSec) * iw;
  const toY = (t: number) => pt + ih - (t / maxTok) * ih;
  const budgetX = toX(180);

  return (
    <section className="eval-chart-card">
      <div className="eval-chart-head">
        <div>
          <h4>Median approved latency vs. tokens / delivery</h4>
          <p>Lower-left is faster and cheaper; dashed vertical rule marks the 180s app budget</p>
        </div>
        {hovered && (
          <div className="eval-hover-pill">
            <strong>{hovered.label}</strong> ({hovered.arm}): {hovered.sec.toFixed(1)}s ·{" "}
            {fmtTokens(hovered.tokPerOk)} tok/ok · {hovered.ok}
          </div>
        )}
      </div>

      {points.length === 0 ? (
        <p className="eval-empty-chart">
          No completed deliveries with token &amp; duration telemetry to plot.
        </p>
      ) : (
        <div className="eval-svg-scroll">
          <svg
            className="eval-svg"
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
            {[0, 60, 120, 180].map((s) => (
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
            <text x={budgetX - 4} y={pt + 12} textAnchor="end" className="eval-budget-label">
              180s budget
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
  const pl = 195;
  const pr = 90;
  const pt = 14;
  const w = 640;
  const bw = w - pl - pr;
  const h = pt + Math.max(1, activeRows.length) * rowH + 16;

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
        <div className="eval-svg-scroll">
          <svg
            className="eval-svg"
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
  const rows = comparison
    ? comparison.perModel.flatMap((p) => [
        { label: `${shortModelName(p.modelSpec)} · Cls`, data: p.baselineModels },
        { label: `${shortModelName(p.modelSpec)} · SDK`, data: p.candidateModels },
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

  const w = 640;
  const rowH = 26;
  const pl = 195;
  const pr = 110;
  const bw = w - pl - pr;
  const h = 18 + valid.length * rowH + 14;

  return (
    <section className="eval-chart-card">
      <div className="eval-chart-head">
        <div>
          <h4>Multi-turn rollout outcomes &amp; delivered turns</h4>
          <p>Justified Ready (mint) · Premature Ready (amber) · Learner Exit (blue) · Error (coral)</p>
        </div>
      </div>
      <div className="eval-svg-scroll">
        <svg className="eval-svg" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Rollout outcomes chart">
          {valid.map((r, i) => {
            const y = 14 + i * rowH;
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
