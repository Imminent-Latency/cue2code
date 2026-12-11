import type { EvalModelHint } from "./agent-settings";
import { getPublishedModelHints } from "./eval-benchmarks";
import { getEvalRunDetail, getEvalsRootDir, listEvalRuns } from "./eval-suite-store";
import { isEvalSuiteEnabled } from "./platform";

function formatCompactTokens(tokens: number | null | undefined): string | null {
  if (tokens === null || tokens === undefined || !Number.isFinite(tokens) || tokens <= 0) {
    return null;
  }
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M tok/ok`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K tok/ok`;
  return `${Math.round(tokens)} tok/ok`;
}

function formatDurationSec(ms: number): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return `${(ms / 1000).toFixed(1)}s p50`;
}

function addAliasKeys(
  map: Record<string, EvalModelHint>,
  modelSpec: string,
  hint: EvalModelHint,
  resolvedModel?: string,
) {
  const keys = new Set<string>();
  const push = (spec?: string) => {
    const clean = spec?.trim();
    if (!clean) return;
    keys.add(clean);
    const strippedEffort = clean.replace(
      /@(low|medium|high|minimal|xhigh|max|ultra)$/i,
      "",
    ).trim();
    if (strippedEffort && strippedEffort !== clean) {
      keys.add(strippedEffort);
    }
    // Normalize `ollama/...` <-> `openai-compat/...` aliases so catalog lookups match.
    for (const candidate of new Set([clean, strippedEffort])) {
      if (!candidate) continue;
      if (candidate.startsWith("ollama/")) {
        const rest = candidate.slice("ollama/".length);
        keys.add(`openai-compat/${candidate}`);
        keys.add(`openai-compat/ollama-cloud/${rest}`);
      } else if (candidate.startsWith("openai-compat/ollama-cloud/")) {
        const rest = candidate.slice("openai-compat/ollama-cloud/".length);
        keys.add(`ollama/${rest}`);
        keys.add(`openai-compat/ollama/${rest}`);
      } else if (candidate.startsWith("openai-compat/")) {
        keys.add(candidate.slice("openai-compat/".length));
      }
    }
  };
  push(modelSpec);
  push(resolvedModel);
  for (const key of keys) {
    map[key] = hint;
  }
}

type EvalRunList = ReturnType<typeof listEvalRuns>;
type EvalRunDetailResult = ReturnType<typeof getEvalRunDetail>;

/**
 * Pure aggregation helper combining latest single-turn reflection hints with
 * newest full `--mode=auditor` benchmark metrics (>= 20 items).
 */
