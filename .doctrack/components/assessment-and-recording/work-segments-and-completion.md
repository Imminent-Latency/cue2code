---
feature: "[[features/assessment-and-recording]]"
type: component
files:
  - lib/work-segments.ts
  - lib/assessment-completion.ts
  - lib/implementation-evidence.ts
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/assessment-and-recording/solving-chunks-segmentation|Solving Chunks Segmentation]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
depends_on:
  - "[[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]]"
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
related:
  - "[[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]"
  - "[[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]"
aliases:
  - "Work Segments and Completion"
summary: "Derives authoritative assessment work segments and continuation history (lib/work-segments.ts), classifies submission completion and exit reasons (lib/assessment-completion.ts), and builds bounded,..."
---

# Work Segments and Completion

## Responsibility
Derives authoritative assessment work segments and continuation history (`lib/work-segments.ts`), classifies submission completion and exit reasons (`lib/assessment-completion.ts`), and builds bounded, non-inferential code-change retrieval hints and compacted judge payloads (`lib/implementation-evidence.ts`).

## Architecture & Data Consumers

```mermaid
flowchart TD
    SEG[work-segments-and-completion] --> REC[event-recorder-and-clock]
    SEG --> STORE[sqlite-attempt-store]
    SEG --> CHUNK[solving-chunks-segmentation]
    SEG --> COACH[coaching-and-reflection]
    SEG --> AGENT[agent-runtime-and-harness]
    class SEG,REC,STORE,CHUNK,COACH,AGENT internal-link;
```

## Internal Logic

### Authoritative Work Segments (`lib/work-segments.ts`)
- **`workSegments(a)`**:
  - Uses only the assessment clock (`createdAt`, `pauses`, `endedAt`, `phase`)—explicitly excluding browser focus events, review visits, and coaching intervals.
  - Iterates `a.pauses`, closing each segment with `endReason: "pause"` at `pause.start`, breaking on open pauses (`pause.end === undefined`) or pauses extending past `a.endedAt`, and advancing `start = pause.end`.
  - If not stopped in a pause, appends a final `"assessment"` segment ending at `a.endedAt` (`endReason: "assessment-ended"`) or `null` when `a.phase === "active"`.
  - Preserves and appends all `kind === "continuation"` entries from `a.workSegments` (logged via `AttemptStore.recordContinuation()`). Called inside `AttemptStore.save()` (`lib/store.ts`) on every persistence write.

### Completion & Verdict Classification (`lib/assessment-completion.ts`)
- **`acceptedSubmission(jobs)`**: Inspects only the latest `"submit"` job (`jobs.findLast((j) => j.kind === "submit")`). Returns it only when `state === "complete"`, `summary?.verdict === "Accepted"`, and—if `sourceVerification` is attached—both `matches` and `questionMatches` are true. Sample `"run"` jobs never count as completion.
- **`isIncompleteAttempt(attempt)`**: Returns `!acceptedSubmission(attempt.jobs)`.
- **`attemptCompletionSummary(attempt)`**: Returns `{ complete, incomplete, reason, latestSubmitVerdict, hasPendingSubmit }`:
  - `reason === "accepted"` when `acceptedSubmission()` succeeds.
  - Otherwise checks the latest `"finish"` event (`detail === "time budget reached"` or `!finishEvent && endedAt >= deadline` → `"time-expired"`; `detail === "finished early"` → `"finished-early"`; else `"incomplete"`).
  - Sets `hasPendingSubmit` when any `"submit"` job is `"sending"` or `"judging"`.

### Implementation Evidence & Judge Compaction (`lib/implementation-evidence.ts`)
- **`compactJobsForPrompt(jobs)`**: Non-mutating deep compaction for LLM prompts and Python coach notebook globals:
  - Truncates `job.input` to `PROMPT_FIELD_TEXT_LIMIT` (`1200` chars, preserving head + `120`-char tail).
  - Recursively compacts `job.result` up to depth `6`, capping arrays at `PROMPT_ARRAY_ITEM_LIMIT` (`16` items), error keys (`compile_error`, `full_compile_error`, `runtime_error`, `full_runtime_error`) at `PROMPT_ERROR_TEXT_LIMIT` (`2400` chars), and other strings at `1200` chars.
- **`implementationEvidence(a)`**: Produces deterministic retrieval hints (explicitly labeled as temporal hints rather than intent or answer-application proof):
  - Filters active edits (`type === "edit" && !pauseAt(a, e.at)`) and identifies large deletions (`>= 60` removed chars) as `changes`.
  - Maps `a.javaHelp ?? []` into `assistanceLinks` with `askedElapsedMs`, `deliveredElapsedMs`, `previousEditSeq`, `nextEditSeq`, and `nearbyChangeSeq` (first large change after `requestSeq` within `300_000 ms` active time of `askedAt`).
  - Selects up to `6` unique sequence numbers (prioritizing `nearbyChangeSeq`s, then remaining `changes`), sorted ascending, and replays `seq - 1` (`before`) and `seq` (`after`), capping each snapshot at `10_000` chars with a `truncated` flag.

## Key Exports
- `lib/work-segments.ts`: `workSegments`
- `lib/assessment-completion.ts`: `AttemptCompletionReason`, `AttemptCompletionSummary`, `acceptedSubmission`, `isIncompleteAttempt`, `attemptCompletionSummary`
- `lib/implementation-evidence.ts`: `compactJobsForPrompt`, `implementationEvidence`

## Relationships
- **Part of**: [[features/assessment-and-recording|Assessment and Recording]]
- **Depends on**: [[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]], [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]
- **Used by**: [[components/assessment-and-recording/solving-chunks-segmentation|Solving Chunks Segmentation]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]]
- **Concepts & Interfaces**: [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]], [[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]
