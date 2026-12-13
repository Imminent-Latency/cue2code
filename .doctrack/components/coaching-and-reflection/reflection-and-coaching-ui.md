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
last_updated: 2026-12-12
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
summary: "Implements Cue2Code's post-assessment interactive UI across the \"review\" and \"learn\" phases: the replay-synchronized reflection split workspace (reflection-workspace.tsx), pre-reflection intake..."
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
  - Left pane switches between read-only `CodeEditor` (`diff` mode comparing against `focused.startSeq` or `seq - 1`, `onAskHelp` attaching `useEditorChat` snapshots at `seq`, keeping the learner's viewport stationary during replay without auto-jumping via `revealLine={editedLine}`) and `ProblemDescription`.
  - Playback engine drives `playhead` at `1× | 2× | 4× | 8×` via `playbackPosition()` with pause-excluded `recordingDuration(a)`, `TimelineOverlayTrack` + `TimelineInspectorCard`, expandable `pauses` activity log, and a `"Follow Cue"` toggle (`aria-pressed`, `localStorage["c2c-reflection-follow"]`) auto-jumping/looping to `last.focus`. The toggle sits with `Compare changes` in the recording heading's `.reflection-view-toggles` group (not in the tabs bar), so the `Conversation / Takeaways / Promptbook · N` tabs fit the right pane at 1024px.
- **Coach reply stack**: reply, then `Show this moment` beside the closed `Context` disclosure, then closed `Sources & assumptions` beside `View reply activity`, then the inline `AiFeedbackPrompt`; an opened disclosure takes the full row (`.reflection-chat .reflection-message` flex rules).
- **Takeaways tab order**: summary with a `.reflection-takeaways-meta` row (sources + `Inspect agent run`), `What you demonstrated` / `Worth practicing` / `Still to discuss`, `DevelopmentSummary`, the `Inspect the question and evidence review` disclosure, then `Were these takeaways helpful?` last. Preparing (spinner) and failed (`Retry takeaways`) debriefs render one `.reflection-debrief-status` surface.
- **Auto-Prepare & Auto-Reflect (`started` ref)**: Automatically dispatches `"prepare"` when `!last && !a.reflection?.analysisReady` or `"reflect"` once `a.reflection?.intake` is present (and `!busy && !waitingJudge && !closed`).
- **Debrief Warmup Fallback**: Opening the `"takeaways"` tab while `ready && !debriefReady && evaluation.debriefStatus !== "failed"` automatically triggers `onAgent("evaluate")`.
- **Turn Controls & Leave Flow (`buildReflectionControlsState`, `computeRevisitPlan`, Back Modal, Composer)**:
  - Renders `controls.showContinuationCard` only when `unansweredChecks`, `optionalRevisitActions`, or `controls.finishPrimary` (`coachConfirmedDone && unansweredChecks.length === 0`) exist—omitting early-exit continuation copy (`"Keep talking, or finish this reflection anytime:"`) and unprompted secondary `Finish reflection` buttons mid-conversation. Also renders `controls.showOptimizationCard` (`Give me a hint`, `Show an explanation`, `Move on · revisit later`).
  - When `onRevisit`, `a.sealed`, `!intakeActive`, and `canTransitionToComplete(a)` hold (`closed || hasReflectionReply`), renders a single mutually-exclusive `Revisit in editor (Xm left | +Xm)` action (`computeRevisitPlan` from `lib/revisit-clock.ts`) placed in exactly one slot (`closed` footer, `optimization` card actions, `continuation` card actions, or post-reply `ready` action row), launching `action: "start-revisit"` and displaying a `Revisit · unrated` badge in `Assessment`'s toolbar.
  - Composer caption is `Looking at MM:SS` (the replay moment attached to the message, explained in its `title`); the placeholder carries the "answer or question" prompt.
  - Composer `actionSlot` renders `Stop` while `busy || stopping`, the green `button primary` `Move on` button when `ready && !hasDraft`, and `Send` (disabled when `!hasDraft || sending || !!pending`) otherwise.
  - Clicking the top-left Back button when `!closed && !intakeActive` opens a `"Leave reflection?"` `Modal` (`Come back later` dispatching `{ action: "defer-reflection" }` to set `coachingDeferred` without closing, vs. `Skip this reflection` / `Finish reflection` dispatching `{ action: "complete" }`, or `Cancel`, a text button at the other two buttons' 36px height in `.reflection-leave-actions`); when `closed || intakeActive`, Back navigates home immediately.
  - The conversation opens scrolled to its end and re-checks at 0.4s, 1.2s and 2.5s while reply activity rows and the session rating render, unless the learner has scrolled up.
  - Handles pending/aborted turns (`Retry reply`, `Retry analysis`, `Edit turn` restoring `res.discarded.text` into `draft`) and `SessionFeedbackModal` gating when moving on (`reflection-session:${a.id}`).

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
- **`QuestionReviewDetails`**: Expandable diagnostic view inside the Takeaways tab showing revision/coverage completeness, `coachNote` (`turnAskedIds` / `turnSurfacedIds`), per-topic `coverage` rationale, and per-question `verdict` + `supporting`/`conflicting` evidence (sequences, learner quotes, assistance IDs, clickable retrieved sources + excerpts), original analyst `candidate`, and links to `traceRouteHref(analystTraceId / judgeTraceId)`. With an `attemptId` (reflection host, not the diagnostics host), each question ends with `Was this question helpful?` and the review ends, after its last question and behind a divider, with `Was this question review helpful?`. The coverage and question cards draw a chevron on their flex summaries (which lose the native disclosure marker).
- **`CoachText`**: Universal GFM Markdown renderer via `react-markdown` + `remark-gfm` (`skipHtml`, `className` passthrough, and verified-source link allowlisting that renders unverified links as plain `<span>`). Supports block mode (`disallowedElements: ["img"]`, scrollable `coach-table-scroll` tables, scoped GFM footnote IDs via `useId()`, legacy `prompt` paragraph splitting) and `inline` phrasing mode (`<span className="coach-prose-inline">`, `unwrapDisallowed` for block tags, phrasing `<span className="coach-inline-p/li">` wrappers) for headings, `<summary>`, buttons, list items, and compact metadata across coaching, reflection, timeline, diagnostics, feedback, and eval views. Code spans in both modes render at `max(12px, 0.92em)` so captions never drop below 12px, and block code scrolls inside its `<pre>` with an edge shade on whichever side has more code. The GFM footnote list is labelled by a 12px sentence-case "Footnotes" label (remark-gfm emits it as an `h2`, which the 16px heading rule used to enlarge) and reference markers (`sup`) render at 12px.

## Relationships
- **Part of**: [[features/coaching-and-reflection|Coaching and Reflection]]
- **Depends on**: [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]], [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]], [[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]], [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]], [[features/assessment-and-recording|Assessment and Recording]], [[features/editor-and-languages|Editor and Languages]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **References**: [[references/imported/COACHING_UX_AND_FLOW_NOTES|Coaching UX and Flow Notes]]

Reflection and focused practice display Cue as the speaker in live and saved conversations. The stored message role stays `assistant`.
