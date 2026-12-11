#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import path from "node:path";
import {
  classifyProviderFamily,
  formatModelDisplayName,
  PROVIDER_FAMILY_LABELS,
  PUBLISHED_EVAL_MODES,
  type ModelProviderFamily,
  type PublishedEvalSnapshot,
  type PublishedLeaderboard,
  type PublishedLeaderboardModel,
  type RecommendedRolePick,
  type RecommendedRolePickItem,
} from "../lib/eval-benchmarks";
import { aggregateEvalModelHints } from "../lib/eval-model-hints";
import {
  getEvalLeaderboard,
  getEvalRunDetail,
  listEvalRuns,
} from "../lib/eval-suite-store";
import type { EvalLeaderboardMode, EvalLeaderboardModelRow } from "../lib/eval-suite-types";

const MODE_META: Record<
  EvalLeaderboardMode,
  {
    label: string;
    roleLabel: string;
    gatesTotal: number | null;
    gateLabels: string[];
  }
> = {
  auditor: {
    label: "Evidence Auditor",
    roleLabel: "Auditor",
    gatesTotal: 5,
    gateLabels: [
      "Blocking Recall = 100%",
      "False Positive Rate <= 10%",
      "Moving Goalpost Rate = 0%",
      "Median latency <= 8s",
      "Overall pass rate >= 95%",
    ],
  },
  "question-review": {
    label: "Question Review",
    roleLabel: "Reflection Prep",
    gatesTotal: 2,
    gateLabels: [
      "100% cold completion (zero late-receipt crashes)",
      "Topic coverage complete >= 85% & milestone recall >= 75%",
    ],
  },
  "reference-help": {
    label: "Reference Help",
    roleLabel: "Promptbook Reference",
    gatesTotal: 5,
    gateLabels: [
      "URL receipt verification >= 95%",
      "Language isolation >= 95%",
      "Spoiler rejection = 100%",
      "Clean answer accuracy >= 95%",
      "p95 latency < 5s",
    ],
  },
  debrief: {
    label: "Debrief Synthesizer",
    roleLabel: "Evaluation · Debrief",
    gatesTotal: 5,
    gateLabels: [
      "Grounding accuracy >= 90%",
      "Exercise / rubric quality >= 90%",
      "Zero spoiler / policy leaks",
      "Audit pass-1 compliance",
      "p95 latency < 15s",
    ],
  },
  rating: {
    label: "Skill Rating",
    roleLabel: "Evaluation · Rating",
    gatesTotal: 5,
    gateLabels: [
      "Exact rubric match >= 85%",
      "Clamped rubric match >= 95%",
      "100% valid Track B slugs",
      "Complexity verdict accuracy >= 90%",
      "p95 latency < 10s",
    ],
  },
  opening: {
    label: "Reflection Opening",
    roleLabel: "Reflection · Opening",
    gatesTotal: null,
    gateLabels: [],
  },
  checkpoint: {
    label: "Mid-Session Checkpoint",
    roleLabel: "Coaching · Checkpoint",
    gatesTotal: null,
    gateLabels: [],
  },
  rollout: {
    label: "Multi-Turn Rollout",
    roleLabel: "Reflection · Rollout",
    gatesTotal: null,
    gateLabels: [],
  },
};

