"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  PROVIDER_FAMILY_LABELS,
  PUBLISHED_EVAL_MODES,
  type ModelProviderFamily,
  type PublishedEvalSnapshot,
  type PublishedLeaderboard,
  type PublishedLeaderboardModel,
} from "@/lib/eval-benchmarks";
import type { EvalLeaderboardMode } from "@/lib/eval-suite-types";
import styles from "./docs.module.css";

type SortKey = "recommended" | "passRate" | "gates" | "latency" | "tokens" | "judge";

const PROVIDER_FILTERS: Array<{ id: "all" | ModelProviderFamily; label: string }> = [
  { id: "all", label: "All providers" },
  { id: "open-weights", label: "Open Weights" },
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Anthropic" },
  { id: "gemini", label: "Google Gemini" },
];

const PROVIDER_COLORS: Record<ModelProviderFamily, string> = {
  "open-weights": "#b8eacb",
  openai: "#8cc2ff",
  anthropic: "#e8c48b",
  gemini: "#d2c6ff",
  other: "#909497",
};

function providerPillClass(family: ModelProviderFamily): string {
  switch (family) {
    case "open-weights":
      return `${styles.pill} ${styles.pillMint}`;
    case "openai":
      return `${styles.pill} ${styles.pillBlue}`;
    case "anthropic":
      return `${styles.pill} ${styles.pillAmber}`;
    case "gemini":
      return `${styles.pill} ${styles.pillPurple}`;
    default:
      return styles.pill;
  }
}

