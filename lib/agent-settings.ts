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
