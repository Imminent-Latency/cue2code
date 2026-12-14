---
feature: "[[features/agent-runtime-and-harness]]"
type: component
files:
  - lib/harnesses/evidence-auditor/auditor.ts
  - lib/harnesses/evidence-auditor/hydrator.ts
  - lib/harnesses/evidence-auditor/index.ts
  - lib/harnesses/evidence-auditor/repair-loop.ts
  - lib/harnesses/evidence-auditor/tools.ts
  - lib/harnesses/evidence-auditor/types.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
depends_on:
  - "[[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]"
  - "[[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
related:
  - "[[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]"
  - "[[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]"
aliases:
  - "Evidence Auditor Harness"
summary: "Implements Cue2Code's two-stage, progress-gated verification and repair pipeline: Stage A deterministic pre-verification and sequence hydration (hydrator.ts), Stage B bounded-tool stateful LLM auditing with payload compaction and anti-goalpost safeguards (auditor.ts, lib/harnesses/evidence-auditor/tools.ts, lib/harnesses/evidence-auditor/types.ts), and the cross-runtime repair loop (repair-loop.ts)."
---

# Evidence Auditor Harness

> [!abstract] At a glance
> Stage A (`hydrateAndVerifyCandidate`) auto-hydrates referenced `seq` numbers and checks quote, bounds, and unsolved-ready invariants in under 5ms without an LLM call. Clean drafts enter Stage B (`auditor.ts`), where bounded tools and deterministic anti-goalpost and stdlib filters gate repairs inside `runEvidenceAuditRepairLoop()`.

## Responsibility
Implements Cue2Code's two-stage, progress-gated verification and repair pipeline: Stage A deterministic pre-verification and sequence hydration (`hydrator.ts`), Stage B bounded-tool stateful LLM auditing with payload compaction and anti-goalpost safeguards (`auditor.ts`, `lib/harnesses/evidence-auditor/tools.ts`, `lib/harnesses/evidence-auditor/types.ts`), and the cross-runtime repair loop (`repair-loop.ts`).

## Architecture & Repair Flow

```mermaid
flowchart TD
    DRAFT[Candidate Draft] --> VAL["normalizeOutput / validateOutput / finishResearch"]
    VAL -->|local error| REP1["Coach Repair (max 1)"]
    VAL -->|valid| HYD["Stage A: hydrateAndVerifyCandidate"]
    HYD -->|blocking issues| REP2["Coach Repair (max 2) - bypass Stage B"]
    HYD -->|clean| COMP["compactAuditPayload + invokeAuditor (maxRounds=3)"]
    COMP --> POST["postProcessStatefulAudit (anti-goalpost & stdlib filters)"]
    POST -->|ok=true| DONE[Verified Output + ResearchBundle]
    POST -->|missing recording seqs| SUP["supplyMissing (up to 2x, no coach turn)"]
    SUP --> HYD
    POST -->|blocking issues| GATE["Progress Gate (shrink or shift check)"]
    GATE -->|stalled / max 4| FAIL[evidenceAuditError]
    GATE -->|progress| REP3["onAuditFailed checkpoint -> invokeRepair"]
    REP1 --> VAL
    REP2 --> VAL
    REP3 --> VAL
    class DRAFT,HYD,COMP,POST,GATE,DONE internal-link;
```

## Internal Logic

### Stage A: Deterministic Hydrator (`lib/harnesses/evidence-auditor/hydrator.ts`)
- **`hydrateAndVerifyCandidate()`** runs in <5ms with zero LLM calls:
  1. **Sequence Auto-Hydration**: Scans `focus`, `checks.*.recordingEvidence`, `development.approaches/revisits`, `evaluation.moments`, `evaluation.strengths/gaps`, and `seq #N` text via `extractReferencedSequences()`, hydrating in-bounds sequences into `AgentEvidence` so Stage B never rejects over omitted `read_evidence` calls.
  2. **Recording Bounds & Range Invariants**: Allows sequence `0` as initial/final snapshot in checks/focus, but blocks out-of-bounds sequences (`< 0`, `> attempt.lastSeq`, or absent from `attempt.events`), `focus.startSeq > focus.endSeq`, and `[0, 0]` zero-width ranges on `recorded` approaches when `attempt.lastSeq > 0`.
  3. **Verbatim Quote & Check Status Verification**: Indexes learner messages and aliases (`buildAttemptLearnersMap`, `buildAttemptLearnerAliases`, intake fields, `attempt.followup.answer`, and context conversation) plus assistant IDs. Blocks quotes attributed to assistant messages (`fabricated-citation`), unknown `messageId`s, non-verbatim quotes, `"explained"` checks with zero citations, and `"inferred"` checks lacking `recordingEvidence`.
  4. **Unsolved Attempt Gate**: Blocks `status="ready"` paired with `checks.approach.status === "inferred"` unless `hasAcceptedSubmission(attempt)` is true.
  5. **Assistance Verification**: Validates `assistanceIds` against `referenceEvidence(attempt)`.

