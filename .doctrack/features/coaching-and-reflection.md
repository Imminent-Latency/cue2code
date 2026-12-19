---
feature: coaching-and-reflection
type: feature
doctrack_version: "4.1.0"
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
  - lib/question-review.ts
  - lib/question-review-policy.ts
  - lib/question-review-runner.ts
  - lib/harnesses/question-review/index.ts
  - lib/harnesses/question-review/receipt-validator.ts
  - lib/harnesses/question-review/recording-indexer.ts
  - lib/harnesses/question-review/runtime-runner.ts
  - lib/harnesses/question-review/tools.ts
  - lib/harnesses/debrief-synthesizer/index.ts
  - lib/harnesses/debrief-synthesizer/policy.ts
  - lib/harnesses/debrief-synthesizer/runner.ts
  - lib/harnesses/debrief-synthesizer/schema.ts
  - lib/harnesses/debrief-synthesizer/types.ts
  - lib/harnesses/debrief-synthesizer/validator.ts
  - lib/coaching.ts
  - lib/coaching-service.ts
  - lib/harnesses/focused-coach/index.ts
  - lib/harnesses/focused-coach/policy.ts
  - lib/harnesses/focused-coach/runner.ts
  - lib/reflection-intake.ts
  - lib/reflection-development.ts
  - lib/reflection-notebook.ts
  - lib/revisit-chain.ts
  - components/reflection-workspace.tsx
  - components/reflection-intake.tsx
  - components/reflection-development.tsx
  - components/focused-learning.tsx
  - components/question-review-details.tsx
  - components/coach-text.tsx
last_updated: 2026-12-18
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Coaching and Reflection"
summary: "Drives Cue2Code's post-assessment review and learn coaching phases through forensic Question Review, replay-synced Socratic turns, async debrief synthesis, focused practice, and citation-verified UI."
---

# Coaching and Reflection

> [!abstract] At a glance
> Post-assessment coaching separates forensic Question Review and slim Socratic reflection turns from background debrief synthesis so feedback stays grounded in recorded edits and verbatim learner quotes. Interactive UI panels pair code replay scrubbing with focused conceptual practice in the `learn` phase.

## Purpose
Drives Cue2Code's evidence-grounded post-assessment coaching lifecycle across the `"review"` and `"learn"` phases: pre-reflection intake, a 3-stage forensic Question Review pipeline over recorded coding sessions, replay-synchronized Socratic reflection turns (via classic tool harness or two-phase Monty Python SDK), asynchronous debrief & exercise synthesis, focused conceptual practice, and source-verified UI rendering.

## Architecture

```mermaid
flowchart TD
    UI[reflection-and-coaching-ui] -->|POST /api/agent| ORCH[reflection-turn-orchestrator]
    ORCH --> INTAKE[reflection-intake-and-development]
    ORCH --> QR[question-review-pipeline]
    QR --> NB[reflection-notebook-sandbox]
    ORCH --> NB
    ORCH -->|classic or sdk| AR[agent-runtime-and-harness]
    ORCH -->|warmup or action=debrief| DEB[debrief-synthesizer]
    DEB --> FC[focused-coaching-loop]
    UI --> FC
    FC --> AR
    QR --> AS[assessment-and-recording]
    ORCH --> RAT[ratings-memory-and-prescription]
    ORCH --> ST[storage-and-profiles]
    UI --> DIAG[diagnostics-feedback-and-reports]
    class UI,ORCH,INTAKE,QR,NB,AR,DEB,FC,AS,RAT,ST,DIAG internal-link;
```

### Components
- [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]] — `/api/agent` lock/abort gateway, `reflection-service.ts` intake/turn/debrief persistence & 15-min `PendingReflectionDraft` resume, 4-rung `reflectionPolicyFor` + Wood's Shift Rule, `normalizeReflectionOutput` / `validateReflection` / `buildReflectionControlsState`, `reflect()` orchestrator, and two-phase `runReflectionCoachSdk` Monty REPL.
- [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]] — Private 3-stage forensic review (`question-generation` -> parallel `question-analysis` -> `question-judgment`, bounded <=2 rounds) with `<10ms` deterministic `buildRecordingIndex`, fuzzy-snap & receipt-sanitized `receipt-validator`, and parallel read-only or notebook-forked execution.
- [[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]] — Post-reflection synthesis of `summary`, up to 3 `strengths`, up to 2 `gaps`, up to 5 `moments`, and a rubric-isolated 2–5 minute `exercise`, supporting background warmup after live reflection turns.
- [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]] — Post-debrief `"learn"` phase loop preserving an immutable `FIRST_RESPONSE`, validating verbatim learner citations per conceptual criterion (`validateUnderstanding`), computing `independent | coached | unassessed` support, and closing via `closeLearning`.
- [[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]] — Pre-reflection check-in schemas (`intendedImplementation` required on incomplete attempts) and longitudinal `ReflectionDevelopment` trajectory (`approaches`, `baselineApproachId`, `activeApproachId`, `optimization`, `revisits`).
- [[components/coaching-and-reflection/reflection-notebook-sandbox|Reflection Notebook Sandbox]] — Persistent `@pydantic/monty` native/WASM Python pool (`ReflectionNotebook`) with `session.dump()`/`loadSession()` checkpoints, LRU cache (max 32), `fork()`/`mergeBranch()` isolation, receipt-recording replay/diff/edit-search helpers, and `.ipynb` export.
- [[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]] — Replay-synchronized `ReflectionWorkspace`, `ReflectionIntakeForm`, `DevelopmentSummary` / `ApproachContext`, `FocusedLearning`, `QuestionReviewDetails`, and citation-gated GFM + KaTeX `CoachText`.

