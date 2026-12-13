---
type: concept
related_features:
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/assessment-and-recording]]"
  - "[[features/ratings-memory-and-prescription]]"
last_updated: 2026-12-05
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

## What it is
Cue2Code treats post-assessment coaching, forensic session analysis, and skill attribution as **evidence-backed claims** rather than ungrounded LLM prose. Every behavioral, conceptual, and technical statement emitted by an agent must trace back to immutable recorded artifacts: UTF-16 edit sequences (`replay(attempt, seq)`), verified judge snapshots (`sourceVerification`), pause-adjusted active timing (`solvingTime(a, at)`), verbatim learner-authored quotes (`U1..Un`, `H1..Hn`, intake fields, or `first-response`), and retrieved official documentation (`ResearchSource` URLs).

Two architectural pillars enforce this grounding across the system:
1. **Receipts & Deterministic Pre-Indexing**: `AgentEvidence` (`lib/agent-evidence.ts`) hashes every tool output into a 20-hex SHA-256 `receiptId`, `buildRecordingIndex()` (`lib/harnesses/question-review/recording-indexer.ts`) pre-computes edit bursts, structural milestones, timeline phases, and canonical learner aliases (`U1..Un`, `H1..Hn`) in `<10ms`, and `computeVerifiedSubmissionFacts()` (`lib/harnesses/rating-attribution/facts.ts`) locks rubric grading to verified submission and timebox facts.
2. **Two-Stage Evidence Auditing & Progress-Gated Repair**: Before any coaching or reflection draft reaches the learner, `runEvidenceAuditRepairLoop()` (`lib/harnesses/evidence-auditor/repair-loop.ts`) executes **Stage A** deterministic hydration and invariant checks (`hydrateAndVerifyCandidate()` in `<5ms`, zero LLM calls) followed by **Stage B** bounded-tool auditing (`compactAuditPayload()` + `postProcessStatefulAudit()` with anti-moving-goalpost and elementary-stdlib filters). If repairs stall (`nonDecreasingStalls >= 2` or repeated `issueFingerprint` multisets), the loop fails closed while persisting `PendingReflectionDraft` checkpoints for resume.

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

- [[features/assessment-and-recording|Assessment and Recording]] — [[components/assessment-and-recording/event-recorder-and-clock|Event Recorder and Clock]] (`lib/recording.ts`, `lib/assessment-time.ts`) establishes the immutable event stream (`applyEdits`, `replay`, `sameEvent`), checkpoint snapshots every 50 `seq`, and pause-excluded `solvingTime` / `timedEvidence`. [[components/assessment-and-recording/attempt-api-and-lifecycle|Attempt API and Lifecycle]] (`app/api/attempts/[id]/route.ts`) verifies `replay(attempt, job.seq)` SHA-256 parity on judge submissions, and `publicAttempt()` / `acceptedSubmission()` enforce anti-spoiler redaction and verified completion.
- [[features/coaching-and-reflection|Coaching and Reflection]] — [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]] runs a private 3-stage forensic review (`question-generation` -> parallel `question-analysis` -> `question-judgment`, bounded `round < 2`) where `receipt-validator.ts` (`resolveLearnerQuoteMatch`, `sanitizeTechnicalClaimsForReview`, `sanitizeStageAnswers`, `sanitizeStageJudgment`) blocks assistant-quote fabrication and forces `accept`/`qualify` verdicts to cite real sequences or learner quotes. [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]] (`lib/reflection.ts`, `lib/reflection-service.ts`, `lib/reflection-coach-sdk.ts`) enforces verbatim citations, `baselineCorrection` guards on `"ready"` revisions, `PendingReflectionDraft` 15-minute recovery, and `ReflectionDraftBuilder.check_draft()`. [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]] (`lib/coaching.ts`) locks an immutable `FIRST_RESPONSE` and validates verbatim learner quotes in `validateUnderstanding()`.
- [[features/agent-runtime-and-harness|Agent Runtime and Harness]] — [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]] (`lib/agent-evidence.ts`) records `AgentEvidence` snapshots and `ResearchBundle` sources, and `ResearchSources` (`components/research-sources.tsx`) filters external links via `citationUrl()` allowlists. [[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]] (`lib/harnesses/evidence-auditor/`) runs Stage A `hydrateAndVerifyCandidate()` (sequence auto-hydration, `[0, 0]` range checks, verbatim citation checks, unsolved `status="ready"` gate) and Stage B `postProcessStatefulAudit()` (anti-goalpost pass-2+ downgrades, elementary vs. versioned API claim checks) inside `runEvidenceAuditRepairLoop()`.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — [[components/ratings-memory-and-prescription/rating-attribution-harness|Rating Attribution Harness]] (`lib/harnesses/rating-attribution/facts.ts`) prevents LLM grading drift via `computeVerifiedSubmissionFacts()` and `clampRubricRow()` (enforcing Row 1 on manual outside help, `>= 5` on out-of-timebox attempts, and `2` vs `3` on wrong-submit counts), while [[components/ratings-memory-and-prescription/learner-memory-store|Learner Memory Store]] (`lib/learner-memory.ts`) ties skill evidence to attempt IDs/epochs and routes coach-suggested preferences through `"proposed"` consent state.

## Key decisions & contracts
- [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]] — Explains why Cue2Code retained the unified harness + deterministic Stage A/B evidence auditing pipeline for production turns while keeping the Python Coach SDK scoped to evals.
- [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]] — Defines the shared runner options, `AgentEvidence` receipt contract, and Stage A/B audit loop boundaries.
- [[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]] — Defines the immutable event, checkpoint, pause, and judge-verification invariants that ground all downstream evidence.
