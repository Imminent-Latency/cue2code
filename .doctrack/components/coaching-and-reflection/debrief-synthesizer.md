---
feature: "[[features/coaching-and-reflection]]"
type: component
files:
  - lib/harnesses/debrief-synthesizer/index.ts
  - lib/harnesses/debrief-synthesizer/policy.ts
  - lib/harnesses/debrief-synthesizer/runner.ts
  - lib/harnesses/debrief-synthesizer/schema.ts
  - lib/harnesses/debrief-synthesizer/types.ts
  - lib/harnesses/debrief-synthesizer/validator.ts
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]]"
  - "[[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
depends_on:
  - "[[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]]"
  - "[[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
implements:
  - "[[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]"
aliases:
  - "Debrief Synthesizer"
summary: "Synthesizes the post-reflection Evaluation debrief (summary, strengths, gaps, moments, and focused practice exercise + rubric) offline or on background warmup after live reflection turns, enforcing..."
---

# Debrief Synthesizer

## Responsibility
Synthesizes the post-reflection `Evaluation` debrief (`summary`, `strengths`, `gaps`, `moments`, and focused practice `exercise` + `rubric`) offline or on background warmup after live reflection turns, enforcing strict evidence grounding and prompt/rubric separation.

## Architecture & Synthesis Flow

```mermaid
flowchart TD
    TRIG[shouldWarmupDebrief / action=debrief] --> SVC[synthesizeAttemptDebrief]
    SVC --> CTX[buildDebriefContext]
    CTX --> IDX[buildRecordingIndex]
    CTX --> EXEC[DebriefTurnExecutor]
    EXEC --> NORM[normalizeDebriefOutput]
    NORM --> SCHEMA[debriefOutputSchema]
    SCHEMA --> VAL[validateDebriefOutput]
    VAL --> MERGE["Merge Evaluation (debriefStatus=ready)"]
```

## Internal Logic

### Context Assembly & Execution (`lib/harnesses/debrief-synthesizer/runner.ts`, `lib/harnesses/debrief-synthesizer/types.ts`)
- **`buildDebriefContext(a)`**: Compacts the full attempt state for single-shot debrief synthesis:
  - Aliases conversation messages (`U1..Un`, `A1..An`) while keeping `status` on assistant turns.
  - Embeds a capped `recordingIndex` slice (`jobMilestones` <=12, `structuralMilestones` <=12, `timelinePhases` <=8, `assistanceMilestones` <=8) from [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]] (`buildRecordingIndex`).
  - Passes `exposure` + `exposureSource` with explicit `exposureMeaning` (clarifying `"new"` is a working default, not proof of zero prior exposure), `compactJobsForPrompt`, `referenceEvidence`, `latestDevelopment(a) ?? previousEval?.development`, `lastTurn?.checks`, `reviewedQuestions(...)`, `intake`, `candidateMoments`, and pause-excluded `timing.pauses`.
- **`synthesizeDebrief(a, { executeTurn }, opts?)`**:
  - Calls `executeTurn` with `buildDebriefPolicy(attemptLanguage(a))`, `context`, `z.toJSONSchema(debriefOutputSchema)`, `normalizeOutput`, and `validateOutput`.
  - Re-runs `normalizeDebriefOutput` + `debriefOutputSchema.parse` + `validateDebriefOutput` on the returned `value` and builds a merged `Evaluation` with `version: "debrief-synthesizer-1"`, `debriefStatus: "ready"`, `debriefSynthesizedAt`, `debriefModel`, and `debriefEffort`, preserving `priorEval.model`/`effort`/`research`/`questionReview` and `latestDevelopment(a)`.

### Policy & Strict Schema (`lib/harnesses/debrief-synthesizer/policy.ts`, `lib/harnesses/debrief-synthesizer/schema.ts`)
- **`buildDebriefPolicy(language)`**:
  - Enforces that undelivered `javaAssistance` lookups or lookup requests alone are never skill deficits, assistant explanations/bare agreement never establish mastery, and pause durations/elapsed time never prove deficits.
  - Limits findings to at most 3 `strengths` and 2 `gaps` (only real bugs, algorithmic misconceptions, or complexity misunderstandings; missing explanations belong in `moments[]`, never `gaps[]`), plus up to 5 consequential `moments`.
  - Requires ONE 2–5 minute Markdown practice `exercise` targeting the primary gap (or independent recall/invariant reasoning if `gaps` is empty), strictly forbidding answer leaks or rubric headers inside `exercise.prompt` while keeping 1–4 conceptual goals in `exercise.rubric`.
- **`debriefOutputSchema`**: All keys are strictly required (no `.optional()`) for OpenAI-compatible and Codex structured output compatibility: `summary` (1–3000 chars), `strengths` (max 3), `gaps` (max 2), `moments` (max 5), and `exercise` (`skill`, `title`, `prompt` <=6000, `rubric` <=3000).

### Normalization & Validation (`validator.ts`)
- **`normalizeDebriefOutput(a, raw)`**: Parses stringified JSON if needed, resolves `U1..Un`/`H1..Hn` aliases and unique UUID prefixes against `buildAttemptLearnersMap(a)` + `resolveLearnerQuoteMatch()`, coerces `{ seq }` objects or digit strings in `evidence[]` and `moments[]`, clamps inverted `endSeq < seq` to `null`, and enforces string length caps.
- **`validateDebriefOutput(a, parsed)`**:
  - Requires every `strength` and `gap` to have non-empty `evidence` or `learnerEvidence`, all sequences in `{0, ...a.events.map(e => e.seq)}`, and all `learnerEvidence` quotes to be verbatim substrings of `learners.get(c.messageId)`.
  - Verifies `moments[].seq` and `endSeq` (`endSeq >= seq`).
  - Rejects `exercise.prompt` matching `RUBRIC_LEAK_RE` (`hasExerciseRubricLeak`: `rubric:`, `expected answer:`, `model answer:`, `grading criteria:`, `answer key:`).

## Relationships
- **Part of**: [[features/coaching-and-reflection|Coaching and Reflection]]
- **Used by**: [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]] (`reflection-service.ts`, `app/api/agent/route.ts`), [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`evaluate()`), [[features/agent-eval-suite|Agent Eval Suite]]
- **Depends on**: [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]] (`recording-indexer`, `receipt-validator`, `question-review`), [[components/coaching-and-reflection/reflection-intake-and-development|Reflection Intake and Development]], [[features/assessment-and-recording|Assessment and Recording]], [[features/editor-and-languages|Editor and Languages]]
- **Interfaces**: [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
