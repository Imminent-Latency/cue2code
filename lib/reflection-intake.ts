import { z } from "zod";
import { isIncompleteAttempt } from "./assessment-completion";
import type { Attempt, ReflectionIntake } from "./types";

export const reflectionIntakeSchema = z
  .object({
    id: z.string().uuid(),
    familiarity: z.enum(["new", "revisit", "solved"]),
    intendedImplementation: z.string().trim().min(1).max(5000).optional(),
    timeComplexity: z.string().trim().min(1).max(5000),
    spaceComplexity: z.string().trim().min(1).max(5000),
  })
  .strict();

export const incompleteReflectionIntakeSchema = reflectionIntakeSchema
  .extend({
    intendedImplementation: z.string().trim().min(1).max(5000),
  })
  .strict();

/** Selects the intake validation schema based on whether the attempt has a passing submission. */
export function reflectionIntakeSchemaForAttempt(
  attempt: Pick<Attempt, "jobs">,
) {
  return isIncompleteAttempt(attempt)
    ? incompleteReflectionIntakeSchema
    : reflectionIntakeSchema;
}

export const familiarityLabels = {
  new: "New to me",
  revisit: "Seen before",
  solved: "Solved before",
} as const;
export function intakeMessage(intake: Omit<ReflectionIntake, "submittedAt">) {
  const sections = [
    `Prior familiarity: ${familiarityLabels[intake.familiarity]}`,
    ...(intake.intendedImplementation
      ? [`Intended implementation:\n${intake.intendedImplementation}`]
      : []),
    `Runtime complexity:\n${intake.timeComplexity}`,
    `Auxiliary space complexity:\n${intake.spaceComplexity}`,
  ];
  return sections.join("\n\n");
}
// Preserve conversations that began before the introduction of the entry form.
export function needsReflectionIntake(a: Attempt) {
  return !a.reflection?.intake && !a.reflection?.messages.length;
}