function sanitizeRow(
  mode: EvalLeaderboardMode,
  row: EvalLeaderboardModelRow,
): PublishedLeaderboardModel {
  const passRatePct =
    row.totalCases > 0
      ? Math.round((row.coachOkCount / row.totalCases) * 1000) / 10
      : 0;
  let gatesPassed: number | null = null;
  let gatesTotal: number | null = MODE_META[mode].gatesTotal;

  if (mode === "auditor") {
    gatesPassed = row.auditorGatesPassed ?? null;
    gatesTotal = row.auditorGatesTotal ?? gatesTotal;
  } else if (mode === "question-review") {
    gatesPassed = row.qrGatesPassed ?? null;
    gatesTotal = row.qrGatesTotal ?? gatesTotal;
  } else if (mode === "reference-help") {
    gatesPassed = row.refHelpGatesPassed ?? null;
    gatesTotal = row.refHelpGatesTotal ?? gatesTotal;
  } else if (mode === "debrief") {
    gatesPassed = row.debriefGatesPassed ?? null;
    gatesTotal = row.debriefGatesTotal ?? gatesTotal;
  } else if (mode === "rating") {
    gatesPassed = row.ratingGatesPassed ?? null;
    gatesTotal = row.ratingGatesTotal ?? gatesTotal;
  }

  return {
    modelSpec: row.modelSpec,
    displayName: formatModelDisplayName(row.modelSpec),
    providerFamily: classifyProviderFamily(row.modelSpec),
    effort: row.effort || "low",
    harness: row.harness,
    totalCases: row.totalCases,
    coachOkCount: row.coachOkCount,
    passRatePct,
    warmOk: row.warmOk,
    warmTotal: row.warmTotal,
    medianDurationMs: Math.round(row.medianDurationMs),
    p95DurationMs: Math.round(row.p95DurationMs),
    tokensPerApproved:
      row.tokensPerApproved !== null ? Math.round(row.tokensPerApproved) : null,
    totalObservedTokens: Math.round(row.totalObservedTokens),
    avgJudgeScore: row.avgJudgeScore,
    judgeScoredCount: row.judgeScoredCount,
    justifiedReadyCount: row.justifiedReadyCount,
    prematureReadyCount: row.prematureReadyCount,
    gatesPassed,
    gatesTotal,
    ...(row.auditorMetrics ? { auditorMetrics: row.auditorMetrics } : {}),
    ...(row.questionReviewMetrics
      ? { questionReviewMetrics: row.questionReviewMetrics }
      : {}),
    ...(row.referenceHelpMetrics
      ? { referenceHelpMetrics: row.referenceHelpMetrics }
      : {}),
    ...(row.debriefMetrics ? { debriefMetrics: row.debriefMetrics } : {}),
    ...(row.ratingMetrics ? { ratingMetrics: row.ratingMetrics } : {}),
  };
}

function compareForRolePick(
  a: PublishedLeaderboardModel,
  b: PublishedLeaderboardModel,
): number {
  const aAllGates =
    a.gatesTotal !== null && a.gatesPassed === a.gatesTotal ? 1 : 0;
  const bAllGates =
    b.gatesTotal !== null && b.gatesPassed === b.gatesTotal ? 1 : 0;
  if (aAllGates !== bAllGates) return bAllGates - aAllGates;

  const aGateScore = a.gatesPassed ?? -1;
  const bGateScore = b.gatesPassed ?? -1;
  if (aGateScore !== bGateScore) return bGateScore - aGateScore;

  if (Math.abs(a.passRatePct - b.passRatePct) > 0.1) {
    return b.passRatePct - a.passRatePct;
  }

  const aJudge = a.avgJudgeScore ?? 0;
  const bJudge = b.avgJudgeScore ?? 0;
  if (Math.abs(aJudge - bJudge) >= 0.2) {
    return bJudge - aJudge;
  }

  return a.medianDurationMs - b.medianDurationMs;
}

function buildHighlight(
  mode: EvalLeaderboardMode,
  model: PublishedLeaderboardModel,
): string {
  const parts = [`${model.coachOkCount}/${model.totalCases} pass (${model.passRatePct}%)`];
  if (model.gatesPassed !== null && model.gatesTotal !== null) {
    parts.push(`${model.gatesPassed}/${model.gatesTotal} gates`);
  }
  if (
    (mode === "opening" || mode === "checkpoint" || mode === "rollout") &&
    model.avgJudgeScore !== null
  ) {
    parts.push(`Judge ${model.avgJudgeScore}/5`);
  }
  if (model.medianDurationMs > 0) {
    parts.push(`${(model.medianDurationMs / 1000).toFixed(1)}s p50`);
  }
  return parts.join(" · ");
}

function pickRecommendedByRole(
  leaderboards: Record<EvalLeaderboardMode, PublishedLeaderboard>,
): RecommendedRolePick[] {
  const roles: Array<{
    roleId: string;
    roleLabel: string;
    description: string;
    mode: EvalLeaderboardMode;
  }> = [
    {
      roleId: "auditor",
      roleLabel: "Evidence Auditor",
      description:
        "Verifies claim grounding, detects unverified assertions, and prevents coaching hallucinations cleanly at low latency.",
      mode: "auditor",
    },
    {
      roleId: "reference",
      roleLabel: "Promptbook Reference Help",
      description:
        "Looks up language APIs and syntax with strict URL receipt verification and zero spoiler leakage.",
      mode: "reference-help",
    },
    {
      roleId: "reflection",
      roleLabel: "Socratic Reflection & Coaching",
      description:
        "Conducts multi-turn post-attempt reflection dialogs scored across opening, checkpoint, and persona rollouts.",
      mode: "opening",
    },
    {
      roleId: "debrief",
      roleLabel: "Evaluation · Debrief Synthesizer",
      description:
        "Distills strengths, blind spots, and targeted follow-up drills directly from recorded solving milestones.",
      mode: "debrief",
    },
    {
      roleId: "rating",
      roleLabel: "Evaluation · Skill Rating",
      description:
        "Assigns 1–7 rubric scores, algorithmic domain slugs, and complexity verdicts for Glicko/FSRS tracking.",
      mode: "rating",
    },
    {
      roleId: "question-review",
      roleLabel: "Question Review Prep",
      description:
        "Inspects cold-start editor timelines to prepare high-signal reflection questions during intake.",
      mode: "question-review",
    },
  ];

  const families: ModelProviderFamily[] = [
    "open-weights",
    "openai",
    "anthropic",
    "gemini",
  ];

  return roles.map((role) => {
    const board = leaderboards[role.mode];
    const picks: RecommendedRolePickItem[] = [];
    for (const fam of families) {
      const candidates = board.models
        .filter((m) => m.providerFamily === fam && m.totalCases > 0)
        .sort(compareForRolePick);
      const top = candidates[0];
      if (!top) continue;
      picks.push({
        providerFamily: fam,
        providerLabel: PROVIDER_FAMILY_LABELS[fam],
        modelSpec: top.modelSpec,
        displayName: top.displayName,
        passRatePct: top.passRatePct,
        medianDurationMs: top.medianDurationMs,
        tokensPerApproved: top.tokensPerApproved,
        gatesPassed: top.gatesPassed,
        gatesTotal: top.gatesTotal,
        highlight: buildHighlight(role.mode, top),
      });
    }
    return { ...role, picks };
  });
}

