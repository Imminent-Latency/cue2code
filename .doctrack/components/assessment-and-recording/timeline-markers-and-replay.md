---
feature: "[[features/assessment-and-recording]]"
type: component
files:
  - lib/timeline-markers.ts
  - components/timeline-markers.tsx
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
depends_on:
  - "[[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]]"
  - "[[components/assessment-and-recording/solving-chunks-segmentation|Solving Chunks Segmentation]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
implements:
  - "[[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]"
aliases:
  - "Timeline Markers and Replay"
summary: "Projects Attempt solving chunks, evaluated approaches, coach/heuristic moments, Promptbook lookups, developer review flags, and learner annotations onto active solving-time tracks..."
---

# Timeline Markers and Replay

## Responsibility
Projects `Attempt` solving chunks, evaluated approaches, coach/heuristic moments, Promptbook lookups, developer review flags, and learner annotations onto active solving-time tracks (`lib/timeline-markers.ts`) and renders the interactive DAW-style timeline scrub/loop track and marker inspector (`components/timeline-markers.tsx`).

## Architecture & Projection Pipeline

```mermaid
flowchart TD
    CHUNK[solving-chunks-segmentation] --> TL[timeline-markers-and-replay]
    REC[event-recorder-and-clock] --> TL
    COACH[coaching-and-reflection] --> TL
    DIAG[diagnostics-feedback-and-reports] --> TL
    WS[workspace-controller] --> TL
    class CHUNK,REC,COACH,DIAG,WS,TL internal-link;
```

## Internal Logic

### Timeline Projection & Drag Geometry (`lib/timeline-markers.ts`)
- **`buildTimelineProjection(attempt, evaluation?, reviewFlags = [])`** produces `{ totalMs, windows, flags, chronologicalItems }`:
  - Uses `recordingDuration(attempt)` (`lib/reflection.ts`) for `totalMs` and `timeAtSequence(attempt, seq)` to translate sequence numbers into active solving milliseconds.
  - **Windows (`TimelineWindowItem[]`)** with `spanGeometry(..., minWidthPct = 2.4)`:
    - `solving-window` (`W1..WN`): built from `attempt.solvingChunks ?? []`, using `formatSignalLabel(chunk.signal)` and linking `evaluation.questionReview.questions` (`LinkedQuestionVerdict[]`) and `evaluation.development.approaches` (`LinkedApproachStage[]`) with `exclusiveStart = true` (`(startSeq, endSeq]`, plus `seq === 0` when `endSeq >= attempt.lastSeq`).
    - `approach-window` (`A1..AN`): built from `evaluation.development.approaches` where `origin === "recorded"` and `focus.endSeq > focus.startSeq`, matched inclusively (`[startSeq, endSeq]`).
  - **Flags (`TimelineFlagItem[]`)** sorted by `(startMs, startSeq)` and assigned a baseline 2-row stagger (`row: 0 | 1` when `Math.abs(leftPct - lastRow0Pct) < 2.8`):
    - `coach-moment` / `heuristic-moment`: sourced from `evaluation.moments` when non-empty, otherwise `candidateMoments(attempt.events, attempt)`, deduplicated by `${seq}:${endSeq ?? seq}:${label}`.
    - `java-help`: sourced from `attempt.javaHelp`, spanning `[requestSeq, responseSeq ?? requestSeq]` and matching `assistanceIds` (`h.id`) in `matchVerdictsForRange`. Preserves explicit guardrail text noting lookups are not auto-scored as learning gaps.
    - `review-flag`: sourced from `AttemptReviewFlag[]`, resolving sequence anchors in priority order: `f.focus` → `f.editor?.seq` → `javaHelp` by `messageId` → `reflection.messages` `focus` by `messageId` → `evaluation.evidenceThrough` by `evaluationCreatedAt` → nearest prior event to `f.createdAt` via `solvingTime`.
    - `annotation`: sourced from `attempt.annotations` at `n.seq`.
  - **`chronologicalItems`**: merges `windows` and `flags` sorted by `(startMs, startSeq)`.
