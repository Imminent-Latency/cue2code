import type { Attempt, EvidenceEvent } from "./types";

type Timing = Pick<Attempt, "createdAt" | "pauses"> &
  Partial<Pick<Attempt, "endedAt">>;

export const CALIBRATION_OVERTIME_MS = 20 * 60_000;

/**
 * Overtime for a session, or 0 when the attempt locks at its target. Only rated
 * sessions before the rating is revealed get it. The saved maximum session
 * length always wins.
 */
export function calibrationOvertimeMs(session: {
  rated: boolean;
  revealed: boolean;
  targetMs: number;
  maxMinutes?: number;
}): number {
  if (!session.rated || session.revealed) return 0;
  const room =
    session.maxMinutes === undefined
      ? CALIBRATION_OVERTIME_MS
      : session.maxMinutes * 60_000 - session.targetMs;
  return Math.max(0, Math.min(CALIBRATION_OVERTIME_MS, room));
}

/** Active time from the start until the attempt locks. */
export function timeLimitMs(
  a: Pick<Attempt, "budgetMs" | "overtimeMs">,
): number {
  return a.budgetMs + (a.overtimeMs ?? 0);
}

/**
 * What the clock may show for the time left before the lock. Overtime stays
 * hidden until the target passes. Compare `leftMs`, never `shownMs`, with zero
 * to decide whether the attempt is over.
 */
export function visibleClock(leftMs: number, overtimeMs = 0) {
  const inOvertime = overtimeMs > 0 && leftMs <= overtimeMs;
  return { inOvertime, shownMs: inOvertime ? leftMs : leftMs - overtimeMs };
}

/** Wall-clock evidence is immutable; playback uses active solving time. */
export function solvingTime(a: Timing, at: number): number {
  const end = Math.max(a.createdAt, Math.min(at, a.endedAt ?? Infinity));
  let paused = 0,
    through = a.createdAt;
  for (const pause of [...a.pauses].sort((x, y) => x.start - y.start)) {
    const start = Math.max(a.createdAt, through, pause.start);
    const stop = Math.min(end, pause.end ?? end);
    if (stop > start) {
      paused += stop - start;
      through = stop;
    }
  }
  return Math.max(0, end - a.createdAt - paused);
}

export function pauseAt(a: Pick<Attempt, "pauses">, at: number) {
  return a.pauses.find((p) => at >= p.start && at < (p.end ?? Infinity));
}

/** Also used optimistically by the recovery buffer, before the network replies. */
export function applyPauseEvent(a: Attempt, e: EvidenceEvent) {
  if (
    e.type === "pause" &&
    e.at < a.deadline &&
    (a.phase === "active" ||
      (a.phase === "review" && !a.sealed && a.endedAt === a.deadline))
  ) {
    a.phase = "paused";
    delete a.endedAt;
    a.pauses = [
      ...a.pauses,
      {
        start: e.at,
        reason:
          e.origin === "window-blur" || e.origin === "tab-hidden"
            ? e.origin
            : "manual",
      },
    ];
  } else if (e.type === "resume" && a.phase === "paused") {
    const pause = a.pauses.at(-1)!;
    a.pauses = [...a.pauses.slice(0, -1), { ...pause, end: e.at }];
    a.deadline += e.at - pause.start;
    a.phase = "active";
  }
}

/** Pause metadata references the original events, so exports retain every observation. */
export function pauseMetadata(
  a: Pick<Attempt, "createdAt" | "pauses" | "events" | "endedAt">,
  now = Date.now(),
) {
  return a.pauses.map((pause, index) => ({
    ...pause,
    index,
    reason: pause.reason ?? "manual",
    elapsedMs: solvingTime(a, pause.start),
    durationMs: Math.max(0, (pause.end ?? a.endedAt ?? now) - pause.start),
    activity: a.events
      .filter(
        (e) =>
          ["focus", "pause-activity"].includes(e.type) &&
          e.at >= pause.start &&
          e.at < (pause.end ?? Infinity),
      )
      .map(({ seq, at, type, detail }) => ({
        seq,
        at,
        afterPauseMs: at - pause.start,
        type,
        detail,
      })),
  }));
}

export function timedEvidence(a: Attempt) {
  return a.events
    .filter(
      (e) =>
        !(["focus", "pause-activity"].includes(e.type) && pauseAt(a, e.at)),
    )
    .map(({ at, ...event }) => ({ ...event, elapsedMs: solvingTime(a, at) }));
}
