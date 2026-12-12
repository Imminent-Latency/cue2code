import type { AiAllowance, AiAllowanceMeter } from "./platform/types";

export type AiAllowanceTone = "ok" | "warn" | "full";

export type AiAllowanceSummary = {
  /** The fullest meter, as a whole percentage. */
  percent: number;
  tone: AiAllowanceTone;
  meters: Array<AiAllowanceMeter & { percent: number }>;
  resetsAt?: number;
};

const WARN_PERCENT = 80;
const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;

/**
 * Checks a host's report and keeps what can be shown. Returns null when there
 * is nothing to show: no report, no meters, or no meter with a positive limit.
 */
export function normalizeAiAllowance(value: unknown): AiAllowance | null {
  if (!value || typeof value !== "object") return null;
  const report = value as { meters?: unknown; resetsAt?: unknown };
  if (!Array.isArray(report.meters)) return null;
  const meters: AiAllowanceMeter[] = [];
  for (const entry of report.meters) {
    if (!entry || typeof entry !== "object") continue;
    const { id, unit, used, limit } = entry as Record<string, unknown>;
    const usedCount = count(used);
    const limitCount = count(limit);
    if (typeof id !== "string" || !id || typeof unit !== "string" || !unit)
      continue;
    if (usedCount === null || !limitCount) continue;
    meters.push({
      id: id.slice(0, 40),
      unit: unit.slice(0, 40),
      used: usedCount,
      limit: limitCount,
    });
  }
  if (!meters.length) return null;
  const resetsAt = count(report.resetsAt);
  return resetsAt
    ? { meters: meters.slice(0, 6), resetsAt }
    : { meters: meters.slice(0, 6) };
}

/** A meter reads 100% only at its limit, and at least 1% once anything is used. */
function meterPercent({ used, limit }: AiAllowanceMeter) {
  if (used >= limit) return 100;
  if (used <= 0) return 0;
  return Math.min(99, Math.max(1, Math.round((used * 100) / limit)));
}

export function allowanceTone(percent: number): AiAllowanceTone {
  return percent >= 100 ? "full" : percent >= WARN_PERCENT ? "warn" : "ok";
}

export function summarizeAiAllowance(
  allowance: AiAllowance,
): AiAllowanceSummary {
  const meters = allowance.meters.map((meter) => ({
    ...meter,
    percent: meterPercent(meter),
  }));
  const percent = Math.max(...meters.map((meter) => meter.percent));
  return {
    percent,
    tone: allowanceTone(percent),
    meters,
    resetsAt: allowance.resetsAt,
  };
}

/** "Resets in 5 hours", or null when the host gave no reset time. */
export function resetLabel(
  resetsAt: number | undefined,
  now: number,
): string | null {
  if (!resetsAt) return null;
  const minutes = (resetsAt - now) / 60_000;
  if (minutes < 1) return "Resets in under a minute";
  if (minutes < 60) {
    const whole = Math.round(minutes);
    return `Resets in ${whole} ${whole === 1 ? "minute" : "minutes"}`;
  }
  const hours = Math.round(minutes / 60);
  return `Resets in ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

const figures = new Intl.NumberFormat("en");

/** "124 of 200". Use past the limit reads as the limit. */
export function meterFigures(meter: AiAllowanceMeter): string {
  return `${figures.format(Math.min(meter.used, meter.limit))} of ${figures.format(meter.limit)}`;
}

/** "124 of 200 requests" */
export function meterText(meter: AiAllowanceMeter): string {
  return `${meterFigures(meter)} ${meter.unit}`;
}
