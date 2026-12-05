import { z } from "zod";
import { agent, type AgentRuntime } from "../../agent-runtime";
import { resolveAgentChoice, type AgentChoice } from "../../agent-settings";
import { baselineAgentModel, readAgentSettings } from "../../agent-settings-store";
import { attemptLanguage } from "../../languages";
import type {
  AttemptGradedPayload,
  ConceptRecord,
  PracticeLaunchRow,
  RubricRow,
} from "../../skill-ratings";
import type { Attempt } from "../../types";
import {
  buildAttributionPayload,
  buildAttemptGradedPayload,
  clampRubricRow,
  type VerifiedSubmissionFacts,
} from "./facts";
import { attributionPolicy } from "./policy";
import { attributionOutputSchema, type AttributionOutput } from "./schema";

export type RunRatingAttributionArgs = {
  attempt: Attempt;
  launch: PracticeLaunchRow;
  concepts?: Map<string, ConceptRecord>;
  domainHasKnownConcept?: boolean;
  choice?: Partial<AgentChoice>;
  runtime?: Pick<AgentRuntime, "run">;
  timeoutMs?: number;
};

export type RunRatingAttributionResult = {
  attribution: AttributionOutput;
  clampedRubricRow: RubricRow;
  gradedPayload: AttemptGradedPayload;
  facts: VerifiedSubmissionFacts;
  model: string;
  effort?: string;
  traceId?: string;
};

/**
 * Zero-tool rating-attribution harness: supplies verified submission/timing facts,
 * rubric 1..7, and canonical Track B concept catalogue slugs; clamps the returned
 * rubric row and builds the deterministic rating payload.
 */
export async function runRatingAttribution(
  args: RunRatingAttributionArgs,
): Promise<RunRatingAttributionResult> {
  const { attempt, launch } = args;
  const concepts = args.concepts ?? new Map<string, ConceptRecord>();
  const resolvedDefault = resolveAgentChoice(
    readAgentSettings(),
    "evaluator",
    baselineAgentModel(),
  );
  const choice: AgentChoice = {
    model: args.choice?.model ?? resolvedDefault.model,
    effort: args.choice?.effort ?? resolvedDefault.effort,
  };
  const { facts, payload } = buildAttributionPayload(attempt, launch);
  const runtime = args.runtime ?? agent();
  const res = await runtime.run(
    "evaluator",
    attributionPolicy,
    payload,
    z.toJSONSchema(attributionOutputSchema),
    attempt,
    choice,
    {
      language: attemptLanguage(attempt),
      traceKind: "rating-attribution",
      disableResearch: true,
      skipEvidenceAudit: true,
      maxToolRounds: 0,
      ...(args.timeoutMs ? { timeoutMs: args.timeoutMs } : {}),
      validateOutput: (v) => {
        attributionOutputSchema.parse(v);
      },
    },
  );
  const parsed = attributionOutputSchema.parse(res.value);
  const clampedRubricRow = clampRubricRow(parsed.rubricRow, facts);
  const domainHasKnownConcept =
    args.domainHasKnownConcept ??
    (launch.intent
      ? [...concepts.values()].some(
          (c) =>
            c.domain === launch.intent!.targetDomain &&
            (c.state === "coached" || c.state === "applied"),
        )
      : false);

  const gradedPayload = buildAttemptGradedPayload({
    attempt,
    launch,
    attribution: parsed,
    concepts,
    domainHasKnownConcept,
  });

  return {
    attribution: parsed,
    clampedRubricRow,
    gradedPayload,
    facts,
    model: res.model,
    effort: res.effort,
    traceId: res.traceId,
  };
}