- **Scrub, Loop & Ruler Helpers**:
  - `formatSignalLabel(signal)` maps `CaptureSignal` values (`replaced-block`, `example-run`, `judge-submit`, `quiet-interval`, `pause-boundary`) to display labels.
  - `clampTimelineMs(ms, totalMs)` and `timelineMsFromRatio(ratio, totalMs)` clamp against `Math.max(1, totalMs)`.
  - `computeLoopDragRange(mode, initialRange, startRatio, currentRatio, totalMs)` handles `"start"`, `"end"`, and `"move"` drags with `minSpan = Math.min(safeTotal, Math.max(1, Math.round(safeTotal * 0.005)))`.
  - `computeTimelineTicks(totalMs)` picks the smallest step in `[10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000]` with `<= 7` ticks, skips ticks within `6%` of the right edge, and formats `MM:SS`.

### Interactive DAW Timeline & Inspector (`components/timeline-markers.tsx`)
- **`useAttemptReviewFlags(attemptId?, enabled = true)`**: Fetches `/api/review-flags?attemptId=...` via `api()` (`lib/browser.ts`) and listens for `"c2c-review-flags-changed"` custom window events; silently ignores diagnostic DB failures so replay never breaks.
- **`TimelineOverlayTrack`**:
  - Supports interactive DAW mode whenever `onSeek` is supplied: `MM:SS` ruler ticks, draggable/keyboard-accessible loop brace (`loop-start`, `loop-end`, `loop-move`, `Shift+drag` `select-range`, double-click reset), dimmed `timeline-range-mask` outside `[rangeStartPct, rangeEndPct]`, live hover/drag timestamp badge, and accessible `role="slider"` playhead (`ArrowLeft`/`ArrowRight` 1% or Shift+5%, `Home`/`End`).
  - Uses a `5px` pointer-move threshold (`pending-item` → `scrub` + `suppressClickRef` in `onClickCapture`) so short clicks on window bars/flag pins still trigger `onSelect`, while horizontal drags scrub cleanly. Double-clicking a window bar invokes `onLoopWindow(w)`.
  - Uses `ResizeObserver` on `deckRef` to re-stagger flag pins by rendered pixels (`FLAG_PIN_GAP = 22`, `FLAG_ROW_HEIGHT = 20`, `FLAG_MAX_ROWS = 3`) so clustered pins never overlap at narrow pane widths. Pin `left` is clamped to `FLAG_PIN_INSET` (11px) from either end, because `.timeline-lanes-body` clips its overflow and a marker at 0% or 100% would otherwise be cut in half.
  - Marker chip strip (`.timeline-chip-row` > `.reflection-flags`): one horizontally scrolling row; a second `ResizeObserver` counts chips past the visible edge and shows a `.timeline-chip-more` control (`Show all N (M more)` / `Show less`, `aria-expanded`) that wraps the chips into at most three scrolling rows (`.reflection-flags.expanded`). While collapsed with overflow the strip is `.reflection-flags.clipped`: chips past the edge carry `data-overflow` and are hidden, so the row ends on the last whole chip instead of a sliced one under a fade.
- **`TimelineInspectorCard`**:
  - Displays selected window or flag details with prev/next marker navigation, `Start (#seq)` / `End (#seq)` jump controls, `Compare start → end` diff toggle, `Loop range` (`ReplayFocus` with `mode: "loop"`), deep links to traces (`traceRouteHref`) and review flags (`reportRouteHref`), `CoachText` prose with verified Java doc links, clickable `#seq` observation/question buttons, and collapsible `LinkedQuestionVerdict` lists.

## Key Exports
- `lib/timeline-markers.ts`: `LinkedQuestionVerdict`, `LinkedApproachStage`, `TimelineWindowItem`, `TimelineFlagItem`, `TimelineSelection`, `TimelineProjection`, `formatSignalLabel`, `buildTimelineProjection`, `clampTimelineMs`, `timelineMsFromRatio`, `computeLoopDragRange`, `computeTimelineTicks`
- `components/timeline-markers.tsx`: `useAttemptReviewFlags`, `TimelineOverlayTrack`, `TimelineInspectorCard`

## Relationships
- **Part of**: [[features/assessment-and-recording|Assessment and Recording]]
- **Depends on**: [[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]], [[components/assessment-and-recording/solving-chunks-segmentation|Solving Chunks Segmentation]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **Used by**: [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]
- **Implements**: [[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]
