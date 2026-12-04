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
    label: "Reference help",
    description: "Look up Java 25 or C++26 APIs and syntax during an assessment.",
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
  medianDurationMs: number;
  tokensPerApproved: number | null;
  auditPass1Rate: number | null;
  sourceRunLabel: string;
  summaryText: string;
  auditorSummaryText?: string;
  auditorRecall?: number | null;
  auditorFpr?: number | null;
  auditorP50Ms?: number;
};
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
  id: "openai-low" | "claude-low";
  label: string;
  provider: string;
  philosophy: string;
  deepModel: AgentModel;
  fastModel: AgentModel;
  features: AgentSettings["features"];
};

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

// Role-paired Low-effort team profiles: flagship model at Low effort for
// nuanced pedagogical judgment (reflection, evaluation, coaching), paired with
// fast workhorse model at Low effort for timed Java lookups and catalog planning.
export function availableTeamProfiles(models: AgentModel[]): AgentTeamProfile[] {
  const specs: Array<{
    id: AgentTeamProfile["id"];
    label: string;
    provider: string;
    philosophy: string;
    deepCandidates: string[];
    fastCandidates: string[];
  }> = [
    {
      id: "openai-low",
      label: "OpenAI Team (Low)",
      provider: "Codex · ChatGPT",
      philosophy:
        "Astra for reflection, evaluation & coaching · Sol for auditor verification, reference help & next-problem planning",
      deepCandidates: ["gpt-6.2-astra", "gpt-6-astra"],
      fastCandidates: ["gpt-6.2-sol", "gpt-6.1-sol"],
    },
    {
      id: "claude-low",
      label: "Claude Team (Low)",
      provider: "Claude SDK · ACP",
      philosophy:
        "Opus 5.5 for reflection, evaluation & coaching · Sonnet 5.5 for auditor verification, reference help & next-problem planning",
      deepCandidates: ["claude-acp/opus", "claude-acp/fable", "claude-acp/claude-opus-5"],
      fastCandidates: ["claude-acp/sonnet", "claude-acp/haiku", "claude-acp/claude-sonnet-5"],
    },
  ];

  const profiles: AgentTeamProfile[] = [];
  for (const spec of specs) {
    const deepModel = pickFirstAvailable(models, spec.deepCandidates);
    const fastModel = pickFirstAvailable(models, spec.fastCandidates);
    if (!deepModel || !fastModel) continue;
    const deep = lowChoiceFor(deepModel);
    const fast = lowChoiceFor(fastModel);
    profiles.push({
      id: spec.id,
      label: spec.label,
      provider: spec.provider,
      philosophy: spec.philosophy,
      deepModel,
      fastModel,
      features: {
        reference: { ...fast },
        reflection: { ...deep },
        auditor: { ...fast },
        evaluation: { ...deep },
        coaching: { ...deep },
        planning: { ...fast },
      },
    });
  }
  return profiles;
}
