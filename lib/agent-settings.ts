import { z } from "zod";
import {
  DEFAULT_LANGUAGE,
  languageIdSchema,
  type LanguageId,
} from "./languages";

// Every production harness registers here and resolves the same platform preset.
// Model identifiers/effort values stay provider-neutral; adapters advertise support.
export const agentFeatures = [
  {
    id: "reference",
    role: "java reference",
    label: "Promptbook",
    description: "Look up Java 25 or C++23 APIs and syntax during practice.",
  },
  {
    id: "reflection",
    role: "reflection coach",
    label: "Reflection",
    description: "Discuss your attempt and explore the recording.",
  },
  {
    id: "auditor",
    role: "evidence auditor",
    label: "Evidence verification",
    description:
      "Independently verify reflection and coaching claims against recording receipts.",
  },
  {
    id: "evaluation",
    role: "evaluator",
    label: "Assessment feedback",
    description: "Identify supported strengths and learning opportunities.",
  },
  {
    id: "coaching",
    role: "coach",
    label: "Focused coaching",
    description: "Work through a concept in conversation.",
  },
  {
    id: "planning",
    role: "planner",
    label: "Next activity",
    description: "Choose what to practice and revisit.",
  },
] as const;
export type AgentFeature = (typeof agentFeatures)[number]["id"];
export type AgentRole =
  (typeof agentFeatures)[number]["role"] | "connection check";
export const agentPresets = [
  { value: "low", label: "Low", enabled: true },
  { value: "balanced", label: "Balanced (not tuned yet)", enabled: false },
  { value: "optimal", label: "Optimal (not tuned yet)", enabled: false },
  { value: "thirsty", label: "Thirsty (not tuned yet)", enabled: false },
  { value: "custom", label: "Custom", enabled: true },
] as const;
export const agentChoiceSchema = z
  .object({
    model: z.string().trim().min(1).max(200),
    effort: z.string().trim().min(1).max(40),
  })
  .strict();
export type AgentChoice = z.infer<typeof agentChoiceSchema>;
export const backgroundSettingsSchema = z
  .object({
    solvingAnalysis: z.boolean(),
    preIntakeReview: z.boolean(),
  })
  .strict();
export type BackgroundSettings = z.infer<typeof backgroundSettingsSchema>;
export const defaultBackgroundSettings: BackgroundSettings = {
  solvingAnalysis: true,
  preIntakeReview: true,
};
export function resolveBackgroundSettings(
  settings?: { background?: BackgroundSettings } | null,
): BackgroundSettings {
  return {
    solvingAnalysis:
      settings?.background?.solvingAnalysis ??
      defaultBackgroundSettings.solvingAnalysis,
    preIntakeReview:
      settings?.background?.preIntakeReview ??
      defaultBackgroundSettings.preIntakeReview,
  };
}
export function normalizeBackgroundSettings(
  background?: BackgroundSettings,
): BackgroundSettings | undefined {
  if (!background) return undefined;
  return background.solvingAnalysis ===
    defaultBackgroundSettings.solvingAnalysis &&
    background.preIntakeReview === defaultBackgroundSettings.preIntakeReview
    ? undefined
    : { ...background };
}
export function resolveDefaultLanguage(
  settings?: { defaultLanguage?: LanguageId } | null,
): LanguageId {
  return settings?.defaultLanguage ?? DEFAULT_LANGUAGE;
}
export function normalizeDefaultLanguage(
  language?: LanguageId,
): LanguageId | undefined {
  return !language || language === DEFAULT_LANGUAGE ? undefined : language;
}
export const auditorFallbackPolicySchema = z.enum([
  "match-reflection",
  "baseline",
]);
export type AuditorFallbackPolicy = z.infer<typeof auditorFallbackPolicySchema>;
export function resolveAuditorFallbackPolicy(
  settings?: { auditorFallback?: AuditorFallbackPolicy } | null,
): AuditorFallbackPolicy {
  return settings?.auditorFallback ?? "match-reflection";
}
export function normalizeAuditorFallbackPolicy(
  policy?: AuditorFallbackPolicy,
): AuditorFallbackPolicy | undefined {
  return !policy || policy === "match-reflection" ? undefined : policy;
}
export const agentSettingsSchema = z
  .object({
    version: z.literal(1),
    preset: z.enum(["low", "custom"]),
    features: z
      .object({
        reference: agentChoiceSchema,
        reflection: agentChoiceSchema,
        auditor: agentChoiceSchema,
        evaluation: agentChoiceSchema,
        coaching: agentChoiceSchema,
        planning: agentChoiceSchema,
      })
      .strict(),
    auditorFallback: auditorFallbackPolicySchema.optional(),
    background: backgroundSettingsSchema.optional(),
    defaultLanguage: languageIdSchema.optional(),
  })
  .strict();
export type AgentSettings = z.infer<typeof agentSettingsSchema>;
export type AgentProviderId =
  | "codex"
  | "claude-acp"
  | "agy-acp"
  | "codex-acp"
  | "openai-compat";
