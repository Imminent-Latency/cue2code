---
type: decision
status: accepted
date: 2026-12-05
related_features:
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/agent-eval-suite]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/ratings-memory-and-prescription]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Unified Harness Over SDK Rollout"
summary: "Reject global Python SDK rollout (NO-GO globally; retain --harness=sdk only as an explicit eval/opt-in path in lib/harnesses/reflection-turn/orchestrator.ts) and adopt a modular TypeScript Unified Agent Harness (lib/harness/ + lib/harnesses/) anchored by a two-stage deterministic + stateful Evidence Auditor."
---

# Decision: Chose Unified Harness Over SDK Rollout

> [!abstract] At a glance
> Trace forensics showed that ~85% of reflection failures stemmed from blind LLM auditing and serial tool coupling rather than the TypeScript coach loop itself. Cue2Code kept `--harness=sdk` as an eval-only opt-in and extracted `lib/harness/` and `lib/harnesses/` around a two-stage deterministic and stateful Evidence Auditor.

## Status
**Accepted**

## Context
Cue2Code's 10 LLM workflows originally ran through a coupled TypeScript monolith (`lib/agents.ts`, 3,528 lines; `lib/openai-compat-runtime.ts`, 1,317 lines) alongside an experimental Stage-C Python REPL coach (`lib/reflection-coach-sdk.ts`, 2,262 lines, executed via the `pydantic-monty` sandbox). Two questions had to be decided based on empirical trace forensics (`UNIFIED_AGENT_HARNESS_ARCHITECTURE.md`) and paired Stage-B vs. Stage-C evaluation benchmarks (`STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md`):

1. **Should the Python REPL SDK (`--harness=sdk`) replace the Classic reflection coach globally?**
   - **SDK single-turn gains**: Eliminated `response-validation` (`56 → 0`) and `invalid-json` (`6 → 0`) errors across 8 Ollama Cloud models (`88` cells, `32` rollouts) with lift on 6 compatible models (`13.3% → 38.3%`, McNemar `p = 0.0026`).
   - **SDK gate failures**: Overall warm single-turn lift (`17.5% → 28.8%`, `p = 0.1360`) and `justifiedReady` (`2/32 → 3/32`) missed `p < 0.05`, while `ollama/beam` (`5/10 → 0/10`), `prematureReady` (`0/32 → 1/32` on `gpt-oss:120b`), latency, and token cost regressed.
2. **Where was the actual platform bottleneck?**
   - SQL forensics across 5 trace databases revealed that **~85% of post-schema failures in both Classic and SDK came from coupled harness and auditor defects**, not from the absence of a Python REPL:
     - `156 / 179` Classic audits and `236 / 276` SDK audits were rejected by the stateless blind LLM Evidence Auditor.
     - `92 / 131` (`70.2%`) multi-pass failures raised brand-new `(kind, domain)` moving-goalpost issues on Pass 2+.
     - `120 / 199` (`60.3%`) missing-evidence issues were `technicalClaims` tax (113/120 rejecting valid replies over elementary JDK facts like `Integer.min` or `PriorityQueue.add`).
     - `supplyMissing()` rescued only `2 / 377` (`0.5%`) cases because mixed issue batches aborted auto-supply.
     - Serial tool execution, hard `32`-snapshot/`14`-research-call caps, live reflection turns forced to author offline debrief artifacts (`summary`, `moments`, `exercise`), and accidental attachment of research/audit tools to lightweight workflows (`coachPrescription()`, `answerJavaReference()`) compounded latency and failures.

## Decision
**Reject global Python SDK rollout** (`NO-GO` globally; retain `--harness=sdk` only as an explicit eval/opt-in path in `lib/harnesses/reflection-turn/orchestrator.ts`) and **adopt a modular TypeScript Unified Agent Harness (`lib/harness/` + `lib/harnesses/`) anchored by a two-stage deterministic + stateful Evidence Auditor**:

- **Layer 1 (`lib/harness/`)**: Shared `ModelTransport`, `ToolSpec` (`"read-only-parallel"` vs. `"stateful-serial"` barriers), `dispatchToolBatch()` (bounded `Promise.allSettled` up to `maxConcurrentTools = 8` + two-pass `enforceBatchPayloadBudget` at `40_000` bytes), `RoundBudgetGuard` (capping LLM round-trips instead of individual read calls), and SHA-256 `ReceiptLedger`.
- **Layer 2 (`lib/harnesses/evidence-auditor/`)**:
  - **Stage A (`hydrateAndVerifyCandidate`)**: `<5ms`, zero-LLM deterministic pre-verifier that auto-hydrates referenced `seq` snapshots (`extractReferencedSequences`), checks range/job invariants, verifies verbatim learner quotes (`messageId` + substring), and short-circuits deterministic errors (`maxDeterministicRepairs = 2`) before spending an LLM audit call.
  - **Stage B (`lib/harnesses/evidence-auditor/auditor.ts`, `lib/harnesses/evidence-auditor/tools.ts`, `AUDITOR_MAX_ROUNDS = 3`)**: Stateful auditor (`replay_seq`, `diff_seqs`, `read_jobs`, `verify_trace_math`, `blocking`/`advisory`) paired with `postProcessStatefulAudit()` to exempt `isElementaryTechnicalFact`, downgrade debrief fields, and block moving goalposts (`changedFields`).