export function buildPublishedEvalSnapshot(): PublishedEvalSnapshot {
  const runs = listEvalRuns();
  const leaderboards = {} as Record<EvalLeaderboardMode, PublishedLeaderboard>;
  const distinctModels = new Set<string>();
  const distinctRunIds = new Set<string>();
  let totalFixtureCases = 0;

  for (const mode of PUBLISHED_EVAL_MODES) {
    const rawBoard = getEvalLeaderboard(mode);
    const meta = MODE_META[mode];
    const models = rawBoard.models
      .map((row) => {
        distinctModels.add(formatModelDisplayName(row.modelSpec));
        return sanitizeRow(mode, row);
      })
      .sort(compareForRolePick);

    for (const runId of rawBoard.includedRunIds) {
      distinctRunIds.add(runId);
    }
    totalFixtureCases += rawBoard.totalCases;

    leaderboards[mode] = {
      mode,
      label: meta.label,
      roleLabel: meta.roleLabel,
      title: rawBoard.title,
      description: rawBoard.description,
      totalCases: rawBoard.totalCases,
      includedRunCount: rawBoard.includedRunIds.length,
      gatesTotal: meta.gatesTotal,
      gateLabels: meta.gateLabels,
      models,
    };
  }

  const rawHints = aggregateEvalModelHints(runs, (id) =>
    getEvalRunDetail(id, undefined, { skipTraces: true }),
  );
  const modelHints: PublishedEvalSnapshot["modelHints"] = {};
  for (const key of Object.keys(rawHints).sort()) {
    modelHints[key] = {
      ...rawHints[key],
      sourceRunLabel: "Published benchmark",
    };
  }

  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString().slice(0, 10),
    summary: {
      totalBenchmarkedModels: distinctModels.size,
      totalModes: PUBLISHED_EVAL_MODES.length,
      totalFixtureCases,
      totalAggregatedRuns: distinctRunIds.size,
    },
    recommendedByRole: pickRecommendedByRole(leaderboards),
    leaderboards,
    modelHints,
  };
}

function parseOutFlag(argv: string[]): string {
  const idx = argv.indexOf("--out");
  if (idx >= 0 && argv[idx + 1]) return path.resolve(argv[idx + 1]);
  const eq = argv.find((a) => a.startsWith("--out="));
  if (eq) return path.resolve(eq.slice("--out=".length));
  return path.resolve(process.cwd(), "data/eval-benchmarks.json");
}

const snapshot = buildPublishedEvalSnapshot();
const jsonText = JSON.stringify(snapshot, null, 2) + "\n";

for (const forbidden of [/\/Users\//, /\.local\//]) {
  if (forbidden.test(jsonText)) {
    throw new Error(
      `Refusing to write eval snapshot: matched disallowed pattern ${forbidden}`,
    );
  }
}

const outPath = parseOutFlag(process.argv.slice(2));
writeFileSync(outPath, jsonText, "utf8");
console.log(
  `Wrote ${outPath} (${(Buffer.byteLength(jsonText) / 1024).toFixed(1)} KB): ` +
    `${snapshot.summary.totalBenchmarkedModels} models across ${snapshot.summary.totalModes} modes ` +
    `(${snapshot.summary.totalFixtureCases} total fixture cases, ${Object.keys(snapshot.modelHints).length} hint keys).`,
);
