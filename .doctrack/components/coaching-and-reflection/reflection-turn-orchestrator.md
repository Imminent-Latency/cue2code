---
feature: "[[features/coaching-and-reflection]]"
type: component
files:
  - lib/reflection.ts
  - lib/reflection-service.ts
  - lib/reflection-policy.ts
  - lib/reflection-coach-sdk.ts
  - lib/harnesses/reflection-turn/index.ts
  - lib/harnesses/reflection-turn/orchestrator.ts
  - lib/harnesses/reflection-turn/policy.ts
  - lib/harnesses/reflection-turn/runner.ts
  - lib/harnesses/reflection-turn/schema.ts
  - app/api/agent/route.ts
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
depends_on:
  - "[[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]]"
  - "[[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]]"
  - "[[components/coaching-and-reflection/reflection-notebook-sandbox|Reflection Notebook Sandbox]]"
  - "[[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]]"
  - "[[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
related:
  - "[[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]"
  - "[[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]"
  - "[[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]]"
  - "[[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]"
aliases:
  - "Reflection Turn Orchestrator"
summary: "Orchestrates Cue2Code's post-assessment reflection lifecycle: HTTP locking and cooperative abort (app/api/agent/route.ts), SQLite persistence and PendingReflectionDraft checkpointing..."
---

# Reflection Turn Orchestrator

## Responsibility
Orchestrates Cue2Code's post-assessment reflection lifecycle: HTTP locking and cooperative abort (`app/api/agent/route.ts`), SQLite persistence and `PendingReflectionDraft` checkpointing (`lib/reflection-service.ts`), 4-rung pedagogical policy and conversation-guide routing (`lib/reflection-policy.ts`, `lib/harnesses/reflection-turn/`), deterministic output normalization/validation and UI control state (`lib/reflection.ts`), and the two-phase Monty Python SDK coach runner (`lib/reflection-coach-sdk.ts`).

## Architecture & Turn Lifecycle

```mermaid
flowchart TD
    API[app/api/agent/route.ts] -->|action=prepare| PREP[prepareReflectionReview]
    API -->|action=reflect| CONT[continueReflection]
    API -->|action=debrief| DEB[debrief-synthesizer]
    API -->|action=coach| COACH[focused-coaching-loop]
    CONT --> ORCH[reflect orchestrator]
    ORCH --> QR[question-review-pipeline]
    ORCH -->|classic harness| AR[agent-runtime-and-harness]
    ORCH -->|sdk harness| SDK[runReflectionCoachSdk]
    SDK --> NB[reflection-notebook-sandbox]
    SDK --> AUD[Evidence Auditor Loop]
    ORCH --> VAL[normalizeReflectionOutput & validateReflection]
    VAL --> CONT
    CONT -->|shouldWarmupDebrief| DEB
    class QR,AR,NB,DEB,COACH internal-link;
```

## Internal Logic

### HTTP Entry Point & Locking (`app/api/agent/route.ts`)
- `POST /api/agent` enforces `localRequest(req)` and a process-local `globalThis.duoAgentLocks` `Set<string>` keyed by `attemptId` (`runtime = "nodejs"`, `maxDuration = 900`).
- Supported `action` enum: `"login" | "evaluate" | "debrief" | "coach" | "reflect" | "prepare" | "stop"`.
- Requires `phase` in `["review", "learn", "complete"]` and `a.sealed === true`, rejecting `"prepare"` / `"reflect"` / `"evaluate"` / `"debrief"` while any job is in `["judging", "sending"]`.
- `action === "stop"`: invokes `cancelAndWait(agentRunKey(id), 5000)`, `cancelBackgroundDebrief(id)`, `agent().interruptAttemptBackground(id)`, and if `discardPending !== false` and not locked, discards the trailing unanswered user message via `discardPendingCoachingMessage` or `discardPendingReflectionMessage`.
- `action === "prepare"`: runs `prepareReflectionReview` only when `resolveBackgroundSettings(readAgentSettings()).preIntakeReview` is enabled.
- `action === "reflect"`: guards against `needsReflectionIntake(a)` and incomplete pre-intake preparation, cancels any background debrief, runs `continueReflection`, and triggers `scheduleBackgroundDebrief` if `shouldWarmupDebrief(updatedAttempt)` returns true.
- `action === "debrief"` or `"evaluate"`: awaits `waitForInFlightDebrief(id)` and runs `synthesizeAttemptDebrief` if `!isDebriefReady(current.evaluations.at(-1))`.

