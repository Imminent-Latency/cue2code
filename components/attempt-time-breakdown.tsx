"use client";
import { attemptPhases, type AttemptPhases } from "@/lib/attempt-phases";
import { formatTimecode } from "@/lib/timecode";
import type { Attempt } from "@/lib/types";

type TimeSegment = {
  key: "before-edit" | "writing" | "testing";
  label: string;
  ms: number;
};

function buildSegments(phases: AttemptPhases): TimeSegment[] {
  const endMs = Math.max(0, phases.acceptedMs ?? phases.activeMs);
  const editAt =
    phases.firstEditMs === null
      ? null
      : Math.max(0, Math.min(endMs, phases.firstEditMs));
  const checkAt =
    phases.firstCheckMs === null
      ? null
      : Math.max(0, Math.min(endMs, phases.firstCheckMs));

  if (editAt === null && checkAt === null) return [];

  const segments: TimeSegment[] = [];
  if (editAt !== null) {
    segments.push({
      key: "before-edit",
      label: "Before first edit",
      ms: editAt,
    });
    if (checkAt === null) {
      segments.push({
        key: "writing",
        label: "Writing, never run",
        ms: Math.max(0, endMs - editAt),
      });
      return segments;
    }
    const testingStart = Math.max(editAt, checkAt);
    segments.push({
      key: "writing",
      label: "Writing before first run",
      ms: Math.max(0, checkAt - editAt),
    });
    segments.push({
      key: "testing",
      label: "Testing and fixing",
      ms: Math.max(0, endMs - testingStart),
    });
    return segments;
  }

  segments.push({
    key: "testing",
    label: "Testing and fixing",
    ms: Math.max(0, endMs - checkAt!),
  });
  return segments;
}

export default function AttemptTimeBreakdown({
  attempt,
  firstAttempt,
}: {
  attempt: Attempt;
  firstAttempt?: Attempt;
}) {
  if (attempt.endedAt === undefined) return null;

  const phases = attemptPhases(attempt);
  const segments = buildSegments(phases);
  const barTotal = segments.reduce((sum, seg) => sum + seg.ms, 0);
  const inOvertime =
    (attempt.overtimeMs ?? 0) > 0 &&
    phases.acceptedMs !== null &&
    phases.acceptedMs > attempt.budgetMs;

  const totalLabel =
    phases.acceptedMs !== null
      ? `Accepted at ${formatTimecode(phases.acceptedMs)}${inOvertime ? " in overtime" : ""}`
      : `Not solved · ${formatTimecode(phases.activeMs)} active`;

  const firstPhases =
    firstAttempt && attempt.revisitOf?.startFrom === "starter"
      ? attemptPhases(firstAttempt)
      : null;

  return (
    <div className="attempt-time-breakdown" aria-label="Attempt time breakdown">
      <div className="attempt-time-row">
        <span className="attempt-time-total">{totalLabel}</span>
        {segments.length > 0 && (
          <div className="attempt-time-legend">
            {segments.map((seg) => (
              <span key={seg.key} className="attempt-time-item">
                <span
                  className={`attempt-time-swatch is-${seg.key}`}
                  aria-hidden="true"
                />
                {seg.label} {formatTimecode(seg.ms)}
              </span>
            ))}
          </div>
        )}
      </div>

      {segments.length > 0 && barTotal > 0 && (
        <div className="attempt-time-bar" aria-hidden="true">
          {segments.map((seg) =>
            seg.ms > 0 ? (
              <span
                key={seg.key}
                className={`attempt-time-segment is-${seg.key}`}
                style={{ width: `${(seg.ms / barTotal) * 100}%` }}
              />
            ) : null,
          )}
        </div>
      )}

      {firstPhases && (
        <div className="attempt-time-comparison">
          {firstPhases.acceptedMs !== null
            ? `First attempt: accepted at ${formatTimecode(firstPhases.acceptedMs)}`
            : `First attempt: not solved in ${formatTimecode(firstPhases.activeMs)}`}
        </div>
      )}
    </div>
  );
}
