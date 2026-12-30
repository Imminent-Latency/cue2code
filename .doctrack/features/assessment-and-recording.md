---
feature: assessment-and-recording
type: feature
doctrack_version: "4.1.0"
files:
  - lib/recording.ts
  - lib/assessment-time.ts
  - app/api/attempts/[id]/route.ts
  - components/assessment-menu.tsx
  - lib/test-cases.ts
  - components/test-workbench.tsx
  - lib/timeline-markers.ts
  - components/timeline-markers.tsx
  - lib/solving-chunks.ts
  - lib/harnesses/solving-chunks/index.ts
  - lib/harnesses/solving-chunks/runner.ts
  - lib/work-segments.ts
  - lib/assessment-completion.ts
  - lib/implementation-evidence.ts
last_updated: 2026-12-30
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Assessment and Recording"
summary: "Manages the timed coding assessment lifecycle, immutable UTF-16 edit/event recording and checkpointed replay, active solving-time and pause accounting, LeetCode test-case editing and judge result inspection, background solving-chunk segmentation, completion classification, and interactive DAW-style timeline replay projection."
---

# Assessment and Recording

> [!abstract] At a glance
> Every coding session streams timestamped UTF-16 edits, focus changes, and judge requests into SQLite while adjusting clocks for pauses and locking editing to one browser tab. When work finishes or pauses, background segmentation and DAW-style timeline projections align those events for replay, grading verification, and reflection coaching.

## Purpose
Manages the timed coding assessment lifecycle, immutable UTF-16 edit/event recording and checkpointed replay, active solving-time and pause accounting, LeetCode test-case editing and judge result inspection, background solving-chunk segmentation, completion classification, and interactive DAW-style timeline replay projection.

## Architecture

```mermaid
flowchart TD
    WS[workspace-controller] --> API[attempt-api-and-lifecycle]
    WS --> REC[event-recorder-and-clock]
    WS --> TEST[test-cases-and-judge-workbench]
    WS --> TL[timeline-markers-and-replay]
    API --> REC
    API --> STORE[sqlite-attempt-store]
    API --> CHUNK[solving-chunks-segmentation]
    CHUNK --> REC
    CHUNK --> SEG[work-segments-and-completion]
    CHUNK --> AGENT[agent-runtime-and-harness]
    TL --> REC
    TL --> CHUNK
    TL --> COACH[coaching-and-reflection]
    TL --> DIAG[diagnostics-feedback-and-reports]
    SEG --> STORE
    class WS,API,REC,TEST,TL,STORE,CHUNK,SEG,AGENT,COACH,DIAG internal-link;
```

### Components
- [[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]] — `applyEdits`, `replay`, `sameEvent`, `candidateMoments`, `clockRemaining` (`lib/recording.ts`) and `solvingTime`, `pauseAt`, `applyPauseEvent`, `pauseMetadata`, `timedEvidence` (`lib/assessment-time.ts`), shared with the client IndexedDB `Recorder` (`lib/browser.ts`) and single-tab Web Locks ownership (`components/workspace.tsx`).
- [[components/assessment-and-recording/attempt-api-and-lifecycle|Attempt API and Lifecycle]] — `GET`/`POST /api/attempts/[id]` (`app/api/attempts/[id]/route.ts`) for local-only event batching, judge job verification, phase transitions, intake/annotations/follow-ups, and pre-submission redaction (`publicAttempt`), paired with `AssessmentMenu` (`components/assessment-menu.tsx`).
- [[components/assessment-and-recording/test-cases-and-judge-workbench|Test Cases and Judge Workbench]] — Parameter signature extraction (`testParameters`), multi-case input validation/deduplication (`splitTestCases`, `appendTestCase`), bounded LCS output diffing (`diffOutputStrings`), verdict descriptions (`describeSubmissionOutcome`), and the `TestCases` / `JudgeResults` UI (`lib/test-cases.ts`, `components/test-workbench.tsx`).
- [[components/assessment-and-recording/timeline-markers-and-replay|Timeline Markers and Replay]] — `buildTimelineProjection`, drag/loop geometry (`computeLoopDragRange`, `computeTimelineTicks`), `useAttemptReviewFlags`, `TimelineOverlayTrack`, and `TimelineInspectorCard` (`lib/timeline-markers.ts`, `components/timeline-markers.tsx`).
- [[components/assessment-and-recording/solving-chunks-segmentation|Solving Chunks Segmentation]] — Priority-ranked active-solving milestone detector (`detectSolvingMilestone`), debounced `replaced-block`/`example-run`/`judge-submit`/`pause-boundary`/`quiet-interval` capture, schema/URL-receipt validation (`validateSolvingChunkOutput`), and throttled background runner (`lib/solving-chunks.ts`, `lib/harnesses/solving-chunks/index.ts`, `lib/harnesses/solving-chunks/runner.ts`).
- [[components/assessment-and-recording/work-segments-and-completion|Work Segments and Completion]] — Authoritative timer-derived `workSegments` (`lib/work-segments.ts`), verified full-suite completion rules (`acceptedSubmission`, `attemptCompletionSummary` in `lib/assessment-completion.ts`), and bounded retrieval hints/job compaction (`implementationEvidence`, `compactJobsForPrompt` in `lib/implementation-evidence.ts`).