### Persistence, Checkpointing & Background Debrief Lifecycle (`lib/reflection-service.ts`)
- **Intake & Skip**: `saveReflectionIntake(db, id, input, now, mode)` validates against `reflectionIntakeSchemaForAttempt(a)` in `"review"` phase, records `exposure` (`source = "reported"`), appends the initial `"intake"` user message, supports `"continue" | "defer" | "skip-coaching"` (re-submission with identical answers updates mode idempotently; differing answers throw), and enqueues rating jobs when `!a.demonstration`. `skipReflectionCheckIn` settles `phase = "complete"` (`learningExit.reason = "skipped"`).
- **Pre-intake Preparation**: `prepareReflection` and `prepareReflectionReview` snapshot `a` with empty `messages`, checkpoint `questionReview` mid-run via `checkpointReview(db, a)` (guarded by `phase === "review"` and `previousLearningExits?.length` session matching), and persist `preparedReviewAt` / `analysis`.
- **Turn Continuation (`continueReflection`)**:
  - Validates `message.focus` (`validateReplayFocus`) and `message.editor` (`validateEditorContext`, `sameEditorContext` for idempotent retries). Blocks sending a new user message if `pendingReflection(a)` already exists.
  - Computes `replyTo = message?.id ?? pendingReflection(a)?.id ?? "opening"` and short-circuits if an assistant message with `replyTo` already exists.
  - Manages `a.reflection.pendingDraft` with a 15-minute TTL (`15 * 60_000`): valid matching drafts seed `resumeFrom` on retry; failed or expired drafts are cleared.
  - **`deferReflection` (`lib/reflection-service.ts`)**: Requires sealed `"review" | "learn"` with settled check-in (`isCheckInSettled(a)`) and marks `a.reflection.coachingDeferred = true` while leaving `phase` open; `closeLearning` clears `coachingDeferred = false` when completing.
  - Appends a slim `Evaluation` (`debriefStatus: hasInlineDebrief ? "ready" : "pending"`) plus the assistant message (`evaluationRevision`), and writes `askedMessageIds` / `surfacedMessageIds` back onto `questionReview.questions`.
- **Pending Message Rollback**: `discardPendingReflectionMessage` pops an unanswered non-intake trailing user message, clears its `pendingDraft`, and restores `questionReview` from the prior evaluation if `throughMessageIds` included the discarded ID.
- **Background Debrief Coordination**: Tracks `globalThis.duoBackgroundDebriefs` (`Map<string, { controller, promise }>`). `shouldWarmupDebrief(a)` returns `true` when the latest evaluation is neither ready nor `"failed"` and either `lastTurn.status === "ready"` or at least 2 checks in `lastTurn.checks` are `"explained" | "inferred"`.

### Turn Schema, Normalization, Validation & Controls (`lib/reflection.ts`, `lib/harnesses/reflection-turn/schema.ts`)
- **Slim Live-Turn Schema (`lib/harnesses/reflection-turn/schema.ts`)**: `reflectionTurnOutputSchema` requires `askedQuestionIds` (max 4), `surfacedQuestionIds` (max 12), `coachingSelectionNote`, `message`, `status` (`"exploring" | "ready"`), `focus`, `checks` (`approach`, `timeComplexity`, `spaceComplexity` via `turnOutputCheckSchema` discriminated by status), and `evaluation: { development }`. Debrief fields (`summary`, `strengths`, `gaps`, `moments`, `exercise`) are omitted from live turns and synthesized later by [[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]]. `isDebriefReady(evaluation)` checks `debriefStatus === "ready"` or non-empty legacy `summary`/`exercise.prompt`.
- **Normalization (`normalizeReflectionOutput`)**:
  - Resolves positional message aliases (`U1..Un`, `H1..Hn`) via `buildAttemptLearnerAliases()` and UUID prefixes (>= 8 chars) via `buildAttemptLearnersMap()`, plus recovers garbled UUIDs when a quote (>= 8 chars) uniquely matches one learner message.
  - `resolveVerbatimSubstring()` recovers exact substrings across smart quotes, whitespace collapses, leading/trailing ellipses, and interior `...` splits (segments >= 6 chars, total >= 16 chars).
  - Normalizes `focus` (swapping inverted `startSeq`/`endSeq`, clamping/clearing out-of-range `pauseSeq`, snapping `mode` to `"snapshot"` when `startSeq === endSeq` or `"range"` otherwise), coerces `checks.*.uncertainty` (`"none"`/`"n/a"` -> `null` for `explained`/`inferred`; falls back to `assessment` for `open`), and hoists top-level `summary`/`strengths`/`gaps`/`moments`/`exercise` into `evaluation`.
  - Downgrades `intent.status` from `"confirmed" | "corrected"` to `"hypothesis"` if `intent.evidence` is empty, and resolves case-insensitive `approachId` references.
