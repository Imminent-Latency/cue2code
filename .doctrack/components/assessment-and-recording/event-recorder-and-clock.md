---
feature: "[[features/assessment-and-recording]]"
type: component
files:
  - lib/recording.ts
  - lib/assessment-time.ts
  - lib/attempt-phases.ts
last_updated: 2026-12-30
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/assessment-and-recording/attempt-api-and-lifecycle|Attempt API and Lifecycle]]"
  - "[[components/assessment-and-recording/timeline-markers-and-replay|Timeline Markers and Replay]]"
  - "[[components/assessment-and-recording/solving-chunks-segmentation|Solving Chunks Segmentation]]"
  - "[[components/assessment-and-recording/work-segments-and-completion|Work Segments and Completion]]"
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
implements:
  - "[[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]"
aliases:
  - "Event Recorder and Clock"
summary: "Provides deterministic UTF-16 document edit application and checkpointed replay (lib/recording.ts), along with active solving-time accounting, optimistic pause/resume clock state transitions, and heuristic moment detection (lib/assessment-time.ts) shared between client recording/recovery and server persistence."
---

# Event Recorder and Clock

> [!abstract] At a glance
> `lib/recording.ts` and `lib/assessment-time.ts` guarantee that client buffers and server storage reconstruct identical UTF-16 source states and active solving elapsed times across pauses and reconnects. Both sides use matching optimistic pause rules, edit deduplication, and heuristic moment detection.

## Responsibility
Provides deterministic UTF-16 document edit application and checkpointed replay (`lib/recording.ts`), along with active solving-time accounting, optimistic pause/resume clock state transitions, and heuristic moment detection (`lib/assessment-time.ts`) shared between client recording/recovery and server persistence.

## Architecture & Flow

```mermaid
flowchart TD
    REC[event-recorder-and-clock] --> API[attempt-api-and-lifecycle]
    REC --> TIME[timeline-markers-and-replay]
    REC --> CHUNK[solving-chunks-segmentation]
    REC --> SEG[work-segments-and-completion]
    STORE[sqlite-attempt-store] --> REC
    WS[workspace-controller] --> REC
    class REC,API,TIME,CHUNK,SEG,STORE,WS internal-link;
```

## Internal Logic

### Document Edits, Checkpointed Replay & Idempotency (`lib/recording.ts`)
- **`sameEvent(a, b)`**: Canonicalizes `[seq, at, type, version, origin, detail, jobId, assistanceId, assistanceStage, edits?.map([offset, length, text])]` via `JSON.stringify` for idempotent retry deduplication during `Recorder.recover()` (`lib/browser.ts`) and `AttemptStore.append()` (`lib/store.ts`).
- **`applyEdits(source, edits)`**: Applies atomic Monaco UTF-16 code-unit `Edit` records (`{ offset, length, text }`) referencing the same pre-change document. Sorts edits descending by `offset` (`b.offset - a.offset`), enforces integer bounds (`offset >= 0`, `length >= 0`, `offset + length <= boundary`), slices/splices `source`, and shrinks `boundary = edit.offset` to reject overlapping edits (`"Overlapping or invalid document change"`).
- **`replay(attempt, seq)`**: Reconstructs document state at `seq` by finding the latest checkpoint with `c.seq <= seq` (falling back to `attempt.initialSource`), then sequentially applying `"edit"` events in `(checkpoint.seq, seq]`.
- **`candidateMoments(events, timing?)`**: Scans evidence events (ignoring `pause`, `resume`, `pause-activity`, and events inside `pauseAt(timing, e.at)` while resetting `previous = undefined` across pauses) to rank up to 3 notable replay moments:
  - `removed >= 60` chars in one edit → score `4`, `"Implementation changed"` (`confidence: "low"`).
  - `type === "run" || "submit"` → score `3`, `"Testing a snapshot"` / `"Submitting a snapshot"` (`confidence: "medium"`).
  - `type === "edit"` with active gap `>= 90000` ms (`solvingTime` delta when `timing` provided) → score `2`, `"Work resumed"` (`confidence: "low"`).
  - `type === "focus" && detail === "hidden"` → score `1`, `"Page left view"` (`confidence: "low"`).
  - Returns top 3 by descending score, re-sorted ascending by `seq`.
