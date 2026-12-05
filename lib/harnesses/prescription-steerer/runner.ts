import { z } from "zod";
import { throwIfAborted } from "../../agent-abort";
import { agent, type AgentRuntime } from "../../agent-runtime";
import type { AgentChoice } from "../../agent-settings";
import type { LanguageId } from "../../languages";
import {
  didCoachLeakSelectionTarget,
  type DirectorPreferences,
  type PrescriptionIntent,
} from "../../skill-ratings";
import { buildPrescriptionSteererPolicy } from "./policy";
import {
  normalizePrescriptionSteererOutput,
  prescriptionSteererModelSchema,
  type PrescriptionSteererOutput,
} from "./schema";

export type SteerPrescriptionInput = {
  message: string;
  currentIntent: PrescriptionIntent;
  currentPreferences: DirectorPreferences;
  currentProblemSlug?: string;
  language: LanguageId;
  choice: Partial<AgentChoice>;
};

export type SteerPrescriptionDeps = {
  runtime?: Pick<AgentRuntime, "run">;
};

export type SteerPrescriptionResult = {
  reply: string;
  override: PrescriptionSteererOutput["override"];
  proposedPreference: PrescriptionSteererOutput["proposedPreference"];
  spoilerLeaked: boolean;
  rewritten: boolean;
};

/**
 * Runs the prescription-steerer harness: single structured turn with research and
 * evidence-audit disabled, deterministic schema normalization, and an automatic
 * single-pass anti-spoiler rewrite if a hidden selection target leaks in prose.
 */
export async function steerPrescription(
  input: SteerPrescriptionInput,
  deps?: SteerPrescriptionDeps,
): Promise<SteerPrescriptionResult> {
  const runtime = deps?.runtime ?? agent();
  const outputJsonSchema = z.toJSONSchema(prescriptionSteererModelSchema);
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
          normalizePrescriptionSteererOutput(v);
        },
      },
    );
    throwIfAborted();
    return normalizePrescriptionSteererOutput(res.value);
  };

  const payload = {
    message: input.message,
    currentIntent: input.currentIntent,
    currentPreferences: input.currentPreferences,
    currentProblemSlug: input.currentProblemSlug,
  };

  let parsed = await runTurn(buildPrescriptionSteererPolicy(), payload);
  let leaked = didCoachLeakSelectionTarget(
    [parsed.reply],
    input.currentIntent.targetDomain,
  );
  let rewritten = false;

  if (
    leaked &&
    input.currentIntent.targetFacet === "selection" &&
    !parsed.override?.domainOverride
  ) {
    const rewriteResult = await runTurn(
      buildPrescriptionSteererPolicy({
        antiSpoilerCorrection: { targetDomain: input.currentIntent.targetDomain },
      }),
      {
        ...payload,
        previousDraft: parsed,
      },
    );
    parsed = rewriteResult;
    leaked = didCoachLeakSelectionTarget(
      [parsed.reply],
      input.currentIntent.targetDomain,
    );
    rewritten = true;
  }

  const validatedOverride = parsed.override
    ? {
        ...parsed.override,
        excludeSlug: parsed.override.excludeSlug ?? input.currentProblemSlug,
      }
    : undefined;

  return {
    reply: parsed.reply,
    override: validatedOverride,
    proposedPreference: parsed.proposedPreference,
    spoilerLeaked: leaked,
    rewritten,
  };
}
