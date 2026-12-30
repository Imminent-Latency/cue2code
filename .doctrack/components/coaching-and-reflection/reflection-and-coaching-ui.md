---
feature: "[[features/coaching-and-reflection]]"
type: component
files:
  - components/reflection-workspace.tsx
  - components/reflection-intake.tsx
  - components/reflection-development.tsx
  - components/focused-learning.tsx
  - components/question-review-details.tsx
  - components/coach-text.tsx
  - components/attempt-time-breakdown.tsx
last_updated: 2026-12-30
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]]"
  - "[[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]]"
  - "[[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]]"
  - "[[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
related:
  - "[[references/imported/COACHING_UX_AND_FLOW_NOTES|Coaching UX and Flow Notes]]"
aliases:
  - "Reflection and Coaching UI"
summary: "Implements Cue2Code's post-assessment interactive UI across the \"review\" and \"learn\" phases: the replay-synchronized reflection split workspace (reflection-workspace.tsx), pre-reflection intake form (reflection-intake.tsx), approach/revisit inspector (reflection-development.tsx), focused practice view (focused-learning.tsx), forensic Question Review inspector (question-review-details.tsx), and source-verified Markdown renderer (coach-text.tsx)."
---

# Reflection and Coaching UI

> [!abstract] At a glance
> `ReflectionWorkspace` pairs a stationary diff/replay timeline with pre-reflection intake, live Socratic coaching turns, Takeaways debrief inspection, and bounded editor revisits. `FocusedLearning`, `QuestionReviewDetails`, and `CoachText` complete the `learn` loop and render source-verified Markdown safely.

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
  - Left pane switches between read-only `CodeEditor` (`diff` mode against `focused.startSeq` or `seq - 1`, stationary viewport via `revealLine={editedLine}`, `onAskHelp` attaching `useEditorChat` snapshots at `seq`) and `ProblemDescription`.
  - Playback engine drives `playhead` (`1× | 2× | 4× | 8×` via `playbackPosition()`, `recordingDuration(a)`), `TimelineOverlayTrack` + `TimelineInspectorCard`, `pauses` log, and `"Follow Cue"` (`localStorage["c2c-reflection-follow"]`) inside `.reflection-view-toggles`.
- **Coach reply stack**: reply, then `Show this moment` beside the closed `Context` disclosure, then closed `Sources & assumptions` beside `View reply activity`, then the inline `AiFeedbackPrompt`; an opened disclosure takes the full row (`.reflection-chat .reflection-message` flex rules).
- **Takeaways tab order**: summary with a `.reflection-takeaways-meta` row (sources + `Inspect agent run`), `What you demonstrated` / `Worth practicing` / `Still to discuss`, `DevelopmentSummary`, the `Inspect the question and evidence review` disclosure, then `Were these takeaways helpful?` last. Preparing (spinner) and failed (`Retry takeaways`) debriefs render one `.reflection-debrief-status` surface.
- **Auto-Prepare & Auto-Reflect (`started` ref)**: Automatically dispatches `"prepare"` when `!last && !a.reflection?.analysisReady` or `"reflect"` once `a.reflection?.intake` is present (and `!busy && !waitingJudge && !closed`).
- **Debrief Warmup Fallback**: Opening the `"takeaways"` tab while `ready && !debriefReady && evaluation.debriefStatus !== "failed"` automatically triggers `onAgent("evaluate")`.
- **Turn Controls & Leave Flow (`buildReflectionControlsState`, `computeRevisitPlan`, Back Modal, Composer)**:
  - Renders `controls.showContinuationCard` only for `unansweredChecks`, `optionalRevisitActions`, or `controls.finishPrimary` (`coachConfirmedDone && unansweredChecks.length === 0`), alongside `controls.showOptimizationCard` (`Give me a hint`, `Show an explanation`, `Move on · revisit later`).
  - When `onRevisit`, `a.sealed`, `!intakeActive`, and `canTransitionToComplete(a)` (`closed || hasReflectionReply`) hold, renders one `Revisit in editor (Xm left | +Xm)` button (`computeRevisitPlan` from `lib/revisit-clock.ts`) opening `action: "start-revisit"` (`Revisit · unrated`). Under the same conditions the toolbar shows `Redo from blank`, which sends `startFrom: "starter"` (`Redo · unrated`).
  - `AttemptTimeBreakdown` (`components/attempt-time-breakdown.tsx`) sits above the replayed code after the check-in. It splits active time at the first edit and the first run (`attemptPhases` in `lib/attempt-phases.ts`), and a redo also shows the first attempt's result.
  - Composer shows `Looking at MM:SS` (`title`), `"answer or question"` placeholder, and `actionSlot` switching between `Stop` (`busy || stopping`), `Move on` (`button primary` when `ready && !hasDraft`), and `Send`.
  - Clicking Back opens `"Leave reflection?"` `Modal` when `!closed && !intakeActive` (`Come back later` dispatching `{ action: "defer-reflection" }`, `Skip this reflection` / `Finish reflection` dispatching `{ action: "complete" }`, or `Cancel` inside `.reflection-leave-actions`), or navigates immediately when `closed || intakeActive`.
  - The conversation opens scrolled to its end and re-checks at 0.4s, 1.2s and 2.5s while reply activity rows and the session rating render, unless the learner has scrolled up.
  - Handles pending/aborted turns (`Retry reply`, `Retry analysis`, `Edit turn` restoring `res.discarded.text` into `draft`) and `SessionFeedbackModal` gating when moving on (`reflection-session:${a.id}`).

