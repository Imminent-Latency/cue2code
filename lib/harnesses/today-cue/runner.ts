import { z } from "zod";
import { throwIfAborted } from "../../agent-abort";
import { agent, type AgentRuntime } from "../../agent-runtime";
import type { AgentChoice } from "../../agent-settings";
import type { LanguageId } from "../../languages";
import {
  didCoachLeakSelectionTarget,
  type DirectorPreferences,
  type DomainId,
  type PrescriptionIntent,
} from "../../skill-ratings";
import { buildTodayCuePolicy } from "./policy";
import {
  normalizeTodayCueOutput,
  todayCueModelSchema,
  type TodayCueOutput,
} from "./schema";

export type TodayCueRatingsSummary = {
  revealed: boolean;
  prescribedGradedCount: number;
  calibrationTarget: number;
  globalMu: number;
  strongestDomains: Array<{ id: DomainId; label: string; score: number }>;
  weakestDomains: Array<{ id: DomainId; label: string; score: number; rusty: boolean }>;
  dueConcepts: Array<{ slug: string; label: string; domain: DomainId; retrievability: number | null }>;
  timeCalibration: string;
  spaceCalibration: string;
};

export type TodayCueInput = {
  mode?: "opening" | "reply";
  timeOfDay?: "morning" | "afternoon" | "evening";
  continuation?: {
    title: string;
    slug: string;
    reason: string;
    gateReason: string;
  } | null;
  message: string;
  language: LanguageId;
  choice: Partial<AgentChoice>;
  currentIntent: PrescriptionIntent;
  currentPreferences: DirectorPreferences;
  currentProblemSlug?: string;
  currentPrescription?: {
    title: string;
    slug: string;
    difficulty: string;
    minutes: number;
    kind: "new-challenge" | "revisit";
    targetFacet?: "implementation" | "selection";
    targetDomain?: DomainId;
    spoilerRevealed: boolean;
  };
  ratingsSummary: TodayCueRatingsSummary;
  activeMemories: Array<{ id: string; text: string }>;
  recentAttempts: Array<{
    id: string;
    title: string;
    slug: string;
    difficulty: string;
    language: string;
    verdict: string | null;
    createdAt: number;
  }>;
  history: Array<{ role: "user" | "assistant"; text: string }>;
};

export type TodayCueDeps = {
  runtime?: Pick<AgentRuntime, "run">;
};

export type TodayCueResult = {
  reply: string;
  override: TodayCueOutput["override"];
  proposedPreference: TodayCueOutput["proposedPreference"];
  surfaces: TodayCueOutput["surfaces"];
  spoilerLeaked: boolean;
  rewritten: boolean;
};

export async function runTodayCue(
  input: TodayCueInput,
  deps?: TodayCueDeps,
): Promise<TodayCueResult> {
  const runtime = deps?.runtime ?? agent();
  const outputJsonSchema = z.toJSONSchema(todayCueModelSchema);
  const runTurn = async (policy: string, payload: unknown) => {
    throwIfAborted();
    const res = await runtime.run(
      "planner",
      policy,
      payload,
      outputJsonSchema,
      undefined,
      input.choice,
      {
        language: input.language,
        disableResearch: true,
        skipEvidenceAudit: true,
        maxToolRounds: 0,
        validateOutput: (v) => {
          normalizeTodayCueOutput(v);
        },
      },
    );
    throwIfAborted();
    return normalizeTodayCueOutput(res.value);
  };

  const mode = input.mode ?? "reply";
  const payload = {
    mode,
    timeOfDay: input.timeOfDay ?? null,
    continuation: input.continuation ?? null,
    message: input.message,
    currentPrescription: input.currentPrescription ?? null,
    currentIntent: input.currentIntent,
    currentPreferences: input.currentPreferences,
    currentProblemSlug: input.currentProblemSlug ?? null,
    ratingsSummary: input.ratingsSummary,
    activeMemories: input.activeMemories,
    recentAttempts: input.recentAttempts,
    history: input.history,
  };

  let parsed = await runTurn(buildTodayCuePolicy({ mode }), payload);
  const spoilerActive =
    input.currentIntent.targetFacet === "selection" &&
    !input.currentPrescription?.spoilerRevealed &&
    (mode === "opening" || !parsed.override?.domainOverride);

  const textForLeakCheck = (out: TodayCueOutput) => [
    out.reply,
    ...out.surfaces.quickActions.map((a) =>
      a.kind === "prompt" ? `${a.label} ${a.prompt}` : a.label,
    ),
  ];

  let leaked = spoilerActive
    ? didCoachLeakSelectionTarget(textForLeakCheck(parsed), input.currentIntent.targetDomain)
    : false;
  let rewritten = false;

  if (leaked) {
    parsed = await runTurn(
      buildTodayCuePolicy({
        mode,
        antiSpoilerCorrection: { targetDomain: input.currentIntent.targetDomain },
      }),
      {
        ...payload,
        previousDraft: parsed,
      },
    );
    leaked = didCoachLeakSelectionTarget(
      textForLeakCheck(parsed),
      input.currentIntent.targetDomain,
    );
    rewritten = true;
  }

  const validatedOverride =
    mode === "opening"
      ? undefined
      : parsed.override
        ? {
            ...parsed.override,
            excludeSlug: parsed.override.excludeSlug ?? input.currentProblemSlug,
          }
        : undefined;

  return {
    reply: parsed.reply,
    override: validatedOverride,
    proposedPreference: mode === "opening" ? undefined : parsed.proposedPreference,
    surfaces: parsed.surfaces,
    spoilerLeaked: leaked,
    rewritten,
  };
}
