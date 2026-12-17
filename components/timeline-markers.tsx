"use client";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Tooltip } from "@mantine/core";
import {
  AlertCircle,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Compass,
  Flag,
  HelpCircle,
  Layers,
  MessageSquare,
  Play,
  SplitSquareHorizontal,
  X,
} from "lucide-react";
import { api } from "@/lib/browser";
import { reportRouteHref, traceRouteHref } from "@/lib/routes";
import type { AttemptReviewFlag } from "@/lib/review-flag-types";
import {
  clampTimelineMs,
  computeLoopDragRange,
  computeTimelineTicks,
  formatSignalLabel,
  timelineMsFromRatio,
  type TimelineFlagItem,
  type TimelineProjection,
  type TimelineSelection,
  type TimelineWindowItem,
} from "@/lib/timeline-markers";
import type { Attempt, ReplayFocus } from "@/lib/types";
import CoachText from "./coach-text";
import { Button } from "./ui";

/** Flag pin layout: 18px pins, one 20px row each, at most three rows. */
const FLAG_ROW_HEIGHT = 20;
const FLAG_PIN_GAP = 22;
const FLAG_MAX_ROWS = 3;
// Half a pin (18px) plus its 2px ring: pins at 0% or 100% stay whole inside
// the lane body, which clips its overflow.
const FLAG_PIN_INSET = 11;

const defaultFormatTime = (ms: number) =>
  `${Math.floor(Math.max(0, ms) / 60000)
    .toString()
    .padStart(2, "0")}:${Math.floor((Math.max(0, ms) / 1000) % 60)
    .toString()
    .padStart(2, "0")}`;

export function useAttemptReviewFlags(attemptId?: string, enabled = true) {
  const [flags, setFlags] = useState<AttemptReviewFlag[]>([]);
  const load = useCallback(async () => {
    if (!attemptId || !enabled) {
      setFlags([]);
      return;
    }
    try {
      const res = await api(
        `/api/review-flags?attemptId=${encodeURIComponent(attemptId)}`,
      );
      setFlags(Array.isArray(res.flags) ? res.flags : []);
    } catch {
      // Diagnostic DB unavailability should never disrupt replay.
    }
  }, [attemptId, enabled]);

  useEffect(() => {
    void load();
    if (!enabled) return;
    const onChanged = () => void load();
    window.addEventListener("c2c-review-flags-changed", onChanged);
    return () =>
      window.removeEventListener("c2c-review-flags-changed", onChanged);
  }, [load, enabled]);

  return flags;
}

function FlagPinIcon({ kind }: { kind: TimelineFlagItem["kind"] }) {
  switch (kind) {
    case "java-help":
      return <HelpCircle size={14} />;
    case "review-flag":
      return <AlertCircle size={14} />;
    case "annotation":
      return <MessageSquare size={14} />;
    default:
      return <Flag size={14} />;
  }
}

function WindowHoverPreview({
  item,
  formatTime,
}: {
  item: TimelineWindowItem;
  formatTime: (ms: number) => string;
}) {
  return (
    <div className="timeline-tooltip-card">
      <div className="timeline-tooltip-head">
        <span className={`timeline-kind-pill ${item.kind}`}>
          {item.kind === "solving-window"
            ? `Solving window · ${item.signal ? formatSignalLabel(item.signal) : ""}`
            : "Evaluated approach"}
        </span>
        <span className="timeline-tooltip-time">
          {formatTime(item.startMs)}–{formatTime(item.endMs)} · #{item.startSeq}
          –#{item.endSeq}
        </span>
      </div>
      <strong className="timeline-tooltip-title">
        <CoachText inline>{item.label}</CoachText>
      </strong>
      <p className="timeline-tooltip-body">
        <CoachText inline>
          {item.summary.length > 210
            ? item.summary.slice(0, 207) + "…"
            : item.summary}
        </CoachText>
      </p>
      <div className="timeline-tooltip-meta">
        {item.kind === "solving-window" && (
          <>
            <span>{item.observations.length} observations</span>
            <span>{item.candidateQuestions.length} candidate questions</span>
            {item.sources.length > 0 && (
              <span>{item.sources.length} verified docs</span>
            )}
          </>
        )}
        {item.intentStatus && <span>Intent: {item.intentStatus}</span>}
        {item.linkedQuestions.length > 0 && (
          <span>{item.linkedQuestions.length} review verdicts</span>
        )}
        {item.model && (
          <span>
            {item.model} ({item.effort ?? "low"})
          </span>
        )}
      </div>
      <small className="timeline-tooltip-hint">
        Click to inspect · double-click to loop
      </small>
    </div>
  );
}