> [!info]- Details: replay toggles, revisit placement, and modal layout
> - `"Follow Cue"` carries `aria-pressed` alongside `Compare changes` inside `.reflection-view-toggles` so `Conversation / Takeaways / Promptbook · N` tabs stay unwrapped at 1024px, auto-jumping/looping to `last.focus`.
> - Continuation omits `"Keep talking, or finish this reflection anytime:"` and unprompted secondary `Finish reflection` buttons mid-chat. The revisit button appears in one slot (`closed` footer, `optimization`, `continuation`, or post-reply `ready` row) and adds a `Revisit · unrated` badge in `Assessment`'s toolbar.
> - `Send` disables on `!hasDraft || sending || !!pending`; `"Come back later"` sets `coachingDeferred` while leaving `phase` open; `"Cancel"` sits at matching 36px height in `.reflection-leave-actions`.

### Intake Form (`components/reflection-intake.tsx`)
- Persists unsaved form state in `localStorage[\`c2c-reflection-intake-\${attempt.id}\`]` across reloads using a stable UUID `requestId`.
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
- **`QuestionReviewDetails`**: Expandable Takeaways diagnostic rendering coverage completeness, `coachNote`, per-topic `coverage`, per-question `verdict` + evidence, `candidate`, `traceRouteHref(analystTraceId / judgeTraceId)`, and optional `attemptId`-scoped feedback prompts.
- **`CoachText`**: Safe GFM + KaTeX Markdown renderer (`react-markdown` + `remark-gfm` + `remark-math` + `rehype-katex`, `skipHtml`, allowlisted external links) supporting block and `inline` phrasing modes across all workspace and diagnostic views at >=12px font size.

> [!info]- Details: QuestionReviewDetails cards and CoachText CSS modes
> - `coachNote` surfaces `turnAskedIds` and `turnSurfacedIds`; `supporting`/`conflicting` evidence lists sequences, quotes, assistance IDs, and retrieved sources. With `attemptId` (not diagnostics host), each question ends with `Was this question helpful?` followed behind a divider by `Was this question review helpful?`; coverage and question flex summaries render custom chevrons.
> - `CoachText` (`className` passthrough, unverified URLs as `<span>`) handles block mode (`disallowedElements: ["img"]`, `coach-table-scroll`, scoped `useId()` footnotes, `prompt` splitting) and `inline` phrasing mode (`<span className="coach-prose-inline">`, `unwrapDisallowed`, `<span className="coach-inline-p/li">`) across headings, `<summary>`, buttons, and compact metadata in coaching, reflection, timeline, diagnostics, feedback, and eval views. Code spans render at `max(12px, 0.92em)` inside edge-shaded scrollable `<pre>` blocks, with 12px sentence-case `"Footnotes"` headers (`remark-gfm` `h2` override) and `sup` markers.

## Relationships

Reflection and focused practice display Cue as the speaker in live and saved conversations. The stored message role stays `assistant`.
