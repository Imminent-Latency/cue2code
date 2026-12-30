import { solvingTime } from "./assessment-time";
import type { Attempt } from "./types";

export const MIN_REVISIT_REMAINING_MS = 5 * 60_000;
export const DEFAULT_REVISIT_BONUS_MS = 10 * 60_000;
export const MIN_REVISIT_BUDGET_MS = 60_000;
export const MAX_REVISIT_BUDGET_MS = 90 * 60_000;

export type RevisitPlan = {
  budgetMs: number;
  minutes: number;
  remainingMs: number;
  clockSource: "remaining" | "extended";
  label: string;
  direction?: string;
};

type RevisitSourceAttempt = Pick<
  Attempt,
  | "budgetMs"
  | "createdAt"
  | "endedAt"
  | "pauses"
  | "phase"
  | "deadline"
  | "evaluations"
  | "reflection"
>;

function extractRevisitDirection(attempt: RevisitSourceAttempt): string | undefined {
  const dev = attempt.evaluations.at(-1)?.development;
  if (!dev) return undefined;
  const optApproachId = dev.optimization?.approachId;
  if (optApproachId) {
    const targetApproach = dev.approaches.find((ap) => ap.id === optApproachId);
    const label = (targetApproach?.label ?? targetApproach?.intent.statement)?.trim();
    if (label) return label.slice(0, 240);
  }
  const openRevisit = [...(dev.revisits ?? [])]
    .reverse()
    .find((r) => r.status === "open" && r.skill?.trim());
  const revSkill = openRevisit?.skill?.trim();
  return revSkill ? revSkill.slice(0, 240) : undefined;
}

/**
 * Computes the timer plan for launching an immediate revisit in the editor:
 * preserves remaining active time when >= 5m remain, otherwise grants a 10m bonus
 * clock (capped to the original budget if shorter, at least 5m).
 */
export function computeRevisitPlan(
  attempt: RevisitSourceAttempt,
  now = Date.now(),
): RevisitPlan {
  const referenceNow = attempt.endedAt ?? now;
  const elapsedMs = solvingTime(attempt, referenceNow);
  const remainingMs = Math.max(0, attempt.budgetMs - elapsedMs);
  const direction = extractRevisitDirection(attempt);

  if (remainingMs >= MIN_REVISIT_REMAINING_MS) {
    const rawRemainingBudget = Math.ceil(remainingMs / 60_000) * 60_000;
    const budgetMs = Math.max(
      MIN_REVISIT_BUDGET_MS,
      Math.min(
        MAX_REVISIT_BUDGET_MS,
        Math.min(attempt.budgetMs, Math.max(MIN_REVISIT_REMAINING_MS, rawRemainingBudget)),
      ),
    );
    const minutes = Math.round(budgetMs / 60_000);
    return {
      budgetMs,
      minutes,
      remainingMs,
      clockSource: "remaining",
      label: `Revisit in editor (${minutes} min left)`,
      ...(direction ? { direction } : {}),
    };
  }

  const budgetMs = Math.max(
    MIN_REVISIT_BUDGET_MS,
    Math.min(
      MAX_REVISIT_BUDGET_MS,
      Math.max(
        MIN_REVISIT_REMAINING_MS,
        Math.min(attempt.budgetMs, DEFAULT_REVISIT_BONUS_MS),
      ),
    ),
  );
  const minutes = Math.round(budgetMs / 60_000);
  return {
    budgetMs,
    minutes,
    remainingMs,
    clockSource: "extended",
    label: `Revisit in editor (+${minutes} min)`,
    ...(direction ? { direction } : {}),
  };
}

/** Computes the full-clock timer plan for redoing a problem from its root attempt's target time. */
export function computeRedoPlan(root: Pick<Attempt, "budgetMs">): {
  budgetMs: number;
  minutes: number;
} {
  const budgetMs = Math.max(
    MIN_REVISIT_BUDGET_MS,
    Math.min(MAX_REVISIT_BUDGET_MS, root.budgetMs),
  );
  return {
    budgetMs,
    minutes: Math.round(budgetMs / 60_000),
  };
}
