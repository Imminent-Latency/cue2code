import { visibleClock } from "./assessment-time";
import { clockRemaining } from "./recording";
import { isCheckInSettled } from "./skill-ratings";
import type { Attempt, AttemptSummary } from "./types";

export type SidebarSession = {
  id: string;
  title: string;
  phase: Exclude<Attempt["phase"], "complete">;
  kind: "coding" | "checkin" | "review" | "learn";
  statusLabel: string;
  remainingMs?: number;
  inOvertime?: boolean;
  demonstration?: boolean;
};

type Candidate = {
  id: string;
  title: string;
  phase: Attempt["phase"];
  demonstration: boolean;
  coachingDeferred: boolean;
  checkInSettled: boolean;
  remainingMs?: number;
  overtimeMs?: number;
  liveAttempt?: Attempt;
};

function candidateFromSummary(s: AttemptSummary): Candidate {
  return {
    id: s.id,
    title: s.title,
    phase: s.phase,
    demonstration: Boolean(s.demonstration),
    coachingDeferred: Boolean(s.coachingDeferred),
    checkInSettled: Boolean(s.checkInSettled),
    remainingMs: s.remainingMs,
    overtimeMs: s.overtimeMs,
  };
}

function candidateFromAttempt(a: Attempt): Candidate {
  return {
    id: a.id,
    title: a.problem.title,
    phase: a.phase,
    demonstration: Boolean(a.demonstration),
    coachingDeferred: Boolean(a.reflection?.coachingDeferred),
    checkInSettled: isCheckInSettled(a),
    overtimeMs: a.overtimeMs,
    liveAttempt: a,
  };
}

/**
 * Returns true when an attempt summary represents a genuinely ongoing session
 * (coding, unsettled check-in, or active reflection/coaching) rather than a
 * completed, deferred, or out-of-mode demo session.
 */
export function isOngoingAttemptSummary(
  summary: Pick<
    AttemptSummary,
    "phase" | "demonstration" | "coachingDeferred" | "checkInSettled"
  >,
  sandboxMode = false,
): boolean {
  if (summary.phase === "complete") return false;
  if (summary.phase === "active" || summary.phase === "paused") return true;
  if (summary.phase === "review" || summary.phase === "learn") {
    if (summary.demonstration && !sandboxMode) return false;
    if (summary.coachingDeferred) return false;
    return true;
  }
  return false;
}

/** Returns true when a full `Attempt` record represents a genuinely ongoing session. */
export function isOngoingAttempt(
  attempt: Attempt,
  sandboxMode = false,
): boolean {
  return isOngoingAttemptSummary(
    {
      phase: attempt.phase,
      demonstration: attempt.demonstration,
      coachingDeferred: Boolean(attempt.reflection?.coachingDeferred),
      checkInSettled: isCheckInSettled(attempt),
    },
    sandboxMode,
  );
}

/**
 * Selects the single ongoing session to show in the sidebar quick-return card,
 * matching `nextAssessmentGate` priority across `state.attempts` and any
 * fresher in-memory `loadedAttempt`.
 */
export function resolveSidebarSession({
  attempts,
  loadedAttempt,
  sandboxMode = false,
  stateServerTime,
  now = Date.now(),
}: {
  attempts?: readonly AttemptSummary[];
  loadedAttempt?: Attempt;
  sandboxMode?: boolean;
  stateServerTime?: number;
  now?: number;
}): SidebarSession | null {
  const candidates: Candidate[] = (attempts ?? []).map(candidateFromSummary);

  if (loadedAttempt) {
    const overlay = candidateFromAttempt(loadedAttempt);
    const idx = candidates.findIndex((c) => c.id === loadedAttempt.id);
    if (idx >= 0) {
      candidates[idx] = overlay;
    } else {
      candidates.unshift(overlay);
    }
  }

  const primary = sandboxMode
    ? candidates
    : candidates.filter((c) => !c.demonstration);
  const fallback = sandboxMode
    ? []
    : candidates.filter(
        (c) => c.demonstration && (c.phase === "active" || c.phase === "paused"),
      );

  const winner =
    primary.find((c) => c.phase === "active" || c.phase === "paused") ??
    primary.find((c) => c.phase === "review" && !c.checkInSettled) ??
    primary.find(
      (c) =>
        (c.phase === "review" || c.phase === "learn") && !c.coachingDeferred,
    ) ??
    fallback[0];

  if (!winner || winner.phase === "complete") return null;

  if (winner.phase === "active" || winner.phase === "paused") {
    const leftMs =
      winner.phase === "active"
        ? winner.liveAttempt
          ? clockRemaining(winner.liveAttempt, now)
          : winner.remainingMs !== undefined
            ? stateServerTime !== undefined
              ? Math.max(0, winner.remainingMs - Math.max(0, now - stateServerTime))
              : Math.max(0, winner.remainingMs)
            : 0
        : undefined;
    const clock =
      leftMs !== undefined
        ? visibleClock(leftMs, winner.overtimeMs)
        : undefined;
    return {
      id: winner.id,
      title: winner.title,
      phase: winner.phase,
      kind: "coding",
      statusLabel: "In progress",
      ...(clock ? { remainingMs: clock.shownMs } : {}),
      ...(clock?.inOvertime ? { inOvertime: true } : {}),
      ...(winner.demonstration ? { demonstration: true } : {}),
    };
  }

  if (winner.phase === "review" && !winner.checkInSettled) {
    return {
      id: winner.id,
      title: winner.title,
      phase: "review",
      kind: "checkin",
      statusLabel: "Check-in in progress",
      ...(winner.demonstration ? { demonstration: true } : {}),
    };
  }

  if (winner.phase === "review") {
    return {
      id: winner.id,
      title: winner.title,
      phase: "review",
      kind: "review",
      statusLabel: "Review in progress",
      ...(winner.demonstration ? { demonstration: true } : {}),
    };
  }

  return {
    id: winner.id,
    title: winner.title,
    phase: "learn",
    kind: "learn",
    statusLabel: "Coaching in progress",
    ...(winner.demonstration ? { demonstration: true } : {}),
  };
}
