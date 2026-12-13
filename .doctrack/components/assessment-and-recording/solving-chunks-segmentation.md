---
feature: "[[features/assessment-and-recording]]"
type: component
files:
  - lib/solving-chunks.ts
  - lib/harnesses/solving-chunks/index.ts
  - lib/harnesses/solving-chunks/runner.ts
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/assessment-and-recording/attempt-api-and-lifecycle|Attempt API and Lifecycle]]"
  - "[[components/assessment-and-recording/timeline-markers-and-replay|Timeline Markers and Replay]]"
depends_on:
  - "[[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]]"
  - "[[components/assessment-and-recording/work-segments-and-completion|Work Segments and Completion]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
related:
  - "[[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]"
  - "[[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]"
aliases:
  - "Solving Chunks Segmentation"
summary: "Detects meaningful active-solving stretches (lib/solving-chunks.ts) and runs a throttled, non-intrusive background agent harness (lib/harnesses/solving-chunks/index.ts,..."
---

# Solving Chunks Segmentation

## Responsibility
Detects meaningful active-solving stretches (`lib/solving-chunks.ts`) and runs a throttled, non-intrusive background agent harness (`lib/harnesses/solving-chunks/index.ts`, `lib/harnesses/solving-chunks/runner.ts`) to capture private observational `SolvingChunkNote`s for post-assessment reflection and timeline replay.

## Architecture & Milestone Pipeline

```mermaid
flowchart TD
    API[attempt-api-and-lifecycle] --> RUN[solving-chunks-segmentation]
    RUN --> REC[event-recorder-and-clock]
    RUN --> EVID[work-segments-and-completion]
    RUN --> AGENT[agent-runtime-and-harness]
    RUN --> LANG[editor-and-languages]
    RUN --> TL[timeline-markers-and-replay]
    class API,RUN,REC,EVID,AGENT,LANG,TL internal-link;
```

## Internal Logic

### Milestone Detection & Validation (`lib/solving-chunks.ts`)
- **Guards in `detectSolvingMilestone(a, now, settings)`**:
  - Requires `resolveBackgroundSettings(settings).solvingAnalysis === true`.
  - Requires unsealed `phase` in `["active", "paused"]`, `(a.solvingChunks?.length ?? 0) < MAX_SOLVING_CHUNKS` (`4`), and at least `75_000 ms` of remaining budget (`a.budgetMs - currentElapsed >= 75_000`).
  - Requires `a.lastSeq > startSeq`, at least `40` comment/whitespace-stripped changed chars from `a.initialSource` (`codeChangeCount()`), and either `>= 25` changed code chars since `startSeq` (`replay(a, startSeq)`) or at least one completed `JudgeJob` since `startSeq`.
- **Signal Priority Order (`CaptureSignal`)**:
  1. **`judge-submit`**: Latest completed `"submit"` job in `(startSeq, lastSeq]` with non-`"Accepted"` verdict.
  2. **`example-run`**: Latest completed `"run"` job when no `"run"` job is currently `"sending" | "judging"`, settled for `>= 15_000 ms` active time, and coalesced from rapid typo loops (`lastChunk?.signal !== "example-run"` or `>= 90_000 ms` active gap or `>= 80` changed code chars).
  3. **`replaced-block`**: Scans active non-`undo` edits removing `>= 60` chars that occurred `>= 25_000 ms` active time ago, with `>= 5_000 ms` active quiet since the last edit, `>= 40` code chars written prior to deletion, and `>= 30` normalized non-starter code lines removed—rejecting edits where `>= 50%` of removed chars reappear in current source or anywhere inside the `25s` active debounce window (filtering slip+Undo and cut-and-paste moves).
  4. **`pause-boundary`**: When `phase === "paused"` and either `>= 180_000 ms` active time elapsed or `>= 120` code chars changed since `lastChunk`.
  5. **`quiet-interval`**: When `phase === "active"`, `>= 300_000 ms` active time elapsed since `lastChunk`, and `>= 12_000 ms` typing lull since `lastEdit`.