function FlagHoverPreview({
  item,
  formatTime,
}: {
  item: TimelineFlagItem;
  formatTime: (ms: number) => string;
}) {
  const spanText =
    item.endSeq > item.startSeq
      ? `${formatTime(item.startMs)}–${formatTime(item.endMs)} · #${item.startSeq}–#${item.endSeq}`
      : `${formatTime(item.startMs)} · #${item.startSeq}`;
  return (
    <div className="timeline-tooltip-card">
      <div className="timeline-tooltip-head">
        <span className={`timeline-kind-pill ${item.kind}`}>
          {item.badgeLabel}
        </span>
        <span className="timeline-tooltip-time">{spanText}</span>
      </div>
      <strong className="timeline-tooltip-title">
        <CoachText inline>{item.label}</CoachText>
      </strong>
      <p className="timeline-tooltip-body">
        <CoachText inline>
          {item.observation.length > 190
            ? item.observation.slice(0, 187) + "…"
            : item.observation}
        </CoachText>
      </p>
      {item.interpretation && (
        <p className="timeline-tooltip-sub">
          <CoachText inline>
            {item.interpretation.length > 165
              ? item.interpretation.slice(0, 162) + "…"
              : item.interpretation}
          </CoachText>
        </p>
      )}
      <div className="timeline-tooltip-meta">
        {item.confidence && <span>Confidence: {item.confidence}</span>}
        {item.reviewFlag && (
          <span>
            Traces: {item.reviewFlag.traceState}
            {item.reviewFlag.traceCount
              ? ` (${item.reviewFlag.traceCount})`
              : ""}
          </span>
        )}
        {item.linkedQuestions.length > 0 && (
          <span>{item.linkedQuestions.length} linked review verdicts</span>
        )}
      </div>
      <small className="timeline-tooltip-hint">
        Click to inspect details &amp; jump to moment
      </small>
    </div>
  );
}

