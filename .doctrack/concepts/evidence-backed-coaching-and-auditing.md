---
type: concept
related_features:
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/assessment-and-recording]]"
  - "[[features/ratings-memory-and-prescription]]"
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Evidence-Backed Coaching and Auditing"
summary: "Cue2Code treats post-assessment coaching, forensic session analysis, and skill attribution as evidence-backed claims rather than ungrounded LLM prose."
---

# Evidence-Backed Coaching and Auditing

> [!abstract] At a glance
> Every coaching claim, session review verdict, and skill rating must trace to hashed tool receipts, recorded edit sequences, or verbatim learner quotes. Deterministic Stage A validation and bounded Stage B auditing filter drafts before they reach the learner.

## What it is
Cue2Code grounds post-assessment coaching, forensic session analysis, and skill attribution in immutable recorded artifacts: UTF-16 edit sequences (`replay(attempt, seq)`), verified judge snapshots (`sourceVerification`), pause-adjusted active timing (`solvingTime(a, at)`), verbatim learner quotes (`U1..Un`, `H1..Hn`, intake fields, `first-response`), and retrieved official documentation (`ResearchSource` URLs).

Two architectural pillars enforce this grounding across the system:
1. **Receipts & Deterministic Pre-Indexing**: `AgentEvidence` (`lib/agent-evidence.ts`) hashes tool outputs, `buildRecordingIndex()` (`lib/harnesses/question-review/recording-indexer.ts`) indexes edit milestones in `<10ms`, and `computeVerifiedSubmissionFacts()` locks rubric grading to verified submission facts.
2. **Two-Stage Evidence Auditing & Progress-Gated Repair**: `runEvidenceAuditRepairLoop()` (`lib/harnesses/evidence-auditor/repair-loop.ts`) runs zero-LLM Stage A checks followed by Stage B bounded auditing, failing closed with `PendingReflectionDraft` checkpoints when repairs stall.

> [!info]- Details: receipts and audit stages
> - `AgentEvidence` hashes every tool output into a 20-hex SHA-256 `receiptId`.
> - `buildRecordingIndex()` pre-computes edit bursts, structural milestones, timeline phases, and canonical learner aliases (`U1..Un`, `H1..Hn`) in `<10ms`.
> - `computeVerifiedSubmissionFacts()` (`lib/harnesses/rating-attribution/facts.ts`) locks rubric grading to verified submission and timebox facts.
> - **Stage A** runs deterministic hydration and invariant checks via `hydrateAndVerifyCandidate()` in `<5ms` with zero LLM calls.
> - **Stage B** runs bounded-tool auditing (`compactAuditPayload()` + `postProcessStatefulAudit()`) with anti-moving-goalpost and elementary-stdlib filters.
> - If repairs stall (`nonDecreasingStalls >= 2` or repeated `issueFingerprint` multisets), `runEvidenceAuditRepairLoop()` fails closed while saving `PendingReflectionDraft` checkpoints for resume.

## Where it appears

```mermaid
graph LR
    CON[evidence-backed-coaching-and-auditing] --> AR[agent-runtime-and-harness]
    CON --> COACH[coaching-and-reflection]
    CON --> AS[assessment-and-recording]
    CON --> RAT[ratings-memory-and-prescription]
    CON --> DEC[chose-unified-harness-over-sdk-rollout]
    CON --> I1[agent-harness-and-audit-contract]
    CON --> I2[attempt-recording-and-timeline-schema]
    AS --> ERC[event-recorder-and-clock]
    COACH --> QR[question-review-pipeline]
    COACH --> RTO[reflection-turn-orchestrator]
    AR --> AUD[evidence-auditor-harness]
    RAT --> RAH[rating-attribution-harness]
    class CON,AR,COACH,AS,RAT,DEC,I1,I2,ERC,QR,RTO,AUD,RAH internal-link;
```

- [[features/assessment-and-recording|Assessment and Recording]]: [[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]] and [[components/assessment-and-recording/attempt-api-and-lifecycle|Attempt API and Lifecycle]] supply immutable edit streams, replay SHA-256 verification, and anti-spoiler redaction.
- [[features/coaching-and-reflection|Coaching and Reflection]]: [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]], [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]], and [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]] enforce verbatim learner quotes and receipt validation.
- [[features/agent-runtime-and-harness|Agent Runtime and Harness]]: [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]] captures `AgentEvidence` snapshots and [[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]] executes Stage A/Stage B verification.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]: [[components/ratings-memory-and-prescription/rating-attribution-harness|Rating Attribution Harness]] and [[components/ratings-memory-and-prescription/learner-memory-store|Learner Memory Store]] ground skill evidence and clamp rubric rows.

> [!info]- Details: evidence checks per feature
> - `lib/recording.ts`, `lib/assessment-time.ts`: `applyEdits`, `replay`, `sameEvent`, checkpoint snapshots every 50 `seq`, pause-excluded `solvingTime` / `timedEvidence`; `app/api/attempts/[id]/route.ts` checks `replay(attempt, job.seq)` SHA-256 parity and `publicAttempt()` / `acceptedSubmission()` redaction.
> - `lib/harnesses/question-review/` runs private 3-stage review (`question-generation` -> parallel `question-analysis` -> `question-judgment`, bounded `round < 2`) with `receipt-validator.ts` (`resolveLearnerQuoteMatch`, `sanitizeTechnicalClaimsForReview`, `sanitizeStageAnswers`, `sanitizeStageJudgment`) blocking assistant-quote fabrication and forcing `accept`/`qualify` verdicts to cite real sequences or learner quotes.
> - `lib/reflection.ts`, `lib/reflection-service.ts`, `lib/reflection-coach-sdk.ts`: verbatim citations, `baselineCorrection` guards on `"ready"` revisions, `PendingReflectionDraft` 15-minute recovery, and `ReflectionDraftBuilder.check_draft()`.
> - `lib/coaching.ts`: locks immutable `FIRST_RESPONSE` and validates verbatim learner quotes in `validateUnderstanding()`.
> - `lib/agent-evidence.ts`: records `AgentEvidence` snapshots and `ResearchBundle` sources; `ResearchSources` (`components/research-sources.tsx`) filters external links via `citationUrl()` allowlists.
> - `lib/harnesses/evidence-auditor/`: Stage A `hydrateAndVerifyCandidate()` (sequence auto-hydration, `[0, 0]` range checks, verbatim citation checks, unsolved `status="ready"` gate) and Stage B `postProcessStatefulAudit()` (anti-goalpost pass-2+ downgrades, elementary vs. versioned API claim checks) inside `runEvidenceAuditRepairLoop()`.
> - `lib/harnesses/rating-attribution/facts.ts` (`computeVerifiedSubmissionFacts()`, `clampRubricRow()`): Row 1 on manual outside help, `>= 5` on out-of-timebox attempts, `2` vs `3` on wrong-submit counts; `lib/learner-memory.ts` ties skill evidence to attempt IDs/epochs and routes coach-suggested preferences through `"proposed"` consent state.

## Key decisions & contracts
- [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]]: explains why Cue2Code kept Stage A/B evidence auditing in production while scoping the Python Coach SDK to evals.
- [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]: defines shared runner options, `AgentEvidence` receipts, and Stage A/B audit loop boundaries.
- [[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]: defines immutable event, checkpoint, pause, and judge-verification invariants.