export type AgentModel = {
  model: string;
  name: string;
  efforts: string[];
  provider?: AgentProviderId;
  providerLabel?: string;
};
export type EvalModelHint = {
  model: string;
  warmOk: number;
  warmTotal: number;
  approvalRate: number | null;
  judgeScore?: number | null;
  medianDurationMs: number;
  tokensPerApproved: number | null;
  auditPass1Rate: number | null;
  sourceRunLabel: string;
  summaryText: string;
  auditorSummaryText?: string;
  auditorRecall?: number | null;
  auditorFpr?: number | null;
  auditorP50Ms?: number;
  referenceSummaryText?: string;
  referencePassRate?: number | null;
  referenceP50Ms?: number;
  debriefSummaryText?: string;
  debriefPassRate?: number | null;
  debriefP50Ms?: number;
  ratingSummaryText?: string;
  ratingPassRate?: number | null;
  ratingP50Ms?: number;
  evaluationSummaryText?: string;
};

export type QualityTier = "high" | "good" | "fair" | "low";
export type SpeedTier = "fast" | "moderate" | "slow";

export type ModelExpectation = {
  qualityTier: QualityTier;
  qualityLabel: "High" | "Good" | "Fair" | "Low";
  qualityDetail: string;
  qualityScore: number;
  speedTier?: SpeedTier;
  speedLabel?: "Fast" | "Moderate" | "Slow";
  speedDetail?: string;
  p50Ms: number;
  metricText: string;
  compactText: string;
  rawBenchmark?: string;
};

export type FeatureSetExpectation = {
  qualityTier: QualityTier;
  qualityLabel: "High" | "Good" | "Fair" | "Low";
  qualityScore: number;
  speedTier?: SpeedTier;
  speedLabel?: "Fast" | "Moderate" | "Slow";
  benchmarkedRoles: number;
  totalRoles: number;
  timingSummary: string;
  detailText: string;
  compactText: string;
};

const QUALITY_LABELS: Record<QualityTier, ModelExpectation["qualityLabel"]> = {
  high: "High",
  good: "Good",
  fair: "Fair",
  low: "Low",
};

const SPEED_LABELS: Record<SpeedTier, NonNullable<ModelExpectation["speedLabel"]>> = {
  fast: "Fast",
  moderate: "Moderate",
  slow: "Slow",
};

function speedFromMs(
  rawMs: number | undefined,
  fastMaxMs: number,
  moderateMaxMs: number,
): {
  p50Ms: number;
  speedTier?: SpeedTier;
  speedLabel?: NonNullable<ModelExpectation["speedLabel"]>;
  speedDetail?: string;
} {
  if (rawMs === undefined || !Number.isFinite(rawMs) || rawMs <= 0) {
    return { p50Ms: 0 };
  }
  const p50Ms = Math.round(rawMs);
  const speedTier: SpeedTier =
    p50Ms <= fastMaxMs ? "fast" : p50Ms <= moderateMaxMs ? "moderate" : "slow";
  return {
    p50Ms,
    speedTier,
    speedLabel: SPEED_LABELS[speedTier],
    speedDetail: `~${(p50Ms / 1000).toFixed(1)}s`,
  };
}

function tierFromScore(
  score: number,
  highMin: number,
  goodMin: number,
  fairMin: number,
): QualityTier {
  if (score >= highMin) return "high";
  if (score >= goodMin) return "good";
  if (score >= fairMin) return "fair";
  return "low";
}

function buildModelExpectation(
  qualityTier: QualityTier,
  qualityScore: number,
  qualityDetail: string,
  speed: ReturnType<typeof speedFromMs>,
  rawBenchmark?: string,
): ModelExpectation {
  const qualityLabel = QUALITY_LABELS[qualityTier];
  const metricText = speed.speedDetail
    ? `${qualityDetail} · ${speed.speedDetail} p50`
    : qualityDetail;
  const compactText =
    speed.speedLabel && speed.speedDetail
      ? `${qualityLabel} quality (${qualityDetail}) · ${speed.speedLabel} (${speed.speedDetail})`
      : `${qualityLabel} quality (${qualityDetail})`;
  return {
    qualityTier,
    qualityLabel,
    qualityDetail,
    qualityScore: Math.max(0, Math.min(100, Math.round(qualityScore))),
    ...(speed.speedTier ? { speedTier: speed.speedTier } : {}),
    ...(speed.speedLabel ? { speedLabel: speed.speedLabel } : {}),
    ...(speed.speedDetail ? { speedDetail: speed.speedDetail } : {}),
    p50Ms: speed.p50Ms,
    metricText,
    compactText,
    ...(rawBenchmark ? { rawBenchmark } : {}),
  };
}

/**
 * Derive a normalized quality tier, speed tier, and concise summaries from a model's
 * saved eval hint for the requested Cue2Code feature role.
 */
