---
feature: coaching-and-reflection
type: component
files:
  - components/reflection-workspace.tsx
  - components/reflection-intake.tsx
  - components/reflection-development.tsx
  - components/focused-learning.tsx
  - components/question-review-details.tsx
  - components/coach-text.tsx
last_updated: 2026-12-07
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
---

# Reflection and Coaching UI

## Responsibility
Implements Cue2Code's post-assessment interactive UI across the `"review"` and `"learn"` phases: the replay-synchronized reflection split workspace (`reflection-workspace.tsx`), pre-reflection intake form (`reflection-intake.tsx`), approach/revisit inspector (`reflection-development.tsx`), focused practice view (`focused-learning.tsx`), forensic Question Review inspector (`question-review-details.tsx`), and source-verified Markdown renderer (`coach-text.tsx`).

## Architecture & Component Flow

```mermaid
flowchart TD
    RW[ReflectionWorkspace] -->|needsIntake & !closed| RI[ReflectionIntakeForm]
    RW -->|Conversation / Takeaways / Help tabs| CT[CoachText]
    RW -->|Approach & Revisits| RD[DevelopmentSummary & ApproachContext]
    RW -->|Forensic Inspection| QR[QuestionReviewDetails]
    RW -->|Timeline Scrubbing & Diff| AS[assessment-and-recording]
    RW -->|Live / Debrief / Stop| API[reflection-turn-orchestrator]
    FL[FocusedLearning] -->|action=evaluate / coach / complete| API2[focused-coaching-loop]
    FL --> CT
    class AS,API,API2 internal-link;
```

## Internal Logic

### Replay-Synchronized Reflection Workspace (`components/reflection-workspace.tsx`)
- **Split-Pane Replay & Problem View (`SplitPane`)**:
  - Left pane switches between read-only `CodeEditor` (`diff` mode comparing against `focused.startSeq` or `seq - 1`, `onAskHelp` attaching `useEditorChat` snapshots at `seq`) and `ProblemDescription`.
  - Playback engine drives `playhead` at `1× | 2× | 4× | 8×` via `playbackPosition()` with pause-excluded `recordingDuration(a)`, `TimelineOverlayTrack` + `TimelineInspectorCard`, expandable `pauses` activity log, and a `"Follow coach"` toggle (`aria-pressed`, `localStorage["duo-reflection-follow"]`) auto-jumping/looping to `last.focus`. The toggle sits with `Compare changes` in the recording heading's `.reflection-view-toggles` group (not in the tabs bar), so the `Conversation / Takeaways / Promptbook · N` tabs fit the right pane at 1024px.
- **Coach reply stack**: reply, then `Show this moment` beside the closed `Context` disclosure, then closed `Sources & assumptions` beside `View reply activity`, then the inline `AiFeedbackPrompt`; an opened disclosure takes the full row (`.reflection-chat .reflection-message` flex rules).
- **Takeaways tab order**: summary with a `.reflection-takeaways-meta` row (sources + `Inspect agent run`), `What you demonstrated` / `Worth practicing` / `Still to discuss`, `DevelopmentSummary`, the `Inspect the question and evidence review` disclosure, then `Were these takeaways helpful?` last. Preparing (spinner) and failed (`Retry takeaways`) debriefs render one `.reflection-debrief-status` surface.
- **Auto-Prepare & Auto-Reflect (`started` ref)**: Automatically dispatches `"prepare"` when `!last && !a.reflection?.analysisReady` or `"reflect"` once `a.reflection?.intake` is present (and `!busy && !waitingJudge && !closed`).
- **Debrief Warmup Fallback**: Opening the `"takeaways"` tab while `ready && !debriefReady && evaluation.debriefStatus !== "failed"` automatically triggers `onAgent("evaluate")`.
- **Turn Controls (`buildReflectionControlsState`)**:
  - Renders `controls.showContinuationCard` (`Finish reflection`, `unansweredChecks` preset prompts, `optionalRevisitActions`) and `controls.showOptimizationCard` (`Give me a hint`, `Show an explanation`, `Move on · revisit later`).
  - Handles pending/aborted turns (`Retry reply`, `Retry analysis`, `Edit turn` restoring `res.discarded.text` into `draft`) and `SessionFeedbackModal` gating when moving on (`reflection-session:${a.id}`).

