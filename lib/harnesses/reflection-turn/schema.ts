import { z } from "zod";
import { reflectionDevelopmentOutputSchema } from "../../reflection-development";
import type { Evaluation } from "../../types";

export const turnCitationSchema = z.object({
  messageId: z.string(),
  quote: z.string().trim().min(1).max(3000),
});

export const turnCheckSchema = z.object({
  status: z.enum(["open", "explained", "inferred", "needs-practice"]),
  evidence: z.array(turnCitationSchema).max(6),
  recordingEvidence: z.array(z.number().int().nonnegative()).max(8),
  assessment: z.string().trim().min(1).max(800),
  uncertainty: z.string().trim().min(1).max(800).nullable(),
});

export const turnOutputCheckSchema = z.union([
  turnCheckSchema.extend({
    status: z.literal("open"),
    uncertainty: z.string().trim().min(1).max(800),
  }),
  turnCheckSchema.extend({
    status: z.literal("explained"),
    evidence: z.array(turnCitationSchema).min(1).max(6),
    uncertainty: z.null(),
  }),
  turnCheckSchema.extend({
    status: z.literal("inferred"),
    evidence: z.array(turnCitationSchema).max(6),
    recordingEvidence: z.array(z.number().int().nonnegative()).min(1).max(8),
    uncertainty: z.null(),
  }),
  turnCheckSchema.extend({
    status: z.literal("needs-practice"),
    evidence: z.array(turnCitationSchema).min(1).max(6),
  }),
]);

export const turnReplayFocusSchema = z.object({
  startSeq: z.number().int().nonnegative(),
  endSeq: z.number().int().nonnegative(),
  mode: z.enum(["snapshot", "range", "loop"]),
  label: z.string().min(1).max(160),
  pauseSeq: z.number().int().nonnegative().nullable(),
});

/**
 * Slim live-turn evaluation payload: retains `development` (approaches, revisits,
 * optimization state) while stripping deferred debrief fields (`summary`, `strengths`,
 * `gaps`, `moments`, `exercise`).
 */
export const reflectionTurnEvaluationOutputSchema = z.object({
  development: reflectionDevelopmentOutputSchema,
});

export const reflectionTurnOutputSchema = z.object({
  askedQuestionIds: z.array(z.string()).max(4),
  surfacedQuestionIds: z.array(z.string()).max(12),
  coachingSelectionNote: z.string().trim().min(1).max(400),
  message: z.string().trim().min(1).max(10000),
  status: z.enum(["exploring", "ready"]),
  focus: turnReplayFocusSchema.nullable(),
  checks: z.object({
    approach: turnOutputCheckSchema,
    timeComplexity: turnOutputCheckSchema,
    spaceComplexity: turnOutputCheckSchema,
  }),
  evaluation: reflectionTurnEvaluationOutputSchema,
});

export type ReflectionTurnOutput = z.infer<typeof reflectionTurnOutputSchema>;

/**
 * Returns true when an evaluation already contains a completed debrief
 * (either synthesized via `debrief-synthesizer` or loaded from a legacy saved evaluation).
 */
export function isDebriefReady(evaluation?: Evaluation): boolean {
  if (!evaluation) return false;
  if (evaluation.debriefStatus === "ready") return true;
  if (
    evaluation.debriefStatus === "pending" ||
    evaluation.debriefStatus === "failed"
  ) {
    return false;
  }
  return Boolean(
    evaluation.summary?.trim() || evaluation.exercise?.prompt?.trim(),
  );
}