export function TimelineOverlayTrack({
  projection,
  playheadPct,
  playheadMs,
  totalMs,
  rangeMs,
  loop = false,
  selectedId,
  onSelect,
  onSeek,
  onRangeChange,
  onResetRange,
  onLoopWindow,
  formatTime = defaultFormatTime,
  leading,
  trailing,
}: {
  /** Optional controls placed before the legend on the header row. */
  leading?: ReactNode;
  /** Optional controls placed at the end of the header row (replaces the hint). */
  trailing?: ReactNode;
  projection: TimelineProjection;
  playheadPct: number;
  playheadMs?: number;
  totalMs?: number;
  rangeMs?: [number, number];
  loop?: boolean;
  selectedId?: string;
  onSelect: (item: TimelineSelection) => void;
  onSeek?: (ms: number) => void;
  onRangeChange?: (range: [number, number]) => void;
  onResetRange?: () => void;
  onLoopWindow?: (item: TimelineWindowItem) => void;
  formatTime?: (ms: number) => string;
}) {
  const solvingWindows = projection.windows.filter(
    (w) => w.kind === "solving-window",
  );
  const approachWindows = projection.windows.filter(
    (w) => w.kind === "approach-window",
  );
  const interactive = Boolean(onSeek);
  const effectiveTotal = Math.max(1, totalMs ?? projection.totalMs ?? 1);
  const effectivePlayheadMs = clampTimelineMs(
    playheadMs ?? (playheadPct / 100) * effectiveTotal,
    effectiveTotal,
  );
  const clampedPlayhead = Math.max(
    0,
    Math.min(
      100,
      playheadMs !== undefined
        ? (effectivePlayheadMs / effectiveTotal) * 100
        : playheadPct,
    ),
  );
  const effectiveRange: [number, number] = rangeMs
    ? (() => {
        const s = clampTimelineMs(rangeMs[0], effectiveTotal);
        const e = Math.max(s, clampTimelineMs(rangeMs[1], effectiveTotal));
        return [s, e];
      })()
    : [0, effectiveTotal];
  const rangeStartPct = (effectiveRange[0] / effectiveTotal) * 100;
  const rangeEndPct = (effectiveRange[1] / effectiveTotal) * 100;
  const isSubRange = effectiveRange[0] > 0 || effectiveRange[1] < effectiveTotal;
  const ticks = interactive ? computeTimelineTicks(effectiveTotal) : [];

  const deckRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  const callbacksRef = useRef({
    onSeek,
    onRangeChange,
  });
  callbacksRef.current = { onSeek, onRangeChange };

  type ActiveDrag = {
    kind:
      | "pending-item"
      | "scrub"
      | "loop-start"
      | "loop-end"
      | "loop-move"
      | "select-range";
    startX: number;
    startRatio: number;
    initialRange: [number, number];
  };
  const dragRef = useRef<ActiveDrag | null>(null);
  const [dragIndicator, setDragIndicator] = useState<{
    kind: Exclude<ActiveDrag["kind"], "pending-item">;
    ms: number;
    pct: number;
  } | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ pct: number; ms: number } | null>(
    null,
  );

  const ratioFromClientX = useCallback((clientX: number) => {
    const el = deckRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const applyDragAt = useCallback(
    (drag: ActiveDrag, clientX: number) => {
      const ratio = ratioFromClientX(clientX);
      const ms = timelineMsFromRatio(ratio, effectiveTotal);
      if (drag.kind === "scrub") {
        callbacksRef.current.onSeek?.(ms);
        setDragIndicator({ kind: "scrub", ms, pct: ratio * 100 });
      } else if (
        drag.kind === "loop-start" ||
        drag.kind === "loop-end" ||
        drag.kind === "loop-move"
      ) {
        const mode =
          drag.kind === "loop-start"
            ? "start"
            : drag.kind === "loop-end"
              ? "end"
              : "move";
        const next = computeLoopDragRange(
          mode,
          drag.initialRange,
          drag.startRatio,
          ratio,
          effectiveTotal,
        );
        callbacksRef.current.onRangeChange?.(next);
        const focusMs = drag.kind === "loop-end" ? next[1] : next[0];
        setDragIndicator({
          kind: drag.kind,
          ms: focusMs,
          pct: (focusMs / effectiveTotal) * 100,
        });
      } else if (drag.kind === "select-range") {
        const anchorMs = timelineMsFromRatio(drag.startRatio, effectiveTotal);
        const lo = Math.min(anchorMs, ms);
        const hi = Math.max(
          lo + Math.min(effectiveTotal, Math.max(1, Math.round(effectiveTotal * 0.005))),
          Math.max(anchorMs, ms),
        );
        const clampedHi = Math.min(effectiveTotal, hi);
        const clampedLo = Math.min(lo, clampedHi);
        callbacksRef.current.onRangeChange?.([clampedLo, clampedHi]);
        setDragIndicator({ kind: "select-range", ms, pct: ratio * 100 });
      }
    },
    [effectiveTotal, ratioFromClientX],
  );

  useEffect(() => {
    if (!interactive) return;
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.kind === "pending-item") {
        if (Math.abs(e.clientX - drag.startX) < 5) return;
        drag.kind = "scrub";
        suppressClickRef.current = true;
      }
      applyDragAt(drag, e.clientX);
    };
    const onEnd = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      setDragIndicator(null);
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
    };
  }, [interactive, applyDragAt]);

  const startDrag = (
    e: ReactPointerEvent<HTMLElement>,
    kind: ActiveDrag["kind"],
  ) => {
    if (!interactive || e.button !== 0) return;
    e.stopPropagation();
    const startRatio = ratioFromClientX(e.clientX);
    const drag: ActiveDrag = {
      kind,
      startX: e.clientX,
      startRatio,
      initialRange: effectiveRange,
    };
    dragRef.current = drag;
    setHoverInfo(null);
    if (kind !== "pending-item") {
      applyDragAt(drag, e.clientX);
    }
  };

  const handleSurfacePointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (!interactive || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".timeline-window-bar, .timeline-flag-pin")) {
      startDrag(e, "pending-item");
      return;
    }
    if (e.shiftKey && callbacksRef.current.onRangeChange) {
      startDrag(e, "select-range");
      return;
    }
    startDrag(e, "scrub");
  };

  const handleSurfacePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive || dragRef.current) return;
    const ratio = ratioFromClientX(e.clientX);
    setHoverInfo({
      pct: ratio * 100,
      ms: timelineMsFromRatio(ratio, effectiveTotal),
    });
  };

  const nudgeMs = (deltaPct: number) =>
    Math.max(1, Math.round(effectiveTotal * deltaPct));

  const handlePlayheadKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!onSeek) return;
    const step = e.shiftKey ? nudgeMs(0.05) : nudgeMs(0.01);
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      onSeek(clampTimelineMs(effectivePlayheadMs - step, effectiveTotal));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      onSeek(clampTimelineMs(effectivePlayheadMs + step, effectiveTotal));
    } else if (e.key === "Home") {
      e.preventDefault();
      onSeek(0);
    } else if (e.key === "End") {
      e.preventDefault();
      onSeek(effectiveTotal);
    }
  };

  const handleLoopKeyDown = (
    edge: "start" | "end",
    e: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if (!onRangeChange) return;
    const step = e.shiftKey ? nudgeMs(0.05) : nudgeMs(0.01);
    const minSpan = Math.min(
      effectiveTotal,
      Math.max(1, Math.round(effectiveTotal * 0.005)),
    );
    if (edge === "start") {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onRangeChange([
          Math.max(0, effectiveRange[0] - step),
          effectiveRange[1],
        ]);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onRangeChange([
          Math.min(
            Math.max(0, effectiveRange[1] - minSpan),
            effectiveRange[0] + step,
          ),
          effectiveRange[1],
        ]);
      } else if (e.key === "Home") {
        e.preventDefault();
        onRangeChange([0, effectiveRange[1]]);
      }
    } else {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onRangeChange([
          effectiveRange[0],
          Math.max(
            Math.min(effectiveTotal, effectiveRange[0] + minSpan),
            effectiveRange[1] - step,
          ),
        ]);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onRangeChange([
          effectiveRange[0],
          Math.min(effectiveTotal, effectiveRange[1] + step),
        ]);
      } else if (e.key === "End") {
        e.preventDefault();
        onRangeChange([effectiveRange[0], effectiveTotal]);
      }
    }
  };

  const handleClickCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  const showDeck =
    interactive ||
    projection.windows.length > 0 ||
    projection.flags.length > 0;

  // Pins are staggered by their rendered pixel distance, so clustered flags
  // never overlap at narrow widths (the projection's 2-row hint is a % rule).
  const [deckWidth, setDeckWidth] = useState(0);
  useEffect(() => {
    const el = deckRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setDeckWidth(entry.contentRect.width),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [showDeck]);
  const flagRows = useMemo(() => {
    if (!deckWidth) return projection.flags.map((f) => f.row as number);
    const lastX: number[] = [];
    return projection.flags.map((f) => {
      const x = Math.min(
        deckWidth - FLAG_PIN_INSET,
        Math.max(FLAG_PIN_INSET, (f.leftPct / 100) * deckWidth),
      );
      let row = lastX.findIndex((px) => x - px >= FLAG_PIN_GAP);
      if (row === -1)
        row =
          lastX.length < FLAG_MAX_ROWS
            ? lastX.length
            : lastX.indexOf(Math.min(...lastX));
      lastX[row] = x;
      return row;
    });
  }, [projection.flags, deckWidth]);
  const flagRowCount = Math.max(1, ...flagRows.map((r) => r + 1));

  // The chip strip is one scrolling row; when chips run past its edge, a
  // "Show all" control says how many are hidden and wraps them on request.
  const chipStripRef = useRef<HTMLDivElement>(null);
  const chipStripId = useId();
  const [chipsOpen, setChipsOpen] = useState(false);
  const [hiddenChips, setHiddenChips] = useState(0);
  const chipCount = projection.windows.length + projection.flags.length;
  useEffect(() => {
    const el = chipStripRef.current;
    if (!el || chipsOpen || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      // Unscrolled positions. Chips are in order, so once one runs past the
      // edge every later one does too; those are hidden (not sliced) until
      // "Show all" wraps the strip.
      const edge = el.getBoundingClientRect().right;
      let hidden = 0;
      for (const chip of el.querySelectorAll(":scope > .timeline-chip"))
        if (chip.getBoundingClientRect().right + el.scrollLeft > edge) hidden++;
      setHiddenChips(hidden);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [chipsOpen, chipCount]);
  const chipOverflows = (index: number) =>
    !chipsOpen && hiddenChips > 0 && index >= chipCount - hiddenChips;
  const hint = interactive
    ? "Drag to scrub · drag top brace to loop · click bar to inspect"
    : "Hover to preview · click to inspect";
  const activeBadge =
    dragIndicator ??
    (hoverInfo && interactive
      ? { kind: "hover" as const, ms: hoverInfo.ms, pct: hoverInfo.pct }
      : null);

  return (
    <div
      className="timeline-overlay"
      aria-label="Timeline markers and analysis windows"
    >
      <div className="timeline-overlay-header">
        {leading}
        <span className="timeline-legend-item">
          <Flag size={14} />
          Flags ({projection.flags.length})
        </span>
        <Tooltip
          withinPortal
          multiline
          w={320}
          openDelay={120}
          classNames={{ tooltip: "timeline-mantine-tooltip" }}
          label={
            solvingWindows.length
              ? `${solvingWindows.length} background solving ${solvingWindows.length === 1 ? "window" : "windows"} captured during active solving. Hover or click a window bar to inspect observations, candidate questions, and downstream review verdicts.`
              : "No background solving windows were captured on this attempt. Background windows fire automatically on meaningful solving stretches (replaced blocks, example runs, non-accepted submits, pauses, or 5m intervals) when enabled in Agent settings."
          }
        >
          <span className="timeline-legend-item interactive">
            <Layers size={14} />
            Solving windows ({solvingWindows.length})
          </span>
        </Tooltip>
        {approachWindows.length > 0 && (
          <span className="timeline-legend-item">
            <Compass size={14} />
            Approaches ({approachWindows.length})
          </span>
        )}
        {trailing ?? <span className="timeline-legend-hint">{hint}</span>}
      </div>

      {showDeck && (
        <div
          ref={deckRef}
          className={`timeline-overlay-lanes ${interactive ? "daw" : ""} ${dragIndicator ? `dragging-${dragIndicator.kind}` : ""}`}
          onPointerDown={interactive ? handleSurfacePointerDown : undefined}
          onPointerMove={interactive ? handleSurfacePointerMove : undefined}
          onPointerLeave={interactive ? () => setHoverInfo(null) : undefined}
          onClickCapture={interactive ? handleClickCapture : undefined}
        >
          {interactive && (
            <div
              className="timeline-daw-ruler"
              aria-label="Timeline ruler and loop brace"
              title={trailing ? hint : undefined}
            >
              {ticks.map((t) => (
                <span
                  key={t.ms}
                  className="timeline-tick-label"
                  style={{ left: `${t.pct}%` }}
                >
                  {t.label}
                </span>
              ))}
              {onRangeChange && (
                <div
                  className={`timeline-loop-brace ${loop || isSubRange ? "active" : ""}`}
                  style={{
                    left: `${rangeStartPct}%`,
                    width: `${Math.max(0, rangeEndPct - rangeStartPct)}%`,
                  }}
                >
                  <div
                    role="slider"
                    tabIndex={0}
                    aria-label="Loop start"
                    aria-valuemin={0}
                    aria-valuemax={effectiveRange[1]}
                    aria-valuenow={effectiveRange[0]}
                    aria-valuetext={formatTime(effectiveRange[0])}
                    title={`Loop start · ${formatTime(effectiveRange[0])}`}
                    className="timeline-loop-handle start"
                    onPointerDown={(e) => startDrag(e, "loop-start")}
                    onKeyDown={(e) => handleLoopKeyDown("start", e)}
                  />
                  <div
                    className={`timeline-loop-body ${isSubRange ? "movable" : ""}`}
                    title={
                      isSubRange
                        ? `Drag to move loop (${formatTime(effectiveRange[0])}–${formatTime(effectiveRange[1])}) · double-click for full`
                        : "Drag handles or Shift+drag tracks to set a loop range"
                    }
                    onPointerDown={(e) =>
                      startDrag(e, isSubRange ? "loop-move" : "scrub")
                    }
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onResetRange?.();
                    }}
                  />
                  <div
                    role="slider"
                    tabIndex={0}
                    aria-label="Loop end"
                    aria-valuemin={effectiveRange[0]}
                    aria-valuemax={effectiveTotal}
                    aria-valuenow={effectiveRange[1]}
                    aria-valuetext={formatTime(effectiveRange[1])}
                    title={`Loop end · ${formatTime(effectiveRange[1])}`}
                    className="timeline-loop-handle end"
                    onPointerDown={(e) => startDrag(e, "loop-end")}
                    onKeyDown={(e) => handleLoopKeyDown("end", e)}
                  />
                </div>
              )}
            </div>
          )}

          {activeBadge && (
            <div
              className={`timeline-cursor-badge ${activeBadge.kind === "hover" ? "hover" : "dragging"}`}
              style={{
                left: `${Math.max(4, Math.min(96, activeBadge.pct))}%`,
              }}
              aria-hidden="true"
            >
              {formatTime(activeBadge.ms)}
            </div>
          )}

          <div
            className="timeline-playhead-needle"
            style={{ left: `${clampedPlayhead}%` }}
            aria-hidden={!interactive ? true : undefined}
          >
            {interactive && (
              <div
                role="slider"
                tabIndex={0}
                aria-label="Recording playhead"
                aria-valuemin={0}
                aria-valuemax={effectiveTotal}
                aria-valuenow={effectivePlayheadMs}
                aria-valuetext={formatTime(effectivePlayheadMs)}
                title={`Playhead · ${formatTime(effectivePlayheadMs)}`}
                className="timeline-playhead-head"
                onPointerDown={(e) => startDrag(e, "scrub")}
                onKeyDown={handlePlayheadKeyDown}
              />
            )}
          </div>

          <div className="timeline-lanes-body">
            {ticks.map((t) => (
              <div
                key={`grid-${t.ms}`}
                className="timeline-grid-line"
                style={{ left: `${t.pct}%` }}
                aria-hidden="true"
              />
            ))}

            {interactive && isSubRange && (
              <>
                {rangeStartPct > 0 && (
                  <div
                    className="timeline-range-mask before"
                    style={{ width: `${rangeStartPct}%` }}
                    aria-hidden="true"
                  />
                )}
                {rangeEndPct < 100 && (
                  <div
                    className="timeline-range-mask after"
                    style={{
                      left: `${rangeEndPct}%`,
                      width: `${100 - rangeEndPct}%`,
                    }}
                    aria-hidden="true"
                  />
                )}
              </>
            )}

            {interactive && hoverInfo && !dragIndicator && (
              <div
                className="timeline-hover-cursor"
                style={{ left: `${hoverInfo.pct}%` }}
                aria-hidden="true"
              />
            )}

            {solvingWindows.length > 0 && (
              <div
                className="timeline-window-lane"
                role="group"
                aria-label="Background solving analysis windows"
              >
                {solvingWindows.map((w) => {
                  const active = selectedId === w.id;
                  return (
                    <Tooltip
                      key={w.id}
                      withinPortal
                      multiline
                      w={350}
                      openDelay={80}
                      position="top"
                      classNames={{ tooltip: "timeline-mantine-tooltip" }}
                      label={
                        <WindowHoverPreview item={w} formatTime={formatTime} />
                      }
                    >
                      <button
                        type="button"
                        className={`timeline-window-bar solving ${active ? "active" : ""}`}
                        style={{
                          left: `${w.leftPct}%`,
                          width: `${w.displayWidthPct}%`,
                        }}
                        aria-pressed={active}
                        aria-label={`${w.label} (${formatTime(w.startMs)} to ${formatTime(w.endMs)})`}
                        onClick={() => onSelect(w)}
                        onDoubleClick={
                          onLoopWindow
                            ? (e) => {
                                e.stopPropagation();
                                onLoopWindow(w);
                              }
                            : undefined
                        }
                      >
                        <span>
                          {w.displayWidthPct >= 14 ? w.label : w.shortLabel}
                        </span>
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            )}

            {approachWindows.length > 0 && (
              <div
                className="timeline-window-lane approach"
                role="group"
                aria-label="Evaluated approach windows"
              >
                {approachWindows.map((w) => {
                  const active = selectedId === w.id;
                  return (
                    <Tooltip
                      key={w.id}
                      withinPortal
                      multiline
                      w={350}
                      openDelay={80}
                      position="top"
                      classNames={{ tooltip: "timeline-mantine-tooltip" }}
                      label={
                        <WindowHoverPreview item={w} formatTime={formatTime} />
                      }
                    >
                      <button
                        type="button"
                        className={`timeline-window-bar approach ${active ? "active" : ""}`}
                        style={{
                          left: `${w.leftPct}%`,
                          width: `${w.displayWidthPct}%`,
                        }}
                        aria-pressed={active}
                        aria-label={`${w.label} (${formatTime(w.startMs)} to ${formatTime(w.endMs)})`}
                        onClick={() => onSelect(w)}
                        onDoubleClick={
                          onLoopWindow
                            ? (e) => {
                                e.stopPropagation();
                                onLoopWindow(w);
                              }
                            : undefined
                        }
                      >
                        <span>
                          <CoachText inline>
                            {w.displayWidthPct >= 16 ? w.label : w.shortLabel}
                          </CoachText>
                        </span>
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            )}

            {projection.flags.length > 0 && (
              <div
                className="timeline-flag-lane"
                style={{ height: flagRowCount * FLAG_ROW_HEIGHT + 2 }}
                role="group"
                aria-label="Flagged timeline markers"
              >
                {projection.flags.map((f, index) => {
                  const active = selectedId === f.id;
                  const rowTop = (flagRows[index] ?? 0) * FLAG_ROW_HEIGHT;
                  return (
                    <div key={f.id} className="timeline-flag-anchor">
                      {f.widthPct > 0.8 && (
                        <div
                          className={`timeline-flag-span ${f.kind} ${active ? "active" : ""}`}
                          style={{
                            left: `${f.leftPct}%`,
                            width: `${f.widthPct}%`,
                            top: `${rowTop + 10}px`,
                          }}
                          aria-hidden="true"
                        />
                      )}
                      <Tooltip
                        withinPortal
                        multiline
                        w={350}
                        openDelay={80}
                        position="top"
                        classNames={{ tooltip: "timeline-mantine-tooltip" }}
                        label={
                          <FlagHoverPreview item={f} formatTime={formatTime} />
                        }
                      >
                        <button
                          type="button"
                          className={`timeline-flag-pin ${f.kind} ${active ? "active" : ""}`}
                          style={{
                            left: `clamp(${FLAG_PIN_INSET}px, ${f.leftPct}%, calc(100% - ${FLAG_PIN_INSET}px))`,
                            top: `${rowTop + 2}px`,
                          }}
                          aria-pressed={active}
                          aria-label={`${f.label} at ${formatTime(f.startMs)}`}
                          onClick={() => onSelect(f)}
                        >
                          <FlagPinIcon kind={f.kind} />
                        </button>
                      </Tooltip>
                    </div>
                  );
                })}
              </div>
            )}

            {interactive &&
              projection.windows.length === 0 &&
              projection.flags.length === 0 && (
                <div className="timeline-empty-lane" aria-hidden="true" />
              )}
          </div>
        </div>
      )}

      <div className="timeline-chip-row">
        <div
          ref={chipStripRef}
          id={chipStripId}
          className={
            chipsOpen
              ? "reflection-flags expanded"
              : hiddenChips > 0
                ? "reflection-flags clipped"
                : "reflection-flags"
          }
          aria-label="Flagged moments and windows"
        >
          {projection.windows.map((w, index) => (
            <Button
              key={w.id}
              className={
                selectedId === w.id
                  ? "button primary timeline-chip"
                  : "button secondary timeline-chip window"
              }
              data-overflow={chipOverflows(index) || undefined}
              aria-pressed={selectedId === w.id}
              onClick={() => onSelect(w)}
            >
              {w.kind === "solving-window" ? (
                <Layers size={14} />
              ) : (
                <Compass size={14} />
              )}
              <CoachText inline>{w.label}</CoachText>
            </Button>
          ))}
          {projection.flags.map((f, index) => (
            <Button
              key={f.id}
              className={
                selectedId === f.id
                  ? "button primary timeline-chip"
                  : `button secondary timeline-chip ${f.kind}`
              }
              data-overflow={
                chipOverflows(projection.windows.length + index) || undefined
              }
              aria-pressed={selectedId === f.id}
              onClick={() => onSelect(f)}
            >
              <FlagPinIcon kind={f.kind} />
              <CoachText inline>{f.label}</CoachText>
            </Button>
          ))}
          {!projection.windows.length && !projection.flags.length && (
            <span>
              Flagged moments and analysis windows will appear here as your
              attempt is recorded and reviewed.
            </span>
          )}
        </div>
        {(chipsOpen || hiddenChips > 0) && (
          <button
            type="button"
            className="timeline-chip-more"
            aria-expanded={chipsOpen}
            aria-controls={chipStripId}
            onClick={() => setChipsOpen((open) => !open)}
          >
            {chipsOpen
              ? "Show less"
              : `Show all ${chipCount} (${hiddenChips} more)`}
          </button>
        )}
      </div>
    </div>
  );
}

export function TimelineInspectorCard({
  attempt,
  item,
  items,
  diffActive = false,
  formatTime = defaultFormatTime,
  onSelectItem,
  onJumpSeq,
  onToggleDiff,
  onReplayRange,
  onClose,
}: {
  attempt: Attempt;
  item: TimelineSelection;
  items: TimelineSelection[];
  diffActive?: boolean;
  formatTime?: (ms: number) => string;
  onSelectItem: (item: TimelineSelection) => void;
  onJumpSeq: (seq: number) => void;
  onToggleDiff?: () => void;
  onReplayRange?: (focus: ReplayFocus) => void;
  onClose: () => void;
}) {
  const idx = items.findIndex((x) => x.id === item.id);
  const prevItem = idx > 0 ? items[idx - 1] : undefined;
  const nextItem = idx >= 0 && idx < items.length - 1 ? items[idx + 1] : undefined;
  const hasRange = item.endSeq > item.startSeq;
  const traceId =
    item.itemType === "window"
      ? item.traceId
      : (item.reviewFlag?.traceId ?? item.javaHelp?.traceId);
  const evalSources = attempt.evaluations.at(-1)?.research?.sources;
  const qrSources = attempt.evaluations.at(-1)?.questionReview?.sources;

  return (
    <section
      className="timeline-inspector"
      aria-label="Selected timeline assessment details"
    >
      <header className="timeline-inspector-header">
        <span className={`timeline-kind-pill ${item.kind}`}>
          {item.itemType === "window"
            ? item.kind === "solving-window"
              ? `Solving window · ${item.signal ? formatSignalLabel(item.signal) : ""}`
              : "Evaluated approach"
            : item.badgeLabel}
        </span>
        <strong className="timeline-inspector-title">
          <CoachText
            inline
            sources={item.itemType === "window" ? item.sources : evalSources}
          >
            {item.label}
          </CoachText>
        </strong>
        <span className="timeline-inspector-span">
          {formatTime(item.startMs)}
          {hasRange ? `–${formatTime(item.endMs)}` : ""} · #{item.startSeq}
          {hasRange ? `–#${item.endSeq}` : ""}
        </span>
        <div className="timeline-inspector-nav">
          <button
            type="button"
            className="timeline-nav-btn"
            disabled={!prevItem}
            title={prevItem ? `Previous: ${prevItem.label}` : "First item"}
            aria-label="Previous timeline marker"
            onClick={() => prevItem && onSelectItem(prevItem)}
          >
            <ChevronLeft size={14} />
          </button>
          <button
            type="button"
            className="timeline-nav-btn"
            disabled={!nextItem}
            title={nextItem ? `Next: ${nextItem.label}` : "Last item"}
            aria-label="Next timeline marker"
            onClick={() => nextItem && onSelectItem(nextItem)}
          >
            <ChevronRight size={14} />
          </button>
          <button
            type="button"
            className="timeline-nav-btn"
            aria-label="Close inspector"
            title="Close assessment details"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
      </header>

      <div className="timeline-inspector-actions">
        <button
          type="button"
          className="timeline-action-chip"
          onClick={() => onJumpSeq(item.startSeq)}
        >
          {hasRange ? `Start (#${item.startSeq})` : `Snapshot (#${item.startSeq})`}
        </button>
        {hasRange && (
          <button
            type="button"
            className="timeline-action-chip"
            onClick={() => onJumpSeq(item.endSeq)}
          >
            End (#{item.endSeq})
          </button>
        )}
        {hasRange && onToggleDiff && (
          <button
            type="button"
            className={`timeline-action-chip ${diffActive ? "active" : ""}`}
            onClick={onToggleDiff}
          >
            <SplitSquareHorizontal size={14} />
            {diffActive ? "Showing diff" : "Compare start → end"}
          </button>
        )}
        {hasRange && onReplayRange && (
          <button
            type="button"
            className="timeline-action-chip"
            onClick={() =>
              onReplayRange({
                startSeq: item.startSeq,
                endSeq: item.endSeq,
                pauseSeq: item.pauseSeq ?? null,
                mode: "loop",
                label: item.label,
              })
            }
          >
            <Play size={14} /> Loop range
          </button>
        )}
        {traceId && (
          <a
            className="timeline-action-chip link"
            href={traceRouteHref(traceId)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Inspect trace <ArrowUpRight size={14} />
          </a>
        )}
        {item.itemType === "flag" && item.reviewFlag && (
          <a
            className="timeline-action-chip link"
            href={reportRouteHref(item.reviewFlag.flagId)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open Review flag <ArrowUpRight size={14} />
          </a>
        )}
      </div>

      <div className="timeline-inspector-body">
        {item.itemType === "window" && item.kind === "solving-window" && (
          <>
            <div className="timeline-inspector-meta-line">
              {item.model && (
                <span>
                  Analyzer: <code>{item.model}</code> ({item.effort ?? "low"})
                </span>
              )}
              {item.capturedAtMs !== undefined && (
                <span>Captured at {formatTime(item.capturedAtMs)} active</span>
              )}
            </div>
            {item.captureContext && (
              <p className="timeline-guardrail-note">
                <strong>Capture guardrail:</strong> {item.captureContext}
              </p>
            )}
            <div className="timeline-prose-block">
              <CoachText sources={item.sources}>{item.summary}</CoachText>
            </div>
            {item.observations.length > 0 && (
              <div className="timeline-detail-group">
                <strong>
                  Recorded observations ({item.observations.length})
                </strong>
                <ul>
                  {item.observations.map((obs, i) => (
                    <li key={i}>
                      <span className="timeline-subtag">{obs.kind}</span>{" "}
                      <CoachText inline sources={item.sources}>
                        {obs.statement}
                      </CoachText>{" "}
                      {obs.sequences.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className="timeline-seq-btn"
                          onClick={() => onJumpSeq(s)}
                        >
                          #{s}
                        </button>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {item.candidateQuestions.length > 0 && (
              <div className="timeline-detail-group">
                <strong>
                  Candidate review questions ({item.candidateQuestions.length})
                </strong>
                <ul>
                  {item.candidateQuestions.map((q, i) => (
                    <li key={i}>
                      <span className="timeline-subtag">
                        {q.topic} · {q.kind}
                      </span>{" "}
                      <strong>
                        <CoachText inline sources={item.sources}>
                          {q.question}
                        </CoachText>
                      </strong>
                      :{" "}
                      <span className="muted-inline">
                        <CoachText inline sources={item.sources}>
                          {q.purpose}
                        </CoachText>
                      </span>{" "}
                      {q.sequences.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className="timeline-seq-btn"
                          onClick={() => onJumpSeq(s)}
                        >
                          #{s}
                        </button>
                      ))}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {item.sources.length > 0 && (
              <div className="timeline-detail-group">
                <strong>
                  Pre-verified documentation receipts ({item.sources.length})
                </strong>
                <div className="timeline-source-links">
                  {item.sources.map((src) => (
                    <a
                      key={src.id}
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {src.title} ({src.version}) <ArrowUpRight size={14} />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {item.itemType === "window" && item.kind === "approach-window" && (
          <>
            <p>
              <strong>Observed stage:</strong>{" "}
              <CoachText inline sources={evalSources}>
                {item.summary}
              </CoachText>
            </p>
            {item.intentStatement && (
              <p>
                <strong>Intent ({item.intentStatus}):</strong>{" "}
                <CoachText inline sources={evalSources}>
                  {item.intentStatement}
                </CoachText>
                {item.isBaseline ? " · Assessed baseline" : ""}
              </p>
            )}
          </>
        )}

        {item.itemType === "flag" &&
          (item.kind === "coach-moment" || item.kind === "heuristic-moment") && (
            <>
              <p>
                <strong>Observed:</strong>{" "}
                <CoachText inline sources={evalSources}>
                  {item.observation}
                </CoachText>
                {item.confidence ? ` (confidence: ${item.confidence})` : ""}
              </p>
              {item.interpretation && (
                <p>
                  <strong>Platform assessment:</strong>{" "}
                  <CoachText inline sources={evalSources}>
                    {item.interpretation}
                  </CoachText>
                </p>
              )}
              {item.question && (
                <CoachText sources={evalSources}>{item.question}</CoachText>
              )}
            </>
          )}

        {item.itemType === "flag" && item.javaHelp && (
          <>
            <p>
              <strong>Lookup question:</strong> {item.javaHelp.question}
            </p>
            <p>
              <strong>Platform treatment:</strong> {item.interpretation}
              {item.javaHelp.answerKind
                ? ` · Classified as ${item.javaHelp.answerKind}`
                : ""}
              {item.javaHelp.topics.length
                ? ` · Topics: ${item.javaHelp.topics.join(", ")}`
                : ""}
            </p>
            {item.javaHelp.editor && (
              <p className="muted-inline">
                Cursor line {item.javaHelp.editor.cursor.line}, col{" "}
                {item.javaHelp.editor.cursor.column}
                {item.javaHelp.editor.selection
                  ? ` · Attached lines ${item.javaHelp.editor.selection.startLine}–${item.javaHelp.editor.selection.endLine}`
                  : ""}
              </p>
            )}
          </>
        )}

        {item.itemType === "flag" && item.reviewFlag && (
          <>
            <p>
              <strong>{item.reviewFlag.category}</strong> ({item.reviewFlag.targetKind} ·{" "}
              {item.reviewFlag.status === "resolved" ? "Reviewed" : "Open"}):{" "}
              {item.reviewFlag.note || "No note added."}
            </p>
            {item.reviewFlag.editor && (
              <p className="muted-inline">
                Captured cursor at line {item.reviewFlag.editor.cursor.line},
                column {item.reviewFlag.editor.cursor.column}
                {item.reviewFlag.editor.selection
                  ? ` · Selected lines ${item.reviewFlag.editor.selection.startLine}–${item.reviewFlag.editor.selection.endLine}`
                  : ""}
              </p>
            )}
            <p className="muted-inline">
              Trace snapshot: {item.reviewFlag.traceState}
              {item.reviewFlag.traceCount
                ? ` (${item.reviewFlag.traceCount} runs preserved)`
                : ""}
            </p>
          </>
        )}

        {item.itemType === "flag" && item.annotation && (
          <>
            <p>
              <strong>Learner annotation ({item.annotation.judgement}):</strong>{" "}
              {item.annotation.comment || "No comment text."}
            </p>
            {item.annotation.interpretation && (
              <p>
                <strong>Saved interpretation:</strong>{" "}
                <CoachText inline sources={evalSources}>
                  {item.annotation.interpretation}
                </CoachText>
              </p>
            )}
          </>
        )}

        {item.linkedQuestions.length > 0 ? (
          <details className="timeline-linked-verdicts">
            <summary>
              Question &amp; evidence review verdicts at this span (
              {item.linkedQuestions.length})
            </summary>
            <ul>
              {item.linkedQuestions.map((v) => (
                <li key={v.id}>
                  <div className="timeline-verdict-head">
                    <span className={`timeline-decision-badge ${v.decision}`}>
                      {v.decision}
                    </span>
                    <span className="timeline-subtag">{v.classification}</span>
                    <span className="timeline-subtag">
                      {v.topic} · {v.kind}
                    </span>
                    {v.coachingRole && (
                      <span className="timeline-subtag">{v.coachingRole}</span>
                    )}
                    {v.askedInChat && (
                      <span className="timeline-subtag highlight">
                        asked in chat
                      </span>
                    )}
                    {v.surfacedInChat && (
                      <span className="timeline-subtag highlight">
                        surfaced insight
                      </span>
                    )}
                    {v.analystTraceId && (
                      <a
                        className="timeline-mini-link"
                        href={traceRouteHref(v.analystTraceId)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        analyst
                        <ArrowUpRight size={14} aria-hidden="true" />
                      </a>
                    )}
                  </div>
                  <p className="timeline-verdict-q">
                    <strong>{v.id}:</strong>{" "}
                    <CoachText
                      inline
                      sources={
                        qrSources ??
                        (item.itemType === "window" ? item.sources : undefined)
                      }
                    >
                      {v.question}
                    </CoachText>
                  </p>
                  <CoachText
                    className="timeline-verdict-a"
                    sources={
                      qrSources ??
                      (item.itemType === "window" ? item.sources : undefined)
                    }
                  >
                    {v.answer}
                  </CoachText>
                  {v.uncertainty && (
                    <p className="muted-inline">
                      Uncertainty:{" "}
                      <CoachText
                        inline
                        sources={
                          qrSources ??
                          (item.itemType === "window"
                            ? item.sources
                            : undefined)
                        }
                      >
                        {v.uncertainty}
                      </CoachText>
                    </p>
                  )}
                  {v.sequences.length > 0 && (
                    <div className="timeline-verdict-seqs">
                      {v.sequences.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className="timeline-seq-btn"
                          onClick={() =>
                            onJumpSeq(s === 0 ? attempt.lastSeq : s)
                          }
                        >
                          #{s === 0 ? `${attempt.lastSeq} (final)` : s}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </details>
        ) : (
          !attempt.evaluations.length &&
          item.itemType === "window" && (
            <p className="muted-inline">
              Post-session question &amp; evidence review verdicts will link here
              once reflection runs.
            </p>
          )
        )}
      </div>
    </section>
  );
}