- **`clockRemaining(a, now = Date.now())`**: Returns `Math.max(0, a.deadline - (a.phase === "paused" ? (a.pauses.at(-1)?.start ?? now) : now))`.

### Active Solving Time & Pause Accounting (`lib/assessment-time.ts`)
- **Target, overtime and lock**: `budgetMs` is the target, optional `overtimeMs` is extra active time after it, and `deadline` is when the attempt locks. Expiry, event checks, pauses and help all use `deadline`. `timeLimitMs(a)` is target plus overtime.
- **`calibrationOvertimeMs({ rated, revealed, targetMs, maxMinutes })`**: Returns up to `CALIBRATION_OVERTIME_MS` (20 minutes) for a rated session before the rating is revealed, otherwise `0`. The saved maximum session length caps target plus overtime.
- **`visibleClock(leftMs, overtimeMs)`**: Turns time to the lock into what a screen may show. It returns the time to the target until the target passes, then the overtime left with `inOvertime: true`. Compare time to the lock, never `shownMs`, with zero.
- **`solvingTime(a, at)`**: Computes active elapsed milliseconds in `[a.createdAt, Math.min(at, a.endedAt ?? Infinity)]` by sorting `a.pauses` by `start`, merging overlapping intervals via a moving `through` cursor, and subtracting total paused duration.
- **`pauseAt(a, at)`**: Returns the `Pause` interval containing `at` (`at >= p.start && at < (p.end ?? Infinity)`).
- **`applyPauseEvent(a, e)`**: Shared optimistic/server state mutator:
  - **`pause`**: Accepted when `e.at < a.deadline` and `a.phase === "active"` (or unsealed `a.phase === "review"` with `a.endedAt === a.deadline`, allowing recovery of a pause event that fired just before expiration). Transitions `a.phase = "paused"`, deletes `a.endedAt`, and appends `{ start: e.at, reason }` where `reason` is `"window-blur"`, `"tab-hidden"`, or `"manual"`.
  - **`resume`**: Accepted when `a.phase === "paused"`. Closes the last pause with `end: e.at`, extends `a.deadline += e.at - pause.start`, and restores `a.phase = "active"`.
- **`pauseMetadata(a, now = Date.now())`**: Produces indexed pause summaries (`elapsedMs` via `solvingTime`, `durationMs`, `reason`, and nested `activity[]` capturing `focus` and `pause-activity` events inside `[pause.start, pause.end)` with `afterPauseMs`).
- **`timedEvidence(a)`**: Maps `a.events` to `{ ...event, elapsedMs: solvingTime(a, at) }`, stripping wall-clock `at` and filtering out `focus` and `pause-activity` events that occurred while paused.

### Client Buffer, Flush, Recovery & Single-Tab Lock (Cross-Component Context)
- Client-side `Recorder` (`lib/browser.ts`) anchors monotonic event timestamps to `serverTime` (`originTime + Date.now() - wallTime`), queues edits into IndexedDB `duoleetcode-recovery` (`events` store keyed by `[attemptId, seq]`) via `record()`, replays optimistic pauses via `applyPauseEvent()`, and batches up to `1000` pending events per `POST /api/attempts/[id]` (`action: "events"`) in `flush()`, deleting flushed rows from IndexedDB inside a readwrite transaction.
- `Recorder.recover()` reconciles IndexedDB rows against server `attempt.lastSeq`, verifying conflicts with `sameEvent()` before flushing unacknowledged events.
- Single-tab ownership is enforced in [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]] (`components/workspace.tsx`) using the browser Web Locks API (`navigator.locks.request("duo-attempt-" + id, { ifAvailable: true })`), disabling editing/auto-finish/recovery (`otherTab = true`) whenever another tab holds the lock.

## Key Exports
- `lib/recording.ts`: `sameEvent`, `applyEdits`, `replay`, `candidateMoments`, `clockRemaining`
- `lib/assessment-time.ts`: `solvingTime`, `pauseAt`, `applyPauseEvent`, `pauseMetadata`, `timedEvidence`

