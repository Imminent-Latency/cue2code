---
type: concept
related_features:
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/ratings-memory-and-prescription]]"
  - "[[features/agent-eval-suite]]"
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Unified Agent Harness Pipeline"
summary: "Cue2Code's three-layer harness architecture replaces the monolithic lib/agents.ts loop with shared dispatch, isolated domain harnesses, and 8-mode eval readiness gates."
---

# Unified Agent Harness Pipeline

> [!abstract] At a glance
> Layer 1 handles parallel/serial tool dispatch, round budgets, and hashed receipts across model transports. Layer 2 isolates each AI workflow behind an explicit tool list and audit profile, validated by Layer 3 eval gates before shipping.

## What it is
Cue2Code's **Unified Agent Harness Pipeline** replaces the monolithic `lib/agents.ts` layer with a three-layer architecture documented in [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]:

1. **Layer 1 — Shared `HarnessCore` (`lib/harness/`)**: Supplies `ModelTransport`, `ToolSpec`, `RoundBudget`, `dispatchToolBatch()` (`read-only-parallel` spans interleaved with `stateful-serial` barriers), `RoundBudgetGuard`, and SHA-256 `ReceiptLedger` hashing.
2. **Layer 2 — Scoped Domain Harnesses (`lib/harnesses/*/`)**: Isolates each LLM workflow with an explicit tool allowlist, system policy, Zod schema, pre/post-checks, and audit profile so zero-tool tasks skip research tools and slow audits.
3. **Layer 3 — 8-Mode Eval Gates (`tools/coaching-model-eval.ts`, `tools/evals/*`)**: Scores extracted slices against deterministic pass gates, binary rubrics, and McNemar paired comparisons prior to shipping.

> [!info]- Details: layer budgets and eval modes
> - `dispatchToolBatch()` runs `read-only-parallel` spans up to `maxConcurrentTools = 8` with a two-pass 40 KB UTF-8 `enforceBatchPayloadBudget`, while `RoundBudgetGuard` enforces `maxRounds = 10` and `maxCallsPerRound = 24`.
> - Validated eval modes cover `auditor`, `question-review`, `reference-help`, `debrief`, `rating`, `opening`, `checkpoint`, and `rollout`.

## Where it appears

```mermaid
graph LR
    CON[unified-agent-harness-pipeline] --> AR[agent-runtime-and-harness]
    CON --> COACH[coaching-and-reflection]
    CON --> PRH[promptbook-reference-help]
    CON --> RAT[ratings-memory-and-prescription]
    CON --> EVAL[agent-eval-suite]
    CON --> DEC[chose-unified-harness-over-sdk-rollout]
    CON --> INT[agent-harness-and-audit-contract]
    CON --> REF[UNIFIED_AGENT_HARNESS_ARCHITECTURE]
    AR --> UHD[unified-harness-dispatcher]
    AR --> AUD[evidence-auditor-harness]
    COACH --> QR[question-review-pipeline]
    COACH --> RTO[reflection-turn-orchestrator]
    COACH --> DEB[debrief-synthesizer]
    COACH --> FC[focused-coaching-loop]
    PRH --> RHH[reference-help-harness]
    RAT --> RAH[rating-attribution-harness]
    RAT --> STEER[prescription-steerer]
    EVAL --> CLI[cli-eval-runners]
    class CON,AR,COACH,PRH,RAT,EVAL,DEC,INT,REF,UHD,AUD,QR,RTO,DEB,FC,RHH,RAH,STEER,CLI internal-link;
```

- [[features/agent-runtime-and-harness|Agent Runtime and Harness]]: [[components/agent-runtime-and-harness/unified-harness-dispatcher|Unified Harness Dispatcher]], [[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]], and [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]] deliver Layer 1 dispatch, Stage A/B auditing, and legacy facade re-exports.
- [[features/coaching-and-reflection|Coaching and Reflection]]: [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]], [[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]], [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]], and [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]] separate live turns, debriefs, review stages, and focused coaching.
- [[features/promptbook-reference-help|Promptbook Reference Help]]: [[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]] pairs `prefetchReferenceDocs` with deterministic spoiler checks and `verifyReferenceReceipts` (`MAX_TOOL_ROUNDS = 2`, `MAX_TOOL_CALLS_PER_TURN = 4`).
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]: [[components/ratings-memory-and-prescription/rating-attribution-harness|Rating Attribution Harness]] and [[components/ratings-memory-and-prescription/prescription-steerer|Prescription Steerer]] run zero-tool (`maxToolRounds: 0`) harnesses with deterministic clamping.
- [[features/agent-eval-suite|Agent Eval Suite]]: [[components/agent-eval-suite/cli-eval-runners|CLI Eval Runners]] and [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]] score all 8 harness modes and publish Settings hints.

> [!info]- Details: extracted harnesses and files
> - `lib/harness/dispatcher.ts`, `lib/harness/receipts.ts`, `lib/harness/round-guard.ts`, `lib/harness/types.ts`: parallel/serial dispatch, guards, receipts; `lib/harnesses/evidence-auditor/` runs Stage A `hydrateAndVerifyCandidate()` and Stage B `compactAuditPayload()` + `postProcessStatefulAudit()` + `runEvidenceAuditRepairLoop()` behind the `auditor` settings slot; `lib/agents.ts` retains legacy re-exports.
> - `lib/harnesses/reflection-turn/`: slim live turns (`message`, `status`, `focus`, `checks`, `development`); `lib/harnesses/debrief-synthesizer/`: async `summary`, `strengths`, `gaps`, `moments`, `exercise`; `lib/harnesses/question-review/`: `<10ms` `buildRecordingIndex()` + `receipt-validator.ts`; `lib/harnesses/focused-coach/`: post-debrief practice; `lib/harnesses/solving-chunks/`: background segmentation.
> - `lib/harnesses/reference-help/`: `classifySpoilerRequest`, `scanAnswerForSpoilers`, URL ownership checks.
> - `lib/harnesses/rating-attribution/`, `lib/harnesses/prescription-steerer/`: `disableResearch: true`, `skipEvidenceAudit: true`, anti-spoiler rewrites.
> - `lib/eval-suite-store.ts`: readiness gates feeding `AgentSettings`.

## Key decisions & contracts
- [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]]: explains choosing the strangler-extracted unified harness over the Python Coach SDK for production workflows.
- [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]: defines `ModelTransport`, `ToolSpec` (`read-only-parallel` vs. `stateful-serial`), `RoundBudget`, `ReceiptLedger`, and `EvidenceAuditor`.
- [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]: original forensics and Q1–Q10 specification for Phases 1–5.
