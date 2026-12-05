"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Brain,
  ChevronDown,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  Square,
  Wrench,
} from "lucide-react";
import { api } from "@/lib/browser";
import { traceRouteHref } from "@/lib/routes";
import type {
  AgentActivityData,
  AgentActivityStep,
} from "@/lib/agent-activity-types";

function formatDuration(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 100) return `${Math.round(clamped)}ms`;
  if (clamped < 60_000) return `${(clamped / 1000).toFixed(1)}s`;
  const totalSec = Math.floor(clamped / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${mins}m ${secs}s`;
}

function renderSummaryText(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function stepIcon(step: AgentActivityStep) {
  if (step.kind === "reasoning") return <Brain size={12} />;
  if (step.kind === "revision") return <RefreshCw size={12} />;
  if (step.kind === "stage" || step.kind === "audit")
    return <Sparkles size={12} />;
  if (step.kind === "error") return <AlertCircle size={12} />;
  return <Wrench size={12} />;
}

export default function AgentActivity({
  attemptId,
  feature,
  traceId,
  subjectId,
  active = false,
  onStop,
  stopping = false,
}: {
  attemptId: string;
  feature: "reflection" | "coaching" | "java-help";
  traceId?: string;
  subjectId?: string;
  active?: boolean;
  onStop?: () => void;
  stopping?: boolean;
}) {
  const [opened, setOpened] = useState(false),
    [data, setData] = useState<AgentActivityData | null>(null),
    [error, setError] = useState(""),
    [now, setNow] = useState(() => Date.now());
  const since = useRef(Date.now() - 2000);
  const clockOffsetRef = useRef(0);
  const prevActiveRef = useRef(active);

  useEffect(() => {
    if (!traceId && active && !prevActiveRef.current) {
      since.current = Date.now() - 2000;
    }
    prevActiveRef.current = active;
  }, [active, traceId]);

  useEffect(() => {
    if (!traceId && !active && !subjectId) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    setData(null);
    setError("");
    const poll = async () => {
      try {
        const p = new URLSearchParams({
          attemptId,
          feature,
          details: "1",
        });
        if (traceId) p.set("traceId", traceId);
        else {
          p.set("since", String(since.current));
          if (subjectId) p.set("subjectId", subjectId);
        }
        const result = await api(`/api/agent/activity?${p}`);
        if (!live) return;
        const activity: AgentActivityData | null = result.activity ?? null;
        if (activity?.serverNow) {
          clockOffsetRef.current = activity.serverNow - Date.now();
        }
        setData(activity);
        setError("");
        if (active || activity?.status === "running")
          timer = setTimeout(poll, 800);
      } catch {
        if (live) {
          setError("Activity is temporarily unavailable.");
          if (active) timer = setTimeout(poll, 3000);
        }
      }
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [attemptId, feature, traceId, subjectId, active]);

  const working = data?.status === "running" || (!data && active);

  useEffect(() => {
    if (!working) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [working]);

  if (!traceId && !active && !subjectId) return null;
  if (!data && !active && !error) return null;

  const liveNow = now + clockOffsetRef.current;
  const totalElapsedMs = data
    ? data.endedAt != null
      ? Math.max(0, data.endedAt - data.startedAt)
      : working
        ? Math.max(0, liveNow - data.startedAt)
        : undefined
    : undefined;
  const metaParts = [
    totalElapsedMs !== undefined ? formatDuration(totalElapsedMs) : "",
    data?.steps.length
      ? `${data.steps.length} ${data.steps.length === 1 ? "step" : "steps"}`
      : "",
  ].filter(Boolean);

  return (
    <div className="agent-chat-activity">
      <div className="agent-activity-row">
        <button
          type="button"
          className="agent-activity-toggle"
          aria-label={`Agent activity: ${data?.label ?? (active ? "Starting agent" : "View activity")}`}
          aria-expanded={opened}
          onClick={() => setOpened(!opened)}
        >
          {working ? (
            <LoaderCircle size={13} className="spin" />
          ) : data && data.status !== "succeeded" ? (
            <AlertCircle size={13} />
          ) : null}
          <span role="status">
            {data?.label ?? (active ? "Starting agent…" : "Agent activity")}
          </span>
          {metaParts.length > 0 && <small>{metaParts.join(" · ")}</small>}
          <ChevronDown size={13} className={opened ? "rotated" : ""} />
        </button>
        {!active && data?.status === "running" && onStop && (
          <button
            type="button"
            className="agent-activity-stop"
            disabled={stopping}
            onClick={onStop}
          >
            <Square size={10} fill="currentColor" />{" "}
            {stopping ? "Stopping…" : "Stop"}
          </button>
        )}
      </div>
      {!opened &&
        working &&
        data?.liveReasoning?.text &&
        !data.detailsHidden && (
          <div className="agent-activity-live-preview" aria-live="polite">
            <Brain size={12} />
            <span>{renderSummaryText(data.liveReasoning.text)}</span>
          </div>
        )}
      {opened && (
        <div className="agent-activity-content">
          {error && <p className="small">{error}</p>}
          {data?.detailsHidden && feature === "java-help" && (
            <p className="small">
              Tool details and thinking summaries become available when the
              reference reply is delivered.
            </p>
          )}
          {data?.steps.map((step) => {
            const elapsedMs =
              step.durationMs ??
              (step.state === "running" && working
                ? Math.max(0, liveNow - step.at)
                : undefined);
            const timingText = `${step.state}${
              elapsedMs !== undefined ? ` · ${formatDuration(elapsedMs)}` : ""
            }`;
            const nestedClass = step.nested ? " nested" : "";
            if (step.kind === "reasoning") {
              return (
                <div
                  className={`agent-activity-reasoning-step${nestedClass}`}
                  key={step.id}
                >
                  <div className="agent-activity-step-row">
                    {stepIcon(step)}
                    <span>{step.label}</span>
                    <small>{timingText}</small>
                  </div>
                  {step.text && (
                    <div className="agent-thinking-summary">
                      {renderSummaryText(step.text)}
                    </div>
                  )}
                </div>
              );
            }
            const hasDetails =
              step.input !== undefined ||
              step.output !== undefined ||
              Boolean(step.text);
            if (!hasDetails) {
              return (
                <div
                  className={`agent-activity-step static${nestedClass}`}
                  key={step.id}
                >
                  <div className="agent-activity-step-row">
                    {stepIcon(step)}
                    <span>{step.label}</span>
                    <small>{timingText}</small>
                  </div>
                  {step.preview && (
                    <p className="agent-activity-step-preview">{step.preview}</p>
                  )}
                </div>
              );
            }
            return (
              <details
                className={`agent-activity-step${nestedClass}`}
                key={step.id}
              >
                <summary>
                  <div className="agent-activity-step-row">
                    {stepIcon(step)}
                    <span>{step.label}</span>
                    <small>{timingText}</small>
                  </div>
                  {step.preview && (
                    <p className="agent-activity-step-preview">{step.preview}</p>
                  )}
                </summary>
                {step.text && (
                  <p className="agent-thinking-summary">
                    {renderSummaryText(step.text)}
                  </p>
                )}
                {step.input !== undefined && (
                  <>
                    <strong>Input</strong>
                    <pre>{JSON.stringify(step.input, null, 2)}</pre>
                  </>
                )}
                {step.output !== undefined && (
                  <>
                    <strong>Result</strong>
                    <pre>{JSON.stringify(step.output, null, 2)}</pre>
                  </>
                )}
              </details>
            );
          })}
          {data &&
            !data.hasReasoningSummary &&
            !data.liveReasoning &&
            data.status !== "running" &&
            !data.detailsHidden && (
              <p className="small">
                This run did not provide a thinking summary.
              </p>
            )}
          {data && !(feature === "java-help" && data.detailsHidden) && (
            <a
              className="agent-trace-link"
              href={traceRouteHref(data.traceId)}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open full diagnostics
            </a>
          )}
        </div>
      )}
    </div>
  );
}