- **Validation (`validateReflection`)**:
  - Enforces all citations are verbatim substrings of learner/help messages, all `recordingEvidence` and `focus` sequences exist in `{0, ...a.events.map(e => e.seq)}`, and `status === "ready"` requires `development.baselineApproachId` plus every check in `["explained", "inferred"]`.
  - Enforces `development` invariants: unique approach/revisit IDs, `recorded` approaches require `focus`, `learner-proposed` approaches require `learnerEvidence`, `optimization.status === "demonstrated"` requires `learnerEvidence` on the target approach, `"offered"` optimization requires an open `"optimization" | "independent-recall"` revisit, open revisits from `previous?.revisits` cannot be dropped silently, and changing `baselineApproachId` or reverting `status` from `"ready"` requires a `baselineCorrection` citation from a **new** learner message after the prior `"ready"` reply.
- **UI Control Projection (`buildReflectionControlsState`)**: Computes `openReflectionChecks`, `hasDirectCoachQuestion` (`/\*\*Question(?::|\*\*)/i` or trailing `?`), `hasCompletionPermission`, `coachConfirmedDone`, `showOptimizationCard`, `finishPrimary` (`coachConfirmedDone && unansweredChecks.length === 0`), `showFinishButton` (`finishPrimary && !showOptimizationCard`), `optionalRevisitActions`, and `showContinuationCard` (only shown when `!ready && !closed && !busy && !pending && Boolean(last) && !directQuestionActive` AND `showFinishButton || unansweredChecks.length > 0 || optionalRevisitActions.length > 0`).
- **Playback Math**: `recordingDuration`, `timeAtSequence`, `focusTimes`, `replayPauseSequence`, `coachReplayState`, and `playbackPosition` (800ms loop tail) compute pause-excluded replay windows.

### Policy & Turn Orchestrator (`lib/reflection-policy.ts`, `lib/harnesses/reflection-turn/`)
- `reflectionPolicyVersion = "conversational-reflection-16"`; `reflectionPolicyFor(language)` combines stage-specific grounding (active `elapsedMs` vs. pauses, reference help rules, plus prohibiting spoiling optional optimization mechanisms/formulas/data structures in opening `ready` replies—alluding only to the target bound or unused property until asked), the **4-Rung Contingent Altitude Ladder** (Rung 1 Constraint-Framed Strategy -> Rung 2 Learner-Led Diagnosis -> Rung 3 Concrete Micro-Example fallback -> Rung 4 Contrasting-Case Refutation) with **Wood's Shift Rule** (max 2 consecutive turns at Rung 3; fade up after 1–2 correct steps), check status definitions, natural prose constraints, and `developmentPolicy`.
- `buildReflectionTurnPolicy()` layers `reflectionPolicyFor(language)`, `reviewedCoachingPolicy`, and `notebookPolicy` (only when `useNotebook && !useSdk`).
- `buildReflectionConversationGuide()` tailors turn guidance based on opening vs. follow-up, `attemptCompletionSummary`, TLE vs. non-TLE unsolved attempts, open revisits vs. unanswered checks, and explicit wrap-up requests. `isMetaReflectionMessage()` detects pure wrap-up/meta prompts.
- `canReuseFollowUpQuestionReview()` reuses `latestQuestionReview(a)` across follow-up conversation turns when `version === questionReviewVersion`, `recordingHash` matches, `coverageComplete === true`, and requested `model`/`effort` match (unless `C2C_REFRESH_QUESTION_REVIEW_EVERY_TURN === "1"`).
- `buildReflectionTurnSchema()` dynamically narrows `askedQuestionIds` to `z.enum(allQuestionIds)` and `surfacedQuestionIds` to `z.enum(verifiedQuestionIds)` (`accept` / `qualify`); `attachTurnQuestionReview()` sanitizes IDs via `sanitizeQuestionTrackingIds` and attaches `coachNote`, `turnAskedIds`, and `turnSurfacedIds` (capped at 6).
- `reflect()` resolves `AgentChoice` once for all stages, optionally initializes `ReflectionNotebook`, runs `reviewQuestions` (or reuses cached review), builds `coachInput` (notebook projection vs. `timedEvidence` + `referenceEvidence`), dispatches either to `agent().runReflectionCoachSdkTurn(...)` (`harness === "sdk"`) or `agent().run("reflection coach", ...)` (`harness === "classic"` with optional `resumeFrom` and notebook `extraTools`), checkpoints notebook state, and returns `{ result, model, effort, research, notebookCheckpoint, notebookStats, notebookIpynb }`.

