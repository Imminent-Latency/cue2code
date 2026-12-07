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
    description: "Look up Java 25 or C++26 APIs and syntax during practice.",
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
  debriefSummaryText?: string;
  ratingSummaryText?: string;
  evaluationSummaryText?: string;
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
  id: "openai-low" | "claude-low" | "gemini-low" | "hybrid-eval" | "ollama-eval";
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

function shortProfileModelName(m: AgentModel): string {
  return m.name
    .replace(/^Claude\s*·\s*/i, "")
    .replace(/^Antigravity\s*·\s*/i, "")
    .replace(/^Ollama Cloud\s*·\s*/i, "")
    .trim();
}

// Role-paired Low-effort team profiles: assigns the empirically highest quality × speed
// model per feature within each single provider (Codex, Claude, Ollama Cloud) plus a
// cross-provider mixed team when multiple providers are available.
export function availableTeamProfiles(models: AgentModel[]): AgentTeamProfile[] {
  const profiles: AgentTeamProfile[] = [];

  // 1. Codex Only (gpt-6.1-terra = 60/60 auditor @ 3.3s, 4/4 rollout @ 20.2s, 12/12 debrief @ 11.9s;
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
    new Set([codexReflection.model, codexRef.model, codexAuditor.model]).size >= 2
  ) {
    const deepName = shortProfileModelName(codexReflection);
    const refName = shortProfileModelName(codexRef);
    const philosophy =
      codexReflection.model === codexAuditor.model &&
      codexReflection.model !== codexRef.model
        ? `${deepName} for reflection, coaching, 60/60 auditing, debrief, ratings & planning · ${refName} for fast Promptbook (${refName} 4.1s p50)`
        : `${deepName} for reflection, evaluation & coaching · ${refName} for auditor verification, Promptbook & planning`;
    profiles.push({
      id: "openai-low",
      label: "Codex Team (Low)",
      provider: "Codex · ChatGPT",
      philosophy,
      deepModel: codexReflection,
      fastModel: codexRef,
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

  // 2. Claude Only (Opus 5.5 = J 4.75 coaching & reflection; Haiku 5.5 = 60/60 0% FPR auditor +
  //    36/36 @ 4.5s Promptbook + 5/5 opening; Sonnet 5.5 = 12/12 debrief @ 13.4s + 13/14 rating @ 3.8s)
  const claudeReflection = pickFirstAvailable(models, [
    "claude-acp/opus",
    "claude-acp/haiku",
    "claude-acp/fable",
    "claude-acp/claude-opus-5",
  ]);
  const claudeCoaching = pickFirstAvailable(models, [
    "claude-acp/opus",
    "claude-acp/haiku",
    "claude-acp/fable",
    "claude-acp/claude-opus-5",
  ]);
  const claudeAuditor = pickFirstAvailable(models, [
    "claude-acp/haiku",
    "claude-acp/opus",
    "claude-acp/sonnet",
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
    const distinctClaudeCount = new Set([
      claudeReflection.model,
      claudeAuditor.model,
      claudeRef.model,
      claudeEval.model,
    ]).size;
    if (distinctClaudeCount >= 2) {
      const reflName = shortProfileModelName(claudeReflection);
      const audName = shortProfileModelName(claudeAuditor);
      const evalName = shortProfileModelName(claudeEval);
      const philosophy =
        claudeAuditor.model === claudeRef.model &&
        claudeAuditor.model !== claudeEval.model
          ? `${reflName} for reflection & coaching · ${audName} for 60/60 auditing & Promptbook · ${evalName} for debrief, ratings & planning`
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
  }

  // 2b. Gemini Only via Antigravity ACP (Google AI Ultra / Pro)
  const geminiDeep = pickFirstAvailable(models, [
    "agy-acp/gemini-4-neon",
    "agy-acp/gemini-4-carbon",
    "agy-acp/gemini-4-hydrogen",
  ]);
  const geminiFast = pickFirstAvailable(models, [
    "agy-acp/gemini-4-hydrogen",
    "agy-acp/gemini-4-carbon",
    "agy-acp/gemini-4-neon",
  ]);
  if (
    geminiDeep &&
    geminiFast &&
    new Set([geminiDeep.model, geminiFast.model]).size >= 2
  ) {
    const deepName = shortProfileModelName(geminiDeep);
    const fastName = shortProfileModelName(geminiFast);
    profiles.push({
      id: "gemini-low",
      label: "Gemini Team (Low)",
      provider: "Antigravity · ACP",
      philosophy: `${deepName} for reflection, coaching, auditing & debrief · ${fastName} for fast Promptbook & planning`,
      deepModel: geminiDeep,
      fastModel: geminiFast,
      features: {
        reference: lowChoiceFor(geminiFast),
        reflection: lowChoiceFor(geminiDeep),
        auditor: lowChoiceFor(geminiDeep),
        evaluation: lowChoiceFor(geminiDeep),
        coaching: lowChoiceFor(geminiDeep),
        planning: lowChoiceFor(geminiFast),
      },
    });
  }

  // 3. Ollama Cloud Only (GLM-5.3 = 4/4 rollout & 14/14 rating @ 1.3s; Gemma 4 = 5/5 opening,
  //    6/6 checkpoint J=4.67, 12/12 debrief @ 6.9s, 36/36 Promptbook @ 2.5s;
  //    Inkling-2-Small = 60/60 0% FPR auditor @ 2.5s)
  const ollamaReflection = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/beam",
    "openai-compat/ollama-cloud/gemma4:31b",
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
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/beam",
  ]);
  const ollamaEval = pickFirstAvailable(models, [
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
      const audName = shortProfileModelName(ollamaAuditor);
      const coachEvalName = shortProfileModelName(ollamaReference);
      profiles.push({
        id: "ollama-eval",
        label: "Ollama Cloud Team (Low)",
        provider: "Ollama Cloud · All-Fast",
        philosophy: `${reflName} for rollout reflection & 1.3s planning · ${audName} for 60/60 auditing · ${coachEvalName} for Promptbook, coaching & debrief`,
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

  // 4. Mixed Cross-Provider (Flagship reflection/coaching + Ollama Cloud sub-3s sub-harnesses)
  const hybridDeep = pickFirstAvailable(models, [
    "gpt-6.1-terra",
    "claude-acp/opus",
    "gpt-6.2-astra",
    "gpt-6-astra",
    "gpt-6.2-sol",
  ]);
  const hybridAuditor = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/inkling-2-small",
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/beam",
  ]);
  const hybridReference = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/beam",
  ]);
  const hybridEval = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/beam",
    "openai-compat/ollama-cloud/glm-5.3-flash",
  ]);
  const hybridPlanning = pickFirstAvailable(models, [
    "openai-compat/ollama-cloud/glm-5.3-flash",
    "openai-compat/ollama-cloud/gemma4:31b",
    "openai-compat/ollama-cloud/beam",
  ]);
  if (
    hybridDeep &&
    hybridAuditor &&
    hybridReference &&
    hybridEval &&
    hybridPlanning
  ) {
    const deepChoice = lowChoiceFor(hybridDeep);
    const providerLabel = hybridDeep.model.startsWith("claude-acp/")
      ? "Claude + Ollama Cloud"
      : "Codex + Ollama Cloud";
    const deepName = shortProfileModelName(hybridDeep);
    const audName = shortProfileModelName(hybridAuditor);
    const refEvalName = shortProfileModelName(hybridReference);
    const planName = shortProfileModelName(hybridPlanning);
    profiles.push({
      id: "hybrid-eval",
      label: "Eval-Tuned Mixed (Low)",
      provider: providerLabel,
      philosophy: `${deepName} for reflection & coaching · ${audName} for 2.5s 60/60 auditing · ${refEvalName} for Promptbook & debrief · ${planName} for 1.3s ratings & planning`,
      deepModel: hybridDeep,
      fastModel: hybridAuditor,
      features: {
        reference: lowChoiceFor(hybridReference),
        reflection: { ...deepChoice },
        auditor: lowChoiceFor(hybridAuditor),
        evaluation: lowChoiceFor(hybridEval),
        coaching: { ...deepChoice },
        planning: lowChoiceFor(hybridPlanning),
      },
    });
  }

  return profiles;
}