export function expectationForModel(
  hint: EvalModelHint | undefined,
  feature: AgentFeature,
): ModelExpectation | undefined {
  if (!hint) return undefined;

  if (feature === "reflection" || feature === "coaching") {
    const app = hint.approvalRate;
    const judge =
      hint.judgeScore !== undefined &&
      hint.judgeScore !== null &&
      Number.isFinite(hint.judgeScore)
        ? hint.judgeScore
        : null;
    if (app == null && judge == null) return undefined;
    const score =
      app != null && judge != null
        ? Math.round(0.65 * app + 0.35 * (judge / 5) * 100)
        : app != null
          ? app
          : Math.round((judge! / 5) * 100);
    const tier: QualityTier =
      app != null
        ? app >= 90 && (judge == null || judge >= 4.0)
          ? "high"
          : app >= 80 || (app >= 90 && (judge ?? 0) >= 3.5)
            ? "good"
            : app >= 60
              ? "fair"
              : "low"
        : tierFromScore(score, 80, 68, 50);
    const detailParts: string[] = [];
    if (judge != null) detailParts.push(`${judge.toFixed(1)}/5`);
    if (app != null) detailParts.push(`${Math.round(app)}%`);
    const speed = speedFromMs(hint.medianDurationMs, 22_000, 38_000);
    return buildModelExpectation(
      tier,
      score,
      detailParts.join(" · "),
      speed,
      hint.summaryText,
    );
  }

  if (feature === "auditor") {
    const recall = hint.auditorRecall;
    if (recall == null || !Number.isFinite(recall)) return undefined;
    const fpr =
      hint.auditorFpr !== undefined &&
      hint.auditorFpr !== null &&
      Number.isFinite(hint.auditorFpr)
        ? hint.auditorFpr
        : null;
    const score = Math.max(0, Math.round(recall - (fpr ?? 0) * 2));
    const tier: QualityTier =
      recall >= 98 && (fpr ?? 0) <= 3
        ? "high"
        : recall >= 92 && (fpr ?? 0) <= 8
          ? "good"
          : recall >= 80
            ? "fair"
            : "low";
    const detail =
      fpr != null
        ? `${Math.round(recall)}% recall · ${fpr}% FPR`
        : `${Math.round(recall)}% recall`;
    const speed = speedFromMs(hint.auditorP50Ms, 4_000, 8_000);
    return buildModelExpectation(
      tier,
      score,
      detail,
      speed,
      hint.auditorSummaryText ?? hint.summaryText,
    );
  }

  if (feature === "reference") {
    const rate = hint.referencePassRate;
    if (rate == null || !Number.isFinite(rate)) return undefined;
    const score = Math.round(rate);
    const tier = tierFromScore(score, 97, 88, 75);
    const speed = speedFromMs(hint.referenceP50Ms, 3_000, 6_500);
    return buildModelExpectation(
      tier,
      score,
      `${score}%`,
      speed,
      hint.referenceSummaryText ?? hint.summaryText,
    );
  }

  if (feature === "evaluation") {
    const rates = [hint.debriefPassRate, hint.ratingPassRate].filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v),
    );
    if (rates.length === 0) return undefined;
    const score = Math.round(
      rates.reduce((s, v) => s + v, 0) / rates.length,
    );
    const tier = tierFromScore(score, 92, 80, 65);
    const p50s = [hint.debriefP50Ms, hint.ratingP50Ms].filter(
      (v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0,
    );
    const avgMs = p50s.length
      ? p50s.reduce((s, v) => s + v, 0) / p50s.length
      : undefined;
    const speed = speedFromMs(avgMs, 6_000, 12_000);
    return buildModelExpectation(
      tier,
      score,
      `${score}%`,
      speed,
      hint.evaluationSummaryText ??
        hint.debriefSummaryText ??
        hint.ratingSummaryText ??
        hint.summaryText,
    );
  }

  // planning: prefer rating pass rate/p50 when available, otherwise reflection benchmark
  if (hint.ratingPassRate != null && Number.isFinite(hint.ratingPassRate)) {
    const score = Math.round(hint.ratingPassRate);
    const tier = tierFromScore(score, 92, 80, 65);
    const speed = speedFromMs(hint.ratingP50Ms, 2_500, 5_000);
    return buildModelExpectation(
      tier,
      score,
      `${score}%`,
      speed,
      hint.ratingSummaryText ?? hint.summaryText,
    );
  }
  return expectationForModel(hint, "reflection");
}

/**
 * Aggregate per-role expected quality and speed across a 6-feature preset or team profile.
 */
