"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Checkbox, Select, TextInput } from "@mantine/core";
import { ArrowRight, Search } from "lucide-react";
import {
  PROVIDER_FAMILY_LABELS,
  PUBLISHED_EVAL_MODES,
  type ModelProviderFamily,
  type PublishedEvalSnapshot,
  type PublishedLeaderboard,
  type PublishedLeaderboardModel,
} from "@/lib/eval-benchmarks";
import type { EvalLeaderboardMode } from "@/lib/eval-suite-types";
import { useMeasuredWidth } from "@/components/rating-trajectory";
import { SectionSwitch } from "@/components/ui";
import styles from "./docs.module.css";

type SortKey =
  "recommended" | "passRate" | "gates" | "latency" | "tokens" | "judge";
type ProviderFilter = "all" | ModelProviderFamily;
type PageSection = "picks" | "explorer";

/** The page shows one of its two sections at a time, so neither view runs long. */
const PAGE_SECTIONS: Array<{ value: PageSection; label: string }> = [
  { value: "picks", label: "Recommended picks" },
  { value: "explorer", label: "Benchmark explorer" },
];

const CHART_FAMILIES: ModelProviderFamily[] = [
  "open-weights",
  "openai",
  "anthropic",
  "gemini",
];

const PROVIDER_FILTERS: Array<{ value: ProviderFilter; label: string }> = [
  { value: "all", label: "All providers" },
  ...CHART_FAMILIES.map((family) => ({
    value: family,
    label: PROVIDER_FAMILY_LABELS[family],
  })),
];

/** A provider family is a data series, so its colour comes from the app's series tokens. */
const FAMILY_COLORS: Record<ModelProviderFamily, string> = {
  "open-weights": "var(--mint)",
  openai: "var(--blue)",
  anthropic: "var(--amber)",
  gemini: "var(--wf-tone-analysis)",
  other: "var(--muted)",
};

/** Rows shown before "Show all N (M more)", as in the workspace leaderboards. */
const ROW_LIMIT = 12;