### Stage-C Two-Phase Python SDK Coach (`lib/reflection-coach-sdk.ts`)
- **`ReflectionDraftBuilder`**: Maintains transactional `DraftState` with `snapshotState()` / `restoreState()` rollback, `mutatorLocked` after `commitAnalysis()`, `cite(ref, quote)` (alias/UUID/index lookup + `resolveVerbatimSubstring`), `makeFocus`, `setCheck` / `correctPriorAssessment` (blocking follow-up upgrades to `"explained"` unless citing a post-assistant learner message or explicitly calling `correct_prior_assessment`), `addApproach` (blocking `[0, 0]` on `recorded` approaches when `lastSeq > 0`), `addRevisit`, `resolveRevisit`, `setOptimization`, `addTechClaim` (validates `sourceIds` against `research.exportVerifiedSources()`), `check_draft` (runs zero-LLM `hydrateAndVerifyCandidate()`), and atomic `commitAnalysis()`.
- **`runReflectionCoachSdk()`**: Opens an `OpenAiCompatRuntime.openTextReplSession()`, then runs:
  1. **Phase 1 (Monty Python REPL)**: Extracts ` ```python ` / ` ```py ` fences (`extractPythonFences`) and executes each cell in a native `ReflectionNotebook` pool session (`dump()`/`loadSession()` continuity across cells, `CollectString` capped at 256KB, `HOST_CALL_TIMEOUT_MS = 20_000`) with read-only globals (`problem`, `initial_source`, `final_source`, `last_seq`, `events`, `jobs`, `pauses`, `annotations`, `assistance`, `intake`, `messages`, `question_review`, `previous_development`, `previous_checks`, `conversation_guide`, `attempt_completion`) and host functions (`replay`, `diff`, `search_edits`, `code_lines`, `read_evidence`, `read_assistance`, `list_sources`, `read_doc`, `read_stdlib_source`, `sdk_help`, plus draft mutators). Bounded by `MAX_PHASE1_CELLS = 24`, `PHASE2_RESERVE_MS = 25_000`, and stall breakers (`no-op-loop` after 2–3 trivial cells, `repeated-python-error` after 3–4 identical errors).
  2. **Phase 2 (Prose Delivery)**: Prompts for 2–5 Markdown sentences only after `commit_analysis()` succeeds, validated by `validateProseDelivery()` (no ` ```python `, no `**Question:**` label, no closing question if `status === "ready"`), up to 2 attempts, then runs `builder.validateCandidate()`.
  3. **Audit & Repair**: Strips SDK-only tracking keys (`askedQuestionIds`, `surfacedQuestionIds`, `coachingSelectionNote`) via `stripSdkDraft` and passes the draft through `runEvidenceAuditRepairLoop()`. On blocking audit failure, `invokeRepair` calls `builder.reopenCommit()` and re-runs Phase 1 + Phase 2.

## Relationships
- **Part of**: [[features/coaching-and-reflection|Coaching and Reflection]]
- **Depends on**: [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]], [[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]], [[components/coaching-and-reflection/reflection-notebook-sandbox|Reflection Notebook Sandbox]], [[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]], [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/assessment-and-recording|Assessment and Recording]], [[features/editor-and-languages|Editor and Languages]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]], [[features/storage-and-profiles|Storage and Profiles]]
- **Used by**: [[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]], [[features/agent-eval-suite|Agent Eval Suite]]
- **Concepts, Decisions & Interfaces**: [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]], [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]], [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]], [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