- **Observational Policy & Output Validation**:
  - `describeCaptureSignal()` generates guardrail `captureContext` text forbidding inferred motives or penalizing mid-construction syntax on lulls/pauses.
  - `solvingChunkPolicyFor(language)` injects language-specific official doc verification rules (`languageConfig(language)`).
  - `validateSolvingChunkOutput(a, endSeq, raw, urls?)` enforces Zod caps (summary `<= 1600`, `observations <= 4` of `representation-fact | execution-outcome | potential-detour`, `candidateQuestions <= 3` of `reviewTopics` × `behavior | intent | understanding | technical`), checks every `sequences[]` entry is in `{ 0, ...events <= endSeq }`, and verifies every `sourceUrls` entry against retrieved `research.sources` URLs when provided.

### Background Harness Runner (`lib/harnesses/solving-chunks/runner.ts`, `lib/harnesses/solving-chunks/index.ts`)
- **`buildSolvingChunkContext(a, milestone)`**: Slices `Attempt` at `milestone.endSeq` and compiles `{ problem, milestone, currentSource, previousChunks, eventsInStretch, checkpoints, jobsInStretch, javaAssistance }` using `timedEvidence()`, `implementationEvidence()`, `compactJobsForPrompt()`, and `referenceEvidence()`.
- **`analyzeAttemptSolvingChunk(a, milestone, override?, runtime = agent())`**:
  - Resolves `"reflection coach"` model settings (`resolveAgentChoice`), then calls `runtime.run(...)` with `traceKind: "solving-analysis"`, `skipEvidenceAudit: true`, `disableBrowserSymbols: true`, `backgroundAttemptId: a.id`, `maxToolRounds: SOLVING_CHUNKS_MAX_ROUNDS` (`4`), and `timeoutMs: 120000`.
  - Runs `validateSolvingChunkOutput()` inside `validateOutput` (sequence bounds) and again post-run with `result.research.sources` URLs before building `SolvingChunkNote` via `buildSolvingChunkNote()`.
- **`runBackgroundSolvingCheck(db, id, runner, now, settingsOverride)`**:
  - Deduplicates concurrent runs per attempt via `globalThis.duoSolvingChunkLocks`, wraps execution in `traced({ role: "solving analysis", kind: "workflow" })`, and commits the `SolvingChunkNote` inside `db.transaction()` only if the attempt remains unsealed in `active`/`paused` and no saved chunk has `endSeq >= milestone.endSeq`. Silently swallows failures so active solving is never disrupted.
- **`scheduleBackgroundSolvingCheck(db, id)`**: Skips under `NODE_TEST_CONTEXT`, throttles checks per attempt to `3000 ms` via `globalThis.duoSolvingChunkLastCheck`, and fires `runBackgroundSolvingCheck()` asynchronously.

## Key Exports
- `lib/solving-chunks.ts`: `chunkCaptureSignals`, `CaptureSignal`, `solvingChunkObservationSchema`, `solvingChunkQuestionSchema`, `solvingChunkOutputSchema`, `solvingChunkNoteSchema`, `SolvingChunkNote`, `SolvingChunkOutput`, `SolvingMilestone`, `stripCommentsAndSpace`, `describeCaptureSignal`, `MAX_SOLVING_CHUNKS`, `detectSolvingMilestone`, `solvingChunkPolicyFor`, `solvingChunkPolicy`, `validateSolvingChunkOutput`, `buildSolvingChunkNote`
- `lib/harnesses/solving-chunks/index.ts` & `lib/harnesses/solving-chunks/runner.ts`: `SOLVING_CHUNKS_MAX_ROUNDS`, `buildSolvingChunkContext`, `analyzeAttemptSolvingChunk`, `runBackgroundSolvingCheck`, `scheduleBackgroundSolvingCheck`

## Relationships
- **Part of**: [[features/assessment-and-recording|Assessment and Recording]]
- **Depends on**: [[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]], [[components/assessment-and-recording/work-segments-and-completion|Work Segments and Completion]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/editor-and-languages|Editor and Languages]]
- **Used by**: [[components/assessment-and-recording/attempt-api-and-lifecycle|Attempt API and Lifecycle]], [[components/assessment-and-recording/timeline-markers-and-replay|Timeline Markers and Replay]]
- **Concepts & Interfaces**: [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]], [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
