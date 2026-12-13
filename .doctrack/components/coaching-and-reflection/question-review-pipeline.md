---
feature: "[[features/coaching-and-reflection]]"
type: component
files:
  - lib/question-review.ts
  - lib/question-review-policy.ts
  - lib/question-review-runner.ts
  - lib/harnesses/question-review/index.ts
  - lib/harnesses/question-review/receipt-validator.ts
  - lib/harnesses/question-review/recording-indexer.ts
  - lib/harnesses/question-review/runtime-runner.ts
  - lib/harnesses/question-review/tools.ts
last_updated: 2026-12-06
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
depends_on:
  - "[[components/coaching-and-reflection/reflection-notebook-sandbox|Reflection Notebook Sandbox]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
related:
  - "[[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]"
  - "[[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]"
  - "[[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]"
aliases:
  - "Question Review Pipeline"
summary: "Executes the private 3-stage forensic Question Review pipeline (question-generation -> parallel question-analysis -> question-judgment, bounded to at most 2 rounds) with deterministic recording..."
---

# Question Review Pipeline

## Responsibility
Executes the private 3-stage forensic Question Review pipeline (`question-generation` -> parallel `question-analysis` -> `question-judgment`, bounded to at most 2 rounds) with deterministic recording pre-indexing, receipt-backed normalization, and notebook/parallel tool execution so the reflection coach receives only verified (`accept`/`qualify`) or cleanly scoped (`needs-evidence`) investigative findings.

## Architecture & Stage Flow

```mermaid
flowchart TD
    PREP[prepareQuestionReview / reflect] --> HASH{inputHash matches saved?}
    HASH -->|yes| CACHE[Return cloned QuestionReview]
    HASH -->|no| IDX[buildRecordingIndex]
    IDX --> GEN["Stage 1: question-generation (max 8 rounds)"]
    GEN --> ANA["Stage 2: question-analysis (groups<=4, concurrency<=3)"]
    ANA --> SAN1[sanitizeStageAnswers]
    SAN1 --> JDG["Stage 3: question-judgment (max 10 rounds)"]
    JDG --> SAN2[sanitizeStageJudgment]
    SAN2 -->|round=0 & refreshIds/missingQuestions/needs-evidence recording| ANA
    SAN2 -->|round=1 or complete| OUT[Validated QuestionReview]
    GEN -.->|notebook mode| NB[reflection-notebook-sandbox]
    ANA -.->|notebook fork/merge| NB
    JDG -.->|notebook fork/merge| NB
    class NB internal-link;
```

## Internal Logic

### Schemas & Coach Projection (`lib/question-review.ts`)
- `questionReviewVersion = "question-evidence-1"`.
- Covers 8 fixed `reviewTopics`: `"correctness"`, `"approach-evolution"`, `"intent"`, `"complexity"`, `"assistance"`, `"understanding"`, `"strengths"`, and `"next-steps"`.
- **Stage Schemas**:
  - `questionPlanSchema`: up to 24 new `reviewQuestionSchema` entries (`kind`: `"behavior" | "intent" | "understanding" | "technical"`, `anchors` with `sourceUrls` forced empty), `refreshIds` (max 48), and exactly 8 `reviewCoverageSchema` entries.
  - `questionAnswersSchema`: 1–4 `questionAnswerSchema` entries per batch (`classification`: `"observed" | "supported-inference" | "plausible" | "unresolved" | "contradicted"`, `supporting`/`conflicting` `questionRefsSchema`, `alternatives` max 4, nullable `uncertainty`).
  - `questionJudgmentOutputSchema`: `refreshIds` (max 12), up to 48 `questionVerdictOutputSchema` entries (`decision`: `"accept" | "qualify" | "reject" | "needs-evidence"`, `missingEvidence`: `"none" | "recording" | "technical" | "learner"`, `coachingRole`: `"blocking-question" | "context-question" | "worth-sharing" | "background" | "superseded"`, `disposition`: `"resolved-internally" | "ask-user" | "deferred" | "superseded"`), `missingQuestions` (max 6), `coverageComplete`, and `limitations` (max 8).
- **Coach Filter (`reviewedQuestions`)**: Strips rejected/unverified answers before passing to the coach. `accept`/`qualify` verdicts expose `{ finding: verdict }`; `needs-evidence` with `missingEvidence === "learner"` exposes `{ finding: null, verifiedContext, unresolved }`; all other verdicts expose `{ finding: null, unresolved }`.

