---
type: concept
related_features:
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/ratings-memory-and-prescription]]"
  - "[[features/agent-eval-suite]]"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Unified Agent Harness Pipeline"
summary: "Cue2Code's Unified Agent Harness Pipeline replaces a monolithic lib/agents.ts orchestration layer (which previously suffered from serial tool round-trips, moving-goalpost audits, unrendered debrief bloat inside live turns, and accidental tool/audit attachment to zero-tool workflows) with a clean three-layer architecture documented in Unified Agent Harness Architecture."
---

# Unified Agent Harness Pipeline

## What it is
Cue2Code's **Unified Agent Harness Pipeline** replaces a monolithic `lib/agents.ts` orchestration layer (which previously suffered from serial tool round-trips, moving-goalpost audits, unrendered debrief bloat inside live turns, and accidental tool/audit attachment to zero-tool workflows) with a clean three-layer architecture documented in [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]:

1. **Layer 1 — Shared `HarnessCore` (`lib/harness/`)**: Provides transport-agnostic contracts (`ModelTransport`, `ToolSpec`, `RoundBudget`), span-partitioned tool batching via `dispatchToolBatch()` (`read-only-parallel` spans up to `maxConcurrentTools = 8` interleaved with `stateful-serial` ordering barriers and a two-pass 40 KB UTF-8 `enforceBatchPayloadBudget`), `RoundBudgetGuard` round/wall-clock enforcement (`maxRounds = 10`, `maxCallsPerRound = 24`), and SHA-256 `ReceiptLedger` hashing.
2. **Layer 2 — Scoped Domain Harnesses (`lib/harnesses/*/`)**: Isolates each LLM workflow behind an explicit tool allowlist, tailored system policy, structured Zod schema, deterministic pre/post-checks, and an explicit settings/audit profile—eliminating accidental research tools or slow LLM audits on lightweight or time-sensitive tasks.
3. **Layer 3 — 8-Mode Eval Gates (`tools/coaching-model-eval.ts`, `tools/evals/*`)**: Validates every extracted harness slice (`auditor`, `question-review`, `reference-help`, `debrief`, `rating`, plus `opening`, `checkpoint`, `rollout`) against deterministic pass gates, binary rubrics, and McNemar paired comparisons before shipping.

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

- [[features/agent-runtime-and-harness|Agent Runtime and Harness]] — [[components/agent-runtime-and-harness/unified-harness-dispatcher|Unified Harness Dispatcher]] (`lib/harness/dispatcher.ts`, `lib/harness/receipts.ts`, `lib/harness/round-guard.ts`, `lib/harness/types.ts`) implements Layer 1 parallel/serial tool execution, budget guards, and receipts; [[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]] (`lib/harnesses/evidence-auditor/`) extracts Stage A `hydrateAndVerifyCandidate()` and Stage B `compactAuditPayload()` + `postProcessStatefulAudit()` + `runEvidenceAuditRepairLoop()` behind a dedicated `auditor` settings slot. [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]] (`lib/agents.ts`) retains a thin legacy-compatible facade re-exporting all extracted harnesses.
- [[features/coaching-and-reflection|Coaching and Reflection]] — Splits live reflection from offline synthesis: [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]] (`lib/harnesses/reflection-turn/`) runs slim live turns (`message`, `status`, `focus`, `checks`, `development`), [[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]] (`lib/harnesses/debrief-synthesizer/`) generates `summary`, `strengths`, `gaps`, `moments`, and `exercise` asynchronously or on demand, [[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]] (`lib/harnesses/question-review/`) adds `<10ms` `buildRecordingIndex()` + immediate `receipt-validator.ts` sanitization across 3 anti-anchoring stages, and [[components/coaching-and-reflection/focused-coaching-loop|Focused Coaching Loop]] (`lib/harnesses/focused-coach/`) manages post-debrief conceptual practice (`lib/harnesses/solving-chunks/` handles mid-attempt background segmentation).
- [[features/promptbook-reference-help|Promptbook Reference Help]] — [[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]] (`lib/harnesses/reference-help/`) replaces LLM evidence auditing with parallel `prefetchReferenceDocs`, deterministic `classifySpoilerRequest` / `scanAnswerForSpoilers`, and strict `verifyReferenceReceipts` URL ownership (`MAX_TOOL_ROUNDS = 2`, `MAX_TOOL_CALLS_PER_TURN = 4`).
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — [[components/ratings-memory-and-prescription/rating-attribution-harness|Rating Attribution Harness]] (`lib/harnesses/rating-attribution/`) and [[components/ratings-memory-and-prescription/prescription-steerer|Prescription Steerer]] (`lib/harnesses/prescription-steerer/`) execute as zero-tool (`maxToolRounds: 0`, `disableResearch: true`, `skipEvidenceAudit: true`) harnesses backed by deterministic fact clamping and anti-spoiler rewrites.
- [[features/agent-eval-suite|Agent Eval Suite]] — [[components/agent-eval-suite/cli-eval-runners|CLI Eval Runners]] (`tools/coaching-model-eval.ts`, `tools/evals/*`) and [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]] (`lib/eval-suite-store.ts`) score all 8 harness modes against production readiness gates and feed live performance hints into the Settings UI.

## Key decisions & contracts
- [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]] — Why Cue2Code adopted the strangler-extracted unified harness rather than replacing all workflows with the Python Coach SDK.
- [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]] — Defines `ModelTransport`, `ToolSpec` (`read-only-parallel` vs. `stateful-serial`), `RoundBudget`, `ReceiptLedger`, and the `EvidenceAuditor` repair contract.
- [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]] — Original empirical forensics and Q1–Q10 locked design specification for Phases 1–5.
