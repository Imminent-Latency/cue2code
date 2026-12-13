---
feature: "[[features/coaching-and-reflection]]"
type: component
files:
  - lib/coaching.ts
  - lib/coaching-service.ts
  - lib/harnesses/focused-coach/index.ts
  - lib/harnesses/focused-coach/policy.ts
  - lib/harnesses/focused-coach/runner.ts
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]]"
  - "[[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
depends_on:
  - "[[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]]"
  - "[[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
related:
  - "[[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]"
  - "[[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]"
aliases:
  - "Focused Coaching Loop"
summary: "Manages the post-debrief \"learn\" phase focused practice exercise loop: persisting learner follow-up turns (lib/coaching-service.ts), executing the focused coach harness with evidence-validated..."
---

# Focused Coaching Loop

## Responsibility
Manages the post-debrief `"learn"` phase focused practice exercise loop: persisting learner follow-up turns (`lib/coaching-service.ts`), executing the focused coach harness with evidence-validated conceptual understanding checks (`lib/harnesses/focused-coach/`), and computing learning exit transitions (`lib/coaching.ts`).

## Architecture & State Flow

```mermaid
flowchart TD
    UI[reflection-and-coaching-ui] -->|POST /api/agent action=coach| API[app/api/agent/route.ts]
    API --> SVC[continueCoaching]
    SVC --> FC[runFocusedCoach]
    FC --> AR[agent-runtime-and-harness]
    FC --> VAL[validateUnderstanding]
    VAL --> SVC
    SVC -->|readyToMoveOn & deps.plan| PLAN[ratings-memory-and-prescription]
    UI -->|finish / move on| CLOSE[closeLearning]
    CLOSE -->|phase=complete| EXIT[LearningExit]
    class UI,AR,PLAN internal-link;
```

## Internal Logic

### Schema, Evidence Validation & Exit Transitions (`lib/coaching.ts`)
- **`coachingResultSchema`**: Requires `feedback` (1–12000 chars), `outcome` (`"independent" | "partial" | "needs-practice" | "unassessed"` — strictly grading `FIRST_RESPONSE` only), and `understanding` (`status`: `"sufficient" | "needs-evidence"`, `summary`, and 1–4 `criteria` with `concept`, `status`: `"demonstrated" | "open"`, and verbatim `evidence[]`).
- **State Queries**: `latestCoaching(a)` finds the last assistant message in `a.followup.messages`; `pendingCoaching(a)` checks if the trailing message is `"user"`; `readyToMoveOn(a)` is true when `!pendingCoaching(a)` and `latestCoaching(a)?.understanding?.status === "sufficient"`.
- **`validateUnderstanding(a, result)`**:
  - Maps `FIRST_RESPONSE` (`"first-response"`) to `a.followup.answer` plus all `"user"` follow-up message IDs.
  - Rejects `"demonstrated"` criteria with empty `evidence`, rejects any quote not found verbatim in its cited learner `messageId`, and rejects `understanding.status === "sufficient"` if any criterion is not `"demonstrated"`.
  - Sets `understanding.support`: `"unassessed"` when `a.demonstration || outcome === "unassessed"`, `"coached"` when any cited `messageId !== FIRST_RESPONSE`, and `"independent"` otherwise.
- **`closeLearning(a, reason?, now)`**:
  - Idempotent no-op if `a.phase === "complete"`. Requires `phase` in `["review", "learn"]` and `a.sealed === true`.
  - Resolves `reason` (`"sufficient" | "manual" | "skipped"`): `"sufficient"` only when `readyToMoveOn(a)` or (`phase === "review" && reflectionReady(a)`); `"skipped"` only when coaching/feedback has not started (`!followup?.feedback && !latestCoaching(a)`).
  - If exiting from `"review"` while `latestDevelopment(a)?.optimization.status === "offered"`, stamps `a.reflection.optimizationDeferredAt = now`. Sets `a.learningExit = { reason, at: now }` and `a.phase = "complete"`.

### Persistence & Turn Continuation (`lib/coaching-service.ts`)
- **`continueCoaching(db, id, deps, message?)`**:
  - Requires `a.phase === "learn"`, `a.sealed`, and `a.followup` (from the saved debrief exercise).
  - Supports idempotent retries of an identical user message (`sameEditorContext`), validates new `editor` snapshots via `validateEditorContext(a, message.editor)`, blocks sending a new user message while `pendingCoaching(a)` exists or before initial `FIRST_RESPONSE` feedback exists, and saves the user message *before* calling `deps.coach(a)`.
  - Computes `replyTo = message?.id ?? pendingCoaching(a)?.id ?? FIRST_RESPONSE` and skips model execution if an assistant reply for `replyTo` already exists.
  - Guards persistence against concurrent `"complete"` exit (`phase !== "learn"` or `previousLearningExits?.length !== sessionRevision`), sets `followup.feedback`, `followup.research`, and `followup.outcome` on the first reply, appends the assistant message, and optionally runs `deps.plan(a, db.history())` once `readyToMoveOn(a)` is true and `plannedAfter !== revision`.
- **`discardPendingCoachingMessage(db, id, messageId?)`**: Atomically pops an unanswered trailing user message in `"learn"` phase so the learner can edit and resend after a cancelled/failed turn.

### Policy & Harness Runner (`lib/harnesses/focused-coach/`)
- **`buildFocusedCoachPolicy(language)` (`lib/harnesses/focused-coach/policy.ts`)**: Instructs the coach to evaluate underlying conceptual invariants rather than literal exercise wording, preserve 1–4 narrow criteria without inflating scope during optional exploration, separate `outcome` (always `FIRST_RESPONSE` only) from cumulative `understanding`, treat attached `editor` / `coachedWorkspace` code as context rather than learner explanation, and write concise Markdown without `**Question:**` labels.
- **`buildFocusedCoachContext(a)` (`lib/harnesses/focused-coach/runner.ts`)**: Selects the `Evaluation` via `a.followup.evaluationRevision` or the latest evaluation with a non-empty `exercise.prompt`, passing `exercise`, `firstResponse`, `earlierFeedback`, `conversation`, `demonstration`, `source`, optional `coachedWorkspace` (`a.followup.coachedCode` with non-replacement warning), `assessmentContext` (`e.summary`), and `priorFamiliarity`.
- **`runFocusedCoach()` / `coach()` (`lib/harnesses/focused-coach/runner.ts`)**: Calls `runtime.run("coach", ...)` with `learnerOptions(a, "coach", memory)`, `disableResearch: true`, `skipEvidenceAudit: true`, `FOCUSED_COACH_MAX_ROUNDS = 2`, and `validateOutput` calling `coachingResultSchema.parse` + `validateUnderstanding`.

## Relationships
- **Part of**: [[features/coaching-and-reflection|Coaching and Reflection]]
- **Used by**: [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]] (`app/api/agent/route.ts`), [[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]], [[features/assessment-and-recording|Assessment and Recording]] (`lib/coaching-service.ts`), [[features/agent-eval-suite|Agent Eval Suite]]
- **Depends on**: [[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]] (provides `exercise`), [[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]], [[features/storage-and-profiles|Storage and Profiles]]
- **Concepts & Interfaces**: [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]], [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