> [!info]- Details: SDK benchmark metrics and runtime bounds
> - SDK paired benchmarks used fixed `gpt-6.2-sol` single-shot audit; `ollama/beam` emitted native `tool_calls` with empty plain-text REPL content; latency rose `p50 = 35.3s → 64.7s` / `p95 = 82.4s → 110.7s` and rollout tokens per `justifiedReady` rose `+42%` (`2.38M → 3.38M`).
> - `verify_trace_math` runs in an isolated Monty arithmetic sandbox inside Stage B.
  - **Progress-Gated Outer Repair Loop (`runEvidenceAuditRepairLoop`)**: Enforces `maxLocalValidationRepairs = 1`, `maxDeterministicRepairs = 2`, `maxAuditRepairs = 4`, up to `2` free `supplyMissing()` passes, fail-closed stall detection (`sameFingerprintSet` or `nonDecreasingStalls >= 2`), and `PendingReflectionDraft` checkpointing (`15 * 60_000` ms TTL).
- **Decoupled Domain Harnesses (`lib/harnesses/`)**:
  - Split live `reflection-turn` (`message`, `status`, `focus`, `checks`, lightweight `development`) from async/lazy `debrief-synthesizer` (`summary`, `strengths`, `gaps`, `moments`, `exercise`).
  - Keep `question-review` as a 3-stage anti-anchoring pipeline (`Plan -> Parallel Analyze -> Independent Judge`) with upfront `RecordingIndexer` and immediate receipt checks.
  - Replace LLM audit on `reference-help` with a deterministic `<5s` URL-receipt + rule-based anti-spoiler guard.
  - Extract dedicated harnesses for `focused-coach`, `solving-chunks`, `rating-attribution`, and `prescription-steerer` without accidental research/audit tool attachment.

```mermaid
flowchart TD
    ORCH[reflection-turn-orchestrator] -->|default classic| HAR[unified-harness-dispatcher]
    ORCH -->|explicit eval opt-in| SDK[reflection-notebook-sandbox]
    HAR --> HYD[Stage A: EvidenceHydrator]
    SDK --> HYD
    HYD -->|deterministic block| REP[Coach Repair]
    HYD -->|clean| AUD[Stage B: Stateful Auditor maxRounds=3]
    AUD --> POST[Anti-Goalpost and Stdlib Post-Filter]
    POST -->|ok| PASS[Approved Output]
    POST -->|progress gate| REP
    ORCH -->|warmup or lazy| DEB[debrief-synthesizer]
    class ORCH,HAR,SDK,HYD,AUD,DEB internal-link;
```

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|-------------|------|------|--------------|
| Global rollout of Stage-C Python SDK (`lib/reflection-coach-sdk.ts`) | Eliminated `response-validation` (`56 → 0`) and `invalid-json` (`6 → 0`) failures; `2.9×` lift on 6 compatible HTTP models (`13.3% → 38.3%`, `p = 0.0026`) | Failed pre-registered `p < 0.05` overall lift (`p = 0.1360`); broke `ollama/beam` (`5/10 → 0/10`); regressed `prematureReady` (`0/32 → 1/32`), latency (`p50` `35.3s → 64.7s`), and rollout tokens (`+42%`); still suffered `236/276` auditor rejections | Directly failed Stage-C §7 Go/No-Go criteria (`STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md`); replacing the coach did not fix the underlying Evidence Auditor or tool-batching bottlenecks |
| Keep the `lib/agents.ts` monolith and tune prompts only | Zero architectural refactoring | Preserves duplicate inline audit loops in Codex/ACP runtimes, `70.2%` Pass-2+ moving goalposts, `0.5%` `supplyMissing()` rescue rate, serial tool calls, and accidental attachment of research tools to `prescription`/`reference-help` | Trace forensics proved the failures were structural harness bugs, not prompt phrasing |
| Remove the Evidence Auditor completely to boost speed | Lowest latency and zero false-positive rejections | Allows fabricated learner quotes, out-of-bounds `seq` citations, contradicted judge verdicts, and `prematureReady` coaching failures to reach the learner | Violates Cue2Code's evidence-backed coaching invariant; Stage A deterministic checks + two-tier stateful Stage B eliminate false positives without dropping verification |

## Consequences
- **Production default preserved with targeted SDK opt-in**: Classic reflection remains the production default, while `evalOpts?.harness === "sdk"` remains selectable in `lib/harnesses/reflection-turn/orchestrator.ts` and `tools/coaching-model-eval.ts` for compatible models once `prematureReady` calibration is tightened.
- **Dedicated `auditor` settings slot & eval modes**: `AgentSettings` adds an explicit `auditor` feature slot (`lib/agent-settings.ts`), and the eval suite gains isolated `--mode=auditor`, `--mode=question-review`, `--mode=reference-help`, `--mode=debrief`, and `--mode=rating` benchmarks.
- **Strangler migration surface**: `lib/agents.ts` delegates runtime orchestration to `lib/harness/` and `lib/harnesses/` slices while maintaining backward compatibility for callers and existing persisted `Evaluation` records (`isDebriefReady()` handles both inline legacy debriefs and async `debriefStatus: "ready"`).

## Related Documentation
- [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]
- [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]
- [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
- [[components/agent-runtime-and-harness/unified-harness-dispatcher|Unified Harness Dispatcher]]
- [[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]]
- [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]]
- [[components/coaching-and-reflection/debrief-synthesizer|Debrief Synthesizer]]
- [[references/imported/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION|Stage-C SDK Pilot Results and Recommendation]]
- [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]
