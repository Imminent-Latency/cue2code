"use client";
import { useMemo, useState } from "react";
import { SegmentedControl } from "@mantine/core";
import { Panel } from "./ui";
import type { RatingsProfileDto } from "./skill-profile";
import { useMeasuredWidth } from "./rating-trajectory";
import type { DomainId } from "@/lib/skill-ratings";
import {
  buildTridecagonGeometry,
  type RadarScaleMode,
  type RadarSeriesMode,
} from "@/lib/practice-metrics";

type LayoutMode = "overlay" | "split";

// The radar draws in real pixels (viewBox = rendered width) so 12px labels
// stay 12px. Side labels need ~LABEL_SPACE px; the radius takes the rest.
const LABEL_SPACE = 112;
const LABEL_OFFSET = 14;
const VERTICAL_ROOM = 38;
const MIN_RADIUS = 72;

function DomainRadarSvg({
  domains,
  globalMu,
  revealed,
  layoutMode,
  seriesMode,
  scaleMode,
  activeDomainId,
  onActiveDomainChange,
  title,
}: {
  domains: RatingsProfileDto["domains"];
  globalMu: number;
  revealed: boolean;
  layoutMode: LayoutMode;
  seriesMode: RadarSeriesMode;
  scaleMode: RadarScaleMode;
  activeDomainId: DomainId | null;
  onActiveDomainChange: (id: DomainId | null) => void;
  title?: string;
}) {
  const isSplit = layoutMode === "split";
  const [stageRef, width] = useMeasuredWidth<HTMLDivElement>(
    isSplit ? 420 : 520,
  );
  const radius = Math.round(
    Math.max(
      MIN_RADIUS,
      Math.min(isSplit ? 130 : 150, (width - 2 * LABEL_SPACE) / 2 - LABEL_OFFSET),
    ),
  );
  const labelRadius = radius + LABEL_OFFSET;
  const height = 2 * radius + 2 * VERTICAL_ROOM;
  const cx = Math.round(width / 2);
  const cy = radius + VERTICAL_ROOM;

  const geometry = useMemo(
    () =>
      buildTridecagonGeometry(domains, globalMu, {
        cx,
        cy,
        radius,
        labelRadius,
        scaleMode,
        seriesMode,
      }),
    [domains, globalMu, cx, cy, radius, labelRadius, scaleMode, seriesMode],
  );

  const showImpl = revealed && seriesMode !== "selection";
  const showSel = revealed && seriesMode !== "implementation";

  return (
    <div
      ref={stageRef}
      className="domain-radar-stage"
      onMouseLeave={() => onActiveDomainChange(null)}
    >
      {title && <div className="domain-radar-stage-title">{title}</div>}
      <svg
        className="domain-radar-svg"
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        role="img"
        aria-label={title ? `${title} tridecagon chart` : "13 domain ratings tridecagon chart"}
      >
        {geometry.rings.map((ring, idx) => (
          <g key={idx}>
            <polygon
              points={ring.points}
              className="domain-radar-ring"
            />
            {revealed && (
              <text
                x={ring.labelX}
                y={ring.labelY}
                className="domain-radar-tick"
              >
                {ring.value}
              </text>
            )}
          </g>
        ))}

        {revealed && (
          <polygon
            points={geometry.globalRingPoints}
            className="domain-radar-global-ring"
          />
        )}

        {geometry.spokes.map((spoke) => {
          const isActive = activeDomainId === spoke.id;
          return (
            <line
              key={spoke.id}
              x1={cx}
              y1={cy}
              x2={spoke.x2}
              y2={spoke.y2}
              className={`domain-radar-spoke${isActive ? " is-active" : ""}`}
            />
          );
        })}

        {showSel && (
          <polygon
            points={geometry.selPolygon}
            className={`domain-radar-poly-sel${layoutMode === "overlay" ? " is-dashed" : ""}`}
          />
        )}

        {showImpl && (
          <polygon
            points={geometry.implPolygon}
            className="domain-radar-poly-impl"
          />
        )}

        {showSel &&
          geometry.selPoints.map((pt) => {
            const isActive = activeDomainId === pt.id;
            const isPriorOnly = pt.domain.implAttempts === 0;
            return (
              <g
                key={`sel-${pt.id}`}
                tabIndex={0}
                role="button"
                aria-label={`${pt.domain.label}: selection ${pt.value}`}
                className="domain-radar-vertex-hit"
                onMouseEnter={() => onActiveDomainChange(pt.id)}
                onFocus={() => onActiveDomainChange(pt.id)}
                onClick={() => onActiveDomainChange(pt.id)}
              >
                <circle cx={pt.x} cy={pt.y} r={10} fill="transparent" />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isActive ? 5 : 3.5}
                  className={`domain-radar-dot-sel${isPriorOnly ? " is-prior" : ""}${isActive ? " is-active" : ""}`}
                />
              </g>
            );
          })}

        {showImpl &&
          geometry.implPoints.map((pt) => {
            const isActive = activeDomainId === pt.id;
            const isPriorOnly = pt.domain.implAttempts === 0;
            return (
              <g
                key={`impl-${pt.id}`}
                tabIndex={0}
                role="button"
                aria-label={`${pt.domain.label}: implementation ${pt.value}`}
                className="domain-radar-vertex-hit"
                onMouseEnter={() => onActiveDomainChange(pt.id)}
                onFocus={() => onActiveDomainChange(pt.id)}
                onClick={() => onActiveDomainChange(pt.id)}
              >
                <circle cx={pt.x} cy={pt.y} r={10} fill="transparent" />
                {pt.domain.rusty && (
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={isActive ? 7.5 : 6}
                    className="domain-radar-dot-rusty"
                  />
                )}
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={isActive ? 5.5 : 4}
                  className={`domain-radar-dot-impl${isPriorOnly ? " is-prior" : ""}${isActive ? " is-active" : ""}`}
                />
              </g>
            );
          })}

        {geometry.spokes.map((spoke) => {
          const isActive = activeDomainId === spoke.id;
          const dy =
            spoke.labelY < cy - radius * 0.8
              ? -2
              : spoke.labelY > cy + radius * 0.8
                ? 10
                : 4;
          return (
            <text
              key={`lbl-${spoke.id}`}
              x={spoke.labelX}
              y={spoke.labelY + dy}
              textAnchor={spoke.textAnchor}
              tabIndex={0}
              className={`domain-radar-label${isActive ? " is-active" : ""}`}
              onMouseEnter={() => onActiveDomainChange(spoke.id)}
              onFocus={() => onActiveDomainChange(spoke.id)}
              onClick={() => onActiveDomainChange(spoke.id)}
            >
              {spoke.shortLabel}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

export function DomainTridecagonChart({
  ratings,
  activeDomainId,
  onActiveDomainChange,
}: {
  ratings: RatingsProfileDto;
  activeDomainId: DomainId | null;
  onActiveDomainChange: (id: DomainId | null) => void;
}) {
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("overlay");
  const [scaleMode, setScaleMode] = useState<RadarScaleMode>("auto");

  const activeDomain = useMemo(
    () => ratings.domains.find((d) => d.id === activeDomainId) ?? null,
    [ratings.domains, activeDomainId],
  );
  const remaining = Math.max(
    0,
    ratings.calibrationTarget - ratings.prescribedGradedCount,
  );

  return (
    <Panel className="panel domain-radar-panel">
      <div className="section-heading">
        <div>
          <h3>13-Domain Tridecagon Profile</h3>
          <span className="small text-muted">
            {ratings.revealed
              ? `Implementation vs. problem selection around global ${ratings.globalMu}`
              : "13 algorithmic domains unlock after calibration"}
          </span>
        </div>
        <div className="domain-radar-controls">
          <SegmentedControl
            size="xs"
            aria-label="Radar chart layout"
            value={layoutMode}
            onChange={(val) => setLayoutMode(val as LayoutMode)}
            data={[
              { label: "Overlay", value: "overlay" },
              { label: "Split", value: "split" },
            ]}
          />
          <SegmentedControl
            size="xs"
            aria-label="Radar rating scale"
            value={scaleMode}
            onChange={(val) => setScaleMode(val as RadarScaleMode)}
            data={[
              { label: "Auto", value: "auto" },
              { label: "Full", value: "full" },
            ]}
          />
        </div>
      </div>

      <div className={`domain-radar-wrap${!ratings.revealed ? " is-locked" : ""}`}>
        <div
          className={`domain-radar-grid${layoutMode === "split" ? " is-split" : ""}`}
        >
          {layoutMode === "overlay" ? (
            <DomainRadarSvg
              domains={ratings.domains}
              globalMu={ratings.globalMu}
              revealed={ratings.revealed}
              layoutMode="overlay"
              seriesMode="both"
              scaleMode={scaleMode}
              activeDomainId={activeDomainId}
              onActiveDomainChange={onActiveDomainChange}
            />
          ) : (
            <>
              <DomainRadarSvg
                domains={ratings.domains}
                globalMu={ratings.globalMu}
                revealed={ratings.revealed}
                layoutMode="split"
                seriesMode="implementation"
                scaleMode={scaleMode}
                activeDomainId={activeDomainId}
                onActiveDomainChange={onActiveDomainChange}
                title="Implementation"
              />
              <DomainRadarSvg
                domains={ratings.domains}
                globalMu={ratings.globalMu}
                revealed={ratings.revealed}
                layoutMode="split"
                seriesMode="selection"
                scaleMode={scaleMode}
                activeDomainId={activeDomainId}
                onActiveDomainChange={onActiveDomainChange}
                title="Selection"
              />
            </>
          )}
        </div>

        {!ratings.revealed && (
          <div className="domain-radar-locked-overlay">
            <span className="pill">
              Complete {remaining} more graded session{remaining === 1 ? "" : "s"}{" "}
              to unlock your 13-domain radar
            </span>
          </div>
        )}
      </div>

      <div className="domain-radar-footer">
        <div className="domain-radar-legend">
          <span>
            <i className="legend-dot impl" /> Implementation
          </span>
          <span>
            <i className="legend-dot sel" /> Selection
          </span>
          {ratings.revealed && (
            <span>
              <i className="legend-line global" /> Global ({ratings.globalMu})
            </span>
          )}
          <span>
            <i className="legend-dot prior" /> Prior only
          </span>
          <span>
            <i className="legend-dot rusty" /> Rusty
          </span>
        </div>

        <div className="domain-radar-inspector" aria-live="polite">
          {!ratings.revealed ? (
            <span>
              {activeDomain
                ? activeDomain.label
                : "Hover a domain spoke to preview its name"}
            </span>
          ) : activeDomain ? (
            <>
              <strong>{activeDomain.label}</strong>
              <span>
                Impl: {activeDomain.implDisplay} (±{activeDomain.implSigma})
              </span>
              <span>
                Select: {activeDomain.selDisplay} (±{activeDomain.selSigma})
              </span>
              <span>
                {activeDomain.implAttempts > 0
                  ? `${activeDomain.implAttempts} attempt${activeDomain.implAttempts === 1 ? "" : "s"}`
                  : "Prior only"}
              </span>
              {activeDomain.rusty && <span className="pill warn">Rusty</span>}
              {activeDomain.implProvisional && (
                <span className="pill">Provisional</span>
              )}
            </>
          ) : (
            <span>Hover or focus any spoke to inspect domain metrics</span>
          )}
        </div>
      </div>
    </Panel>
  );
}