### Intake Form (`components/reflection-intake.tsx`)
- Persists unsaved form state in `localStorage[\`duo-reflection-intake-\${attempt.id}\`]` across reloads using a stable UUID `requestId`.
- Adapts dynamically via `attemptCompletionSummary(attempt)` and `reflectionIntakeSchemaForAttempt(attempt)`: incomplete attempts display a status badge (`Time ended` / `Ended early` / `Incomplete` + verdict) and require `intendedImplementation` before enabling submit.
- Supports four actions: `"continue"` (`Continue to reflection`), `"defer"` (`Come back later`), `"skip-coaching"` (`Submit & skip coaching`), and `"skip-checkin"` (`Skip check-in`, requiring familiarity only).
- Displays live pre-intake recording analysis status (`Analyzing your recording…` with `Stop` or `Retry analysis` / `Recording analyzed`).

### Approach History & Revisit UI (`components/reflection-development.tsx`)
- **`ApproachContext`**: Renders expandable details for `development.activeApproachId` (`recorded`, `learner-proposed`, or `coach-introduced` badge), `Show this approach` focus jump, and linked `JavaHelpLog` lookups jumping to `requestSeq..responseSeq`.
- **`DevelopmentSummary`**: Lists every recorded/proposed/coach approach (`Debrief baseline` tag, `intent.status` label, verbatim `intent.evidence` blockquotes, `Replay this stage`, and `Add context or correct` composer pre-fill) plus `development.revisits` with `Discuss or correct` pre-fill.

### Focused Practice View (`components/focused-learning.tsx`)
- Displays the synthesized `evaluation.exercise` (auto-triggering `onAgent("evaluate")` when `!hasExercise && !closed && !busy && evaluation?.debriefStatus !== "failed"`), with a `.focused-preparing` spinner line while preparing and the shared `.reflection-debrief-status failed` surface (`Retry exercise`) on failure.
- Before `a.followup` exists, collects the immutable `"Your first response"` (`action: "answer"`).
- Once `a.followup` exists, displays the frozen snapshot, optional collapsible `Earlier feedback`, `Talk it through` conversation (`CoachText`, `ResearchSources`, `AgentActivity`, inline `AiFeedbackPrompt`, `SavedCodeContext`), pending retry/`Edit turn` recovery, and `ChatComposer` attaching `{ source: "coached" }` workspace context.
- Right sidebar renders `understanding.criteria` (`demonstrated` / `open` with verbatim quote citations from `"first-response"` or follow-up turns), `understanding.support` status, `Move on` / `Skip coaching` (`SessionFeedbackModal` when started and unrated), and post-exit `Continue coaching` / `Try focused practice` re-entry (`action: "learn"`).

### Question Review Inspector & Markdown Renderer (`question-review-details.tsx`, `coach-text.tsx`)
- **`QuestionReviewDetails`**: Expandable diagnostic view inside the Takeaways tab showing revision/coverage completeness, `coachNote` (`turnAskedIds` / `turnSurfacedIds`), per-topic `coverage` rationale, and per-question `verdict` + `supporting`/`conflicting` evidence (sequences, learner quotes, assistance IDs, clickable retrieved sources + excerpts), original analyst `candidate`, and links to `traceRouteHref(analystTraceId / judgeTraceId)`.
- **`CoachText`**: Renders GFM Markdown via `react-markdown` + `remark-gfm` (`skipHtml`, `disallowedElements: ["img"]`), wraps tables in scrollable `coach-table-scroll` regions, scopes GFM footnote IDs per instance via `useId()`, splits legacy single-paragraph prompts into readable Markdown paragraphs when `prompt && !/[\n\`*#]/.test(children)`, and strips unverified links (rendering plain `<span>` unless the normalized `citationUrl(href)` exists in `sources`).

## Relationships
- **Part of**: [[features/coaching-and-reflection|Coaching and Reflection]]
- **Depends on**: [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]], [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]], [[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]], [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]], [[features/assessment-and-recording|Assessment and Recording]], [[features/editor-and-languages|Editor and Languages]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **References**: [[references/imported/COACHING_UX_AND_FLOW_NOTES|Coaching UX and Flow Notes]]
