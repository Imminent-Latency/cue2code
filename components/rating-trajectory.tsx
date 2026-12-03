"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Brain, TrendingUp } from "lucide-react";
import { Button, Panel } from "./ui";
import type { RatingsProfileDto } from "./skill-profile";
import {
  buildRecallQueue,
  buildTrajectoryChartGeometry,
} from "@/lib/practice-metrics";

// Charts draw in real pixels (viewBox width = rendered width) so SVG text
// renders at its declared size at every viewport instead of scaling.
const DEFAULT_CHART_WIDTH = 640;
const CHART_HEIGHT = 184;
const PAD_LEFT = 44;
const PAD_RIGHT = 14;
const PAD_TOP = 12;
const PAD_BOTTOM = 26;
const MIN_X_LABEL_GAP = 40;

export function useMeasuredWidth<T extends Element>(fallback: number) {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry.contentRect.width);
      if (next > 0) setWidth(next);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function RatingTrajectoryCard({
  ratings,
  onOpen,
}: {
  ratings: RatingsProfileDto;
  onOpen?: (id: string) => void;
}) {
  const trajectory = ratings.trajectory ?? [];
  const [wrapRef, chartWidth] = useMeasuredWidth<HTMLDivElement>(
    DEFAULT_CHART_WIDTH,
  );
  const geometry = useMemo(
    () =>
      buildTrajectoryChartGeometry(trajectory, {
        width: chartWidth,
        height: CHART_HEIGHT,
        padLeft: PAD_LEFT,
        padRight: PAD_RIGHT,
        padTop: PAD_TOP,
        padBottom: PAD_BOTTOM,
      }),
    [trajectory, chartWidth],
  );
  const pointGap =
    geometry.points.length > 1
      ? (chartWidth - PAD_LEFT - PAD_RIGHT) / (geometry.points.length - 1)
      : chartWidth;
  const labelStep = Math.max(1, Math.ceil(MIN_X_LABEL_GAP / pointGap));
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const remaining = Math.max(
    0,
    ratings.calibrationTarget - ratings.prescribedGradedCount,
  );
  const hasSeries = ratings.revealed && trajectory.length >= 2;
  const latestPoint = trajectory.at(-1) ?? null;
  const startPoint = trajectory[0] ?? null;
  const activeIdx =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < trajectory.length
      ? hoveredIdx
      : trajectory.length - 1;
  const activePoint = hasSeries ? (trajectory[activeIdx] ?? latestPoint) : null;

  const netDelta =
    latestPoint && startPoint ? latestPoint.globalMu - startPoint.globalMu : 0;
  const deltaPrefix = netDelta > 0 ? `+${netDelta}` : `${netDelta}`;

  return (
    <Panel className="panel trajectory-panel">
      <div className="section-heading">
        <div>
          <h3>
            <TrendingUp size={16} /> Rating &amp; σ trajectory
          </h3>
          <span className="small text-muted">
            {ratings.revealed
              ? "Global skill estimate and uncertainty band across graded sessions"
              : "Skill history unlocks after initial calibration"}
          </span>
        </div>
        {hasSeries && latestPoint && startPoint && (
          <span className="trajectory-headline-stat">
            {deltaPrefix} pts · σ {startPoint.globalSigma} →{" "}
            {latestPoint.globalSigma}
          </span>
        )}
      </div>

      <div
        ref={wrapRef}
        className={`trajectory-wrap${!ratings.revealed ? " is-locked" : ""}`}
      >
        <svg
          className="trajectory-svg"
          viewBox={`0 0 ${chartWidth} ${CHART_HEIGHT}`}
          width={chartWidth}
          height={CHART_HEIGHT}
          role="img"
          aria-label="Global skill rating and sigma trajectory"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {geometry.ticks.map((tick, idx) => {
            const plotH = CHART_HEIGHT - PAD_TOP - PAD_BOTTOM;
            const y = Number(
              (
                PAD_TOP +
                ((geometry.yMax - tick) /
                  Math.max(1, geometry.yMax - geometry.yMin)) *
                  plotH
              ).toFixed(2),
            );
            return (
              <g key={idx}>
                <line
                  x1={PAD_LEFT}
                  y1={y}
                  x2={chartWidth - PAD_RIGHT}
                  y2={y}
                  className="trajectory-grid-line"
                />
                {ratings.revealed && (
                  <text
                    x={PAD_LEFT - 6}
                    y={y + 4}
                    textAnchor="end"
                    className="trajectory-axis-label"
                  >
                    {tick}
                  </text>
                )}
              </g>
            );
          })}

          {ratings.revealed &&
            geometry.baselineY >= PAD_TOP &&
            geometry.baselineY <= CHART_HEIGHT - PAD_BOTTOM && (
              <line
                x1={PAD_LEFT}
                y1={geometry.baselineY}
                x2={chartWidth - PAD_RIGHT}
                y2={geometry.baselineY}
                className="trajectory-baseline"
              />
            )}

          {hasSeries && geometry.bandPath && (
            <path d={geometry.bandPath} className="trajectory-band" />
          )}

          {hasSeries && geometry.linePath && (
            <path d={geometry.linePath} className="trajectory-line" />
          )}

          {hasSeries &&
            geometry.points.map((mapped, idx) => {
              const isSelected = activeIdx === idx;
              const isSession = mapped.point.attemptId !== null;
              return (
                <g key={`${mapped.point.index}-${mapped.point.label}`}>
                  {(idx === geometry.points.length - 1 ||
                    (idx % labelStep === 0 &&
                      geometry.points.length - 1 - idx >= labelStep)) && (
                    <text
                      x={mapped.x}
                      y={CHART_HEIGHT - 7}
                      textAnchor="middle"
                      className="trajectory-axis-label"
                    >
                      {mapped.point.label}
                    </text>
                  )}
                  <g
                    tabIndex={0}
                    role="button"
                    aria-label={`${mapped.point.label}: ${mapped.point.title}, rating ${mapped.point.globalMu} ± ${mapped.point.globalSigma}`}
                    className="trajectory-point-hit"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onFocus={() => setHoveredIdx(idx)}
                    onClick={() => {
                      if (mapped.point.attemptId && onOpen) {
                        onOpen(mapped.point.attemptId);
                      } else {
                        setHoveredIdx(idx);
                      }
                    }}
                  >
                    <circle
                      cx={mapped.x}
                      cy={mapped.y}
                      r={10}
                      fill="transparent"
                    />
                    <circle
                      cx={mapped.x}
                      cy={mapped.y}
                      r={isSelected ? 5 : isSession ? 3.5 : 3}
                      className={`trajectory-point${isSelected ? " is-active" : ""}${!isSession ? " is-prior" : ""}`}
                    />
                  </g>
                </g>
              );
            })}
        </svg>

        {!ratings.revealed && (
          <div className="trajectory-locked-overlay">
            <span className="pill">
              Trajectory unlocks after {remaining} more graded session
              {remaining === 1 ? "" : "s"}
            </span>
          </div>
        )}
      </div>

      <div className="trajectory-footer">
        <div className="trajectory-legend">
          <span>
            <i className="legend-dot impl" /> Global rating
          </span>
          <span>
            <i className="legend-band" /> ±1σ uncertainty
          </span>
          <span>
            <i className="legend-line global" /> 1000 baseline
          </span>
        </div>

        <div className="trajectory-inspector" aria-live="polite">
          {!ratings.revealed ? (
            <span>Complete calibration to inspect per-session rating shifts</span>
          ) : activePoint ? (
            <>
              <strong>
                {activePoint.label} · {activePoint.title}
                {activePoint.difficulty ? ` (${activePoint.difficulty})` : ""}
              </strong>
              {activePoint.verdict && <span>{activePoint.verdict}</span>}
              <span>
                {activePoint.globalMu} ± {activePoint.globalSigma}
                {activePoint.index > 0
                  ? ` (${activePoint.deltaMu >= 0 ? `+${activePoint.deltaMu}` : activePoint.deltaMu})`
                  : ""}
              </span>
              {activePoint.attemptId && onOpen && (
                <Button
                  className="text-button"
                  onClick={() => onOpen(activePoint.attemptId!)}
                >
                  Open session
                </Button>
              )}
            </>
          ) : (
            <span>No graded sessions recorded yet</span>
          )}
        </div>
      </div>
    </Panel>
  );
}

