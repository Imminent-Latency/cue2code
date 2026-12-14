---
type: interface
implementors:
  - lib/types.ts
  - lib/recording.ts
  - lib/timeline-markers.ts
  - lib/snapshot-schema.ts
consumers:
  - features/assessment-and-recording
  - features/coaching-and-reflection
  - features/storage-and-profiles
  - features/ratings-memory-and-prescription
  - features/diagnostics-feedback-and-reports
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/interface
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Interface: Attempt Recording and Timeline Schema"
summary: "Defines the canonical Attempt persistence schema, atomic UTF-16 EvidenceEvent edit replay, DAW-style TimelineProjection data model, and strict validateSnapshot integrity verification used across SQLite storage, client IndexedDB recovery, replay inspection, coaching, and snapshot export/import."
---

# Interface: Attempt Recording and Timeline Schema

> [!abstract] At a glance
> `Attempt`, `EvidenceEvent`, and `TimelineProjection` anchor every edit, judge run, solving chunk, and coaching interaction to sequential UTF-16 events and active solving time. `SnapshotData` validation enforces matching schema invariants across SQLite storage and JSON backups.

Defines the canonical `Attempt` persistence schema, atomic UTF-16 `EvidenceEvent` edit replay, DAW-style `TimelineProjection` data model, and strict `validateSnapshot` integrity verification used across SQLite storage, client IndexedDB recovery, replay inspection, coaching, and snapshot export/import. See [[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]] and [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]].

## Contract

```mermaid
classDiagram
    class Attempt {
        +string id
        +LanguageId language
        +Phase phase
        +Exposure exposure
        +string initialSource
        +string source
        +number version
        +number lastSeq
        +EvidenceEvent[] events
        +Checkpoint[] checkpoints
        +JudgeJob[] jobs
        +Evaluation[] evaluations
        +Annotation[] annotations
        +SolvingChunkNote[] solvingChunks
        +WorkSegment[] workSegments
        +JavaHelp[] javaHelp
        +ReflectionState reflection
    }
    class EvidenceEvent {
        +number seq
        +number at
        +EventType type
        +Edit[] edits
        +number version
        +string origin
        +string detail
        +string jobId
        +string assistanceId
        +string assistanceStage
    }
    class TimelineProjection {
        +number totalMs
        +TimelineWindowItem[] windows
        +TimelineFlagItem[] flags
        +TimelineSelection[] chronologicalItems
    }
    class SnapshotData {
        +string format
        +number version
        +string id
        +string name
        +string createdAt
        +Library practice
        +Library sandbox
        +AgentSettings settings
        +Record browser
    }
    Attempt "1" *-- "many" EvidenceEvent
    Attempt ..> TimelineProjection : buildTimelineProjection()
    SnapshotData *-- Attempt : validateSnapshot()
```

```mermaid
flowchart LR
    REC[event-recorder-and-clock] --> SCHEMA[attempt-api-and-lifecycle]
    SCHEMA --> STORE[sqlite-attempt-store]
    SCHEMA --> SNAP[snapshot-export-import]
    SCHEMA --> TL[timeline-markers-and-replay]
    TL --> COACH[coaching-and-reflection]
    SNAP --> STP[storage-and-profiles]
    class REC,SCHEMA,STORE,SNAP,TL,COACH,STP internal-link;
```

### 1. Core Recording & Attempt Types (`lib/types.ts`)

- **Lifecycle & exposure enums**:
  - `Phase`: `"active" | "paused" | "review" | "learn" | "complete"`
  - `Exposure`: `"new" | "revisit" | "solved" | "unknown"`
- **Atomic UTF-16 edits & events**:
  - `Edit`: `{ offset: number; length: number; text: string }`
  - `EvidenceEvent`: `{ seq, at, type: "edit" | "focus" | "pause-activity" | "pause" | "resume" | "run" | "submit" | "assistance" | "finish" | "recover", edits?, version?, origin?, detail?, jobId?, assistanceId?, assistanceStage?: "request" | "response" }`