export function summarizeFeatureSetExpectation(
  features: Record<AgentFeature, { model: string }>,
  hints: Record<string, EvalModelHint>,
): FeatureSetExpectation | undefined {
  const byFeature: Partial<Record<AgentFeature, ModelExpectation>> = {};
  const list: ModelExpectation[] = [];
  for (const f of agentFeatures) {
    const choice = features[f.id];
    const exp = choice ? expectationForModel(hints[choice.model], f.id) : undefined;
    if (exp) {
      byFeature[f.id] = exp;
      list.push(exp);
    }
  }
  if (list.length === 0) return undefined;

  const qualityScore = Math.round(
    list.reduce((s, e) => s + e.qualityScore, 0) / list.length,
  );
  const qualityTier = tierFromScore(qualityScore, 90, 80, 65);
  const qualityLabel = QUALITY_LABELS[qualityTier];

  const speedPoints = list
    .map((e) =>
      e.speedTier === "fast" ? 3 : e.speedTier === "moderate" ? 2 : e.speedTier === "slow" ? 1 : 0,
    )
    .filter((v) => v > 0);
  let speedTier: SpeedTier | undefined;
  let speedLabel: FeatureSetExpectation["speedLabel"];
  if (speedPoints.length > 0) {
    const meanSpeed = speedPoints.reduce<number>((s, v) => s + v, 0) / speedPoints.length;
    speedTier = meanSpeed >= 2.4 ? "fast" : meanSpeed >= 1.7 ? "moderate" : "slow";
    speedLabel = SPEED_LABELS[speedTier];
  }

  const timingParts: string[] = [];
  if (byFeature.reflection?.speedDetail) {
    timingParts.push(`${byFeature.reflection.speedDetail} coach`);
  }
  if (byFeature.reference?.speedDetail) {
    timingParts.push(`${byFeature.reference.speedDetail} ref`);
  }
  if (byFeature.auditor?.speedDetail) {
    timingParts.push(`${byFeature.auditor.speedDetail} audit`);
  }
  const timingSummary = timingParts.join(" · ");
  const detailText = timingSummary
    ? `${qualityScore}% avg · ${timingSummary}`
    : `${qualityScore}% avg`;
  const compactText =
    speedLabel && timingSummary
      ? `${qualityLabel} quality (${qualityScore}%) · ${speedLabel} (${timingSummary})`
      : speedLabel
        ? `${qualityLabel} quality (${qualityScore}%) · ${speedLabel}`
        : `${qualityLabel} quality (${qualityScore}%)`;

  return {
    qualityTier,
    qualityLabel,
    qualityScore,
    ...(speedTier ? { speedTier } : {}),
    ...(speedLabel ? { speedLabel } : {}),
    benchmarkedRoles: list.length,
    totalRoles: agentFeatures.length,
    timingSummary,
    detailText,
    compactText,
  };
}

function firstHintedModel(
  candidates: string[],
  hints: Record<string, EvalModelHint>,
): string | undefined {
  return candidates.find((id) => Boolean(hints[id]));
}

/**
 * Summarize expected quality and speed for a connected provider using its vetted
 * low-effort team assignment when saved eval hints exist.
 */