function Family({ family }: { family: ModelProviderFamily }) {
  return (
    <span className={styles.family}>
      <span
        className={styles.familyDot}
        style={{ background: FAMILY_COLORS[family] }}
        aria-hidden="true"
      />
      {PROVIDER_FAMILY_LABELS[family]}
    </span>
  );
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

/** A row's metrics, each kept on one line so the cell wraps between metrics and never inside one. */
function Metrics({ text }: { text: string }) {
  const parts = text.split(" · ");
  return (
    <>
      {parts.map((part, index) => (
        <span key={`${index}:${part}`}>
          <span className={styles.metric}>
            {part}
            {index < parts.length - 1 ? " ·" : ""}
          </span>{" "}
        </span>
      ))}
    </>
  );
}

/** Pass rate against median latency, drawn at the real width of its card so the labels stay
    12px at every viewport (a scaled viewBox shrinks them). */
function SpeedAccuracyChart({
  models,
  modeLabel,
}: {
  models: PublishedLeaderboardModel[];
  modeLabel: string;
}) {
  const [plotRef, measuredWidth] = useMeasuredWidth<HTMLDivElement>(760);
  const [hoveredSpec, setHoveredSpec] = useState<string | null>(null);
  const plottable = useMemo(
    () => models.filter((m) => m.medianDurationMs > 0 && m.totalCases > 0),
    [models],
  );

  if (plottable.length === 0) return null;

  const width = Math.max(280, measuredWidth);
  const height = 252;
  const padL = 44;
  const padR = 16;
  const padT = 28;
  const padB = 32;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxSec =
    Math.max(5, ...plottable.map((m) => m.medianDurationMs / 1000)) * 1.08;
  const minPass = Math.max(
    0,
    Math.min(...plottable.map((m) => m.passRatePct), 70) - 5,
  );
  const passSpan = Math.max(10, 100 - minPass);

  const xOf = (sec: number) => padL + (sec / maxSec) * plotW;
  const yOf = (pct: number) => padT + ((100 - pct) / passSpan) * plotH;

  const hovered =
    plottable.find((m) => m.modelSpec === hoveredSpec) ?? plottable[0];
  const yTicks = [100, Math.round((100 + minPass) / 2), Math.round(minPass)];
  const xTicks = [
    0,
    Math.round(maxSec * 0.33),
    Math.round(maxSec * 0.66),
    Math.round(maxSec),
  ];
  const labelFlipX = width - 180;
  const hoveredX = xOf(hovered.medianDurationMs / 1000);
  const hoveredY = yOf(hovered.passRatePct);

  return (
    <div className={styles.chartBox}>
      <div className={styles.chartHeader}>
        <div>
          <h3 className={styles.chartTitle}>
            {modeLabel}: pass rate against median latency
          </h3>
          <span className={styles.chartNote}>
            Up and to the left is more accurate and faster. Hover a point for
            its figures.
          </span>
        </div>
        {hovered && (
          <span className={styles.chartReadout}>
            <strong>{hovered.displayName}</strong> · {hovered.passRatePct}% (
            {hovered.coachOkCount}/{hovered.totalCases}) · p50{" "}
            {formatSec(hovered.medianDurationMs)} ·{" "}
            {formatTokens(hovered.tokensPerApproved)} tokens per pass
          </span>
        )}
      </div>

      <div ref={plotRef}>
        <svg
          className={styles.chartSvg}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${modeLabel}: pass rate against median latency. The table below lists the same figures.`}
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
                  stroke="var(--line)"
                  strokeDasharray="3 3"
                />
                <text x={padL - 8} y={y + 4} textAnchor="end">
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
                  stroke="var(--panel-hover)"
                />
                <text x={x} y={height - 10} textAnchor="middle">
                  {tick}s
                </text>
              </g>
            );
          })}

          {plottable.map((m) => {
            const cx = xOf(m.medianDurationMs / 1000);
            const cy = yOf(m.passRatePct);
            const isHovered = hovered?.modelSpec === m.modelSpec;
            const allGates =
              m.gatesTotal !== null && m.gatesPassed === m.gatesTotal;
            return (
              <g
                key={`${m.modelSpec}:${m.harness}`}
                className={styles.chartPoint}
                onMouseEnter={() => setHoveredSpec(m.modelSpec)}
              >
                <circle
                  cx={cx}
                  cy={cy}
                  r={isHovered ? 7 : 5}
                  fill={FAMILY_COLORS[m.providerFamily]}
                  fillOpacity={allGates || m.gatesTotal === null ? 0.92 : 0.45}
                  stroke={isHovered ? "var(--text)" : "var(--panel)"}
                  strokeWidth={isHovered ? 2 : 1}
                />
              </g>
            );
          })}

          <text
            className={styles.chartPointLabel}
            x={hoveredX > labelFlipX ? hoveredX - 12 : hoveredX + 12}
            y={hoveredY - 12}
            textAnchor={hoveredX > labelFlipX ? "end" : "start"}
          >
            {hovered.displayName}
          </text>
        </svg>
      </div>

      <div className={styles.chartLegend}>
        {CHART_FAMILIES.map((family) => (
          <Family key={family} family={family} />
        ))}
      </div>
    </div>
  );
}

export default function ModelLeaderboardsClient({
  snapshot,
}: {
  snapshot: PublishedEvalSnapshot;
}) {
  const [selectedMode, setSelectedMode] =
    useState<EvalLeaderboardMode>("auditor");
  const [providerFilter, setProviderFilter] = useState<ProviderFilter>("all");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("recommended");
  const [onlyAllGates, setOnlyAllGates] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [section, setSection] = useState<PageSection>("picks");

  const activeBoard: PublishedLeaderboard = snapshot.leaderboards[selectedMode];
  const hasGates = activeBoard.gatesTotal !== null;
  const hasJudge =
    selectedMode === "opening" ||
    selectedMode === "checkpoint" ||
    selectedMode === "rollout";

  const selectMode = (mode: EvalLeaderboardMode) => {
    setSelectedMode(mode);
    setShowAll(false);
    if (snapshot.leaderboards[mode].gatesTotal === null) {
      setOnlyAllGates(false);
      if (sortBy === "gates") setSortBy("recommended");
    }
    if (
      sortBy === "judge" &&
      mode !== "opening" &&
      mode !== "checkpoint" &&
      mode !== "rollout"
    ) {
      setSortBy("recommended");
    }
  };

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
        return (
          b.passRatePct - a.passRatePct ||
          a.medianDurationMs - b.medianDurationMs
        );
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
  }, [
    activeBoard.models,
    hasGates,
    onlyAllGates,
    providerFilter,
    search,
    sortBy,
  ]);

  const visibleModels = showAll
    ? filteredModels
    : filteredModels.slice(0, ROW_LIMIT);
  const columnCount = hasGates ? 7 : 6;

  const sortOptions: Array<{ value: SortKey; label: string }> = [
    { value: "recommended", label: "Recommended order" },
    { value: "passRate", label: "Highest pass rate" },
    ...(hasGates
      ? [{ value: "gates" as const, label: "Most gates passed" }]
      : []),
    { value: "latency", label: "Fastest (p50)" },
    { value: "tokens", label: "Fewest tokens per pass" },
    ...(hasJudge
      ? [{ value: "judge" as const, label: "Highest judge score" }]
      : []),
  ];

  return (
    <>
      <header className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Model leaderboards</h1>
        <p className={styles.lead}>
          Compare {snapshot.summary.totalBenchmarkedModels} models across all{" "}
          {snapshot.summary.totalModes} Cue2Code agent roles before you choose a
          model for each role in <strong>Settings → General</strong>. Every
          benchmark runs at <code className={styles.codeInline}>low</code>{" "}
          reasoning effort.
        </p>
      </header>

      <div className={styles.viewSwitch}>
        <SectionSwitch
          aria-label="Leaderboard view"
          value={section}
          onChange={setSection}
          data={PAGE_SECTIONS}
        />
      </div>

      {section === "picks" && (
        <section className={styles.section} aria-label="Recommended picks">
          <p className={styles.viewNote}>
            The top gate-passing model from each provider family, for every role
            you can configure.
          </p>

          <div className={styles.roleCardGrid}>
            {snapshot.recommendedByRole.map((role) => (
              <div key={role.roleId} className={styles.card}>
                <div className={styles.cardTitle}>
                  <span>{role.roleLabel}</span>
                  <button
                    type="button"
                    className={styles.textButton}
                    aria-label={`Open the ${role.roleLabel} leaderboard`}
                    onClick={() => {
                      selectMode(role.mode);
                      setOnlyAllGates(false);
                      setSection("explorer");
                    }}
                  >
                    {snapshot.leaderboards[role.mode].totalCases} cases
                    <ArrowRight size={14} />
                  </button>
                </div>
                <p className={styles.cardBody}>{role.description}</p>
                <div className={styles.pickList}>
                  {role.picks.map((pick) => (
                    <div
                      key={`${role.roleId}:${pick.providerFamily}`}
                      className={styles.pickRow}
                    >
                      <div className={styles.pickHead}>
                        <span className={styles.pickModel}>
                          {pick.displayName}
                        </span>
                        <Family family={pick.providerFamily} />
                      </div>
                      <div className={styles.pickMeta}>{pick.highlight}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {section === "explorer" && (
        <section className={styles.section} aria-label="Benchmark explorer">
          <p className={styles.viewNote}>{activeBoard.description}</p>

          <div className={styles.toolbar}>
            <div className={styles.toolbarGroup}>
              <Select
                className={styles.modeSelect}
                aria-label="Benchmark"
                allowDeselect={false}
                value={selectedMode}
                data={PUBLISHED_EVAL_MODES.map((mode) => ({
                  value: mode,
                  label: `${snapshot.leaderboards[mode].label} · ${snapshot.leaderboards[mode].totalCases} cases`,
                }))}
                onChange={(value) =>
                  value && selectMode(value as EvalLeaderboardMode)
                }
              />
              <Select
                className={styles.sortSelect}
                aria-label="Provider family"
                allowDeselect={false}
                value={providerFilter}
                data={PROVIDER_FILTERS}
                onChange={(value) => {
                  setProviderFilter((value ?? "all") as ProviderFilter);
                  setShowAll(false);
                }}
              />
            </div>

            <div className={styles.toolbarGroup}>
              <TextInput
                className={styles.searchInput}
                type="search"
                placeholder="Search models"
                aria-label="Search models"
                leftSection={<Search size={14} />}
                value={search}
                onChange={(e) => {
                  setSearch(e.currentTarget.value);
                  setShowAll(false);
                }}
              />
              <Select
                className={styles.sortSelect}
                aria-label="Sort models"
                allowDeselect={false}
                value={sortBy}
                data={sortOptions}
                onChange={(value) =>
                  setSortBy((value ?? "recommended") as SortKey)
                }
              />
            </div>
          </div>

          {hasGates && (
            <div className={styles.toolbar}>
              <div className={styles.gateList}>
                <span>Gates</span>
                {activeBoard.gateLabels.map((gate) => (
                  <span key={gate} className="pill">
                    {gate}
                  </span>
                ))}
              </div>
              <Checkbox
                label={`Only models passing all ${activeBoard.gatesTotal} gates`}
                checked={onlyAllGates}
                onChange={(e) => {
                  setOnlyAllGates(e.currentTarget.checked);
                  setShowAll(false);
                }}
              />
            </div>
          )}

          <SpeedAccuracyChart
            models={filteredModels}
            modeLabel={activeBoard.label}
          />

          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th className={styles.rank}>#</th>
                  <th>Model</th>
                  <th className={styles.num}>Pass rate</th>
                  {hasGates && <th className={styles.num}>Gates</th>}
                  <th>Role breakdown</th>
                  <th className={styles.num}>
                    Latency
                    <br />
                    p50 / p95
                  </th>
                  <th className={styles.num}>
                    Tokens
                    <br />
                    per pass
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredModels.length === 0 ? (
                  <tr>
                    <td colSpan={columnCount} className={styles.tableEmpty}>
                      No benchmarked models match these filters
                    </td>
                  </tr>
                ) : (
                  visibleModels.map((row, index) => {
                    const allPassed =
                      hasGates && row.gatesPassed === row.gatesTotal;
                    return (
                      <tr key={`${row.modelSpec}:${row.harness}:${index}`}>
                        <td className={styles.rank}>{index + 1}</td>
                        <td>
                          <div className={styles.modelCell}>
                            <div className={styles.modelTitleRow}>
                              <span className={styles.modelName}>
                                {row.displayName}
                              </span>
                              <Family family={row.providerFamily} />
                            </div>
                            <span className={styles.modelSpecCode}>
                              {row.modelSpec} · {row.effort} · {row.harness}
                            </span>
                          </div>
                        </td>
                        <td className={styles.num}>
                          {row.passRatePct}%{" "}
                          <span className={styles.tableSub}>
                            ({row.coachOkCount}/{row.totalCases})
                          </span>
                          <div
                            className={styles.passBarOuter}
                            aria-hidden="true"
                          >
                            <div
                              className={styles.passBarInner}
                              style={{
                                width: `${Math.min(100, row.passRatePct)}%`,
                              }}
                            />
                          </div>
                        </td>
                        {hasGates && (
                          <td className={styles.num}>
                            <span
                              className={allPassed ? styles.ok : styles.warn}
                            >
                              {row.gatesPassed ?? 0}/{row.gatesTotal}
                            </span>
                          </td>
                        )}
                        <td className={styles.breakdown}>
                          <Metrics
                            text={renderModeMetricsCell(selectedMode, row)}
                          />
                        </td>
                        <td className={styles.num}>
                          {formatSec(row.medianDurationMs)}{" "}
                          <span className={styles.tableSub}>
                            / {formatSec(row.p95DurationMs)}
                          </span>
                        </td>
                        <td className={styles.num}>
                          {formatTokens(row.tokensPerApproved)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            {filteredModels.length > ROW_LIMIT && (
              <button
                type="button"
                className="earlier-show-all"
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll
                  ? `Show first ${ROW_LIMIT}`
                  : `Show all ${filteredModels.length} (${filteredModels.length - ROW_LIMIT} more)`}
              </button>
            )}
          </div>
        </section>
      )}

      <p className={styles.footnote}>
        Snapshot from {snapshot.generatedAt}. How the fixtures and gates are
        computed is in{" "}
        <Link href="/docs/evals" className={styles.inlineLink}>
          Eval methodology
        </Link>
        ; adding your own provider keys is in{" "}
        <Link href="/docs/usage#byok" className={styles.inlineLink}>
          Platform usage and BYOK
        </Link>
        .
      </p>
    </>
  );
}