### Stage Policies (`lib/question-review-policy.ts`)
- `questionGeneratorPolicy`: Coverage-only planning without suggested answers or deficit framing; starts from `inventory.recordingIndex` and filters transient quiet-interval typing artifacts while preserving substantive mid-session detours; on follow-up updates, new IDs go in `questions[]` while existing re-investigated IDs go in `refreshIds`.
- `questionAnalystPolicy`: Isolated context per batch of <=4 questions without seeing the generator's preferred conclusions; enforces `supporting` + `conflicting` citations, distinguishes self-corrected mid-session detours from final-source defects, and requires retrieved official `sourceUrls` for library claims.
- `questionJudgePolicy`: Independent auditor verifying answers against `compactStageEvidenceForJudge()` receipts; enforces strict `disposition` <-> `coachingRole` <-> `missingEvidence` alignment (`ask-user` allowed only for `missingEvidence === "learner"`, never for `technical` questions; `worth-sharing` allowed only for `resolved-internally` with `accept`/`qualify`).
- `reviewedCoachingPolicy`: Instructs the coach to treat `questionReview` as private forensic notes rather than a quiz script, prioritize `context-question` on unexplained strategy pivots, and avoid spoiling open questions before asking them.

### Multi-Round Runner & Invariants (`lib/question-review-runner.ts`)
- **Caching & Incremental Reuse (`reviewQuestions`)**:
  - `questionRecordingHash(a)` hashes immutable recording fields plus all three stage policies; `inputHash` adds `questionReviewVersion`, `conversation`, `intake`, `optimizationDeferredAt`, and `choice`.
  - Exact `inputHash` match returns a cloned `QuestionReview` immediately; matching `recordingHash` + requested `model`/`effort` seeds `previous` so only `newMessages` and reopened `refreshIds` are re-analyzed.
  - Short-circuits analysis/judgment when `!pending.length && previous?.coverageComplete && !hasSubstantiveUserMessage`.
- **Execution & Bounded Pass Loop**:
  - Stage 2 partitions `pending` into groups of <=4 questions and runs up to 3 groups concurrently (`Promise.allSettled`). In notebook mode, each group runs in a `nb.fork("question-analysis", ...)` branch merged back via `nb.mergeBranch(branch)`.
  - Stage 3 runs in a single `question-judgment` call (optional `nb.fork("question-judgment", ...)`).
  - Bounded to `round < 2`: if round 0 ends with `refreshIds`, `missingQuestions`, or `verdicts` having `decision === "needs-evidence"` and `missingEvidence` in `["recording", "technical"]`, round 1 re-runs Stage 2 + Stage 3 for those IDs. If round 1 still leaves `refreshIds` or `missingQuestions`, they are explicitly downgraded to `needs-evidence` / `deferred` / `background` with a `limitations` note rather than looping infinitely.
- **Validation (`validateQuestionRefs`, `validateQuestionAnswer`, judge callback)**:
  - Verifies every `seq` in `{0, ...events}`, every learner quote via `resolveLearnerQuoteMatch`, every `assistanceId` via `resolveAssistanceId`, and every `sourceUrl` against verified stage/help/chunk URLs.
  - Rejects `observed`/`supported-inference` with empty `supporting`, `observed` intent without learner quotes, `accept` with `missingEvidence !== "none"`, `needs-evidence` with `missingEvidence === "none"`, `ask-user` on `technical`/`recording` gaps, and mismatched `disposition`/`coachingRole`.

### Deterministic Recording Pre-Indexer (`lib/harnesses/question-review/recording-indexer.ts`)
- **`buildRecordingIndex(attempt)`** runs deterministically (<10ms) to give all three stages a structured map before tool calls:
  - Groups non-paused edit events into contiguous `EditBurst`s separated by <=10s active solving gaps; flags bursts with `removedChars >= 80`, `insertedChars >= 120`, or `|netLines| >= 5`.
  - Samples <=24 anchor sequences (`0`, flagged burst ends, job milestones, Java/C++ help request/response seqs, `lastSeq`, plus even spacing if `<12` samples) and extracts `CONSTRUCT_PATTERNS` (`PriorityQueue`, `HashMap`, `Math.ceilDiv`, `std::unordered_map`, `record`, etc.) to emit up to 16 `StructuralMilestone`s (`detour`, `deletion`, `rewrite`, `job`, `final`) plus abandoned mid-session constructs.
  - Partitions `1..lastSeq` into up to 8 `TimelinePhase`s, builds `AssistanceMilestone`s (`H1..Hn`), imports up to 8 `candidateMoments`, and constructs `verifiedCatalog` (valid seq bounds, canonical learner message IDs/aliases `U1..Un`, `assistanceIds`, and pre-retrieved `availableSources`).

