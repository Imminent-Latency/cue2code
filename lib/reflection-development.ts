import { z } from "zod";
import type { Attempt } from "./types";

const citation = z.object({
  messageId: z.string(),
  quote: z.string().min(1).max(3000),
});
const key = z.string().min(1).max(80);
const focus = z.object({
  startSeq: z.number().int().nonnegative(),
  endSeq: z.number().int().nonnegative(),
  mode: z.enum(["snapshot", "range", "loop"]),
  label: z.string().min(1).max(160),
  pauseSeq: z.number().int().nonnegative().nullable(),
});

// A compact, inspectable evidence summary, never private model reasoning.
export const reflectionDevelopmentSchema = z.object({
  approaches: z
    .array(
      z.object({
        id: key,
        label: z.string().min(1).max(120),
        origin: z.enum(["recorded", "learner-proposed", "coach-introduced"]),
        observation: z.string().min(1).max(900),
        focus: focus.nullable(),
        assistanceIds: z.array(z.string()).max(8),
        learnerEvidence: z.array(citation).max(4),
        intent: z.object({
          status: z.enum(["unknown", "hypothesis", "confirmed", "corrected"]),
          statement: z.string().min(1).max(600),
          evidence: z.array(citation).max(4),
        }),
      }),
    )
    .max(6),
  baselineApproachId: key.nullable(),
  activeApproachId: key.nullable(),
  // Required only when genuinely contradicting an already established baseline.
  baselineCorrection: z
    .array(citation)
    .max(4)
    .describe(
      "Empty unless new learner evidence contradicts a previously ready baseline. Establishing or repairing a baseline for the first time is not a baselineCorrection.",
    ),
  optimization: z.object({
    status: z.enum([
      "not-discussed",
      "offered",
      "exploring",
      "deferred",
      "explained",
      "demonstrated",
    ]),
    approachId: key.nullable(),
  }),
  revisits: z
    .array(
      z.object({
        id: key,
        approachId: key.nullable(),
        skill: z.string().min(1).max(140),
        reason: z.string().min(1).max(900),
        kind: z.enum([
          "correctness",
          "implementation",
          "independent-recall",
          "optimization",
        ]),
        status: z.enum(["open", "resolved", "dismissed"]),
        evidence: z.array(z.number().int().nonnegative()).max(8),
        learnerEvidence: z.array(citation).max(4),
      }),
    )
    .max(6),
});
export type ReflectionDevelopment = z.infer<typeof reflectionDevelopmentSchema>;

const approach = reflectionDevelopmentSchema.shape.approaches.element;
const intent = approach.shape.intent;
const constrainedApproach = approach.extend({
  intent: z.union([
    intent.extend({ status: z.enum(["unknown", "hypothesis"]) }),
    intent.extend({
      status: z.enum(["confirmed", "corrected"]),
      evidence: z.array(citation).min(1).max(4),
    }),
  ]),
});
export const reflectionDevelopmentOutputSchema =
  reflectionDevelopmentSchema.extend({
    approaches: z
      .array(
        z.union([
          constrainedApproach.extend({ origin: z.literal("recorded"), focus }),
          constrainedApproach.extend({
            origin: z.literal("learner-proposed"),
            learnerEvidence: z.array(citation).min(1).max(4),
          }),
          constrainedApproach.extend({ origin: z.literal("coach-introduced") }),
        ]),
      )
      .max(6),
  });

export function latestDevelopment(a: Attempt) {
  return a.evaluations.findLast((e) => e.development)?.development;
}

export const developmentPolicy = `Maintain evaluation.development (max 6 stages/targets) with stable approach and revisit IDs across turns. Reconstruct meaningful stages from implementationEvidence, delivered javaAssistance, inspected snapshots, worth-sharing findings, and learner messages. Separate objective technical behavior in observation from intent (unknown, hypothesis, confirmed, or corrected; confirmed/corrected intent requires literal learner quotes). Temporal proximity to a lookup suggests context, not causation; link assistanceIds without treating API lookups as deficits.

Before evaluating an ambiguous transition or newly proposed approach, clarify what moves, repeats, or stops. On an opening debrief with an unexplained strategy pivot, ask about that goal BEFORE debugging an unfinished final loop, skipping answers already covered by intake + code.

Set activeApproachId to the approach being discussed and baselineApproachId to the approach assessed by the three checks (including a learner's sound conceptual repair even if unimplemented in saved code; state that distinction cleanly). Coach-introduced ideas do not count as independently derived learner solutions. Cite learnerEvidence for any learner-proposed approach.

When a complexity/invariant rationale is questionable, ask one targeted prediction from their stated premise rather than lecturing upfront; explain directly with a compact table or diagram when requested or after 1–2 unsuccessful probes. Never give away a prediction's answer right before asking it.

Once baseline checks are supported, set ready. Optional optimizations may be offered (status=offered + open optimization/independent-recall revisit target) without ever blocking readiness, and deferred optimization remains deferred (optimizationDeferredAt) unless reopened by the learner. Use explained for coach-taught improvements and demonstrated only when supported by learner evidence. On Time Limit Exceeded baselines or broken early-stop guards, do not spend turns micro-pruning an asymptotically slow loop: validate what the guard aimed for, refute cleanly where it fails, and guide at Rung 1 (constraint-framed strategy) or Rung 2 (key invariant) toward the optimal asymptotic pattern—dropping to a tiny concrete example (Rung 3) only if stuck, and saving independent formal proofs or from-memory implementation as open Outer-Loop revisits rather than blocking conceptual readiness.

During optional optimization exploration, preserve settled baseline checks and readiness; record new open practice as revisits. Only downgrade an established baseline via baselineCorrection citing real contradicting learner evidence. Preserve existing open revisits across turns until resolved or dismissed with learner evidence (never invent deficits from absent explanations).`;
