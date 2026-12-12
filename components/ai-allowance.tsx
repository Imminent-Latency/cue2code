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
  const [allowance, setAllowance] = useState<AiAllowance | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const lastRead = useRef(0);
  const readAfterReset = useRef<number | undefined>(undefined);

  const refresh = useCallback(async (force = false) => {
    if (!force && Date.now() - lastRead.current < MIN_GAP_MS) return;
    lastRead.current = Date.now();
    try {
      const response = await fetch("/api/agent/allowance", {
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = await response.json();
      setAllowance(normalizeAiAllowance(data?.allowance));
      setNow(Date.now());
    } catch {
      // Keep the last reading. The next refresh tries again.
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh(true);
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
    if (enabled) void refresh();
  }, [enabled, signal, refresh]);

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

  return { allowance: enabled ? allowance : null, now };
}

/** The sidebar meter: the fullest allowance as a percentage and a bar. It opens the AI settings. */
export function AiAllowanceMeter({
  allowance,
  now,
  href,
  onOpen,
}: {
  allowance: AiAllowance;
  now: number;
  href: string;
  onOpen: (e: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const summary = summarizeAiAllowance(allowance);
  const reset = resetLabel(summary.resetsAt, now);
  const detail = summary.meters.map(meterText).join(" · ");
  const label = summary.tone === "full" ? "AI limit reached" : "AI usage";
  return (
    <a
      className="ai-usage"
      data-tone={summary.tone}
      href={href}
      onClick={onOpen}
      title={[detail, reset].filter(Boolean).join(" · ")}
      aria-label={`${label}: ${summary.percent}% used. ${detail}.${reset ? ` ${reset}.` : ""} Open AI settings.`}
    >
      <span className="ai-usage-head">
        <span className="ai-usage-label">{label}</span>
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
          data-tone={allowanceTone(meter.percent)}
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
            aria-valuetext={meterText(meter)}
          >
            {meter.percent > 0 && (
              <span style={{ width: `${meter.percent}%` }} />
            )}
          </span>
          <span className="ai-usage-row-value">{meterFigures(meter)}</span>
        </div>
      ))}
      {reset && <p className="settings-help">{reset}.</p>}
    </div>
  );
}
