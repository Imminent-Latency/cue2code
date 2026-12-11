import type { EvalModelHint } from "./agent-settings";
import type {
  EvalAuditorMetrics,
  EvalDebriefMetrics,
  EvalHarness,
  EvalLeaderboardMode,
  EvalQuestionReviewMetrics,
  EvalRatingMetrics,
  EvalReferenceHelpMetrics,
} from "./eval-suite-types";
import rawSnapshot from "../data/eval-benchmarks.json" with { type: "json" };

export const PUBLISHED_EVAL_MODES: readonly EvalLeaderboardMode[] = [
  "auditor",
  "question-review",
  "reference-help",
  "debrief",
  "rating",
  "opening",
  "checkpoint",
  "rollout",
] as const;

export type ModelProviderFamily =
  | "open-weights"
  | "openai"
  | "anthropic"
  | "gemini"
  | "other";

export type PublishedLeaderboardModel = {
  modelSpec: string;
  displayName: string;
  providerFamily: ModelProviderFamily;
  effort: string;
  harness: EvalHarness;
  totalCases: number;
  coachOkCount: number;
  passRatePct: number;
  warmOk: number;
  warmTotal: number;
  medianDurationMs: number;
  p95DurationMs: number;
  tokensPerApproved: number | null;
  totalObservedTokens: number;
  avgJudgeScore: number | null;
  judgeScoredCount: number;
  justifiedReadyCount: number;
  prematureReadyCount: number;
  gatesPassed: number | null;
  gatesTotal: number | null;
  auditorMetrics?: EvalAuditorMetrics;
  questionReviewMetrics?: EvalQuestionReviewMetrics;
  referenceHelpMetrics?: EvalReferenceHelpMetrics;
  debriefMetrics?: EvalDebriefMetrics;
  ratingMetrics?: EvalRatingMetrics;
};

export type PublishedLeaderboard = {
  mode: EvalLeaderboardMode;
  label: string;
  roleLabel: string;
  title: string;
  description: string;
  totalCases: number;
  includedRunCount: number;
  gatesTotal: number | null;
  gateLabels: string[];
  models: PublishedLeaderboardModel[];
};

export type RecommendedRolePickItem = {
  providerFamily: ModelProviderFamily;
  providerLabel: string;
  modelSpec: string;
  displayName: string;
  passRatePct: number;
  medianDurationMs: number;
  tokensPerApproved: number | null;
  gatesPassed: number | null;
  gatesTotal: number | null;
  highlight: string;
};

export type RecommendedRolePick = {
  roleId: string;
  roleLabel: string;
  description: string;
  mode: EvalLeaderboardMode;
  picks: RecommendedRolePickItem[];
};

export type PublishedEvalSnapshot = {
  schemaVersion: 1;
  generatedAt: string;
  summary: {
    totalBenchmarkedModels: number;
    totalModes: number;
    totalFixtureCases: number;
    totalAggregatedRuns: number;
  };
  recommendedByRole: RecommendedRolePick[];
  leaderboards: Record<EvalLeaderboardMode, PublishedLeaderboard>;
  modelHints: Record<string, EvalModelHint>;
};

export const PROVIDER_FAMILY_LABELS: Record<ModelProviderFamily, string> = {
  "open-weights": "Open Weights",
  openai: "OpenAI",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
  other: "Other",
};

export function classifyProviderFamily(modelSpec: string): ModelProviderFamily {
  const normalized = modelSpec.trim().toLowerCase();
  if (
    normalized.startsWith("ollama/") ||
    normalized.startsWith("openai-compat/ollama-cloud/") ||
    normalized.startsWith("openai-compat/ollama/")
  ) {
    return "open-weights";
  }
  if (
    normalized.startsWith("claude-acp/") ||
    normalized.startsWith("claude-") ||
    normalized.includes("anthropic/")
  ) {
    return "anthropic";
  }
  if (
    normalized.startsWith("agy-acp/") ||
    normalized.startsWith("gemini-") ||
    normalized.includes("google/")
  ) {
    return "gemini";
  }
  if (
    normalized.startsWith("gpt-") ||
    normalized.startsWith("o1") ||
    normalized.startsWith("o3") ||
    normalized.startsWith("o4") ||
    normalized.startsWith("codex")
  ) {
    return "openai";
  }
  return "other";
}

export function formatModelDisplayName(modelSpec: string): string {
  return modelSpec
    .trim()
    .replace(/^openai-compat\/ollama-cloud\//, "")
    .replace(/^ollama\//, "")
    .replace(/^claude-acp\//, "")
    .replace(/^agy-acp\//, "");
}

export function getPublishedEvalSnapshot(): PublishedEvalSnapshot {
  return rawSnapshot as unknown as PublishedEvalSnapshot;
}

export function getPublishedLeaderboard(
  mode: EvalLeaderboardMode,
): PublishedLeaderboard {
  return getPublishedEvalSnapshot().leaderboards[mode];
}

export function getPublishedModelHints(): Record<string, EvalModelHint> {
  return getPublishedEvalSnapshot().modelHints ?? {};
}