## Key Files
- `lib/reflection.ts`, `lib/reflection-service.ts`, `lib/reflection-policy.ts`, `lib/reflection-coach-sdk.ts`, `app/api/agent/route.ts` — Reflection schemas, normalizer/validator, persistence & debrief warmup, 4-rung policy, Stage-C SDK coach, and `/api/agent` route
- `lib/harnesses/reflection-turn/index.ts`, `lib/harnesses/reflection-turn/orchestrator.ts`, `lib/harnesses/reflection-turn/policy.ts`, `lib/harnesses/reflection-turn/runner.ts`, `lib/harnesses/reflection-turn/schema.ts` — Slim live-turn schema, conversation guide, question review reuse, and `reflect()` orchestrator
- `lib/question-review.ts`, `lib/question-review-policy.ts`, `lib/question-review-runner.ts`, `lib/harnesses/question-review/index.ts`, `lib/harnesses/question-review/receipt-validator.ts`, `lib/harnesses/question-review/recording-indexer.ts`, `lib/harnesses/question-review/runtime-runner.ts`, `lib/harnesses/question-review/tools.ts` — 3-stage Question Review pipeline, deterministic recording index, and receipt sanitizer
- `lib/harnesses/debrief-synthesizer/index.ts`, `lib/harnesses/debrief-synthesizer/policy.ts`, `lib/harnesses/debrief-synthesizer/runner.ts`, `lib/harnesses/debrief-synthesizer/schema.ts`, `lib/harnesses/debrief-synthesizer/types.ts`, `lib/harnesses/debrief-synthesizer/validator.ts` — Background/on-demand debrief & practice exercise synthesizer
- `lib/coaching.ts`, `lib/coaching-service.ts`, `lib/harnesses/focused-coach/index.ts`, `lib/harnesses/focused-coach/policy.ts`, `lib/harnesses/focused-coach/runner.ts` — Focused practice understanding validator, turn persistence, exit transitions, and coach harness
- `lib/reflection-intake.ts`, `lib/reflection-development.ts`, `lib/reflection-notebook.ts`, `lib/revisit-chain.ts` — Intake schemas, longitudinal approach/revisit model, Monty Python sandbox, and linked-attempt revisit continuity helpers.
- `components/reflection-workspace.tsx`, `components/reflection-intake.tsx`, `components/reflection-development.tsx`, `components/focused-learning.tsx`, `components/question-review-details.tsx`, `components/coach-text.tsx` — Reflection & focused learning UI components

## Dependencies
- **Internal**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/assessment-and-recording|Assessment and Recording]], [[features/editor-and-languages|Editor and Languages]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]], [[features/storage-and-profiles|Storage and Profiles]], [[features/agent-eval-suite|Agent Eval Suite]]
- **Concepts**: [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]], [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]], [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]
- **Decisions**: [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]]
- **Interfaces**: [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]], [[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]
- **References**: [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]], [[references/imported/PYTHON_COACH_SDK_DESIGN|Python Coach SDK Design]], [[references/imported/COACHING_UX_AND_FLOW_NOTES|Coaching UX and Flow Notes]]
- **External**: `@pydantic/monty`, `zod`, `react-markdown`, `remark-gfm`, `remark-math`, `rehype-katex`, `katex`, `@mantine/core`, `lucide-react`

## API Surface & Guarantees
- **Learner-Grounded Evidence**: Neither reflection checks (`explained`), Question Review `observed` intent verdicts, debrief takeaways, nor focused-practice `demonstrated` criteria can be satisfied by coach prose, delivered Java/C++ help answers, or unverified sequence numbers; every quote must match verbatim in learner-authored text (`U1..Un`, `H1..Hn`, or `first-response`), and `baselineApproachId` cannot revert from `"ready"` without new contradicting learner evidence (`baselineCorrection`).
- **Pause & Lookup Neutrality**: Active solving `elapsedMs` excludes pauses (`timing.pauses`), and `javaAssistance` lookup requests never count as skill deficits.
- **Idempotent & Interruptible Persistence**: `/api/agent` enforces per-attempt `duoAgentLocks`, `PendingReflectionDraft` 15-minute resumption checkpoints, and `stop` cleanup (`discardPendingReflectionMessage` / `discardPendingCoachingMessage`) without losing saved learner turns.

Cue is the learner-facing name of the coding coach. Reflection, focused coaching and practice planning use that identity across model providers.

> [!info]- Revisit Continuity
> Linked revisit attempts preserve `rootAttemptId` and `priorComplexity` across rounds (`lib/revisit-chain.ts`). Question Review and `reflect()` receive prior rounds' zero-verbatim-safe history, `ReflectionWorkspace` renders continuous round transcripts with in-place recording switching and gated `suggestInlineRevisit` CTAs (`buildReflectionControlsState`), and `ReflectionIntakeForm` omits familiarity prompts while offering 1-click prior complexity copy.
