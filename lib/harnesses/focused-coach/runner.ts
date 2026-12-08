import { z } from "zod";
import { agent, learnerOptions, type AgentRuntime } from "../../agent-runtime";
import type { AgentChoice } from "../../agent-settings";
import {
  coachingResultSchema,
  FIRST_RESPONSE,
  validateUnderstanding,
} from "../../coaching";
import type { LearnerMemory } from "../../learner-memory";
import type { Attempt } from "../../types";
import { buildFocusedCoachPolicy } from "./policy";

export const FOCUSED_COACH_MAX_ROUNDS = 2;

export function buildFocusedCoachContext(a: Attempt) {
  const e =
    (a.followup?.evaluationRevision !== undefined
      ? a.evaluations[a.followup.evaluationRevision]
      : a.evaluations.findLast((ev) => Boolean(ev.exercise?.prompt?.trim()))) ??
    a.evaluations.at(-1)!;

  return {
    exercise: e.exercise,
    firstResponse: { id: FIRST_RESPONSE, text: a.followup?.answer },
    earlierFeedback: a.followup?.feedback,
    conversation: a.followup?.messages ?? [],
    demonstration: a.demonstration ?? false,
    source: a.source,
    coachedWorkspace: a.followup?.coachedCode
      ? {
          source: a.followup.coachedCode,
          meaning:
            "Optional saved work after coaching. This never replaces the independent source. You may discuss it, but cite learner conversation reasoning for understanding rather than treating coached code alone as proof.",
        }
      : undefined,
    assessmentContext: e.summary,
    priorFamiliarity: {
      value: a.exposure,
      source: a.exposureSource ?? "legacy-unspecified",
    },
  };
}

export async function runFocusedCoach(
  a: Attempt,
  memory?: LearnerMemory,
  override?: Partial<AgentChoice>,
  runtime: Pick<AgentRuntime, "run"> = agent(),
) {
  const { value, research } = await runtime.run(
    "coach",
    buildFocusedCoachPolicy(a.language),
    buildFocusedCoachContext(a),
    z.toJSONSchema(coachingResultSchema),
    a,
    override,
    {
      ...(await learnerOptions(a, "coach", memory)),
      disableResearch: true,
      skipEvidenceAudit: true,
      maxToolRounds: FOCUSED_COACH_MAX_ROUNDS,
      validateOutput: (v) => {
        const parsed = coachingResultSchema.parse(v);
        validateUnderstanding(a, parsed);
      },
    },
  );
  return { ...coachingResultSchema.parse(value), research };
}

export async function coach(
  a: Attempt,
  memory?: LearnerMemory,
  override?: Partial<AgentChoice>,
) {
  return runFocusedCoach(a, memory, override);
}