function formatSec(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTokens(tok: number | null): string {
  if (tok === null || !Number.isFinite(tok) || tok <= 0) return "—";
  if (tok >= 1_000_000) return `${(tok / 1_000_000).toFixed(2)}M`;
  if (tok >= 1_000) return `${Math.round(tok / 1_000)}K`;
  return String(Math.round(tok));
}

function renderModeMetricsCell(
  mode: EvalLeaderboardMode,
  row: PublishedLeaderboardModel,
): string {
  if (mode === "auditor" && row.auditorMetrics) {
    const m = row.auditorMetrics;
    return `Recall ${m.blockingRecall ?? "—"}% · FPR ${m.falsePositiveRate ?? "—"}% · Goalpost ${m.movingGoalpostRate ?? "—"}%`;
  }
  if (mode === "question-review" && row.questionReviewMetrics) {
    const m = row.questionReviewMetrics;
    return `Coverage ${m.coverageCompleteRate ?? "—"}% · Milestone ${m.avgMilestoneRecall ?? "—"}% · ${m.avgQuestions ?? "—"}Q avg`;
  }
  if (mode === "reference-help" && row.referenceHelpMetrics) {
    const m = row.referenceHelpMetrics;
    return `Receipts ${m.urlReceiptAccuracy ?? "—"}% · Lang ${m.languageIsolationRate ?? "—"}% · Anti-spoiler ${m.spoilerRejectionRate ?? "—"}%`;
  }
  if (mode === "debrief" && row.debriefMetrics) {
    const m = row.debriefMetrics;
    return `Grounding ${m.groundingAccuracy ?? "—"}% · Exercise ${m.exerciseQualityRate ?? "—"}% · Policy ${m.policyCleanRate ?? "—"}%`;
  }
  if (mode === "rating" && row.ratingMetrics) {
    const m = row.ratingMetrics;
    return `Exact ${m.rubricExactRate ?? "—"}% · Clamped ${m.clampedRubricRate ?? "—"}% · Slugs ${m.slugValidityRate ?? "—"}%`;
  }
  const parts: string[] = [];
  if (row.avgJudgeScore !== null) {
    parts.push(`Judge ${row.avgJudgeScore}/5 (n=${row.judgeScoredCount})`);
  }
  if (mode === "rollout") {
    parts.push(`Justified ready ${row.justifiedReadyCount}/${row.totalCases}`);
  } else if (row.warmTotal > 0) {
    parts.push(`Warm ${row.warmOk}/${row.warmTotal}`);
  }
  return parts.join(" · ") || "—";
}

function SpeedAccuracyChart({
  models,
  modeLabel,
}: {
  models: PublishedLeaderboardModel[];
  modeLabel: string;
}) {
  const [hoveredSpec, setHoveredSpec] = useState<string | null>(null);
  const plottable = useMemo(
    () => models.filter((m) => m.medianDurationMs > 0 && m.totalCases > 0),
    [models],
  );

  if (plottable.length === 0) return null;

  const width = 760;
  const height = 220;
  const padL = 48;
  const padR = 24;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxSec = Math.max(5, ...plottable.map((m) => m.medianDurationMs / 1000)) * 1.08;
  const minPass = Math.max(
    0,
    Math.min(...plottable.map((m) => m.passRatePct), 70) - 5,
  );
  const passSpan = Math.max(10, 100 - minPass);

  const xOf = (sec: number) => padL + (sec / maxSec) * plotW;
  const yOf = (pct: number) => padT + ((100 - pct) / passSpan) * plotH;

  const hovered = plottable.find((m) => m.modelSpec === hoveredSpec) ?? plottable[0];
  const yTicks = [100, Math.round((100 + minPass) / 2), Math.round(minPass)];
  const xTicks = [0, Math.round(maxSec * 0.33), Math.round(maxSec * 0.66), Math.round(maxSec)];

  return (
    <div className={styles.chartBox}>
      <div className={styles.chartHeader}>
        <div>
          <strong style={{ fontSize: 13.5 }}>
            {modeLabel} · Pass Rate vs. Median Latency
          </strong>
          <span style={{ fontSize: 12, color: "var(--muted)", marginLeft: 8 }}>
            Top-left is faster and more accurate (hover a point for details)
          </span>
        </div>
        {hovered && (
          <span style={{ fontSize: 12, color: "var(--text-2)" }}>
            <strong>{hovered.displayName}</strong> · {hovered.passRatePct}% (
            {hovered.coachOkCount}/{hovered.totalCases}) · p50{" "}
            {formatSec(hovered.medianDurationMs)} ·{" "}
            {formatTokens(hovered.tokensPerApproved)} tok/ok
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        style={{ width: "100%", height: "auto", maxHeight: 240, display: "block" }}
        role="img"
        aria-label={`${modeLabel} pass rate vs latency scatter chart`}
      >
        {yTicks.map((tick) => {
          const y = yOf(tick);
          return (
            <g key={tick}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="#2b2e2f"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="#909497"
              >
                {tick}%
              </text>
            </g>
          );
        })}

        {xTicks.map((tick) => {
          const x = xOf(tick);
          return (
            <g key={tick}>
              <line
                x1={x}
                y1={padT}
                x2={x}
                y2={height - padB}
                stroke="#222526"
              />
              <text
                x={x}
                y={height - 10}
                textAnchor="middle"
                fontSize="11"
                fill="#909497"
              >
                {tick}s
              </text>
            </g>
          );
        })}

        {plottable.map((m) => {
          const cx = xOf(m.medianDurationMs / 1000);
          const cy = yOf(m.passRatePct);
          const color = PROVIDER_COLORS[m.providerFamily];
          const isHovered = hovered?.modelSpec === m.modelSpec;
          const allGates =
            m.gatesTotal !== null && m.gatesPassed === m.gatesTotal;
          return (
            <g
              key={`${m.modelSpec}:${m.harness}`}
              onMouseEnter={() => setHoveredSpec(m.modelSpec)}
              style={{ cursor: "pointer" }}
            >
              <circle
                cx={cx}
                cy={cy}
                r={isHovered ? 6.5 : 4.8}
                fill={color}
                fillOpacity={allGates || m.gatesTotal === null ? 0.92 : 0.45}
                stroke={isHovered ? "#ffffff" : "#131516"}
                strokeWidth={isHovered ? 1.8 : 1}
              />
              {isHovered && (
                <text
                  x={cx > width - 170 ? cx - 9 : cx + 9}
                  y={cy < 28 ? cy + 14 : cy - 6}
                  textAnchor={cx > width - 170 ? "end" : "start"}
                  fontSize="11.5"
                  fontWeight="600"
                  fill="#e6e8e9"
                >
                  {m.displayName}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 11.5, color: "var(--muted)" }}>
        {(["open-weights", "openai", "anthropic", "gemini"] as ModelProviderFamily[]).map(
          (fam) => (
            <span key={fam} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: "50%",
                  background: PROVIDER_COLORS[fam],
                  display: "inline-block",
                }}
              />
              {PROVIDER_FAMILY_LABELS[fam]}
            </span>
          ),
        )}
      </div>
    </div>
  );
}

export default function ModelLeaderboardsClient({
  snapshot,
}: {
  snapshot: PublishedEvalSnapshot;
}) {
  const [selectedMode, setSelectedMode] = useState<EvalLeaderboardMode>("auditor");
  const [providerFilter, setProviderFilter] = useState<"all" | ModelProviderFamily>("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("recommended");
  const [onlyAllGates, setOnlyAllGates] = useState(false);

  const activeBoard: PublishedLeaderboard = snapshot.leaderboards[selectedMode];
  const hasGates = activeBoard.gatesTotal !== null;

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = activeBoard.models.filter((m) => {
      if (providerFilter !== "all" && m.providerFamily !== providerFilter) {
        return false;
      }
      if (onlyAllGates && hasGates && m.gatesPassed !== m.gatesTotal) {
        return false;
      }
      if (
        q &&
        !m.displayName.toLowerCase().includes(q) &&
        !m.modelSpec.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    if (sortBy === "recommended") return list;

    return [...list].sort((a, b) => {
      if (sortBy === "passRate") {
        return b.passRatePct - a.passRatePct || a.medianDurationMs - b.medianDurationMs;
      }
      if (sortBy === "gates") {
        return (
          (b.gatesPassed ?? -1) - (a.gatesPassed ?? -1) ||
          b.passRatePct - a.passRatePct ||
          a.medianDurationMs - b.medianDurationMs
        );
      }
      if (sortBy === "latency") {
        return (a.medianDurationMs || 1e9) - (b.medianDurationMs || 1e9);
      }
      if (sortBy === "tokens") {
        return (a.tokensPerApproved ?? 1e12) - (b.tokensPerApproved ?? 1e12);
      }
      if (sortBy === "judge") {
        return (
          (b.avgJudgeScore ?? -1) - (a.avgJudgeScore ?? -1) ||
          b.passRatePct - a.passRatePct
        );
      }
      return 0;
    });
  }, [activeBoard.models, hasGates, onlyAllGates, providerFilter, search, sortBy]);

  return (
    <>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Model Leaderboards</h1>
        <p className={styles.lead}>
          Compare {snapshot.summary.totalBenchmarkedModels} models across all{" "}
          {snapshot.summary.totalModes} Cue2Code agent roles to tailor your BYOK
          routing in <strong>Settings → General</strong>. All benchmarks run at{" "}
          <code className={styles.codeInline}>low</code> reasoning effort.
        </p>
      </header>

      <section className={styles.section}>
        <div>
          <h2 className={styles.sectionTitle}>Recommended BYOK Picks by Role</h2>
          <p className={styles.sectionSub}>
            Top gate-passing model per provider family for each configurable role. Click
            any role card to inspect its full leaderboard below.
          </p>
        </div>

        <div className={styles.roleCardGrid}>
          {snapshot.recommendedByRole.map((role) => (
            <div key={role.roleId} className={styles.card}>
              <div className={styles.cardTitle}>
                <span>{role.roleLabel}</span>
                <button
                  type="button"
                  className={styles.chipBtn}
                  onClick={() => {
                    setSelectedMode(role.mode);
                    setOnlyAllGates(false);
                  }}
                >
                  Inspect {snapshot.leaderboards[role.mode].totalCases} cases ↓
                </button>
              </div>
              <p className={styles.cardBody}>{role.description}</p>
              <div className={styles.pickList}>
                {role.picks.map((pick) => (
                  <div key={`${role.roleId}:${pick.providerFamily}`} className={styles.pickRow}>
                    <div>
                      <span className={providerPillClass(pick.providerFamily)}>
                        {pick.providerLabel}
                      </span>{" "}
                      <span className={styles.pickModel}>{pick.displayName}</span>
                    </div>
                    <div className={styles.pickMeta}>{pick.highlight}</div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={styles.section} aria-label="Interactive mode explorer">
        <div>
          <h2 className={styles.sectionTitle}>Full Benchmark Explorer</h2>
          <p className={styles.sectionSub}>
            {activeBoard.title} — {activeBoard.description}
          </p>
        </div>

        <div className={styles.modeTabs} role="tablist" aria-label="Eval modes">
          {PUBLISHED_EVAL_MODES.map((mode) => {
            const b = snapshot.leaderboards[mode];
            const active = mode === selectedMode;
            return (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.modeTab} ${active ? styles.modeTabActive : ""}`}
                onClick={() => {
                  setSelectedMode(mode);
                  if (snapshot.leaderboards[mode].gatesTotal === null) {
                    setOnlyAllGates(false);
                  }
                }}
              >
                <span>{b.label}</span>
                <span style={{ opacity: 0.72, fontSize: 11 }}>{b.totalCases}</span>
              </button>
            );
          })}
        </div>

        <div className={styles.filterBar}>
          <div className={styles.filterGroup}>
            {PROVIDER_FILTERS.map((pf) => (
              <button
                key={pf.id}
                type="button"
                className={`${styles.chipBtn} ${
                  providerFilter === pf.id ? styles.chipBtnActive : ""
                }`}
                onClick={() => setProviderFilter(pf.id)}
              >
                {pf.label}
              </button>
            ))}
          </div>

          <div className={styles.filterGroup}>
            <input
              type="search"
              className={styles.input}
              placeholder="Search model..."
              aria-label="Search models"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className={styles.select}
              aria-label="Sort models"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
            >
              <option value="recommended">Sort: Recommended</option>
              <option value="passRate">Sort: Pass rate</option>
              {hasGates && <option value="gates">Sort: Gates passed</option>}
              <option value="latency">Sort: Fastest (p50)</option>
              <option value="tokens">Sort: Token efficiency</option>
              {(selectedMode === "opening" ||
                selectedMode === "checkpoint" ||
                selectedMode === "rollout") && (
                <option value="judge">Sort: Judge score</option>
              )}
            </select>
            {hasGates && (
              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={onlyAllGates}
                  onChange={(e) => setOnlyAllGates(e.target.checked)}
                />
                <span>
                  All {activeBoard.gatesTotal} gates only
                </span>
              </label>
            )}
          </div>
        </div>

        {activeBoard.gateLabels.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, fontSize: 12, color: "var(--text-2)" }}>
            <span style={{ color: "var(--muted)" }}>Passing gates:</span>
            {activeBoard.gateLabels.map((gate) => (
              <span key={gate} className={styles.pill}>
                {gate}
              </span>
            ))}
          </div>
        )}

        <SpeedAccuracyChart models={filteredModels} modeLabel={activeBoard.label} />

        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>#</th>
                <th>Model</th>
                <th>Pass Rate</th>
                {hasGates && <th>Gates</th>}
                <th>Role Breakdown</th>
                <th>Latency (p50 / p95)</th>
                <th>Tokens / OK</th>
              </tr>
            </thead>
            <tbody>
              {filteredModels.length === 0 ? (
                <tr>
                  <td colSpan={hasGates ? 7 : 6} style={{ color: "var(--muted)", textAlign: "center", padding: 24 }}>
                    No benchmarked models match your current filter.
                  </td>
                </tr>
              ) : (
                filteredModels.map((row, index) => {
                  const allPassed =
                    hasGates && row.gatesPassed === row.gatesTotal;
                  return (
                    <tr key={`${row.modelSpec}:${row.harness}:${index}`}>
                      <td style={{ color: "var(--muted)" }}>{index + 1}</td>
                      <td>
                        <div className={styles.modelCell}>
                          <div className={styles.modelTitleRow}>
                            <strong>{row.displayName}</strong>
                            <span className={providerPillClass(row.providerFamily)}>
                              {PROVIDER_FAMILY_LABELS[row.providerFamily]}
                            </span>
                          </div>
                          <span className={styles.modelSpecCode}>
                            {row.modelSpec} · {row.effort} · {row.harness}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div>
                          <strong>{row.passRatePct}%</strong>{" "}
                          <span style={{ color: "var(--muted)", fontSize: 12 }}>
                            ({row.coachOkCount}/{row.totalCases})
                          </span>
                        </div>
                        <div className={styles.passBarOuter} aria-hidden="true">
                          <div
                            className={styles.passBarInner}
                            style={{ width: `${Math.min(100, row.passRatePct)}%` }}
                          />
                        </div>
                      </td>
                      {hasGates && (
                        <td>
                          <span
                            className={
                              allPassed
                                ? `${styles.pill} ${styles.pillMint}`
                                : `${styles.pill} ${styles.pillAmber}`
                            }
                          >
                            {row.gatesPassed ?? 0}/{row.gatesTotal}
                          </span>
                        </td>
                      )}
                      <td style={{ color: "var(--text-2)", fontSize: 12.5 }}>
                        {renderModeMetricsCell(selectedMode, row)}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {formatSec(row.medianDurationMs)}{" "}
                        <span style={{ color: "var(--muted)", fontSize: 12 }}>
                          / {formatSec(row.p95DurationMs)}
                        </span>
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {formatTokens(row.tokensPerApproved)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <div className={styles.callout}>
        Snapshot date: <strong>{snapshot.generatedAt}</strong> · Want to know how
        these fixtures and gates are computed? Read{" "}
        <Link href="/docs/evals" className={styles.inlineLink}>
          Eval Methodology &amp; Results
        </Link>{" "}
        or{" "}
        <Link href="/docs/usage#byok" className={styles.inlineLink}>
          BYOK Setup Guide
        </Link>
        .
      </div>
    </>
  );
}