export function RecallAttentionSection({
  ratings,
}: {
  ratings: RatingsProfileDto;
}) {
  const queue = useMemo(
    () => buildRecallQueue(ratings.concepts, ratings.domains),
    [ratings.concepts, ratings.domains],
  );
  const totalConcepts = Math.max(1, ratings.concepts.length);
  const segments = [
    { key: "applied", label: "Applied", count: queue.counts.applied },
    { key: "coached", label: "Coached", count: queue.counts.coached },
    { key: "probed", label: "Probed", count: queue.counts.probed },
    { key: "unseen", label: "Unseen", count: queue.counts.unseen },
  ] as const;

  return (
    <div className="recall-section">
      <div className="section-heading">
        <div>
          <h3>
            <Brain size={16} /> Recall &amp; refresh queue
          </h3>
          <span className="small text-muted">
            {queue.counts.applied} applied · {queue.counts.coached} coached ·{" "}
            {queue.counts.probed} probed · {queue.counts.unseen} unseen
          </span>
        </div>
        <span
          className={`pill${queue.needsAttentionCount > 0 ? " warn" : ""}`}
        >
          {queue.needsAttentionCount > 0
            ? `${queue.needsAttentionCount} need attention`
            : "Retention on track"}
        </span>
      </div>

      <div
        className="recall-status-bar"
        aria-label="Concept mastery distribution"
      >
        {segments.map((seg) =>
          seg.count > 0 ? (
            <span
              key={seg.key}
              className={`recall-seg is-${seg.key}`}
              style={{ width: `${(seg.count / totalConcepts) * 100}%` }}
              title={`${seg.count} ${seg.label.toLowerCase()}`}
            />
          ) : null,
        )}
      </div>

      {queue.rustyDomains.length > 0 && (
        <div className="recall-rusty-bar">
          <span className="small text-muted">
            <AlertTriangle size={13} /> Rusty domains:
          </span>
          {queue.rustyDomains.map((d) => (
            <span key={d.id} className="pill warn">
              {d.label}
            </span>
          ))}
        </div>
      )}

      {queue.attentionItems.length > 0 ? (
        <div className="recall-list">
          {queue.attentionItems.map((item) => (
            <div key={item.slug} className="recall-row">
              <div className="recall-row-main">
                <strong title={item.label}>{item.label}</strong>
                <small>{item.domainLabel}</small>
              </div>
              <div className="recall-row-meta">
                <small>
                  {item.retrievability !== null
                    ? `${Math.round(item.retrievability * 100)}% recall`
                    : "Unscheduled"}
                  {item.stabilityDays > 0
                    ? ` · ${item.stabilityDays}d stability`
                    : ""}
                  {item.lapses > 0
                    ? ` · ${item.lapses} lapse${item.lapses === 1 ? "" : "s"}`
                    : ""}
                </small>
                <span
                  className={`pill${item.tone === "warn" ? " warn" : item.tone === "ok" ? " mint" : ""}`}
                >
                  {item.urgencyLabel}
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="small text-muted recall-empty">
          Active concepts will appear here as you practice across domains.
        </p>
      )}
    </div>
  );
}
