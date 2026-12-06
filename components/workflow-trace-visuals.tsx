"use client";
import { useEffect, useState } from "react";
import { Badge, Select } from "@mantine/core";
import {
  buildWorkflowGraph,
  buildWorkflowWaterfall,
  formatCompactTokens,
  formatDurationMs,
  getAgentDefinition,
  type AgentId,
  type GraphNode,
  type StageTone,
} from "@/lib/agent-workflow-graph";
import type { TraceDetail } from "@/lib/agent-trace-types";

type VisualMode = "split" | "graph" | "timeline";

const TONE_COLOR: Record<StageTone, string> = {
  workflow: "var(--wf-tone-workflow)",
  analysis: "var(--wf-tone-analysis)",
  research: "var(--wf-tone-research)",
  model: "var(--wf-tone-model)",
  audit: "var(--wf-tone-audit)",
  evaluator: "var(--wf-tone-evaluator)",
};

export function AgentBlueprintGraphic({ agentId }: { agentId: AgentId }) {
  const def = getAgentDefinition(agentId);
  const { blueprint } = def;
  const nodeW = 144;
  const nodeH = 54;
  const nodeMap = new Map(blueprint.nodes.map((n) => [n.id, n]));

  return (
    <div className="agent-blueprint-card workflow-bp-card">
      <div className="agent-blueprint-head">
        <div>
          <h4>Workflow blueprint</h4>
          <p>How {def.name} orchestrates stages, tools, and verification</p>
        </div>
        <div className="agent-blueprint-tools" aria-label="Agent capabilities">
          {def.tools.map((tool) => (
            <span key={tool} className="agent-tool-pill">
              {tool}
            </span>
          ))}
        </div>
      </div>
      <div className="agent-blueprint-scroll">
        <svg
          className="agent-blueprint-svg"
          width={blueprint.width}
          height={blueprint.height}
          viewBox={`0 0 ${blueprint.width} ${blueprint.height}`}
          role="img"
          aria-label={`${def.name} workflow blueprint`}
        >
          <defs>
            <marker
              id={`bp-arrow-${agentId}`}
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="currentColor" />
            </marker>
          </defs>
          {blueprint.edges.map((edge, idx) => {
            const from = nodeMap.get(edge.from);
            const to = nodeMap.get(edge.to);
            if (!from || !to) return null;
            const fw = from.w ?? nodeW;
            const fh = from.h ?? nodeH;
            const tw = to.w ?? nodeW;
            const th = to.h ?? nodeH;
            const backward = from.x >= to.x;
            let path: string;
            if (!backward) {
              const x1 = from.x + fw;
              const y1 = from.y + fh / 2;
              const x2 = to.x;
              const y2 = to.y + th / 2;
              const cx = (x1 + x2) / 2;
              path = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
            } else if (from.x === to.x) {
              const x = from.x + fw;
              const y1 = from.y + fh * 0.65;
              const y2 = to.y + th * 0.35;
              const bend = x + 22;
              path = `M ${x} ${y1} C ${bend} ${y1}, ${bend} ${y2}, ${x} ${y2}`;
            } else {
              const x1 = from.x + fw / 2;
              const y1 = from.y + fh;
              const x2 = to.x + tw / 2;
              const y2 = to.y + th;
              const loopY = Math.max(y1, y2) + 22;
              path = `M ${x1} ${y1} C ${x1} ${loopY}, ${x2} ${loopY}, ${x2} ${y2}`;
            }
            return (
              <path
                key={`${edge.from}-${edge.to}-${idx}`}
                d={path}
                className={
                  edge.dashed
                    ? "workflow-bp-edge is-dashed"
                    : "workflow-bp-edge"
                }
                markerEnd={`url(#bp-arrow-${agentId})`}
              />
            );
          })}
          {blueprint.nodes.map((node) => {
            const w = node.w ?? nodeW;
            const h = node.h ?? nodeH;
            const accent = TONE_COLOR[node.tone];
            return (
              <g
                key={node.id}
                transform={`translate(${node.x}, ${node.y})`}
                className="workflow-bp-node"
              >
                <rect
                  width={w}
                  height={h}
                  rx={10}
                  className="workflow-bp-rect"
                />
                <rect
                  x={0}
                  y={8}
                  width={4}
                  height={h - 16}
                  rx={2}
                  fill={accent}
                />
                <text x={14} y={24} className="workflow-bp-title">
                  {node.label}
                </text>
                {node.sublabel && (
                  <text x={14} y={41} className="workflow-bp-sub">
                    {node.sublabel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

export function WorkflowTraceVisuals({
  detail,
  selectedId,
  onSelect,
}: {
  detail: TraceDetail;
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const [mode, setMode] = useState<VisualMode>("split");
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const hasRunning = detail.family.some((r) => r.status === "running");
  useEffect(() => {
    setNow(Date.now());
    if (!hasRunning) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [hasRunning, detail.run.rootId, detail.family.length]);

  const graph = buildWorkflowGraph(detail.family, now);
  const waterfall = buildWorkflowWaterfall(
    detail.family,
    { [detail.run.id]: detail.events },
    now,
  );
  const activeNode: GraphNode | undefined =
    graph.nodes.find((n) => n.id === (hoveredId ?? selectedId)) ??
    graph.nodes.find((n) => n.id === detail.run.id) ??
    graph.nodes[0];

  const hasMarkers = waterfall.rows.some((r) => r.markers.length > 0);
  const showGraph = mode === "split" || mode === "graph";
  const showTimeline = mode === "split" || mode === "timeline";

  return (
    <section className="workflow-visuals" aria-label="Visual workflow debugger">
      <div className="workflow-visuals-head">
        <div>
          <h4>Workflow execution map</h4>
          <p>
            Click any stage node or timeline bar to inspect its prompt, tool
            calls, and events.
          </p>
        </div>
        <Select
          aria-label="Workflow visualization layout"
          size="xs"
          className="workflow-visuals-layout"
          value={mode}
          allowDeselect={false}
          onChange={(v) => v && setMode(v as VisualMode)}
          data={[
            { value: "split", label: "Graph + timeline" },
            { value: "graph", label: "Flow graph" },
            { value: "timeline", label: "Timeline" },
          ]}
        />
      </div>

      <div className="workflow-summary-strip">
        <div className="workflow-summary-metric">
          <span>Wall time</span>
          <strong>{formatDurationMs(graph.summary.totalDurationMs)}</strong>
        </div>
        <div className="workflow-summary-metric">
          <span>Family tokens</span>
          <strong>{formatCompactTokens(graph.summary.totalTokens)}</strong>
        </div>
        <div className="workflow-summary-metric">
          <span>Stages</span>
          <strong>
            {graph.summary.stepCount} ({graph.summary.modelCallCount} model)
          </strong>
        </div>
        <div className="workflow-summary-metric">
          <span>Peak parallel</span>
          <strong>{graph.summary.maxParallelism}x</strong>
        </div>
        <div className="workflow-summary-metric">
          <span>Audits</span>
          <strong>{graph.summary.auditCount}</strong>
        </div>
        {(graph.summary.failedCount > 0 || graph.summary.runningCount > 0) && (
          <div className="workflow-summary-flags">
            {graph.summary.runningCount > 0 && (
              <Badge
                color="blue"
                variant="light"
                size="sm"
                className="diag-status"
              >
                {graph.summary.runningCount} running
              </Badge>
            )}
            {graph.summary.failedCount > 0 && (
              <Badge
                color="red"
                variant="light"
                size="sm"
                className="diag-status"
              >
                {graph.summary.failedCount} interrupted/failed
              </Badge>
            )}
          </div>
        )}
      </div>

      {showGraph && graph.nodes.length > 0 && (
        <div className="workflow-graph-box">
          <div className="workflow-graph-scroll">
            <svg
              className="workflow-graph-svg"
              width={graph.width}
              height={graph.height}
              viewBox={`0 0 ${graph.width} ${graph.height}`}
              role="img"
              aria-label="Workflow execution graph"
            >
              <defs>
                <marker
                  id="wf-arrow"
                  viewBox="0 0 10 10"
                  refX="8"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="currentColor" />
                </marker>
              </defs>
              {graph.edges.map((edge) => (
                <path
                  key={`${edge.from}->${edge.to}`}
                  d={edge.path}
                  className={
                    edge.dashed ? "workflow-edge is-dashed" : "workflow-edge"
                  }
                  markerEnd="url(#wf-arrow)"
                />
              ))}
              {graph.nodes.map((node) => {
                const isSelected = node.id === selectedId;
                const accent = TONE_COLOR[node.tone];
                const subText =
                  node.subtitle.length > 26
                    ? node.subtitle.slice(0, 25) + "…"
                    : node.subtitle;
                const labelText =
                  node.label.length > 22
                    ? node.label.slice(0, 21) + "…"
                    : node.label;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${node.x}, ${node.y})`}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelected}
                    aria-label={`${node.label}, ${node.status}, ${formatDurationMs(node.durationMs)}${node.tokens ? `, ${node.tokens} tokens` : ""}`}
                    className={`workflow-node${isSelected ? " is-selected" : ""}${node.status === "failed" || node.status === "interrupted" || node.status === "timed-out" ? " is-failed" : ""}`}
                    onClick={() => onSelect(node.id)}
                    onMouseEnter={() => setHoveredId(node.id)}
                    onMouseLeave={() =>
                      setHoveredId((prev) => (prev === node.id ? null : prev))
                    }
                    onFocus={() => setHoveredId(node.id)}
                    onBlur={() =>
                      setHoveredId((prev) => (prev === node.id ? null : prev))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelect(node.id);
                      }
                    }}
                  >
                    <rect
                      width={node.w}
                      height={node.h}
                      rx={10}
                      className="workflow-node-rect"
                    />
                    <rect
                      x={0}
                      y={8}
                      width={4}
                      height={node.h - 16}
                      rx={2}
                      fill={accent}
                      className={
                        node.status === "running"
                          ? "workflow-node-pulse"
                          : undefined
                      }
                    />
                    <title>{`${node.label} · ${node.subtitle}`}</title>
                    <text x={14} y={25} className="workflow-node-title">
                      {labelText}
                    </text>
                    <text x={14} y={41} className="workflow-node-sub">
                      {subText}
                    </text>
                    <text x={14} y={57} className="workflow-node-meta">
                      {formatDurationMs(node.durationMs)}
                      {node.tokens > 0
                        ? ` · ${formatCompactTokens(node.tokens)} tok`
                        : ""}
                    </text>
                    <text
                      x={node.w - 10}
                      y={57}
                      textAnchor="end"
                      className="workflow-node-offset"
                    >
                      +{(node.startOffsetMs / 1000).toFixed(1)}s
                    </text>
                    {node.tokenSharePct > 0 && (
                      <rect
                        x={8}
                        y={node.h - 4}
                        width={Math.max(
                          4,
                          Math.round(
                            ((node.w - 16) * node.tokenSharePct) / 100,
                          ),
                        )}
                        height={2.5}
                        rx={1.25}
                        fill={accent}
                        opacity={0.85}
                      />
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
          {activeNode && (
            <div className="workflow-hover-bar">
              <strong>{activeNode.label}</strong>
              <span>
                {activeNode.kind} · {activeNode.status} · started +
                {(activeNode.startOffsetMs / 1000).toFixed(2)}s ·{" "}
                {formatDurationMs(activeNode.durationMs)}
                {activeNode.model ? ` · ${activeNode.model}` : ""}
                {activeNode.effort ? ` (${activeNode.effort})` : ""}
                {activeNode.tokens > 0
                  ? ` · ${activeNode.tokens.toLocaleString()} tokens (${activeNode.tokenSharePct}%)`
                  : ""}
              </span>
              {activeNode.error && (
                <span className="workflow-hover-error">{activeNode.error}</span>
              )}
            </div>
          )}
        </div>
      )}

      {showTimeline && waterfall.rows.length > 0 && (
        <div className="workflow-waterfall-wrap">
          <div className="workflow-waterfall-axis">
            <span className="workflow-waterfall-col-label">Stage</span>
            <div className="workflow-waterfall-ticks">
              {waterfall.ticks.map((tick) => (
                <span
                  key={tick.pct}
                  className="workflow-waterfall-tick"
                  style={{ left: `${tick.pct}%` }}
                >
                  {tick.label}
                </span>
              ))}
            </div>
            <span className="workflow-waterfall-col-dur">Time / tok</span>
          </div>
          <div className="workflow-waterfall-body">
            {waterfall.rows.map((row) => {
              const isSelected = row.id === selectedId;
              const accent = TONE_COLOR[row.tone];
              const failed =
                row.status === "failed" ||
                row.status === "interrupted" ||
                row.status === "timed-out";
              return (
                <button
                  type="button"
                  key={row.id}
                  className={`workflow-waterfall-row${isSelected ? " is-selected" : ""}${row.isContainer ? " is-container" : ""}`}
                  onClick={() => onSelect(row.id)}
                  aria-current={isSelected ? "true" : undefined}
                >
                  <span
                    className="workflow-wf-label"
                    style={{ paddingLeft: `${row.depth * 14 + 6}px` }}
                    title={`${row.label} (${row.role} · ${row.kind})`}
                  >
                    <span className="workflow-wf-name">{row.label}</span>
                  </span>
                  <span className="workflow-wf-track">
                    {waterfall.ticks.slice(1, -1).map((tick) => (
                      <span
                        key={tick.pct}
                        className="workflow-wf-gridline"
                        style={{ left: `${tick.pct}%` }}
                      />
                    ))}
                    <span
                      className={`workflow-wf-bar${failed ? " is-failed" : ""}${row.isContainer ? " is-container" : ""}`}
                      style={{
                        left: `${row.startPct}%`,
                        width: `max(4px, ${row.widthPct}%)`,
                        background: failed ? "var(--danger, #e56b6f)" : accent,
                      }}
                      title={`+${(row.startOffsetMs / 1000).toFixed(2)}s · ${formatDurationMs(row.durationMs)}`}
                    />
                    {row.markers.map((marker) => (
                      <span
                        key={`${marker.seq}-${marker.kind}`}
                        className={`workflow-wf-marker tone-${marker.tone}`}
                        style={{ left: `${marker.pct}%` }}
                        title={`#${marker.seq} ${marker.label}`}
                      />
                    ))}
                  </span>
                  <span className="workflow-wf-stats">
                    <span>{formatDurationMs(row.durationMs)}</span>
                    {row.tokens > 0 && (
                      <small>{formatCompactTokens(row.tokens)}</small>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          {hasMarkers && (
            <div className="workflow-marker-legend">
              <span>Selected run events:</span>
              <span className="workflow-legend-item">
                <i className="workflow-wf-marker tone-tool" /> Tool call
              </span>
              <span className="workflow-legend-item">
                <i className="workflow-wf-marker tone-audit" /> Hydrator / audit
              </span>
              <span className="workflow-legend-item">
                <i className="workflow-wf-marker tone-done" /> Reply completed
              </span>
              <span className="workflow-legend-item">
                <i className="workflow-wf-marker tone-warn" /> Validation issue
              </span>
              <span className="workflow-legend-item">
                <i className="workflow-wf-marker tone-error" /> Error
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