### Stage B: Compact Stateful Auditor & Deterministic Post-Processing (`auditor.ts`, `lib/harnesses/evidence-auditor/types.ts`, `lib/harnesses/evidence-auditor/tools.ts`)
- **Payload Compaction (`compactAuditPayload`)**: Shrinks reflection audit payloads by replacing raw JSON schemas with `COMPACT_CANDIDATE_ENUMS` and property-key stubs, filtering `context` to `CONTEXT_HIGH_SIGNAL_KEYS` (truncating `problem.description` to 1200 chars and `questionReview` answers to 350 chars), and keeping full doc excerpts only for cited `technicalClaims`.
- **Bounded Auditor Tools (`lib/harnesses/evidence-auditor/tools.ts`, `AUDITOR_MAX_ROUNDS = 3`)**: `createAuditorTools(attempt, evidence)` exposes `replay_seq` (1–8 seqs), `diff_seqs` (1–6 pairs via `simpleLineDiff`, capped at 120 lines), `read_jobs` (`all | run | submit`), and `verify_trace_math` (`runAuditorTraceMath` in an isolated native Monty sandbox with 32KB `CollectString`).
- **Two-Tier Normalization (`lib/harnesses/evidence-auditor/types.ts`)**: `normalizeAuditResultV2()` accepts both V2 (`severity`, `fieldPath`, `repairHint`, `priorResolutions`) and V1 `{ ok, issues }` shapes (defaulting omitted `severity` to `"blocking"`), fingerprints issues via `issueFingerprint()`, and computes `diffCandidateFields()` between draft revisions.
- **Deterministic Post-Processing (`postProcessStatefulAudit`)**:
  1. Downgrades `missing-evidence` / `technical` issues on elementary stdlib/Big-O facts (`isElementaryTechnicalFact`), while preserving blocks on non-trivial versioned APIs (`isNonTrivialVersionedApi`: Java 21–25, C++20/23/26, `SequencedCollection`, `std::views`/`std::expected`/`std::mdspan`, overloads/throws).
  2. Downgrades issues on unrendered debrief fields (`evaluation.moments`, `evaluation.exercise`, `exercise`, `evaluation.summary`, and `missing-evidence` on `strengths`/`gaps`) unless citing out-of-bounds sequences.
  3. **Anti-Moving-Goalpost Filter (Pass 2+)**: Downgrades brand-new blocking issues on fields untouched in `changedFields` (`isFieldChanged`, `normalizeFieldFamily`) to `"advisory"` (`goalpostDowngraded: true`).

### Cross-Runtime Repair Loop (`lib/harnesses/evidence-auditor/repair-loop.ts`)
- **`runEvidenceAuditRepairLoop()`** enforces `maxLocalValidationRepairs = 1`, `maxDeterministicRepairs = 2`, and `maxAuditRepairs = 4`:
  - Short-circuits Stage B whenever Stage A finds deterministic blocking issues.
  - Grants `finalAuditAllowanceMs` when `totalTimeoutMs >= 30_000` so an audit near deadline can still finish.
  - Auto-hydrates missing `recording` sequences via `retrievedEvidence.supplyMissing()` up to `missingSupplies < 2` without consuming a coach repair turn.
  - **Progress Gate**: Fails closed (`evidenceAuditError()`) if the blocking `issueFingerprint` multiset repeats (`sameFingerprintSet`) or fails to shrink across 2 consecutive repair rounds (`nonDecreasingStalls >= 2`).
  - Fires `onAuditFailed` (allowing callers to persist `PendingReflectionDraft` checkpoints) and calls `grantRecoveryAllowance(4)` before each `invokeRepair()`.

## Relationships
- **Depends on**: [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]] (`agent-evidence`), [[features/coaching-and-reflection|Coaching and Reflection]] (`reflection`, `reflection-notebook`), [[features/assessment-and-recording|Assessment and Recording]] (`recording`, `assessment-time`)
