import type { Attempt, JudgeJob } from "./types";

export type AttemptCompletionReason =
  | "accepted"
  | "time-expired"
  | "finished-early"
  | "incomplete";

export type AttemptCompletionSummary = {
  complete: boolean;
  incomplete: boolean;
  reason: AttemptCompletionReason;
  latestSubmitVerdict: string | null;
  hasPendingSubmit: boolean;
};

// Run only checks supplied examples. Only the latest completed, accepted
// submission establishes that this attempt passed the full judge suite.
export function acceptedSubmission(jobs: JudgeJob[]) {
  const latest = jobs.findLast((job) => job.kind === "submit");
  if (
    latest?.state !== "complete" ||
    latest.summary?.verdict !== "Accepted" ||
    (latest.sourceVerification &&
      (!latest.sourceVerification.matches ||
        !latest.sourceVerification.questionMatches))
  )
    return;
  return latest;
}

export const SUBMIT_VERDICT_WAIT_MS = 2 * 60_000;

/**
 * How long grading should still wait for a submission sent before the end to get
 * its verdict. 0 when there is nothing to wait for or SUBMIT_VERDICT_WAIT_MS is over.
 */
export function submitVerdictWaitMs(
  attempt: Pick<Attempt, "jobs" | "endedAt">,
  now: number,
): number {
  if (
    attempt.endedAt === undefined ||
    acceptedSubmission(attempt.jobs) ||
    !attempt.jobs.some(
      (job) =>
        job.kind === "submit" &&
        ["sending", "judging", "unknown"].includes(job.state),
    )
  )
    return 0;
  return Math.max(0, attempt.endedAt + SUBMIT_VERDICT_WAIT_MS - now);
}

/** True when no verified full submission passed the judge suite. */
export function isIncompleteAttempt(attempt: Pick<Attempt, "jobs">): boolean {
  return !acceptedSubmission(attempt.jobs);
}

/** Summarizes how an attempt ended and whether a passing submission exists. */
export function attemptCompletionSummary(
  attempt: Pick<Attempt, "jobs" | "events" | "endedAt" | "deadline">,
): AttemptCompletionSummary {
  const accepted = acceptedSubmission(attempt.jobs);
  const latestSubmit = attempt.jobs.findLast((job) => job.kind === "submit");
  const hasPendingSubmit = attempt.jobs.some(
    (job) => job.kind === "submit" && ["sending", "judging"].includes(job.state),
  );
  if (accepted) {
    return {
      complete: true,
      incomplete: false,
      reason: "accepted",
      latestSubmitVerdict: "Accepted",
      hasPendingSubmit,
    };
  }
  const finishEvent = attempt.events.findLast((e) => e.type === "finish");
  const reason: AttemptCompletionReason =
    finishEvent?.detail === "time budget reached" ||
    (!finishEvent &&
      attempt.endedAt !== undefined &&
      attempt.endedAt >= attempt.deadline)
      ? "time-expired"
      : finishEvent?.detail === "finished early"
        ? "finished-early"
        : "incomplete";
  return {
    complete: false,
    incomplete: true,
    reason,
    latestSubmitVerdict: latestSubmit?.summary?.verdict ?? null,
    hasPendingSubmit,
  };
}