export function aggregateEvalModelHints(
  runs: EvalRunList,
  loadDetail: (runId: string) => EvalRunDetailResult,
): Record<string, EvalModelHint> {
  const hints: Record<string, EvalModelHint> = {};
  const singleTurnRuns = runs
    .filter((r) => r.mode === "opening" || r.mode === "checkpoint")
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const acc = new Map<
    string,
    {
      resolvedModel?: string;
      warmOk: number;
      warmTotal: number;
      durations: number[];
      tokens: number[];
      auditRates: number[];
      judgeScores: number[];
      sourceRunLabel: string;
    }
  >();
  const seenModelModes = new Set<string>();

  for (const runSummary of singleTurnRuns.slice(0, 30)) {
    let detail;
    try {
      detail = loadDetail(runSummary.id);
    } catch {
      continue;
    }
    for (const ms of detail.modelSummaries) {
      if (ms.warmTotal <= 0 && ms.totalCases <= 0) continue;
      const modeKey = `${ms.modelSpec}::${runSummary.mode}`;
      if (seenModelModes.has(modeKey)) continue;
      seenModelModes.add(modeKey);
      const cur = acc.get(ms.modelSpec) ?? {
        resolvedModel: ms.resolvedModel,
        warmOk: 0,
        warmTotal: 0,
        durations: [],
        tokens: [],
        auditRates: [],
        judgeScores: [],
        sourceRunLabel: runSummary.label,
      };
      if (!cur.resolvedModel && ms.resolvedModel) cur.resolvedModel = ms.resolvedModel;
      cur.warmOk += ms.warmOk;
      cur.warmTotal += ms.warmTotal;
      if (ms.medianDurationMs > 0) cur.durations.push(ms.medianDurationMs);
      if (ms.tokensPerApproved !== null && ms.tokensPerApproved > 0) {
        cur.tokens.push(ms.tokensPerApproved);
      }
      if (ms.auditPass1Rate !== null) {
        cur.auditRates.push(ms.auditPass1Rate);
      }
      if (ms.avgJudgeScore !== null && ms.judgeScoredCount > 0) {
        cur.judgeScores.push(ms.avgJudgeScore);
      }
      acc.set(ms.modelSpec, cur);
    }
  }

  // Also capture newest rollout judge scores (1-5) without altering single-turn approval/p50.
  const rolloutRuns = runs
    .filter((r) => r.mode === "rollout")
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  const seenRolloutJudgeModels = new Set<string>();
  for (const runSummary of rolloutRuns.slice(0, 16)) {
    let detail;
    try {
      detail = loadDetail(runSummary.id);
    } catch {
      continue;
    }
    for (const ms of detail.modelSummaries) {
      if (ms.avgJudgeScore === null || ms.judgeScoredCount <= 0) continue;
      const key = ms.resolvedModel ?? ms.modelSpec;
      if (seenRolloutJudgeModels.has(key) || seenRolloutJudgeModels.has(ms.modelSpec)) {
        continue;
      }
      const cur = acc.get(ms.modelSpec);
      if (!cur) continue;
      seenRolloutJudgeModels.add(key);
      seenRolloutJudgeModels.add(ms.modelSpec);
      cur.judgeScores.push(ms.avgJudgeScore);
    }
  }

  for (const [model, stat] of acc.entries()) {
    const approvalRate =
      stat.warmTotal > 0 ? Math.round((stat.warmOk / stat.warmTotal) * 100) : null;
    const judgeScore = stat.judgeScores.length
      ? Math.round(
          (stat.judgeScores.reduce((s, v) => s + v, 0) / stat.judgeScores.length) *
            10,
        ) / 10
      : null;
    const medianDurationMs = stat.durations.length
      ? Math.round(
          stat.durations.reduce((s, v) => s + v, 0) / stat.durations.length,
        )
      : 0;
    const tokensPerApproved = stat.tokens.length
      ? Math.round(stat.tokens.reduce((s, v) => s + v, 0) / stat.tokens.length)
      : null;
    const auditPass1Rate = stat.auditRates.length
      ? Math.round(
          (stat.auditRates.reduce((s, v) => s + v, 0) / stat.auditRates.length) *
            100,
        ) / 100
      : null;

    const parts: string[] = [];
    if (approvalRate !== null) {
      parts.push(`Warm ${approvalRate}% (${stat.warmOk}/${stat.warmTotal})`);
    }
    const durStr = formatDurationSec(medianDurationMs);
    if (durStr) parts.push(durStr);
    const tokStr = formatCompactTokens(tokensPerApproved);
    if (tokStr) parts.push(tokStr);

    if (parts.length === 0) continue;
    addAliasKeys(
      hints,
      model,
      {
        model,
        warmOk: stat.warmOk,
        warmTotal: stat.warmTotal,
        approvalRate,
        judgeScore,
        medianDurationMs,
        tokensPerApproved,
        auditPass1Rate,
        sourceRunLabel: stat.sourceRunLabel,
        summaryText: parts.join(" · "),
      },
      stat.resolvedModel,
    );
  }

  const auditorRuns = runs
    .filter((r) => r.mode === "auditor" && r.totalItems >= 20)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  const seenAuditorModels = new Set<string>();

  for (const runSummary of auditorRuns.slice(0, 16)) {
    let detail;
    try {
      detail = loadDetail(runSummary.id);
    } catch {
      continue;
    }
    for (const ms of detail.modelSummaries) {
      const am = ms.auditorMetrics;
      if (!am) continue;
      if (seenAuditorModels.has(ms.modelSpec)) continue;
      seenAuditorModels.add(ms.modelSpec);

      const parts: string[] = [];
      if (am.blockingRecall !== null) {
        parts.push(`Recall ${Math.round(am.blockingRecall)}%`);
      }
      if (am.falsePositiveRate !== null) {
        parts.push(`FPR ${am.falsePositiveRate}%`);
      }
      const durStr = formatDurationSec(ms.medianDurationMs);
      if (durStr) parts.push(durStr);
      if (ms.totalCases > 0 && ms.totalObservedTokens > 0) {
        parts.push(
          `${Math.round(ms.totalObservedTokens / ms.totalCases / 1000)}K tok/chk`,
        );
      }
      if (parts.length === 0) continue;

      const auditorSummaryText = parts.join(" · ");
      const existing =
        hints[ms.modelSpec] ??
        (ms.resolvedModel ? hints[ms.resolvedModel] : undefined);
      const merged: EvalModelHint = existing
        ? {
            ...existing,
            auditorSummaryText,
            auditorRecall: am.blockingRecall,
            auditorFpr: am.falsePositiveRate,
            auditorP50Ms: ms.medianDurationMs,
          }
        : {
            model: ms.modelSpec,
            warmOk: 0,
            warmTotal: 0,
            approvalRate: null,
            medianDurationMs: ms.medianDurationMs,
            tokensPerApproved: null,
            auditPass1Rate: null,
            sourceRunLabel: runSummary.label,
            summaryText: auditorSummaryText,
            auditorSummaryText,
            auditorRecall: am.blockingRecall,
            auditorFpr: am.falsePositiveRate,
            auditorP50Ms: ms.medianDurationMs,
          };
      addAliasKeys(hints, ms.modelSpec, merged, ms.resolvedModel);
    }
  }

  const mergeSpecializedMode = (
    mode: "reference-help" | "debrief" | "rating",
    minItems: number,
    label: string,
    field: "referenceSummaryText" | "debriefSummaryText" | "ratingSummaryText",
    passField: "referencePassRate" | "debriefPassRate" | "ratingPassRate",
    p50Field: "referenceP50Ms" | "debriefP50Ms" | "ratingP50Ms",
  ) => {
    const modeRuns = runs
      .filter((r) => r.mode === mode && r.totalItems >= minItems)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    const seenModels = new Set<string>();

    for (const runSummary of modeRuns.slice(0, 12)) {
      let detail;
      try {
        detail = loadDetail(runSummary.id);
      } catch {
        continue;
      }
      for (const ms of detail.modelSummaries) {
        if (ms.totalCases <= 0 || seenModels.has(ms.modelSpec)) continue;
        seenModels.add(ms.modelSpec);
        const pct = Math.round((ms.coachOkCount / ms.totalCases) * 100);
        const parts = [`${label} ${pct}% (${ms.coachOkCount}/${ms.totalCases})`];
        const durStr = formatDurationSec(ms.medianDurationMs);
        if (durStr) parts.push(durStr);
        const text = parts.join(" · ");

        const existing =
          hints[ms.modelSpec] ??
          (ms.resolvedModel ? hints[ms.resolvedModel] : undefined);
        const updated: EvalModelHint = existing
          ? {
              ...existing,
              [field]: text,
              [passField]: pct,
              [p50Field]: ms.medianDurationMs,
            }
          : {
              model: ms.modelSpec,
              warmOk: 0,
              warmTotal: 0,
              approvalRate: null,
              medianDurationMs: ms.medianDurationMs,
              tokensPerApproved: null,
              auditPass1Rate: null,
              sourceRunLabel: runSummary.label,
              summaryText: text,
              [field]: text,
              [passField]: pct,
              [p50Field]: ms.medianDurationMs,
            };
        const evalParts = [
          updated.debriefSummaryText,
          updated.ratingSummaryText,
        ].filter(Boolean);
        updated.evaluationSummaryText = evalParts.length
          ? evalParts.join(" | ")
          : undefined;
        addAliasKeys(hints, ms.modelSpec, updated, ms.resolvedModel);
      }
    }
  };

  mergeSpecializedMode(
    "reference-help",
    10,
    "Ref",
    "referenceSummaryText",
    "referencePassRate",
    "referenceP50Ms",
  );
  mergeSpecializedMode(
    "debrief",
    6,
    "Debrief",
    "debriefSummaryText",
    "debriefPassRate",
    "debriefP50Ms",
  );
  mergeSpecializedMode(
    "rating",
    6,
    "Rating",
    "ratingSummaryText",
    "ratingPassRate",
    "ratingP50Ms",
  );

  return hints;
}

let cachedHints: { sig: string; value: Record<string, EvalModelHint> } | null = null;

/**
 * Aggregates eval performance metrics (quality, latency, token cost) per model
 * ID for display inside Agent Settings pickers. Uses the published benchmark
 * snapshot by default, layering local `.local/evals/` runs on top when the
 * optional eval suite module is enabled.
 */
export function collectEvalModelHints(): Record<string, EvalModelHint> {
  const published = getPublishedModelHints();
  if (!isEvalSuiteEnabled()) {
    return published;
  }
  let runs: EvalRunList = [];
  try {
    runs = listEvalRuns();
  } catch {
    return published;
  }
  const sig = `${getEvalsRootDir()}::${runs.map((r) => `${r.id}:${r.mtimeMs}`).join("|")}`;
  if (cachedHints && cachedHints.sig === sig) {
    return { ...published, ...cachedHints.value };
  }
  const value = aggregateEvalModelHints(runs, (id) =>
    getEvalRunDetail(id, undefined, { skipTraces: true }),
  );
  cachedHints = { sig, value };
  return { ...published, ...value };
}