export function summarizeProviderExpectation(
  providerId: string,
  providerName: string,
  hints: Record<string, EvalModelHint>,
): FeatureSetExpectation | undefined {
  let features: Record<AgentFeature, { model: string }> | undefined;

  if (providerId === "agy-acp") {
    const m = firstHintedModel(
      ["agy-acp/gemini-4-hydrogen", "agy-acp/gemini-4-neon", "agy-acp/gemini-4-carbon"],
      hints,
    );
    if (m) {
      features = {
        reference: { model: m },
        reflection: { model: m },
        auditor: { model: m },
        evaluation: { model: m },
        coaching: { model: m },
        planning: { model: m },
      };
    }
  } else if (providerId === "claude-acp") {
    const deep = firstHintedModel(
      ["claude-acp/sonnet", "claude-acp/opus", "claude-acp/claude-fable-5-2", "claude-acp/haiku"],
      hints,
    );
    const fast = firstHintedModel(["claude-acp/haiku", "claude-acp/sonnet"], hints);
    if (deep || fast) {
      const primary = deep ?? fast!;
      const secondary = fast ?? deep!;
      features = {
        reference: { model: secondary },
        reflection: { model: primary },
        auditor: { model: secondary },
        evaluation: { model: primary },
        coaching: { model: primary },
        planning: { model: primary },
      };
    }
  } else if (providerId === "codex" || providerId === "codex-acp") {
    const deep = firstHintedModel(
      ["gpt-6.1-terra", "gpt-6.2-astra", "gpt-6.2-sol"],
      hints,
    );
    const ref = firstHintedModel(
      ["gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol"],
      hints,
    );
    if (deep || ref) {
      const primary = deep ?? ref!;
      features = {
        reference: { model: ref ?? primary },
        reflection: { model: primary },
        auditor: { model: primary },
        evaluation: { model: primary },
        coaching: { model: primary },
        planning: { model: primary },
      };
    }
  } else if (providerId === "openai-compat" && /ollama/i.test(providerName)) {
    const refl = firstHintedModel(
      ["openai-compat/ollama-cloud/glm-5.3-flash", "openai-compat/ollama-cloud/gemma4:31b"],
      hints,
    );
    const coach = firstHintedModel(
      ["openai-compat/ollama-cloud/gemma4:31b", "openai-compat/ollama-cloud/glm-5.3-flash"],
      hints,
    );
    const aud = firstHintedModel(
      ["openai-compat/ollama-cloud/inkling-2-small", "openai-compat/ollama-cloud/glm-5.3-flash"],
      hints,
    );
    const ref = firstHintedModel(
      [
        "openai-compat/ollama-cloud/gpt-oss:120b",
        "openai-compat/ollama-cloud/deepseek-v4.1-flash:1017",
        "openai-compat/ollama-cloud/gemma4:31b",
      ],
      hints,
    );
    const evalM = firstHintedModel(
      ["openai-compat/ollama-cloud/inkling-2-small", "openai-compat/ollama-cloud/gemma4:31b"],
      hints,
    );
    const anyM = refl ?? coach ?? aud ?? ref ?? evalM;
    if (anyM) {
      features = {
        reference: { model: ref ?? anyM },
        reflection: { model: refl ?? anyM },
        auditor: { model: aud ?? anyM },
        evaluation: { model: evalM ?? aud ?? anyM },
        coaching: { model: coach ?? refl ?? anyM },
        planning: { model: refl ?? anyM },
      };
    }
  }

  return features ? summarizeFeatureSetExpectation(features, hints) : undefined;
}
export function lowSettings(model: string): AgentSettings {
  return {
    version: 1,
    preset: "low",
    features: {
      reference: { model, effort: "low" },
      reflection: { model, effort: "low" },
      auditor: { model, effort: "low" },
      evaluation: { model, effort: "low" },
      coaching: { model, effort: "low" },
      planning: { model, effort: "low" },
    },
  };
}
export function resolveAgentChoice(
  settings: AgentSettings,
  role: AgentRole,
  baselineModel: string,
): AgentChoice {
  const feature = agentFeatures.find((f) => f.role === role);
  // Diagnostics use the platform baseline. No implicit escalation or model fallback.
  return settings.preset === "custom" && feature
    ? { ...settings.features[feature.id] }
    : { model: baselineModel, effort: "low" };
}
export function resolveAuditorChoice(
  settings: AgentSettings,
  coachChoice: AgentChoice,
  baselineModel: string,
  explicitOverride?: Partial<AgentChoice>,
): AgentChoice {
  if (explicitOverride) {
    return { ...coachChoice, ...explicitOverride };
  }
  if (settings.preset === "custom") {
    if (settings.features.auditor) {
      return { ...settings.features.auditor };
    }
    return resolveAuditorFallbackPolicy(settings) === "baseline"
      ? { model: baselineModel, effort: "low" }
      : { ...coachChoice };
  }
  // Keep Low preset / unit-test runtime fixture overrides scoped to active coach choice.
  return { ...coachChoice };
}
export function validateAgentChoice(choice: AgentChoice, models: AgentModel[]) {
  const model = models.find((m) => m.model === choice.model);
  if (!model)
    throw new Error(
      `Model ${choice.model} is not in the current model catalog. Choose another model in Agent settings.`,
    );
  if (!model.efforts.includes(choice.effort))
    throw new Error(
      `${model.name} does not advertise ${choice.effort} effort. Choose a supported level in Agent settings.`,
    );
  return choice;
}

export type AgentTeamProfile = {
  id: "openai-low" | "claude-low" | "gemini-low" | "hybrid-eval" | "ollama-eval";
  label: string;
  provider: string;
  philosophy: string;
  recommended?: boolean;
  deepModel: AgentModel;
  fastModel: AgentModel;
  features: AgentSettings["features"];
};

type ProfileProviderKey = "agy-acp" | "claude-acp" | "ollama-cloud" | "codex";

function profileProviderKey(model: string): ProfileProviderKey {
  if (model.startsWith("agy-acp/")) return "agy-acp";
  if (model.startsWith("claude-acp/")) return "claude-acp";
  if (model.startsWith("openai-compat/") || model.startsWith("ollama/")) {
    return "ollama-cloud";
  }
  return "codex";
}

function profileProviderDisplay(key: ProfileProviderKey): string {
  switch (key) {
    case "agy-acp":
      return "Antigravity";
    case "claude-acp":
      return "Claude";
    case "ollama-cloud":
      return "Ollama Cloud";
    case "codex":
      return "Codex";
  }
}

function pickFirstAvailable(
  models: AgentModel[],
  candidates: string[],
): AgentModel | undefined {
  for (const id of candidates) {
    const found = models.find((m) => m.model === id);
    if (found) return found;
  }
  return undefined;
}

function lowChoiceFor(m: AgentModel): AgentChoice {
  return {
    model: m.model,
    effort: m.efforts.includes("low") ? "low" : m.efforts[0] ?? "low",
  };
}

function shortProfileModelName(m: AgentModel): string {
  return m.name
    .replace(/^Claude\s*·\s*/i, "")
    .replace(/^Antigravity\s*·\s*/i, "")
    .replace(/^Ollama Cloud\s*·\s*/i, "")
    .trim();
}

const DEFAULT_PROFILE_PREFERENCE: AgentTeamProfile["id"][] = [
  "hybrid-eval",
  "gemini-low",
  "openai-low",
  "claude-low",
  "ollama-eval",
];

