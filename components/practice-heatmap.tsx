"use client";
import { Fragment, useMemo, useState } from "react";
import { Panel } from "./ui";
import {
  buildPracticeHeatmap,
  type HeatmapCell,
} from "@/lib/practice-metrics";
import type { AttemptSummary } from "@/lib/types";

export default function PracticeHeatmap({
  attempts,
  now,
  onOpen,
}: {
  attempts: AttemptSummary[];
  now?: number;
  onOpen?: (id: string) => void;
}) {
  const heatmap = useMemo(
    () => buildPracticeHeatmap(attempts, now),
    [attempts, now],
  );
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const inspectedKey = hoveredKey ?? selectedKey;
  const inspectedCell: HeatmapCell | null = useMemo(() => {
    if (!inspectedKey) return null;
    for (const w of heatmap.weeks) {
      const found = w.days.find((d) => !d.future && d.dateKey === inspectedKey);
      if (found) return found;
    }
    return null;
  }, [heatmap.weeks, inspectedKey]);

  const monthByWeek = useMemo(
    () => new Map(heatmap.monthLabels.map((m) => [m.weekIndex, m.label])),
    [heatmap.monthLabels],
  );

  return (
    <Panel className="panel practice-heatmap-panel">
      <div className="heatmap-header">
        <div>
          <h3>Practice activity</h3>
          <span className="small text-muted">
            {heatmap.totalSessionsInWindow} session
            {heatmap.totalSessionsInWindow === 1 ? "" : "s"} ·{" "}
            {heatmap.activeDaysInWindow} active day
            {heatmap.activeDaysInWindow === 1 ? "" : "s"} in the last year
          </span>
        </div>
        <div className="heatmap-streaks">
          <span className="pill">
            Current streak: {heatmap.currentStreak}d
          </span>
          <span className="pill">Longest: {heatmap.longestStreak}d</span>
        </div>
      </div>

      <div className="heatmap-scroll">
        <div className="heatmap-body">
          <div className="heatmap-weekdays" aria-hidden="true">
            <span className="heatmap-month-spacer" />
            <span>&nbsp;</span>
            <span>Mon</span>
            <span>&nbsp;</span>
            <span>Wed</span>
            <span>&nbsp;</span>
            <span>Fri</span>
            <span>&nbsp;</span>
          </div>
          <div className="heatmap-grid-column">
            <div className="heatmap-months" aria-hidden="true">
              {heatmap.weeks.map((week) => (
                <span key={week.weekIndex} className="heatmap-month-label">
                  {monthByWeek.get(week.weekIndex) ?? ""}
                </span>
              ))}
            </div>
            <div
              className="heatmap-weeks"
              role="grid"
              aria-label="Practice activity calendar"
              onMouseLeave={() => setHoveredKey(null)}
            >
              {heatmap.weeks.map((week) => (
                <div key={week.weekIndex} className="heatmap-week" role="row">
                  {week.days.map((cell) =>
                    cell.future ? (
                      <span
                        key={cell.dateKey}
                        className="heatmap-cell future"
                        aria-hidden="true"
                      />
                    ) : (
                      <button
                        key={cell.dateKey}
                        type="button"
                        role="gridcell"
                        aria-pressed={selectedKey === cell.dateKey}
                        aria-label={`${cell.label}: ${cell.count} session${cell.count === 1 ? "" : "s"}${cell.acceptedCount ? `, ${cell.acceptedCount} accepted` : ""}`}
                        title={`${cell.label} · ${cell.count} session${cell.count === 1 ? "" : "s"}`}
                        className={`heatmap-cell level-${cell.level}${cell.isToday ? " is-today" : ""}${selectedKey === cell.dateKey ? " is-selected" : ""}`}
                        onMouseEnter={() => setHoveredKey(cell.dateKey)}
                        onFocus={() => setHoveredKey(cell.dateKey)}
                        onClick={() =>
                          setSelectedKey((prev) =>
                            prev === cell.dateKey ? null : cell.dateKey,
                          )
                        }
                      />
                    ),
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="heatmap-footer">
        <div className="heatmap-inspector" aria-live="polite">
          {inspectedCell ? (
            inspectedCell.count > 0 ? (
              <>
                <strong>{inspectedCell.label}</strong>
                <span>
                  {inspectedCell.count} session
                  {inspectedCell.count === 1 ? "" : "s"}
                  {inspectedCell.acceptedCount > 0
                    ? ` · ${inspectedCell.acceptedCount} accepted`
                    : ""}
                </span>
                <span className="heatmap-session-links">
                  {inspectedCell.sessions.map((s, idx) => (
                    <Fragment key={`${s.id}-${s.continued ? "c" : "a"}-${idx}`}>
                      {idx > 0 && ", "}
                      {onOpen ? (
                        <button
                          type="button"
                          className="text-button heatmap-session-link"
                          onClick={() => onOpen(s.id)}
                        >
                          {s.title}
                          {s.continued ? " (cont.)" : ""}
                        </button>
                      ) : (
                        <span>
                          {s.title}
                          {s.continued ? " (cont.)" : ""}
                        </span>
                      )}
                    </Fragment>
                  ))}
                </span>
              </>
            ) : (
              <span>
                <strong>{inspectedCell.label}</strong> · No sessions recorded
              </span>
            )
          ) : (
            <span>Hover or select a day to inspect sessions</span>
          )}
        </div>

        <div className="heatmap-legend" aria-hidden="true">
          <span>Less</span>
          <i className="heatmap-cell level-0" />
          <i className="heatmap-cell level-1" />
          <i className="heatmap-cell level-2" />
          <i className="heatmap-cell level-3" />
          <i className="heatmap-cell level-4" />
          <span>More</span>
        </div>
      </div>
    </Panel>
  );
}
