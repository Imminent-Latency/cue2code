"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import {
  allowanceTone,
  meterFigures,
  meterText,
  normalizeAiAllowance,
  resetLabel,
  summarizeAiAllowance,
} from "@/lib/ai-allowance";
import type { AiAllowance } from "@/lib/platform/types";

const TICK_MS = 60_000;
const MIN_GAP_MS = 5_000;

/**
 * Reads the account's AI allowance from the host while `enabled`: on load,
 * when the tab regains focus, when `signal` changes, and once when the reset
 * time passes. It does not poll, so an idle tab sends nothing. A failed read
 * keeps the last value.
 */
export function useAiAllowance(enabled: boolean, signal?: unknown) {
  // Undefined is the first read. A successful null means this host has no meter.
  const [allowance, setAllowance] = useState<AiAllowance | null>();
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const lastRead = useRef(0);
  const readAfterReset = useRef<number | undefined>(undefined);

  const refresh = useCallback(async () => {
    if (Date.now() - lastRead.current < MIN_GAP_MS) return;
    lastRead.current = Date.now();
    try {
      const response = await fetch("/api/agent/allowance", {
        cache: "no-store",
      });
      if (!response.ok) throw new Error("Usage unavailable");
      const data = await response.json();
      setFailed(false);
      setAllowance(normalizeAiAllowance(data?.allowance));
      setNow(Date.now());
    } catch {
      // Leave the previous reading visible during a failed refresh.
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled) return;
    const delay = MIN_GAP_MS - (Date.now() - lastRead.current);
    if (delay <= 0) {
      void refresh();
      return;
    }
    const timer = window.setTimeout(() => void refresh(), delay);
    return () => window.clearTimeout(timer);
  }, [enabled, signal, refresh, retryCount]);

  // Keeps "Resets in…" current without asking the host, then reads once when the reset time passes.
  const resetsAt = enabled ? allowance?.resetsAt : undefined;
  useEffect(() => {
    if (!resetsAt) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      if (Date.now() >= resetsAt && readAfterReset.current !== resetsAt) {
        readAfterReset.current = resetsAt;
        void refresh();
      }
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [resetsAt, refresh]);

  return {
    allowance: enabled ? allowance ?? null : null,
    loading: enabled && allowance === undefined && !failed,
    unavailable: enabled && !allowance && failed,
    retry: () => {
      setFailed(false);
      setRetryCount(count => count + 1);
    },
    now,
  };
}

export function AllowanceMeterSkeleton() {
  return (
    <div className="ai-usage" aria-hidden="true">
      <div className="ai-usage-head">
        <span className="loading-shape" />
        <span className="loading-shape" />
      </div>
      <span className="ai-usage-bar loading-shape" />
    </div>
  );
}

/** Match the two common meter rows, their descriptions and the reset line. */
export function AllowanceRowsSkeleton() {
  return (
    <div className="ai-usage-details" aria-hidden="true">
      {[0, 1].map(index => (
        <div className="ai-usage-row" key={index}>
          <span className="loading-shape" />
          <span className="ai-usage-bar loading-shape" />
          <span className="ai-usage-row-value loading-shape" />
          <div className="ai-usage-row-description"><span className="loading-shape" /></div>
        </div>
      ))}
      <p className="settings-help usage-reset-placeholder"><span className="loading-shape" /></p>
    </div>
  );
}

/** The sidebar meter: the fullest allowance as a percentage and a bar. It opens the AI settings. */
export function AiAllowanceMeter({
  allowance,
  now,
  href,
  onOpen,
}: {
  allowance: AiAllowance | null;
  now: number;
  href: string;
  onOpen: (e: MouseEvent<HTMLAnchorElement>) => void;
}) {
  if (!allowance) {
    return (
      <a className="ai-usage" href={href} onClick={onOpen}
        aria-label="AI usage unavailable. Open AI settings to retry.">
        <span className="ai-usage-head">
          <span className="ai-usage-label">AI usage unavailable</span>
          <span className="ai-usage-short">AI</span>
          <span aria-hidden="true">—</span>
        </span>
        <span className="ai-usage-bar" style={{ visibility: "hidden" }} aria-hidden="true" />
      </a>
    );
  }
  const summary = summarizeAiAllowance(allowance);
  const reset = resetLabel(summary.resetsAt, now);
  const detail = summary.meters.map((meter) => meterText(meter, allowance.preview)).join(" · ");
  const label = allowance.preview ? "AI usage preview" : "AI usage";
  return (
    <a
      className="ai-usage"
      data-tone={summary.tone}
      href={href}
      onClick={onOpen}
      title={[detail, reset].filter(Boolean).join(" · ")}
      aria-label={`${label}. ${summary.percent}% used. ${detail}.${reset ? ` ${reset}.` : ""} Open AI settings.`}
    >
      <span className="ai-usage-head">
        <span className="ai-usage-label">{label}</span>
        <span className="ai-usage-short" aria-hidden="true">AI</span>
        <span className="ai-usage-value">{summary.percent}%</span>
      </span>
      <span className="ai-usage-bar" aria-hidden="true">
        {summary.percent > 0 && (
          <span style={{ width: `${summary.percent}%` }} />
        )}
      </span>
      {summary.tone !== "ok" && reset && (
        <span className="ai-usage-note">{reset}</span>
      )}
    </a>
  );
}

/** Every meter with its figures, for the AI settings page. */
export function AiAllowanceDetails({
  allowance,
  now,
}: {
  allowance: AiAllowance;
  now: number;
}) {
  const summary = summarizeAiAllowance(allowance);
  const reset = resetLabel(summary.resetsAt, now);
  return (
    <div className="ai-usage-details">
      {summary.meters.map((meter) => (
        <div
          className="ai-usage-row"
          key={meter.id}
          data-tone={allowance.preview ? "ok" : allowanceTone(meter.percent)}
        >
          <span className="ai-usage-row-label">
            {meter.unit.charAt(0).toUpperCase() + meter.unit.slice(1)}
          </span>
          <span
            className="ai-usage-bar"
            role="meter"
            aria-label={`${meter.unit} used`}
            aria-valuemin={0}
            aria-valuemax={meter.limit}
            aria-valuenow={Math.min(meter.used, meter.limit)}
            aria-valuetext={meterText(meter, allowance.preview)}
          >
            {meter.percent > 0 && (
              <span style={{ width: `${meter.percent}%` }} />
            )}
          </span>
          <span className="ai-usage-row-value">{meterFigures(meter, allowance.preview)}</span>
          {meter.description && (
            <p className="ai-usage-row-description">{meter.description}</p>
          )}
        </div>
      ))}
      {reset && <p className="settings-help">{reset}.</p>}
    </div>
  );
}
