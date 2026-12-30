import { z } from "zod";
import { domainIdSchema } from "../../prescription-types";
import { CONCEPT_CATALOGUE } from "../../skill-ratings";

export const complexityVerdictSchema = z.enum(["accurate", "inaccurate", "unsure"]);

export const CONCEPT_CATALOGUE_SLUGS = CONCEPT_CATALOGUE.map(
  (c) => c.slug,
) as [string, ...string[]];

export const CONCEPT_SPEC_BY_SLUG = new Map(
  CONCEPT_CATALOGUE.map((c) => [c.slug, c]),
);

export const CONCEPT_SLUG_SCHEMA = z.enum(CONCEPT_CATALOGUE_SLUGS);

export const RUBRIC_DEFINITIONS = {
  "1": "Manual outside solution help used during active solving (event.type === 'assistance' without assistanceId).",
  "2": "Accepted before the time limit (timing.acceptedInTimebox === true), optimal core algorithmic asymptotic complexity, <= 2 wrong submits.",
  "3": "Accepted before the time limit (timing.acceptedInTimebox === true), optimal core algorithmic asymptotic complexity, >= 3 wrong submits or notable unnecessary constant/extra-pass overhead.",
  "4": "Accepted before the time limit (timing.acceptedInTimebox === true), strictly suboptimal core algorithmic asymptotic complexity (a worse asymptotic time/space algorithmic class than optimal, NOT routine standard-library idioms or linear input-copy overhead in an optimal algorithm).",
  "5": "Unaccepted at deadline, sound core invariant with isolated boundary/syntax bug.",
  "6": "Unaccepted at deadline, partial/incomplete mechanics.",
  "7": "No viable approach or fundamental invariant contradiction.",
} as const;

export const attributionOutputSchema = z
  .object({
    rubricRow: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
      z.literal(6),
      z.literal(7),
    ]),
    accepted: z.boolean(),
    primaryDomain: domainIdSchema.nullable(),
    secondaryDomain: domainIdSchema.nullable(),
    usedOptimalAlternative: z.boolean(),
    statedComplexity: z
      .object({
        time: complexityVerdictSchema,
        space: complexityVerdictSchema,
      })
      .strict(),
    conceptsApplied: z.array(CONCEPT_SLUG_SCHEMA).max(6),
    conceptsMissed: z.array(CONCEPT_SLUG_SCHEMA).max(6),
  })
  .strict();

export type AttributionOutput = z.infer<typeof attributionOutputSchema>;