## Key Files
- `lib/recording.ts` — UTF-16 edit application, checkpointed replay, event equality, heuristic moments, remaining clock
- `lib/assessment-time.ts` — Active `solvingTime`, `applyPauseEvent`, `pauseMetadata`, `timedEvidence`
- `app/api/attempts/[id]/route.ts` — Local `Attempt` REST endpoint with `publicAttempt` redaction and replay checks
- `components/assessment-menu.tsx` — `AssessmentMenu` split-button dropdown for early finish and outside-help logging
- `lib/test-cases.ts` — Parameter parsing, case splitting/appending, LCS output diffing, verdict formatting
- `components/test-workbench.tsx` — `TestCases` editor and `JudgeResults` history/diff/failing-case inspector
- `lib/timeline-markers.ts` — `buildTimelineProjection`, loop-drag geometry, and ruler tick computation
- `components/timeline-markers.tsx` — `TimelineOverlayTrack`, `TimelineInspectorCard`, and `useAttemptReviewFlags`
- `lib/solving-chunks.ts` — `detectSolvingMilestone`, observational policies, Zod schemas, and output validation
- `lib/harnesses/solving-chunks/index.ts` — Barrel exports for solving-chunks harness
- `lib/harnesses/solving-chunks/runner.ts` — `buildSolvingChunkContext`, `analyzeAttemptSolvingChunk`, `runBackgroundSolvingCheck`, `scheduleBackgroundSolvingCheck`
- `lib/work-segments.ts` — `workSegments` splitting on pauses and appending post-session continuations
- `lib/assessment-completion.ts` — `acceptedSubmission`, `isIncompleteAttempt`, `attemptCompletionSummary`
- `lib/implementation-evidence.ts` — `compactJobsForPrompt` and `implementationEvidence`

## Dependencies
- **Internal**: [[features/storage-and-profiles|Storage and Profiles]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/editor-and-languages|Editor and Languages]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **Concepts**: [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]], [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]
- **Interfaces**: [[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]], [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
- **References**: [[references/imported/IMPLEMENTATION|Implementation Log]], [[references/imported/VALIDATION|Validation Log]]
- **External**: `zod`, `@mantine/core`, `lucide-react`, `node:crypto`

## API Surface & Invariants
- **Immutable Wall-Clock Evidence**: Events carry monotonic server-anchored wall timestamps (`at`), while playback, timeline projections, and chunk thresholds compute active `solvingTime()` by subtracting merged `pauses`.
- **Replay-Verified Judge Snapshots**: `POST /api/attempts/[id]` (`action: "job"`) rejects any new judge request whose `source` does not match `replay(attempt, job.seq)` or whose SHA-256 diverges, and `acceptedSubmission()` requires both `verdict === "Accepted"` and passing `sourceVerification`.
- **Pre-Submission Redaction**: `publicAttempt()` strips `solvingChunks` while `"active"` or `"paused"`, hides `reflection.analysis`/`questionReview`, and strips `evaluations[].exercise.rubric`.
- **Single-Tab Lock & Crash Recovery**: Active attempts are guarded by `navigator.locks` (`"duo-attempt-" + id` in `components/workspace.tsx`) and buffered in IndexedDB `duoleetcode-recovery` (`Recorder` in `lib/browser.ts`), with `sameEvent()` deduplicating retries on reconnect.

## Notes
- `detectSolvingMilestone()` suppresses new background solving chunks within the final `75_000 ms` before the attempt locks and caps each attempt at `MAX_SOLVING_CHUNKS = 4` (`scheduleBackgroundSolvingCheck()` throttles per-attempt triggers to `3000 ms` and skips under `NODE_TEST_CONTEXT`).
- `TimelineOverlayTrack` overrides `buildTimelineProjection`'s 2-row percentage stagger with a `ResizeObserver` pixel pass (`FLAG_PIN_GAP = 22`, `FLAG_MAX_ROWS = 3`) so clustered pins remain clickable in narrow panes.
- `POST /api/attempts/[id]` (`action: "start-revisit"`) sets `revisitOf.rootAttemptId` and `revisitOf.priorComplexity`, while `GET /api/attempts/[id]` returns ordered sanitized `revisitChain` ancestors via `loadRevisitAncestors()`.

The first-party demo starts without a bridge or a warmed language server. Run grades learner-supplied input arrays, while Submit uses the bundled test suite. Each language uses the existing browser runner. Completed verdicts use the normal recording and review flow. Demo attempts remain excluded from progress.

Demo assessments select the saved practice language across all six runtimes. The tests panel identifies the browser judge and suppresses bridge connection notices during a demo.

Today offers the same demo as the library when the learner has no recommendation or continuation and Bridge is unavailable or signed out. The demo opens preparation in the selected practice language.