### Receipt Validator & Stage Sanitizer (`lib/harnesses/question-review/receipt-validator.ts`)
- **`resolveLearnerQuoteMatch(attempt, messageId, quote)`**: Matches `H1..Hn` help questions, blocks assistant IDs/`A1..An` aliases, resolves `U1..Un` and learner UUIDs (including `boundedLevenshtein <= 2` recovery for UUID typos >=20 chars and unique quote fallback >=10 chars that explicitly excludes assistant messages and delivered help answers), and snaps quotes across typography/whitespace/interior-ellipsis variations (`matchTextWithSnap`).
- **`sanitizeTechnicalClaimsForReview()`**: Maps URL-as-`sourceId` slips, strips unknown IDs, downgrades `documented` without `official-docs` or `implementation-derived` without `official-source` to `unverified`, and demotes `unverified`/secondary `assessment` claims to `explanation`.
- **`normalizeCoverageQuestionIds()`**: Resolves case-insensitive and prefix aliases (`"q7"` -> `"q7-correctness-final"`) and drops dangling IDs.
- **`sanitizeStageAnswers()` / `sanitizeStageJudgment()`**: Canonicalizes refs, strips unretrieved `sourceUrls`, anchors `final source`/`code`-referencing answers with empty `supporting` to `seq: 0` (non-intent), fills missing provisional `uncertainty`, repairs self-contradictory `decision`/`missingEvidence`/`disposition`/`coachingRole` combinations via `normalizeJudgmentVerdictInPlace()`, and aligns `coverageComplete = false` if `missingQuestions` or `refreshIds` remain.

### Runtime Runner & Tools (`lib/harnesses/question-review/runtime-runner.ts`, `lib/harnesses/question-review/tools.ts`)
- **`makeReviewStageRunner(a, choice, runtime)`**: Accumulates verified `ResearchSource`s across `a.reflection?.questionReview?.sources`, `solvingChunks`, delivered `javaHelp`, and prior stages (excluding `stageInherited` from `question-generation` so generation stays recording-only). Normalizes stage outputs prior to `validateOutput()` and routes either `createNotebookToolContext` (`run_notebook` + `notebookPolicy`) or `createQuestionReviewTools` (`QUESTION_GEN_MAX_ROUNDS = 8`, `QUESTION_STAGE_MAX_ROUNDS = 10`, `timeoutMs = 300_000`, `skipEvidenceAudit: true`).
- **`createQuestionReviewTools(attempt, evidence)`**: Exposes parallel read-only tools `replay_seq` (1–8 seqs), `diff_seqs` (1–6 pairs via `simpleLineDiff` capped at 120 lines), `search_edits` (case-insensitive substring match up to 25 edits), `read_jobs` (`all | run | submit`), and `read_evidence` (with `seq: 0` returning `attempt.source`), all capturing receipts into `AgentEvidence`.
- **`prepareQuestionReview()`**: Standalone entry point for pre-intake review (`app/api/agent/route.ts` `action=prepare`), using `questionReviewNotebookEnabled()` (defaults `false`; opt-in via `C2C_QR_NOTEBOOK=1`) so live pre-intake and `reflect()` Question Review runs default to parallel `createQuestionReviewTools` while managing `ReflectionNotebook` checkpointing when notebook mode is explicitly enabled.

## Relationships
- **Part of**: [[features/coaching-and-reflection|Coaching and Reflection]]
- **Used by**: [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]], [[features/agent-eval-suite|Agent Eval Suite]]
- **Depends on**: [[components/coaching-and-reflection/reflection-notebook-sandbox|Reflection Notebook Sandbox]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/assessment-and-recording|Assessment and Recording]], [[features/editor-and-languages|Editor and Languages]]
- **Concepts & Interfaces**: [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]], [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]], [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