// Role-paired Low-effort team profiles derived from the 8-mode @low benchmark sweep
// (excludes heavy quota/cost-prohibitive flagships; leads with cross-provider Best Balance).
export function availableTeamProfiles(models: AgentModel[]): AgentTeamProfile[] {
  const profiles: AgentTeamProfile[] = [];

  // 1. Cross-Provider Best Balance (Default)
  const hybridCoachCandidates = [
    "agy-acp/gemini-4-hydrogen",
    "gpt-6.1-terra",
    "claude-acp/sonnet",
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "claude-acp/opus",
    "openai-compat/ollama-cloud/gemma4:31b",
    "gpt-6.2-astra",
    "gpt-6-astra",
    "gpt-6.2-sol",
  ];
  const hybridReflection = pickFirstAvailable(models, hybridCoachCandidates);
  const hybridCoaching = pickFirstAvailable(models, hybridCoachCandidates);
  const hybridAuditor = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/inkling-2-small",
    "gpt-6.1-terra",
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/beam",
    "agy-acp/gemini-4-hydrogen",
    "claude-acp/haiku",
    "claude-acp/sonnet",
    "gpt-6.2-sol",
    "gpt-6.1-sol",
  ]);
  const hybridReference = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/gpt-oss:120b",
    "openai-compat/ollama-cloud/deepseek-v4.1-flash:1017",
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "gpt-6-luna",
    "agy-acp/gemini-4-hydrogen",
    "claude-acp/haiku",
    "gpt-6.1-terra",
    "claude-acp/sonnet",
    "gpt-6.2-astra",
    "gpt-6.2-sol",
  ]);
  const hybridEval = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/inkling-2-small",
    "openai-compat/ollama-cloud/gemma4:31b",
    "agy-acp/gemini-4-hydrogen",
    "openai-compat/ollama-cloud/beam",
    "gpt-6.1-terra",
    "claude-acp/sonnet",
    "gpt-6-luna",
    "gpt-6.2-astra",
    "openai-compat/ollama-cloud/glm-5.3-flash",
  ]);
  const hybridPlanning = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "agy-acp/gemini-4-hydrogen",
    "gpt-6.1-terra",
    "claude-acp/sonnet",
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/beam",
    "gpt-6-luna",
    "gpt-6.2-sol",
  ]);
  if (
    hybridReflection &&
    hybridCoaching &&
    hybridAuditor &&
    hybridReference &&
    hybridEval &&
    hybridPlanning
  ) {
    const hybridProviderKeys = [
      ...new Set(
        [
          hybridReflection,
          hybridCoaching,
          hybridAuditor,
          hybridReference,
          hybridEval,
          hybridPlanning,
        ].map((m) => profileProviderKey(m.model)),
      ),
    ];
    if (hybridProviderKeys.length >= 2) {
      const providerLabel = hybridProviderKeys
        .map(profileProviderDisplay)
        .join(" + ");
      const coachName = shortProfileModelName(hybridReflection);
      const audName = shortProfileModelName(hybridAuditor);
      const refName = shortProfileModelName(hybridReference);
      const evalName = shortProfileModelName(hybridEval);
      const planName = shortProfileModelName(hybridPlanning);
      const clauses = [
        `${coachName} for reflection & coaching`,
        audName === evalName
          ? `${audName} for 2.5s 60/60 auditing, debrief & ratings`
          : `${audName} for auditing · ${evalName} for debrief & ratings`,
        `${refName} for fast Promptbook`,
        planName !== coachName && planName !== audName && planName !== evalName
          ? `${planName} for 1.3s planning`
          : null,
      ].filter((c): c is string => Boolean(c));
      profiles.push({
        id: "hybrid-eval",
        label: "Best Balance (Default)",
        provider: providerLabel,
        philosophy: clauses.join(" · "),
        deepModel: hybridReflection,
        fastModel: hybridAuditor,
        features: {
          reference: lowChoiceFor(hybridReference),
          reflection: lowChoiceFor(hybridReflection),
          auditor: lowChoiceFor(hybridAuditor),
          evaluation: lowChoiceFor(hybridEval),
          coaching: lowChoiceFor(hybridCoaching),
          planning: lowChoiceFor(hybridPlanning),
        },
      });
    }
  }

  // 2. Codex Only (gpt-6.1-terra = 60/60 auditor @ 3.3s, 4/4 rollout @ 20.2s, 12/12 debrief @ 11.9s;
  //    gpt-6-luna = 36/36 ref-help @ 4.1s, 1/1 qr-stock 100%M)
  const codexReflection = pickFirstAvailable(models, [
    "gpt-6.1-terra",
    "gpt-6.2-astra",
    "gpt-6-astra",
    "gpt-6.2-sol",
  ]);
  const codexCoaching = pickFirstAvailable(models, [
    "gpt-6.1-terra",
    "gpt-6.2-astra",
    "gpt-6-astra",
    "gpt-6.2-sol",
  ]);
  const codexEval = pickFirstAvailable(models, [
    "gpt-6.1-terra",
    "gpt-6.2-astra",
    "gpt-6-astra",
    "gpt-6-luna",
  ]);
  const codexAuditor = pickFirstAvailable(models, [
    "gpt-6.1-terra",
    "gpt-6.2-sol",
    "gpt-6.1-sol",
    "gpt-6.2-astra",
  ]);
  const codexRef = pickFirstAvailable(models, [
    "gpt-6-luna",
    "gpt-6.1-terra",
    "gpt-6.2-astra",
    "gpt-6.2-sol",
    "gpt-6.1-sol",
  ]);
  const codexPlanning = pickFirstAvailable(models, [
    "gpt-6.1-terra",
    "gpt-6.2-sol",
    "gpt-6.1-sol",
    "gpt-6-luna",
  ]);
  if (
    codexReflection &&
    codexCoaching &&
    codexEval &&
    codexAuditor &&
    codexRef &&
    codexPlanning &&
    (codexReflection.model === "gpt-6.1-terra" ||
      new Set([codexReflection.model, codexRef.model, codexAuditor.model]).size >=
        2)
  ) {
    const deepName = shortProfileModelName(codexReflection);
    const refName = shortProfileModelName(codexRef);
    const audName = shortProfileModelName(codexAuditor);
    const philosophy =
      codexReflection.model === codexRef.model &&
      codexReflection.model === codexAuditor.model
        ? `${deepName} across all 6 roles (60/60 auditor @ 3.3s, 4/4 rollout @ 20.2s & 12/12 debrief)`
        : codexReflection.model === codexAuditor.model &&
            codexReflection.model !== codexRef.model
          ? `${deepName} for reflection, coaching, 60/60 auditing, debrief, ratings & planning · ${refName} for fast Promptbook (4.1s p50)`
          : `${deepName} for reflection, evaluation & coaching · ${audName !== refName ? `${audName} for auditing · ` : ""}${refName} for Promptbook & planning`;
    profiles.push({
      id: "openai-low",
      label: "Codex Team (Low)",
      provider: "Codex · ChatGPT",
      philosophy,
      deepModel: codexReflection,
      fastModel: codexAuditor,
      features: {
        reference: lowChoiceFor(codexRef),
        reflection: lowChoiceFor(codexReflection),
        auditor: lowChoiceFor(codexAuditor),
        evaluation: lowChoiceFor(codexEval),
        coaching: lowChoiceFor(codexCoaching),
        planning: lowChoiceFor(codexPlanning),
      },
    });
  }

  // 3. Claude Only (Sonnet = 5/5 opening, 6/6 checkpoint 4.67, 4/4 rollout justified, 9/9 QR 76.5s,
  //    5/5 debrief & rating; Haiku = 60/60 0% FPR auditor & 36/36 @ 5.4s Promptbook)
  const claudeReflection = pickFirstAvailable(models, [
    "claude-acp/sonnet",
    "claude-acp/opus",
    "claude-acp/claude-fable-5-2",
    "claude-acp/haiku",
    "claude-acp/claude-sonnet-5",
  ]);
  const claudeCoaching = pickFirstAvailable(models, [
    "claude-acp/sonnet",
    "claude-acp/opus",
    "claude-acp/claude-fable-5-2",
    "claude-acp/haiku",
    "claude-acp/claude-sonnet-5",
  ]);
  const claudeAuditor = pickFirstAvailable(models, [
    "claude-acp/haiku",
    "claude-acp/sonnet",
    "claude-acp/opus",
    "claude-acp/claude-sonnet-5",
  ]);
  const claudeRef = pickFirstAvailable(models, [
    "claude-acp/haiku",
    "claude-acp/sonnet",
    "claude-acp/opus",
    "claude-acp/claude-sonnet-5",
  ]);
  const claudeEval = pickFirstAvailable(models, [
    "claude-acp/sonnet",
    "claude-acp/opus",
    "claude-acp/claude-fable-5-2",
    "claude-acp/haiku",
    "claude-acp/claude-sonnet-5",
  ]);
  const claudePlanning = pickFirstAvailable(models, [
    "claude-acp/sonnet",
    "claude-acp/haiku",
    "claude-acp/opus",
    "claude-acp/claude-sonnet-5",
  ]);
  if (
    claudeReflection &&
    claudeCoaching &&
    claudeAuditor &&
    claudeRef &&
    claudeEval &&
    claudePlanning
  ) {
    const reflName = shortProfileModelName(claudeReflection);
    const audName = shortProfileModelName(claudeAuditor);
    const evalName = shortProfileModelName(claudeEval);
    const philosophy =
      claudeReflection.model === claudeAuditor.model &&
      claudeReflection.model === claudeEval.model
        ? `${reflName} across all 6 roles (5/5 opening, 6/6 checkpoint, 9/9 QR & 5/5 debrief/ratings)`
        : claudeReflection.model === claudeEval.model &&
            claudeAuditor.model !== claudeReflection.model
          ? `${reflName} for reflection, coaching, 5/5 debrief/ratings & planning · ${audName} for 60/60 auditing & 5.4s Promptbook`
          : `${reflName} for reflection & coaching · ${audName} for auditing & Promptbook · ${evalName} for debrief & ratings`;
    profiles.push({
      id: "claude-low",
      label: "Claude Team (Low)",
      provider: "Claude SDK · ACP",
      philosophy,
      deepModel: claudeReflection,
      fastModel: claudeAuditor,
      features: {
        reference: lowChoiceFor(claudeRef),
        reflection: lowChoiceFor(claudeReflection),
        auditor: lowChoiceFor(claudeAuditor),
        evaluation: lowChoiceFor(claudeEval),
        coaching: lowChoiceFor(claudeCoaching),
        planning: lowChoiceFor(claudePlanning),
      },
    });
  }

  // 4. Gemini Only via Antigravity ACP (Gemini 4 Hydrogen dominates Neon & Carbon across all 8 modes)
  const geminiPrimary = pickFirstAvailable(models, [
    "agy-acp/gemini-4-hydrogen",
    "agy-acp/gemini-4-neon",
    "agy-acp/gemini-4-carbon",
  ]);
  if (geminiPrimary) {
    const primaryName = shortProfileModelName(geminiPrimary);
    const primaryChoice = lowChoiceFor(geminiPrimary);
    profiles.push({
      id: "gemini-low",
      label: "Gemini Team (Low)",
      provider: "Antigravity · ACP",
      philosophy: `${primaryName} across all 6 roles (5/5 opening, 4.75 rollout, 60/60 auditor @ 5.1s, 42.5s QR & 5/5 debrief/ratings)`,
      deepModel: geminiPrimary,
      fastModel: geminiPrimary,
      features: {
        reference: { ...primaryChoice },
        reflection: { ...primaryChoice },
        auditor: { ...primaryChoice },
        evaluation: { ...primaryChoice },
        coaching: { ...primaryChoice },
        planning: { ...primaryChoice },
      },
    });
  }

  // 5. Ollama Cloud Low-Cost Only (excludes quota/cost-prohibitive flagships)
  const ollamaReflection = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/beam",
  ]);
  const ollamaCoaching = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/beam",
  ]);
  const ollamaAuditor = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/inkling-2-small",
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/beam",
  ]);
  const ollamaReference = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/gpt-oss:120b",
    "openai-compat/ollama-cloud/deepseek-v4.1-flash:1017",
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/beam",
  ]);
  const ollamaEval = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/inkling-2-small",
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/beam",
    "openai-compat/ollama-cloud/glm-5.3-flash",
  ]);
  const ollamaPlanning = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/beam",
  ]);
  if (
    ollamaReflection &&
    ollamaCoaching &&
    ollamaAuditor &&
    ollamaReference &&
    ollamaEval &&
    ollamaPlanning
  ) {
    const distinctOllamaCount = new Set([
      ollamaReflection.model,
      ollamaCoaching.model,
      ollamaAuditor.model,
      ollamaReference.model,
      ollamaEval.model,
    ]).size;
    if (distinctOllamaCount >= 2) {
      const reflName = shortProfileModelName(ollamaReflection);
      const coachName = shortProfileModelName(ollamaCoaching);
      const audName = shortProfileModelName(ollamaAuditor);
      const refName = shortProfileModelName(ollamaReference);
      const evalName = shortProfileModelName(ollamaEval);
      const clauses = [
        `${reflName} for rollout reflection & 1.3s planning`,
        audName === evalName
          ? `${audName} for 2.5s 60/60 auditing, debrief & ratings`
          : `${audName} for auditing · ${evalName} for debrief & ratings`,
        refName === coachName
          ? `${coachName} for Promptbook & coaching`
          : `${coachName} for coaching · ${refName} for fast Promptbook`,
      ];
      profiles.push({
        id: "ollama-eval",
        label: "Ollama Cloud Team (Low)",
        provider: "Ollama Cloud · Low-Cost",
        philosophy: clauses.join(" · "),
        deepModel: ollamaReflection,
        fastModel: ollamaAuditor,
        features: {
          reference: lowChoiceFor(ollamaReference),
          reflection: lowChoiceFor(ollamaReflection),
          auditor: lowChoiceFor(ollamaAuditor),
          evaluation: lowChoiceFor(ollamaEval),
          coaching: lowChoiceFor(ollamaCoaching),
          planning: lowChoiceFor(ollamaPlanning),
        },
      });
    }
  }

  // Mark a single recommended default profile (Best Balance when multi-provider, else top single-provider).
  for (const preferredId of DEFAULT_PROFILE_PREFERENCE) {
    const match = profiles.find((p) => p.id === preferredId);
    if (match) {
      match.recommended = true;
      break;
    }
  }

  return profiles;
}

export function recommendedDefaultProfile(
  models: AgentModel[],
): AgentTeamProfile | undefined {
  const profiles = availableTeamProfiles(models);
  return profiles.find((p) => p.recommended) ?? profiles[0];
}

export function recommendedDefaultSettings(
  models: AgentModel[],
  baselineModel: string,
): AgentSettings {
  const rec = recommendedDefaultProfile(models);
  if (!rec) return lowSettings(baselineModel);
  return {
    version: 1,
    preset: "custom",
    features: structuredClone(rec.features),
  };
}
