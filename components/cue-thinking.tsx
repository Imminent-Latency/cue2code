"use client";
import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Brain,
  ChevronDown,
  ListChecks,
  LoaderCircle,
  Wrench,
} from "lucide-react";
import { formatDuration } from "@/lib/timecode";
import type { PrescriptionJobStep } from "@/lib/prescription-types";

const formatStepDuration = (ms: number) => formatDuration(ms, { msBelow: 100 });

function stepIcon(step: PrescriptionJobStep) {
  if (step.state === "failed") return <AlertCircle size={14} />;
  if (step.kind === "thinking") return <Brain size={14} />;
  if (step.kind === "stage") return <ListChecks size={14} />;
  return <Wrench size={14} />;
}

export default function CueThinkingActivity({
  label,
  detail,
  startedAt,
  steps,
  active = true,
  tourTarget = false,
  reportRegion,
  reportLabel,
  ariaLabel,
}: {
  label: string;
  detail?: string;
  startedAt?: number;
  steps?: PrescriptionJobStep[];
  active?: boolean;
  tourTarget?: boolean;
  reportRegion?: string;
  reportLabel?: string;
  ariaLabel?: string;
}) {
  const [opened, setOpened] = useState(false);
  const fallbackStartRef = useRef<number>(startedAt ?? Date.now());
  const [now, setNow] = useState<number>(() => startedAt ?? fallbackStartRef.current);

  useEffect(() => {
    fallbackStartRef.current = startedAt ?? Date.now();
    setNow(Date.now());
  }, [startedAt]);

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [active]);

  const effectiveStart = startedAt ?? fallbackStartRef.current;
  const elapsedMs = Math.max(0, now - effectiveStart);
  const elapsedText = elapsedMs >= 1000 ? formatStepDuration(elapsedMs) : "";

  const hasSteps = Boolean(steps && steps.length > 0);
  const activeStep = steps?.findLast((s) => s.state === "running");
  const headline = activeStep?.label ?? label;
  const stepCountText = hasSteps
    ? `${steps!.length} ${steps!.length === 1 ? "step" : "steps"}`
    : "";
  const metaParts = [elapsedText, stepCountText].filter(Boolean);

  const latestNote = steps?.findLast((s) => Boolean(s.note))?.note;
  const latestCompleted =
    steps && steps.length >= 2
      ? steps.findLast((s) => s.state === "complete")?.label
      : undefined;
  const preview = !opened && active ? (latestNote ?? latestCompleted ?? detail) : undefined;

  return (
    <div
      className="cue-thinking"
      {...(tourTarget ? { "data-tour": "today-challenge" } : {})}
      {...(reportRegion ? { "data-report-region": reportRegion } : {})}
      {...(reportLabel ? { "data-report-label": reportLabel } : {})}
    >
      {hasSteps ? (
        <div className="agent-activity-row">
          <button
            type="button"
            className="agent-activity-toggle cue-thinking-toggle"
            aria-expanded={opened}
            aria-label={ariaLabel ?? label}
            onClick={() => setOpened((v) => !v)}
          >
            {active ? <LoaderCircle size={14} className="spin" /> : null}
            <span role="status" className={active ? "cue-thinking-label" : undefined}>
              {headline}
            </span>
            {metaParts.length > 0 && <small>{metaParts.join(" · ")}</small>}
            <ChevronDown size={14} className={opened ? "rotated" : ""} />
          </button>
        </div>
      ) : (
        <div className="cue-thinking-row" aria-label={ariaLabel ?? label}>
          {active ? <LoaderCircle size={14} className="spin" /> : null}
          <span role="status" className={active ? "cue-thinking-label" : undefined}>
            {headline}
          </span>
          {metaParts.length > 0 && <small>{metaParts.join(" · ")}</small>}
        </div>
      )}

      {preview && (
        <div className="agent-activity-live-preview" aria-live="polite">
          <Brain size={14} />
          <span>{preview}</span>
        </div>
      )}

      {hasSteps && opened && (
        <div className="agent-activity-content">
          {steps!.map((step) => {
            const stepElapsed =
              step.endedAt != null
                ? Math.max(0, step.endedAt - step.startedAt)
                : step.state === "running" && active
                  ? Math.max(0, now - step.startedAt)
                  : undefined;
            const timingText = `${step.state}${
              stepElapsed !== undefined ? ` · ${formatStepDuration(stepElapsed)}` : ""
            }`;
            return (
              <div className="agent-activity-step static" key={step.id}>
                <div className="agent-activity-step-row">
                  {stepIcon(step)}
                  <span>{step.label}</span>
                  <small>{timingText}</small>
                </div>
                {step.note && (
                  <p className="agent-activity-step-preview">{step.note}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
