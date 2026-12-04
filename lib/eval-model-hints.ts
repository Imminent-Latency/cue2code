import type { EvalModelHint } from "./agent-settings";
import { getEvalRunDetail, listEvalRuns } from "./eval-suite-store";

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
) {
  map[modelSpec] = hint;
  // Normalize `ollama/...` <-> `openai-compat/ollama/...` aliases so catalog lookups match.
  if (modelSpec.startsWith("ollama/")) {
    map[`openai-compat/${modelSpec}`] = hint;
  } else if (modelSpec.startsWith("openai-compat/")) {
    map[modelSpec.slice("openai-compat/".length)] = hint;
  }
}

/**
 * Aggregates latest local eval performance metrics (quality, latency, token cost)
 * per model ID for display inside the Agent Settings UI picker.
 */
export function collectEvalModelHints(): Record<string, EvalModelHint> {
  const hints: Record<string, EvalModelHint> = {};
  let runs: ReturnType<typeof listEvalRuns> = [];
  try {
    runs = listEvalRuns();
  } catch {
    return hints;
  }
  // Prefer single-turn reflection benchmarks ordered newest first.
  const singleTurnRuns = runs
    .filter((r) => r.mode === "opening" || r.mode === "checkpoint")
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const acc = new Map<
    string,
    {
      warmOk: number;
      warmTotal: number;
      durations: number[];
      tokens: number[];
      auditRates: number[];
      sourceRunLabel: string;
    }
  >();

  for (const runSummary of singleTurnRuns.slice(0, 4)) {
    let detail;
    try {
      detail = getEvalRunDetail(runSummary.id);
    } catch {
      continue;
    }
    for (const ms of detail.modelSummaries) {
      if (ms.warmTotal <= 0 && ms.totalCases <= 0) continue;
      const cur = acc.get(ms.modelSpec) ?? {
        warmOk: 0,
        warmTotal: 0,
        durations: [],
        tokens: [],
        auditRates: [],
        sourceRunLabel: runSummary.label,
      };
      cur.warmOk += ms.warmOk;
      cur.warmTotal += ms.warmTotal;
      if (ms.medianDurationMs > 0) cur.durations.push(ms.medianDurationMs);
      if (ms.tokensPerApproved !== null && ms.tokensPerApproved > 0) {
        cur.tokens.push(ms.tokensPerApproved);
      }
      if (ms.auditPass1Rate !== null) {
        cur.auditRates.push(ms.auditPass1Rate);
      }
      acc.set(ms.modelSpec, cur);
    }
  }

  for (const [model, stat] of acc.entries()) {
    const approvalRate =
      stat.warmTotal > 0 ? Math.round((stat.warmOk / stat.warmTotal) * 100) : null;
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
    addAliasKeys(hints, model, {
      model,
      warmOk: stat.warmOk,
      warmTotal: stat.warmTotal,
      approvalRate,
      medianDurationMs,
      tokensPerApproved,
      auditPass1Rate,
      sourceRunLabel: stat.sourceRunLabel,
      summaryText: parts.join(" · "),
    });
  }

  return hints;
}