- **`Attempt` aggregate**:
  - Identity & source: `id` (UUID), `evidenceEpoch?`, `language?` (`LanguageId`), `problem` (`Problem`), `initialSource`, `source`, `version` (integer `>= 1`), `lastSeq` (`>= 0`).
  - Timing & work tracking: `createdAt`, `budgetMs`, `deadline`, `pauses: { start, end?, reason?: "manual" | "window-blur" | "tab-hidden" }[]`, `workSegments?: WorkSegment[]` (`kind: "assessment"` with `startedAt`, `endedAt`, `endReason?`, or `kind: "continuation"` with `date`, `minutes?`, `note?`, `recordedAt`), `endedAt?`, `sealed?`.
  - Evidence & analysis: `events: EvidenceEvent[]`, `checkpoints: { seq: number; source: string }[]`, `jobs: JudgeJob[]`, `evaluations: Evaluation[]` (with optional `questionReview`, `development`, `research`, `debriefStatus`), `annotations: Annotation[]`, `javaHelp?: JavaHelp[]`, `solvingChunks?: SolvingChunkNote[]`.
  - Coaching & prescription: `demonstration?: boolean`, `prescription?`, `learningExit?: LearningExit`, `previousLearningExits?`, `followup?: Followup`, `reflection?: { questionReview?, pendingDraft?: PendingReflectionDraft, preparedReviewAt?, messages: ReflectionMessage[], intake?: ReflectionIntake, checkInSkippedAt?, coachingDeferred?, analysis?, analysisReady?, optimizationDeferredAt? }`.
- **Replay & reflection focus**:
  - `ReplayFocus`: `{ startSeq: number; endSeq: number; mode: "snapshot" | "range" | "loop"; label: string; pauseSeq?: number | null }`
  - `ReflectionCheck`: `{ status: "open" | "explained" | "inferred" | "needs-practice"; evidence: { messageId, quote }[]; recordingEvidence?: number[]; assessment?: string; uncertainty?: string | null }`

### 2. Deterministic Replay & Clock (`lib/recording.ts`)

- `sameEvent(a, b)` — Compares canonical JSON tuple `[seq, at, type, version, origin, detail, jobId, assistanceId, assistanceStage, edits]`.
- `applyEdits(source, edits)` — Sorts `edits` descending by `offset` against a shrinking `boundary = source.length` so all UTF-16 offsets apply atomically to the pre-change string.
- `replay(attempt, seq)` — Starts from the latest `checkpoint` with `c.seq <= seq` (or `initialSource`) and applies `"edit"` events in `(checkpoint.seq, seq]`.
- `candidateMoments(events, timing?)` — Scores heuristic moments (`removed >= 60` -> score `4`; `"run" | "submit"` -> score `3`; `"edit"` after `gap >= 90000` ms -> score `2`; `"focus"` `"hidden"` -> score `1`), keeping top `3` sorted chronologically.
- `clockRemaining(attempt, now = Date.now())` — Computes remaining `budgetMs` accounting for the active pause timestamp when `phase === "paused"`.

### 3. Timeline Projection (`lib/timeline-markers.ts`)

- `buildTimelineProjection(attempt, evaluation?, reviewFlags = []): TimelineProjection` -> `{ totalMs, windows, flags, chronologicalItems }`.
- **`TimelineWindowItem` (`itemType: "window"`)**:
  - `"solving-window"` (`W1..Wn`) from `attempt.solvingChunks`, using exclusive `startSeq` range matching for linked Question Review verdicts and approach stages.
  - `"approach-window"` (`A1..An`) from `evaluation.development.approaches` where `origin === "recorded"` and `focus.endSeq > focus.startSeq`.
  - Geometry: `leftPct`, `widthPct`, `displayWidthPct` (clamped `0..100` with `minWidthPct = 2.4`).
- **`TimelineFlagItem` (`itemType: "flag"`)**:
  - Kinds: `"coach-moment"` (or fallback `"heuristic-moment"` from `candidateMoments`), `"java-help"` (Promptbook `JavaHelp` anchors), `"review-flag"` (`AttemptReviewFlag` pins, never mutating coach memory), and `"annotation"` (`Attempt.annotations`).
  - Staggering: assigns `row: 0 | 1` when `Math.abs(item.leftPct - lastRow0Pct) < 2.8`.
- **Ruler & drag helpers**: `clampTimelineMs`, `timelineMsFromRatio`, `computeLoopDragRange` (enforces `minSpan >= 0.5%` of `totalMs`), `computeTimelineTicks` (up to `7` ticks from `NICE_TICK_STEPS_MS` `10s..15m`).

