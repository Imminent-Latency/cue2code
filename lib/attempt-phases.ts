import { acceptedSubmission } from "./assessment-completion";
import { solvingTime } from "./assessment-time";
import type { Attempt, EvidenceEvent } from "./types";

export type AttemptPhases = {
  firstEditMs: number | null;
  firstCheckMs: number | null;
  acceptedMs: number | null;
  activeMs: number;
};

function earliestEvent(
  events: readonly EvidenceEvent[],
  match: (e: EvidenceEvent) => boolean,
): EvidenceEvent | undefined {
  let earliest: EvidenceEvent | undefined;
  for (const event of events) {
    if (!match(event)) continue;
    if (!earliest || event.at < earliest.at) {
      earliest = event;
    }
  }
  return earliest;
}

export function attemptPhases(a: Attempt): AttemptPhases {
  const firstEdit = earliestEvent(a.events, (e) => e.type === "edit");
  const firstCheckEvent = earliestEvent(
    a.events,
    (e) => e.type === "run" || e.type === "submit",
  );
  const firstCheckJobAt = firstCheckEvent
    ? undefined
    : a.jobs.reduce<number | undefined>(
        (min, job) =>
          min === undefined || job.createdAt < min ? job.createdAt : min,
        undefined,
      );
  const firstCheckAt = firstCheckEvent?.at ?? firstCheckJobAt;

  const accepted = acceptedSubmission(a.jobs);
  const acceptedEvent = accepted
    ? earliestEvent(
        a.events,
        // A "finish" event can carry the same jobId as the submission.
        (e) => e.type === "submit" && e.jobId === accepted.id,
      )
    : undefined;

  return {
    firstEditMs: firstEdit ? solvingTime(a, firstEdit.at) : null,
    firstCheckMs:
      firstCheckAt !== undefined ? solvingTime(a, firstCheckAt) : null,
    acceptedMs: accepted
      ? solvingTime(a, acceptedEvent ? acceptedEvent.at : accepted.createdAt)
      : null,
    activeMs: solvingTime(a, a.endedAt ?? a.deadline),
  };
}