### 4. Snapshot Envelope & Integrity Schema (`lib/snapshot-schema.ts`)

- `snapshotSchema` (`.strict()`):
  - `format`: `"cue2code-snapshot" | "duoleetcode-snapshot"`, `version: 1`, `id` (UUID), `name` (`1..160` trimmed), `createdAt` (ISO datetime), `profile?: { id, name }`, `practice: library`, `sandbox: library`, `settings: agentSettingsSchema | null`, `browser` (validated by `isBrowserDataKey`, values `<= 50000` chars), `pagesPreview: Record<string, unknown> | null`.
- `operationSchema` (`.strict()`): `{ action: "restore" | "reset", selection: { practice, sandbox, settings, browser, pagesPreview }, attemptMode: "whole" | "coaching", conflicts: "keep" | "replace" }`.

## Implementors
- [[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]] (`lib/recording.ts`) — Implements `applyEdits()`, `replay()`, `sameEvent()`, `candidateMoments()`, and `clockRemaining()`.
- [[components/assessment-and-recording/attempt-api-and-lifecycle|Attempt API and Lifecycle]] (`lib/types.ts`) — Defines `Attempt`, `EvidenceEvent`, `JudgeJob`, `Evaluation`, and reflection types.
- [[components/assessment-and-recording/timeline-markers-and-replay|Timeline Markers and Replay]] (`lib/timeline-markers.ts`) — Implements `buildTimelineProjection()` and timeline track math.
- [[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]] (`lib/snapshot-schema.ts`) — Implements `snapshotSchema`, `operationSchema`, `browserDataSchema`, and `validateSnapshot()`.

## Consumers
- [[features/assessment-and-recording|Assessment and Recording]] — Live event capture, solving-chunk segmentation, work-segment logging, and DAW replay scrubber.
- [[features/coaching-and-reflection|Coaching and Reflection]] — Question Review, reflection checks/focus ranges, and debrief synthesis.
- [[features/storage-and-profiles|Storage and Profiles]] — [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]] persistence and full-snapshot backup/restore validation.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — Reads `evaluations`, `learningExit`, `prescription`, and `memory` structures.
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] — Anchors `AttemptReviewFlag` markers onto the timeline.

## Validation rules
1. **Atomic edit offsets (`applyEdits`)**: Each `Edit` must have integer `offset >= 0`, integer `length >= 0`, and non-overlapping `offset + length <= boundary` (after descending sort); throws `"Overlapping or invalid document change"` otherwise.
2. **Recording & checkpoint integrity (`validateSnapshot`)**:
   - `attempt.id` must be globally unique across `practice.attempts` and `sandbox.attempts`; `attempts.length <= 10000`; `events.length <= 1_000_000`; `solvingChunks.length <= 16`.
   - `!!attempt.demonstration === (kind === "sandbox")` is mandatory (practice and sandbox attempts cannot mix).
   - `attempt.lastSeq === attempt.events.length`; events must be strictly contiguous (`e.seq === i + 1`) with non-decreasing timestamps (`e.at >= prevAt >= attempt.createdAt`).
   - Every `"edit"` event must increment `version` by exactly `1` (`e.version === ++version`), and replaying all edits from `initialSource` must equal `attempt.source` and `attempt.version`, matching every `checkpoints` entry (`seq <= lastSeq`).
3. **Message, focus, & research invariants (`validateSnapshot`)**:
   - Embedded `ReplayFocus` must satisfy `0 <= startSeq <= endSeq <= attempt.lastSeq`, with `pauseSeq` (when non-null) inside `[startSeq, endSeq]`.
   - Every nested `research` object must pass `researchSchema`; every `editor` field must pass `editorContextSchema`.
4. **Memory & sandbox isolation (`validateSnapshot`)**:
   - `preferenceRevisions`, `evidence`, `corrections`, and `uses` rows must match their parsed JSON IDs/revisions, and every active `preferences` item must match its `preferenceRevisions` snapshot verbatim.
   - `sandbox` snapshots are strictly forbidden from containing `memory.preferences`, `memory.evidence`, or `importedEvidence`.
