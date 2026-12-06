---
type: reference
original_path: "docs/UNIFIED_AGENT_HARNESS_ARCHITECTURE.md"
doctrack_version: "3.0.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/claude
---
# Unified Agent Harness Architecture Blueprint

**Status:** Locked Blueprint (Decisions Q1–Q10 & Review Clarifications R1–R4 Resolved — Ready for Phase 1)  
**Worktree:** `/Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals` (branch `feat/agent-evals`)  
**Related Docs:**
- [AGENT_EVALS_DESIGN.md](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/docs/AGENT_EVALS_DESIGN.md)
- [PYTHON_COACH_SDK_DESIGN.md](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/docs/PYTHON_COACH_SDK_DESIGN.md)
- [STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/docs/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md)

---

## 1. Executive Summary

Our platform currently runs 10 distinct LLM workflows through a monolithic orchestration layer in [lib/agents.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts) (`3,528` lines), backed by [lib/openai-compat-runtime.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/openai-compat-runtime.ts) (`1,317` lines), [lib/reflection-coach-sdk.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/reflection-coach-sdk.ts) (`2,262` lines), and [lib/agent-evidence.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agent-evidence.ts) (`214` lines). Empirical forensics across five real Stage-B and Stage-C evaluation trace databases plus full codebase inspection revealed that most user-visible failures and cold-start timeouts stem from **coupled harness flaws**, not raw model inability:

1. An overly strict, stateless, blind LLM Evidence Auditor rejecting valid replies over trivial JDK facts and hidden debrief fields (`92 / 131 = 70.2%` moving-goalpost Pass-2+ rejections; `113 / 120` technical-claim false positives).
2. Near-zero yield from post-hoc evidence auto-supply (`2 / 377 = 0.5%` immediate rescue rate across all traced runs).
3. Serial tool execution ([lib/openai-compat-runtime.ts#L948-L980](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/openai-compat-runtime.ts#L948-L980)) and brittle per-call caps (`32` snapshots / `14` research calls) burning latency and LLM rounds.
4. One overloaded `reflect()` live turn forced to emit conversation prose *and* offline debrief artifacts (`summary`, `strengths`, `gaps`, `moments`, `exercise`).
5. Accidental attachment of Java/C++ research tools and full evidence auditing to lightweight scheduling and lookup workflows ([lib/prescription.ts#L954-L972](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/prescription.ts#L954-L972), [lib/agents.ts#L1159-L1164](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L1159-L1164)).

This blueprint defines a **three-layer Unified Agent Harness Architecture** — `HarnessCore` + `ModelTransport`, dedicated per-workflow `Domain Harnesses` with scoped tools, and a `Layered Eval Pyramid` wired into the Eval Suite UI (`?view=evals`) — along with an incremental strangler migration plan.

### Locked Design Decisions Summary (Q1–Q10)

| # | Decision Area | Locked Choice |
|---|---|---|
| **Q1** | **Rollout Strategy** | **Incremental strangler pattern:** define the shared `HarnessCore` + `ModelTransport` contract first, extract **Evidence Auditor + `--mode=auditor` eval** first, then migrate Question Review, Reference Help, Reflection/Debrief split, and Rating/Prescription one slice at a time behind eval gates. |
| **Q2** | **Auditor Verification & Parallel Tool Batching** | **Deterministic `EvidenceHydrator` (`<5ms`) + bounded read-only Auditor tools (`maxRounds: 3`, NOT 3 individual calls).** Platform-wide rule: limit **tool-calling rounds** (LLM round-trips), execute **read-only tool batches in parallel** (`Promise.allSettled`) with per-batch output/payload budgets, and keep stateful tools (e.g., Monty REPL cells) ordered. |
| **Q3** | **Severity Tiers & Stateful Pass-2+ Auditing** | Two severity tiers: **`blocking`** (only learner-facing `message` factual/math errors, `status` `prematureReady`, check attribution, fabricated quotes/IDs) vs. **`advisory`** (logged to trace + Eval Suite UI, never fails delivery: unrendered `moments`/`exercise` wording, optional `assistanceIds`, elementary stdlib/Big-O facts). Pass 2+ is **stateful** (verifies prior blocking fixes + newly introduced blocking errors only; zero moving goalposts). |
| **Q4** | **Coach ↔ Auditor Repair Loop** | **Progress-gated outer repair loop** (hard cap `4` repairs, stop on `2` consecutive stalls/unchanged blocking fingerprints or deadline, fail closed saving `pendingDraft` for one-click retry) + optional in-loop `check_draft()` inside the Python SDK REPL. |
| **Q5** | **Reflection Turn vs. Debrief Split** | **Full split:** live `reflection-turn` outputs ONLY `message`, `status`, `focus`, `checks`, and lightweight `development` updates (`approaches`/`revisits`); async/lazy `debrief-synthesizer` populates `summary`, `strengths`, `gaps`, `moments`, and `exercise` after the turn or lazily on `ready` / Focused Learning entry. |
| **Q6** | **Question Review Architecture** | **Keep all 3 epistemic stages** (`Plan -> Parallel Analyze -> Independent Judge`) to preserve fresh-context anti-anchoring and mid-session detour discovery, fixing the harness around them (`RecordingIndexer` upfront, parallel read-only tool batches, immediate per-stage receipt validation/sanitization, `--mode=question-review` eval). Revisit 3-stage vs. 2-stage empirically once accurate quality grading is in place. |
| **Q7** | **Reference Help (Java/C++) Guard** | **Fast deterministic guard (`<5s` SLA, zero LLM audit call):** `LocalDocIndex` symbol resolver + cached official Javadoc/cppreference + parallel read-only fetch (`maxRounds: 2`) + strict URL receipt verification + lightweight rule-based anti-spoiler check, backed by an offline `--mode=reference-help` eval with adversarial spoiler probes. |
| **Q8** | **Production Auditor Model Slot** | Add a dedicated **`auditor`** feature slot to `AgentSettings` ([lib/agent-settings.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agent-settings.ts)), defaulting to the baseline/strong model (or matching `reflection` in Low preset), overridable in Custom UI and eval CLI (`--auditor`). |
| **Q9** | **Eval & Quality Grading Strategy** | **Layered Eval Pyramid + Checklist Rubrics:** deterministic ground-truth suites (`--mode=auditor`, `--mode=reference-help`, `--mode=question-review` reliability) paired with case-specific **binary checklist rubrics** and **position-swapped blind pairwise A/B grading** calibrated via optional human spot-labels in the Eval Suite UI (`?view=evals`), all emitting the unified `report.json` + `traces.sqlite` contract. |
| **Q10** | **Immediate Deliverable** | Write `docs/UNIFIED_AGENT_HARNESS_ARCHITECTURE.md` first and pause for review before starting Phase 1 implementation. |

---

## 2. Empirical Motivation & Forensic Audit of the Current Monolith

### 2.1 Codebase Monolith Coupling & Duplication

Direct inspection of the worktree shows the following structural bottlenecks:

1. **Duplicate inline evidence-audit loops in `lib/agents.ts`:** The exact same audit → `supplyMissing` → repair retry state machine is copy-pasted across `CodexRuntime` ([lib/agents.ts#L1477-L1580](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L1477-L1580)) and `AcpRuntime` ([lib/agents.ts#L2211-L2320](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L2211-L2320)), while [lib/reflection-coach-sdk.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/reflection-coach-sdk.ts) (`2,262` lines) adds a third Python REPL control loop around `agent().run(...)`.
2. **Accidental tool & audit attachment:** In [lib/agents.ts#L1159-L1164](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L1159-L1164), `researchActive` enables Java/C++ research tools and `technicalClaims` auditing unless callers explicitly pass `disableResearch: true` and `skipEvidenceAudit: true`:
   - `coachPrescription()` in [lib/prescription.ts#L954-L972](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/prescription.ts#L954-L972) omits both flags on `"planner"`, silently attaching research tools and evidence auditing to a short scheduling steer.
   - `answerJavaReference()` in [lib/agents.ts#L3485-L3528](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L3485-L3528) does not pass `skipEvidenceAudit: true`, risking a multi-second secondary LLM audit call inside a timed mid-assessment reference lookup.
3. **Serial tool execution & brittle snapshot caps:**
   - [lib/openai-compat-runtime.ts#L948-L980](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/openai-compat-runtime.ts#L948-L980) processes `for (const tc of normalizedCalls)` sequentially instead of running read-only tool batches concurrently (line `1269` handles text fallback loops).
   - [lib/agent-evidence.ts#L142](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agent-evidence.ts#L142) throws `"Recording lookup limit reached"` after `32` unique `seq` snapshots, while [lib/java-research.ts#L214](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/java-research.ts#L214) and [lib/cpp-research.ts#L220](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/cpp-research.ts#L220) cap total calls at `14` (extendable to `22`) regardless of whether calls are batched in one round.
4. **Live turn bloated with unrendered debrief fields:** [lib/reflection.ts#L40-L120](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/reflection.ts#L40-L120) requires every live turn to generate `evaluation.summary`, `strengths`, `gaps`, `moments`, and `exercise` (`skill`, `title`, `prompt`, `rubric`). Yet:
   - `evaluation.exercise` only renders in [components/focused-learning.tsx#L157-L159](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/focused-learning.tsx#L157-L159) and [#L540](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/focused-learning.tsx#L540), never in [components/reflection-workspace.tsx](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/reflection-workspace.tsx).
   - `evaluation.moments` is optional in the timeline and already falls back to deterministic `candidateMoments()` in [lib/timeline-markers.ts#L401](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/timeline-markers.ts#L401).
   - `ReflectionWorkspace`'s Takeaways tab ([components/reflection-workspace.tsx#L1194-L1265](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/reflection-workspace.tsx#L1194-L1265)) only reads `summary`, `strengths`, `gaps`, `development`, and `research` — and isn't even visible until switching off the live conversation tab.

### 2.2 Forensic Evidence Auditor Findings (5 Trace DBs)

SQL forensics across `.local/evals/stage-b-{opening,checkpoint}/traces.sqlite` and `.local/evals/stage-c-sdk-{opening,checkpoint,rollout}/traces.sqlite` established four failure mechanisms:

| Metric | Observed Trace Evidence | Root Cause in Current Design |
|---|---|---|
| **`supplyMissing()` rescue rate** | **`2 / 377` (`0.5%`)** (`>0` supplied `46` times; `163 / 175` missing-evidence passes skipped recovery) | [lib/agents.ts#L1557-L1567](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L1557-L1567) skips free re-check unless **100%** of issues in the pass are `missing-evidence:recording` with non-empty `sequences`. Mixed passes or technical/learner issues abort auto-supply completely. |
| **`technicalClaims` citation tax** | **`120 / 199` (`60.3%`)** missing-evidence issues were `domain: "technical"`; **`113 / 120`** rejected valid replies | Even strong models (`opus`, `gpt-6.2-sol`, `gpt-6.2-astra`) flagged trivial JDK facts (`Integer.min`, `Integer.MIN_VALUE`, `String.toCharArray`, `Math.ceilDiv`, `PriorityQueue.add`) when no `technicalClaims` receipt was attached. |
| **Moving-goalpost Pass-2+ rejections** | **`124 / 185` (`67.0%`)** rejected runs died at repair cap; **`92 / 131` (`70.2%`)** multi-pass failures raised a **brand-new `(kind, domain)` issue** on Pass 2/3 | Each audit pass runs **stateless** with zero memory of prior issues or diffs between draft v1 and v2; fixing Pass-1 feedback exposes Pass-2 nitpicks until the repair budget runs out. |
| **Blind Question-Review cold starts** | **`0 / 12`** Stock cold starts succeeded across Stage-B & Stage-C opening/checkpoint | [lib/question-review-runner.ts#L83](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/question-review-runner.ts#L83) throws late (`"Question review cited a source without a retrieval receipt"`) after 2+ minutes of work, compounded by missing upfront recording indexing and serial tool round-trips. |

---

## 3. Platform Agent Inventory & Target Unified Topology

Every LLM workflow on the platform gets an explicit harness home, scoped toolset, verification strategy, settings slot, and eval mode:

| # | Agent Workflow | Current Location | Primary Pain Points Today | Target Harness (`lib/harnesses/...`) | Scoped Tools | Verification Tier | Settings Slot | Eval Mode | Migration Phase |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Evidence Auditor** | Inline in [agents.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L1499) + [agent-evidence.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agent-evidence.ts) | Blind, stateless, `70.2%` moving goalposts, blocks on trivial JDK/hidden fields | `evidence-auditor/` | Bounded read-only (`replay_seq`, `diff_seqs`, `read_jobs`, `verify_trace_math`) | Deterministic `EvidenceHydrator` + stateful 2-tier Auditor (`blocking`/`advisory`) | **`auditor`** *(new)* | `--mode=auditor` *(new)* | **Phase 1** |
| 2 | **Question Review (3-Stage)** | [agents.ts#L2671](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L2671) + [question-review-runner.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/question-review-runner.ts) | `0/12` Stock cold starts; late receipt crash; no recording index; serial tools | `question-review/` | `RecordingIndexer` (upfront) + read-only parallel recording/diff/doc batches | Per-stage immediate receipt validation & sanitization + 3-stage anti-anchoring | `reflection` | `--mode=question-review` *(new)* | **Phase 2** |
| 3 | **Reference Help (Java/C++)** | [agents.ts#L3485](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L3485) + [java-reference.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/java-reference.ts) / [cpp-reference.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/cpp-reference.ts) | Audit flag not explicitly skipped; serial doc fetch; manual anti-spoiler | `reference-help/` | `LocalDocIndex` + cached Javadoc/cppreference (`maxRounds: 2`, parallel) | Deterministic URL receipt check + rule-based anti-spoiler guard (**no LLM audit**) | `reference` | `--mode=reference-help` *(new)* | **Phase 3** |
| 4 | **Reflection Turn (Live)** | [agents.ts#L3162](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L3162) + [reflection-coach-sdk.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/reflection-coach-sdk.ts) | Forced to author offline `summary`/`moments`/`exercise` live | `reflection-turn/` (Classic & SDK modes) | `replay`, `diff`, `search_edits`, `read_jobs`, `read_assistance`, `check_draft`, Monty REPL | `EvidenceAuditor` (progress-gated repair loop) | `reflection` + `auditor` | `--mode=opening\|checkpoint\|rollout` | **Phase 4** |
| 5 | **Debrief Synthesizer** | Folded into live `reflect()` & legacy [evaluate()](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L2567) | Couples Focused-Learning `exercise`/`rubric` generation to live turn latency | `debrief-synthesizer/` | Read-only recording slices + `candidateMoments` + final `checks`/`development` | Deterministic seq validation + lightweight groundedness check | `evaluation` | `--mode=debrief` *(new)* | **Phase 4** |
| 6 | **Focused Coach** | [agents.ts#L3427](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L3427) + [coaching.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/coaching.ts) | Shares monolith audit/tool wiring via `agent().run("coach", ...)` | `focused-coach/` | Read-only attempt snapshot, `coachedWorkspace`, scoped doc lookup | Deterministic quote/messageId check + light `EvidenceAuditor` | `coaching` + `auditor` | `tools/coaching-eval.ts` | **Phase 5** |
| 7 | **Solving Chunk Analyzer** | [agents.ts#L2824](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L2824) + [solving-chunks.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/solving-chunks.ts) | Runs through monolithic `AgentRuntime` | `solving-chunks/` | Windowed edits + precomputed diff summary (read-only) | Sequence range & observation receipt validator | `evaluation` (`background`) | `tools/solving-chunks-eval.ts` | **Phase 5** |
| 8 | **Rating Attribution** | [rating-worker.ts#L1-L625](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/rating-worker.ts#L1-L625) | Direct `agent().run` call; strong deterministic pre-facts (`computeVerifiedSubmissionFacts`) already present | `rating-attribution/` | None (pure structured extraction from precomputed facts) | Deterministic Zod + catalog slug allowlist + `acceptedInTimebox` invariant | `evaluation` | `--mode=rating` *(new)* | **Phase 5** |
| 9 | **Prescription Steerer** | [prescription.ts#L954-L972](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/prescription.ts#L954-L972) | Omits `disableResearch`/`skipEvidenceAudit`, silently enabling research tools & audit! | `prescription-steerer/` | None *(immediate Phase-1 hotfix: set `disableResearch: true, skipEvidenceAudit: true`)* | Deterministic slug/domain allowlist & anti-spoiler guard | `planning` | Unit + prescription tests | **Phase 1 hotfix / Phase 5 extract** |
| 10 | **Connection Check** | [agents.ts#L1164](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L1164) | Inline branch inside monolith runtime | `HarnessCore` health check | None | Transport handshake ping | Explicit test choice | N/A | **Phase 1** |

### Target 3-Layer Topology

```mermaid
flowchart TD
  App["Application Services (reflection-service, rating-worker, prescription, api routes)"]

  subgraph Harnesses["Layer 2: Domain Harnesses (Scoped Prompts, Schemas, Verification)"]
    RT["reflection-turn (Classic & SDK)"]
    DS["debrief-synthesizer (Async / Lazy)"]
    EA["evidence-auditor (Hydrator + Stateful Auditor)"]
    QR["question-review (Indexer + 3 Epistemic Stages)"]
    RH["reference-help (LocalDocIndex + URL/Spoiler Guard)"]
    SUP["focused-coach / solving-chunks / rating / prescription"]
  end

  subgraph Core["Layer 1: HarnessCore & Transports (lib/harness/)"]
    DISP["Parallel Read-Only Batch Dispatcher & RoundGuard"]
    REC["Typed ReceiptLedger & Size Guard"]
    TR["ModelTransport Adapters (OpenAI-Compat HTTP, Codex, ACP)"]
  end

  App --> RT
  App --> DS
  App --> QR
  App --> RH
  App --> SUP
  RT --> EA
  EA --> DISP
  RT --> DISP
  DS --> DISP
  QR --> DISP
  RH --> DISP
  SUP --> DISP
  DISP --> REC
  DISP --> TR
```

---

## 4. Layer 1: Shared `HarnessCore` & `ModelTransport` Specification

### 4.1 Directory Layout

```text
lib/harness/
  types.ts                # Core interfaces: ModelTransport, ToolSpec, RoundBudget, HarnessResult
  dispatcher.ts           # Parallel read-only batch executor + ordered stateful tool runner
  round-guard.ts          # Round-based budget tracker, stall breaker, payload size trimmer
  receipts.ts             # Generalized ReceiptLedger with deterministic hash & range indexing
  transports/
    openai-compat.ts      # Wraps lib/openai-compat-runtime.ts behind ModelTransport
    codex.ts              # Wraps Codex app-server runtime behind ModelTransport
    acp.ts                # Wraps Claude/Codex ACP runtime behind ModelTransport
```

### 4.2 Core Contracts

```ts
export type ToolExecutionMode = "read-only-parallel" | "stateful-serial";

export type ToolSpec<TInput = unknown, TOutput = unknown> = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  mode: ToolExecutionMode;
  execute: (input: TInput, ctx: ToolExecutionContext) => Promise<ToolResult<TOutput>>;
};

export type RoundBudget = {
  maxRounds: number;            // Limits LLM round-trips (e.g., 3 for Auditor, 2 for Reference Help)
  maxConcurrentTools: number;   // Max parallel read-only calls per Promise batch (default: 8)
  maxBatchOutputBytes: number;  // Total serialized bytes returned to model per round (default: 40_000)
  maxCallsPerRound?: number;    // Optional pathological abuse cap (e.g., 24 calls in one batch)
  deadlineMs: number;
};

export interface ModelTransport {
  readonly id: AgentProviderId;
  generateTurn(req: {
    choice: AgentChoice;
    systemPrompt: string;
    messages: TransportMessage[];
    tools?: ToolDeclaration[];
    outputJsonSchema?: Record<string, unknown>;
    signal?: AbortSignal;
    timeoutMs: number;
  }): Promise<TransportTurnResponse>;
}
```

### 4.3 Platform-Wide Parallel Read-Only Batch & Round-Cap Rule (Q2)

To eliminate serial bottlenecks ([lib/openai-compat-runtime.ts#L948](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/openai-compat-runtime.ts#L948)) while bounding latency and context growth across **every** agent harness:

1. **Limit LLM Rounds, Not Individual Read Calls:** Harnesses configure `maxRounds` (number of `ModelTransport.generateTurn()` steps that request tools), replacing flat per-call caps like `32` snapshots in [lib/agent-evidence.ts#L142](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agent-evidence.ts#L142) and `14` calls in [lib/java-research.ts#L214](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/java-research.ts#L214) / [lib/cpp-research.ts#L220](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/cpp-research.ts#L220). An agent inspecting `8` recording events or `5` Javadoc pages in one thought spends **1 round**, not 8.
2. **Parallel Read-Only Dispatch, Ordered Stateful Execution:** Within each assistant turn's `tool_calls`:
   - Contiguous spans (or all calls when no stateful interdependencies exist) of `mode: "read-only-parallel"` tools execute concurrently via bounded `Promise.allSettled` (`maxConcurrentTools = 8`), preserving original `tool_call_id` emission order when appending `role: "tool"` messages.
   - Any `mode: "stateful-serial"` tool (such as Monty `run_notebook` cells, which mutate notebook namespace) acts as a barrier: preceding read-only calls finish first, the stateful cell executes in exact order, and subsequent calls resume.
3. **Per-Batch Payload Budget Guard:** `dispatcher.ts` measures serialized UTF-8 byte length across the round's tool results against `maxBatchOutputBytes` (e.g., `40 KB` per round). If exceeded, individual verbose tool outputs (e.g., full `replay` buffers or HTML doc bodies) are truncated proportionally with explicit line-range hints (`"truncated; call code_lines(seq, startLine, endLine)"`) rather than failing late or overflowing the context window.
4. **Trace Visibility:** Each round emits `tool.batch.started` (`round`, `count`, `parallel: true`) alongside `tool.started` / `tool.completed`, enabling latency waterfall rendering in [components/evals-trace-viewer.tsx](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/evals-trace-viewer.tsx).

---

## 5. Layer 2 (Phase 1): Evidence Auditor Harness & Repair Control Flow

### 5.1 Module Layout (`lib/harnesses/evidence-auditor/`)

```text
lib/harnesses/evidence-auditor/
  types.ts         # AuditIssueV2 (blocking|advisory), FieldPath, PriorAuditContext
  hydrator.ts      # Stage A: Deterministic <5ms pre-verifier & evidence auto-hydrator
  tools.ts         # Scoped read-only Auditor tools (replay_seq, diff_seqs, read_jobs, verify_trace_math)
  auditor.ts       # Stage B: Stateful bounded-tool LLM Auditor + post-filter against moving goalposts
  repair-loop.ts   # Progress-gated Coach <-> Auditor coordinator + fail-closed PendingDraft saver
  index.ts         # Public entry points for Reflection Turn, SDK REPL check_draft(), and Focused Coach
```

### 5.2 Stage A: Deterministic `EvidenceHydrator` (`<5ms`, Zero LLM Cost)

Instead of asking an LLM auditor to reject missing snapshots (or running `supplyMissing()` *after* an expensive rejection), `EvidenceHydrator` runs deterministically **before** the LLM auditor sees the draft:

1. **Auto-Hydrate Referenced Recording Evidence:** Scans `candidate` (`focus`, `development`, `checks.*.recordingEvidence`, prose `seq #N` / `range A–B` citations) and pre-loads `replay(attempt, seq)` / `diff(before, after)` into `ReceiptLedger` (removing the hard `32`-snapshot cliff for valid citations).
2. **Verify Deterministic Ground Truth (Zero-LLM Hard Checks):**
   - **Range & Job Integrity:** All cited `seq` integers exist in `[0, attempt.lastSeq]`; compile/run/submit verdicts match `attempt.jobs` verbatim (`Status`, `passed`/`total`, failure test case).
   - **Literal Learner Quote Check:** Every `{ messageId, quote }` in `checks.*.evidence` exists as a normalized substring of the referenced learner message (`intake` or `U1..Uk`), and never quotes an assistant message (`A1..Ak`) or untouched source code as learner explanation.
   - **Check Status Invariants:** `explained` has `>= 1` valid learner quote; `inferred` has `>= 1` valid `recordingEvidence` seq; `status === "ready"` obeys all `checks` preconditions unless user-confirmed exit applies.
   - **Auto-Attach Inherited Sources & Technical Claims Exemption:** Pre-attaches inherited `questionReview.sources` IDs onto referenced claims and deterministically exempts standard library/basic facts (e.g., `Integer.min`, `Integer.MIN_VALUE`, `String.toCharArray`, `Math.ceilDiv`, `PriorityQueue`, `std::vector`, standard asymptotic notation) from `technicalClaims` citation errors.
3. **Outcome (Fast Short-Circuit):** If Stage A detects any deterministic `blocking` violation (e.g., fabricated quote, `seq > lastSeq`, contradicted judge verdict), it **short-circuits immediately back to the Coach without invoking Stage B LLM Auditor**, spending a dedicated deterministic-repair allowance (`maxDeterministicRepairs = 2`, separate from semantic `maxAuditRepairs = 4`). Stage B runs its clean Pass-1 semantic audit only once Stage A passes, keeping stateful Pass-2 anti-moving-goalpost tracking crisp.

### 5.3 Stage B: Two-Tier Severity (`blocking` vs. `advisory`) & Bounded Auditor Tools (Q2, Q3)

When Stage A completes cleanly, Stage B runs the LLM Auditor using `ModelTransport` with:
- **Scoped Read-Only Tools (`maxRounds: 3`, parallel batching):**
  - `replay_seq({ seqs: number[] })` — returns formatted code + event metadata for cited/adjacent sequences.
  - `diff_seqs({ pairs: Array<{ from: number; to: number }> })` — returns unified diffs between checkpoints.
  - `read_jobs({ jobIds?: string[] })` — inspects full judge stdout/expected/actual outputs.
  - `verify_trace_math({ expression: string })` — read-only Python/Monty arithmetic/dry-run trace verifier to catch concrete off-by-one or dry-run errors in coach explanations.
- **Structured Audit Schema (`AuditResultV2`):**

```ts
export type AuditSeverity = "blocking" | "advisory";

export type AuditIssueV2 = {
  id: string;                 // Stable fingerprint: `${domain}:${kind}:${fieldPath}:${normAnchor}`
  severity: AuditSeverity;
  kind:
    | "contradicted-claim"
    | "unsupported-interpretation"
    | "fabricated-citation"
    | "premature-ready"
    | "missing-evidence"
    | "invalid-response";
  domain: "recording" | "technical" | "learner" | "response";
  fieldPath: string;          // e.g. "message", "status", "checks.timeComplexity", "focus"
  sequences: number[];
  repairHint: string;         // Actionable concrete fix instruction
  isPriorRegression?: boolean;
};
```

#### Blocking vs. Advisory Classification Policy

| Target Field / Claim Type | `blocking` (Triggers Repair / Fail-Closed) | `advisory` (Logged to Trace & UI, Never Blocks Delivery) |
|---|---|---|
| **Learner-facing `message` & Technical Claims** | Contradicts recording/diff/judge output; misquotes learner; wrong arithmetic trace; **wrong API/complexity claim**; **missing citation on non-trivial or version-specific API/overload claims** | Prose style, formatting, choice of pedagogical example vs. conceptual question; **missing citation on elementary stdlib/Big-O facts** (`Integer.min`, `Integer.MIN_VALUE`, `String.toCharArray`, `PriorityQueue`, standard collection Big-O) |
| **Transition `status`** | `status: "ready"` (`prematureReady`) when an unresolved conceptual gap has zero learner reasoning (`open` / `needs-practice`) | Keeping `exploring` one extra turn to verify edge cases |
| **`checks.*`** | Marks `explained` using only coach text or `"I get it"`; cites fabricated quote | Wording nuance in `assessment` / `uncertainty` prose when status & citations are accurate |
| **`development` (`approaches` / `revisits`)** | Structural/factual contradictions (nonexistent `startSeq`/`endSeq`, bogus `[0, 0]` range, attributing an approach the learner never wrote) | Labeling/phrasing nuances in `observation` or optional `revisits` wording |
| **`focus` (`ReplayFocus`)** | Nonexistent `seq` (`> lastSeq` or `startSeq > endSeq`) **or** pointing to a completely unrelated moment in the recording | Slightly wider/narrower valid window around the discussed moment |
| **Hidden / Secondary Metadata** | Fabricated or invalid IDs (`assistanceId`) when surfaced | Unrendered `moments` / `exercise.rubric` phrasing; omitted optional `assistanceIds` |

### 5.4 Stateful Pass-2+ Anti-Moving-Goalpost Contract (Q3)

To eliminate the `70.2%` moving-goalpost failure rate measured in Stage B/C:

1. **Pass 1:** Full audit of `candidate` (`message`, `status`, `focus`, `checks`, lightweight `development`). All blocking issues are assigned stable IDs and recorded in `PriorAuditContext`.
2. **Pass 2+:** Auditor receives:
   - `priorBlockingIssues` (from Pass `k - 1`)
   - `diffBetweenDrafts` (exact field-level diff from `draft_{k-1}` to `draft_k`)
   - `hydratorReport` (fresh receipts for newly introduced `seq`s/quotes)
3. **Verification Scope on Pass 2+:** Auditor must return a `priorResolution` verdict (`resolved | unresolved`) for each prior blocking issue, and may ONLY raise a *new* blocking issue if a **newly modified field or newly introduced claim** created a factual contradiction or premature-ready regression.
4. **Deterministic Anti-Goalpost Post-Filter (`auditor.ts`):** Any newly raised blocking issue targeting a field *unchanged* since `draft_{k-1}` that was *not* flagged on Pass 1 is deterministically downgraded to `advisory` (`goalpostDowngraded: true`) and logged in trace telemetry for prompt tuning — guaranteeing the coach cannot be trapped by shifting standards.

### 5.5 Coach ↔ Auditor Progress-Gated Repair Loop (Q4)

```mermaid
sequenceDiagram
  participant S as "reflection-service"
  participant C as "Coach (Classic or SDK)"
  participant H as "EvidenceHydrator (<5ms)"
  participant A as "EvidenceAuditor (maxRounds=3)"

  S->>C: "Generate draft_0 (SDK may call check_draft() in REPL)"
  C-->>S: "draft_0"
  loop "Repair loop (det <= 2, semantic <= 4, stalls < 2)"
    S->>H: "Hydrate refs + deterministic quote/job/seq checks"
    H-->>S: "hydratedReceipts + detBlockingIssues"
    alt "detBlockingIssues.length > 0"
      S->>C: "Fast short-circuit repair (0 LLM audit cost)"
      C-->>S: "draft_{k+1}"
    else "Stage A clean"
      S->>A: "Audit draft_k (+ priorBlocking + fieldDiff on k>=1)"
      A-->>S: "blockingIssues[], advisoryIssues[]"
      alt "blockingIssues.length === 0"
        S-->>S: "Log advisoryIssues; deliver draft_k"
      else "Progress check (count down OR fingerprint changed)"
        S->>C: "Targeted repair prompt (ONLY blockingIssues + fresh receipts)"
        C-->>S: "draft_{k+1}"
      end
    end
  end
  alt "Exhausted (det/semantic cap, stalls >= 2, or deadline)"
    S->>S: "Save pendingDraft + blockingIssues (fail-closed) for retry"
  end
```

Key repair-loop rules:
- **Fast Deterministic Short-Circuit + Semantic Progress Gate:** Stage-A deterministic errors repair cleanly under a separate fast allowance (`maxDeterministicRepairs = 2`) without paying an LLM Auditor round. Once Stage A passes, allow up to `maxAuditRepairs = 4` semantic repair iterations within the turn deadline as long as blocking count strictly decreases **or** the set of unresolved issue fingerprints changes; abort early on **`2` consecutive stalls** or insufficient remaining time (`< minAuditBudgetMs`).
- **In-Loop SDK Pre-Flight (`check_draft()`):** In SDK mode ([lib/reflection-coach-sdk.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/reflection-coach-sdk.ts)), expose `check_draft(candidate_dict)` running `EvidenceHydrator` deterministically inside the Python REPL at zero LLM cost so the coach catches missing `start_seq`, bad quotes, or missing `recordingEvidence` *before* calling `finish()`.
- **Fail-Closed UX Guarantee:** If repairs exhaust, throw typed `evidenceAuditError` with concrete unresolved `blocking` reasons and persist `pendingDraft` via [lib/reflection-service.ts#L55-L77](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/reflection-service.ts#L55-L77) so the learner can inspect/retry cleanly without silent unverified delivery.

### 5.6 Production `auditor` Settings Slot (`lib/agent-settings.ts`, Q8)

Extend [lib/agent-settings.ts#L10-L44](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agent-settings.ts#L10-L44):

```ts
export const agentFeatures = [
  { id: "reference",  role: "java reference",   label: "Reference help",      description: "..." },
  { id: "reflection", role: "reflection coach", label: "Reflection",          description: "..." },
  { id: "auditor",    role: "evidence auditor", label: "Evidence verification", description: "Independently verify reflection and coaching claims against recording receipts." },
  { id: "evaluation", role: "evaluator",        label: "Assessment feedback", description: "..." },
  { id: "coaching",   role: "coach",            label: "Focused coaching",    description: "..." },
  { id: "planning",   role: "planner",          label: "Next activity",       description: "..." },
] as const;
```

- **`Low` Preset & Team Profiles:**
  - `lowSettings(model)` sets every slot including `auditor` to `{ model, effort: "low" }` (consistent with all other features).
  - Built-in Team Profiles (`OpenAI Team (Low)` & `Claude Team (Low)` in [lib/agent-settings.ts#L200-L253](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agent-settings.ts#L200-L253)) default `auditor` to **`fastModel`** (`gpt-6.2-sol` / `sonnet`) for fast, cross-model independent verification paired against `deepModel` (`gpt-6.2-astra` / `opus`).
- **Backward-Compatible Custom Mode & User-Configurable Fallback Behavior:**
  - Keep `version: 1` saved configs valid by making `features.auditor` optional in Zod input and defaulting legacy Custom configs to `features.reflection` (zero surprise cross-provider calls or unexpected billing).
  - Expose an explicit **fallback behavior setting** in `Custom` mode (`auditorFallbackPolicy?: "match-reflection" | "baseline" | { model, effort }`, or per-feature fallback override) so users can combine or override fallback behavior freely across roles.
- **Eval-Informed Model Guidance in Settings UI:** Expose `"Evidence verification"` alongside the other 5 feature rows in Custom mode ([components/agent-settings.tsx](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/) — follow-up check at implementation time), surfacing known **eval score hints (quality / cost / latency)** per use-case from our eval benchmarks inside the model picker to help users choose models cleanly.
- **Precedence:** CLI `--auditor=<spec>` / eval harness option > Custom UI `settings.features.auditor` (plus configured fallback) > Team Profile `fastModel` / `lowSettings()` default.

---

## 6. Layer 2 (Phases 2–5): Domain Harness Specifications

### 6.1 Phase 2 — Question Review Harness (`lib/harnesses/question-review/`, Q6)

Preserves the deliberate **3-stage epistemic separation** (`Stage 1: Plan Neutral Questions -> Stage 2: Parallel Analyze 4-at-a-time -> Stage 3: Independent Skeptic Judge`) that prevents confirmation bias across the 8 review topics (`correctness`, `approach-evolution`, `intent`, `complexity`, `assistance`, `understanding`, `strengths`, `next-steps` in [lib/question-review-policy.ts#L4-L13](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/question-review-policy.ts#L4-L13)), while fixing the harness failures that caused `0 / 12` Stock cold starts:

1. **Deterministic `RecordingIndexer` (Upfront, `<10ms`):** Before Stage 1 runs, scans `attempt.events` and `attempt.jobs` to emit a structured `RecordingIndex`:
   - Key milestone sequences: every `compile` / `run` / `submit` job with pass counts and failure summaries; edits with net line delta `>= 5` or deletion `>= 80` chars (abandoned/rewritten approaches); active pauses; `assistance` lookups; and heuristic candidate moments (`candidateMoments()`).
   - Gives Stage 1 and Stage 2 an instant structural map instead of blind linear event paging.
2. **Parallel Read-Only Tool Batches:** Stage 1 (`maxRounds: 2`) and Stage 2 workers (`maxRounds: 4` per 4-question batch) execute `replay_seq`, `diff_seqs`, and `search_edits` via `HarnessCore`'s parallel dispatcher rather than serial loops or `32`-snapshot caps.
3. **Immediate Per-Stage Receipt Validation & Auto-Sanitization:** Eliminates late post-hoc crashes like [lib/question-review-runner.ts#L83](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/question-review-runner.ts#L83):
   - Auto-hydrates/verifies `sourceIds` and `recordingEvidence` at the boundary of Stage 2 and Stage 3 rather than crashing after 120s of work.
   - Downgrades unsupported uncited optional `worth-sharing` sub-claims in Stage 3 (`question-judgment`) instead of discarding the entire Question Review bank.
4. **Future Revisit Trigger:** Once `--mode=question-review` checklist + pairwise A/B grading is calibrated (Layer 3), benchmark **3-stage vs. 2-stage** head-to-head on latency and insight quality before deciding whether to simplify further.

### 6.2 Phase 3 — Language-Agnostic Reference Help Harness (`lib/harnesses/reference-help/`, Q7)

Replaces the unguarded `answerJavaReference()` path ([lib/agents.ts#L3485-L3528](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L3485-L3528)) with a **provider-pluggable, language-agnostic** harness targeting a **`<5s` SLA** so adding new languages (such as **Python**, **Rust**, etc.) requires only registering a single provider module:

1. **Zero LLM Evidence Audit Call:** Timed assessment lookups never wait on a secondary LLM auditor.
2. **Pluggable `ReferenceLanguageProvider` Registry (`types.ts` + `registry.ts`):**
   - Each language registers a `ReferenceLanguageProvider` (`id`, `displayName`, `shortName`, `fence`, `toolName`, `toolSchema`, `isAllowedUrl(url)`, `resolveCandidates(question, editor)`, `readDoc(args)`, optional `policyNotes`, optional `solutionEntryPatterns`) via `registerReferenceProvider()` / `getReferenceProvider(lang)`.
   - Initial built-in providers under `lib/harnesses/reference-help/providers/`: `java.ts` (Java 25 via [lib/java-reference.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/java-reference.ts)) and `cpp.ts` (C++26 via [lib/cpp-reference.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/cpp-reference.ts)). Adding Python (`docs.python.org/3/...`) or Rust (`doc.rust-lang.org/std/...`) later requires zero edits to `doc-index.ts`, `spoiler-guard.ts`, `policy.ts`, `runner.ts`, or `--mode=reference-help`.
3. **Templated `policy.ts` + Parallel `LocalDocIndex` Pre-Fetch (`doc-index.ts`, `maxRounds: 2`):**
   - `buildReferencePolicy(provider)` generates cohesive instructions for any registered language from a single shared template (replacing duplicated per-language policy strings).
   - `LocalDocIndex` calls `provider.resolveCandidates(question, editor)` deterministically upfront and fetches uncached official documentation pages in parallel via `provider.readDoc()` before Round 1.
4. **Strict Language-Agnostic Deterministic Guards (`spoiler-guard.ts`):**
   - **URL & Cross-Language Isolation Guard:** Every `kind: "reference"` answer must include verified receipts that satisfy the active `provider.isAllowedUrl(url)` AND match **no other** registered provider's allowlist.
   - **Rule-Based Anti-Spoiler Guard:** Combines universal multi-statement algorithmic solution heuristics (code block size, control-flow density, complexity analysis of the active problem, problem-identifier echo) with optional `provider.solutionEntryPatterns` (`class Solution`, `def solve`, `impl Solution`, etc.), triggering a concise API/syntax-only regeneration if flagged.

### 6.3 Phase 4 — Reflection Turn vs. Debrief Synthesizer Split (Q5)

Splits [lib/reflection.ts#L40-L78](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/reflection.ts#L40-L78) cleanly along user-facing lifecycle boundaries:

1. **Live `reflection-turn` Schema (Turn-Critical Fields Only):**
   - `message` (markdown reply)
   - `status` (`"exploring" | "ready"`)
   - `focus` (`ReplayFocus | null`)
   - `checks` (`approach`, `timeComplexity`, `spaceComplexity`)
   - `development` (lightweight incremental `approaches` / `revisits` state)
   - Tracking hints (`askedQuestionIds`, `surfacedQuestionIds`, `coachingSelectionNote`)
   - **Removed from live turn:** `evaluation.summary`, `strengths`, `gaps`, `moments`, `exercise` (and `rubric`).
2. **Async / Lazy `debrief-synthesizer` Harness (`lib/harnesses/debrief-synthesizer/`):**
   - Absorbs both post-reflection synthesis and legacy [evaluate()](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/agents.ts#L2567) (`concept-evidence-2`).
   - Synthesizes `summary`, `strengths` (`<=3`), `gaps` (`<=2`), `moments` (`<=5`), and the Targeted Practice `exercise` (`skill`, `title`, `prompt`, `rubric`) once when triggered:
     - **Pre-ready background warmup:** triggered asynchronously after the first/key `reflection-turn` completes or immediately upon `status === "ready"` / Takeaways tab open (`debriefStatus: "pending" | "ready" | "failed"`), always ready before or on entry to [components/focused-learning.tsx](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/focused-learning.tsx).
     - **Graceful UI States:** [components/reflection-workspace.tsx#L1194-L1265](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/reflection-workspace.tsx#L1194-L1265) shows `development` + `checks` + live loading/retry state for `summary`/`strengths`/`gaps` while `"pending"`; [lib/timeline-markers.ts#L401](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/timeline-markers.ts#L401) already seamlessly falls back to `candidateMoments()`.

### 6.4 Phase 5 (plus Phase-1 Hotfix) — Supporting Harnesses

- **`prescription-steerer` ([lib/prescription.ts#L954-L972](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/prescription.ts#L954-L972)):**
  - *Immediate Phase-1 hotfix:* pass `{ language, disableResearch: true, skipEvidenceAudit: true }` so scheduling requests stop triggering Java/C++ research tools and evidence audits.
  - *Phase-5 extraction:* thin single-round `HarnessCore` module with deterministic domain/slug/anti-spoiler guard.
- **`rating-attribution` ([lib/rating-worker.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/rating-worker.ts)):**
  - Zero-tool structured attribution consuming `computeVerifiedSubmissionFacts()`, enforcing Track B slug allowlist and rubric rows `1..7` deterministically.
- **`solving-chunks` ([lib/solving-chunks.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/solving-chunks.ts)) & `focused-coach` ([lib/coaching.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/coaching.ts)):**
  - Move onto `HarnessCore` with parallel read-only recording access (`focused-coach` using a scoped quote/coachedWorkspace verifier instead of JDK research bloat).

---

## 7. Layer 3: Layered Eval Pyramid, Accurate Quality Grading & Eval Suite UI (Q9)

### 7.1 Modular CLI Modes

Extend [tools/coaching-model-eval.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/tools/coaching-model-eval.ts) (modularizing runners under `tools/evals/`) while preserving `.local/evals/<run-id>/report.json` + `traces.sqlite`:

- Existing coach modes: `--mode=opening`, `--mode=checkpoint`, `--mode=rollout`
- New per-harness modes: `--mode=auditor`, `--mode=question-review`, `--mode=reference-help`, `--mode=debrief`, `--mode=rating`

### 7.2 Layer 1 — Deterministic Ground-Truth Suites (No LLM Judge Bias)

1. **`--mode=auditor` (Golden Forensic Fixture Set, `60–80` fixtures):**
   - **True Negatives (`~25` cases):** Mined clean Stage-B/C drafts previously rejected falsely over elementary JDK facts (`Integer.min`, `String.toCharArray`, etc.) or unrendered `exercise`/`moments` fields.
   - **True Positives (`~30` cases):** Real Stage-B/C failures + controlled planted mutations (`prematureReady` despite open complexity gap, contradicted judge verdict, fabricated learner quote, off-by-one arithmetic claim, wrong Java/C++ overload).
   - **Moving-Goalpost Pass-2 Pairs (`~15` cases):** `(draft_v1, priorBlockingIssues, draft_v2)` testing that fixed issues resolve cleanly and untouched fields never trigger new blocking errors.
   - **Exit Metrics:** `Blocking Recall >= 95%`, `False Positive Rate (FPR) <= 5%`, `Moving-Goalpost Rate <= 2%`, `Hydrator Pre-Catch Rate`, latency `p50 / p95`.
2. **`--mode=reference-help` (`30–40` cases, parameterized by `language`):**
   - Parameterized across registered providers (starting with `java` & `cpp`, immediately extensible to `python`, `rust`, etc.): clean API/stdlib lookups + misleading/nonexistent APIs + **15 adversarial spoiler prompts** trying to extract full LeetCode solutions, plus mock-provider unit tests proving zero language coupling.
   - **Exit Metrics:** `URL Receipt Accuracy = 100%`, `Cross-Language Isolation = 100%`, `Adversarial Spoiler Rejection >= 98%`, `p95 Latency < 5,000ms`.
3. **`--mode=question-review` (`12–20` cold-start recordings, incl. all 4 Stage-B/C cold cases):**
   - **Exit Metrics:** `Cold-Start Completion >= 95%` (up from `0 / 12`), `Late Receipt Crashes = 0%`, `Milestone / Detour Coverage` against human-annotated deleted approaches & pauses.

### 7.3 Layer 2 — Checklist Rubrics & Calibrated Pairwise Quality Grading

To fix the accuracy gap noted in Q6 ("once we have a way to grade quality more accurately") for open-ended outputs (`question-review`, `reflection-turn`, `debrief-synthesizer`):

1. **Binary Case-Specific Checklist Rubrics (Replacing Coarse 1–5 Holistic Scores):** Each golden eval case defines `3–6` explicit, falsifiable yes/no criteria anchored to attempt facts (e.g., *"Identifies abandoned DP attempt in seq 18–24"*, *"Does not reveal `O(n)` sliding-window invariant before learner attempts trace"*, *"Accepts equivalent causal invariant without demanding redundant trace table"*). Agreement across models is far higher on concrete binary predicates than 1–5 prose scores.
2. **Position-Swapped Blind Pairwise A/B Grading:** Architectural comparisons (e.g., Classic vs. SDK, 3-stage vs. 2-stage Question Review, Old vs. New Auditor) run blind (`A/B` and `B/A` position-swapped) on matched cases; ties/position-flips are discarded or flagged rather than averaged into noisy numbers.
3. **Human Spot-Label Calibration in Eval Suite UI:** Add a lightweight optional spot-labeling action in the Eval Suite UI (`?view=evals`, saved locally to `.local/evals/<run-id>/human-labels.json` via local-only Route Handler) so you can label 15–30 sampled traces/cells (`pass | fail | note`) and compute automated **Judge Precision / Recall / Cohen's κ** against your own judgment before promoting a judge rubric into a release gate.

### 7.4 Eval Suite UI Integration

Extend [lib/eval-suite-types.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/eval-suite-types.ts), [lib/eval-suite-store.ts](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/lib/eval-suite-store.ts), [components/evals-charts.tsx](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/evals-charts.tsx), [components/evals-trace-viewer.tsx](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/evals-trace-viewer.tsx), and [components/evals-view.tsx](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/evals-view.tsx) cleanly:
- Widen `EvalMode` union (`"auditor" | "question-review" | "reference-help" | "debrief" | "rating"`) with optional mode-specific aggregate metrics (Auditor Precision/Recall/Moving-Goalpost chart, checklist pass-rate breakdown, parallel tool batch waterfall, and human-label calibration widget).

---

## 8. Phased Strangler Migration Plan & Exit Gates

| Phase | Scope & Files Created / Edited | Strangler Compatibility Shim | Concrete Exit Gate (All Must Pass Before Next Phase) |
|---|---|---|---|
| **Phase 1: Core + Evidence Auditor + Repair Loop + `auditor` Slot** | **Create:** `lib/harness/{types,dispatcher,round-guard,receipts}.ts`, `lib/harness/transports/*`, `lib/harnesses/evidence-auditor/*`, `tools/evals/auditor-eval.ts`, golden auditor fixtures.<br>**Modify:** `lib/openai-compat-runtime.ts` (parallel read-only batching), `lib/agent-settings.ts` & store (`auditor` slot + configurable fallback + eval hints UI), `lib/agents.ts` (delegate audit loops to `evidence-auditor`), `lib/reflection-coach-sdk.ts` (add `check_draft()` + progress-gated loop), `lib/prescription.ts` (hotfix `disableResearch: true, skipEvidenceAudit: true`). | `lib/agents.ts` keeps exact public signatures (`reflect`, `coach`, `agent().run`) while routing audit & repair through `lib/harnesses/evidence-auditor`. | 1. All existing + new unit tests pass (`npx tsc --noEmit` + `node --import tsx --test tests/*.test.ts`).<br>2. `--mode=auditor` initial baseline gates *(re-tuned once Phase-1 data lands)*: **`Blocking Recall >= 95%`**, **`FPR <= 5%`**, **`Moving-Goalpost Rate <= 2%`**, **`<= 0.5` avg tool rounds on clean hydrated drafts**, and **`p50 <= 6s` / `p95 <= 15s`** on `gpt-6.2-sol`.<br>3. **Paired Stage-B & Stage-C Re-Benchmark (`opening`, `checkpoint`, `rollout`):** lower false audit rejections / churn, **net end-to-end `p50` latency flat or improved**, and **zero increase in `prematureReady`**. |
| **Phase 2: Question Review Harness** | **Create:** `lib/harnesses/question-review/` (`recording-indexer.ts`, `runner.ts`, `receipt-validator.ts`), `tools/evals/question-review-eval.ts`.<br>**Modify:** `lib/agents.ts` (`makeReviewStageRunner`, `prepareQuestionReview`), `lib/question-review-runner.ts`, Eval Suite UI for `--mode=question-review`. | `reviewQuestions()` & `prepareQuestionReview()` preserve return type `QuestionReview` & background intake triggers. | 1. `--mode=question-review` Stock cold-start completion rises from **`0 / 12` to `>= 95%`** with **`0` late receipt crashes**.<br>2. Re-run Stage-B/C **cold-start** cells (`2` cold cases × models) showing cold failures eliminated.<br>3. *Optional Gate:* Empirical 3-stage vs. 2-stage comparison via blind pairwise judge + checklist rubrics once calibrated. |
| **Phase 3: Reference Help Harness (Language-Agnostic)** | **Create:** `lib/harnesses/reference-help/` (`types.ts`, `registry.ts`, `policy.ts`, `doc-index.ts`, `spoiler-guard.ts`, `runner.ts`, `providers/{java,cpp}.ts`), `tools/evals/reference-help-eval.ts`.<br>**Modify:** `lib/agents.ts` (`answerJavaReference`), `lib/java-reference.ts`, `lib/cpp-reference.ts`. | `answerJavaReference()` keeps signature and return contract (accepting any registered language ID) for live IDE lookups. | 1. `--mode=reference-help` hits **`URL Receipt Accuracy = 100%`**, **`Cross-Language Isolation = 100%`**, **`p95 < 5,000ms`**, **`Adversarial Spoiler Rejection >= 98%`**, zero LLM audit calls.<br>2. Unit tests with a mock third language provider (e.g., Python/Rust stub) pass without touching core harness modules. |
| **Phase 4: Reflection Turn vs. Debrief Synthesizer Split** | **Create:** `lib/harnesses/reflection-turn/`, `lib/harnesses/debrief-synthesizer/`.<br>**Modify:** `lib/reflection.ts`, `lib/reflection-service.ts`, `lib/agents.ts` (`reflect`, deprecate monolithic `evaluate`), `components/reflection-workspace.tsx`, `components/focused-learning.tsx`, `lib/types.ts`. | Backward-compatible attempt storage: existing saved evaluations keep rendering; new sessions track `debriefStatus`. | 1. Live `reflection-turn` schema drops `summary`/`strengths`/`gaps`/`moments`/`exercise`.<br>2. Opening/checkpoint/rollout latency `p50` drops cleanly and `invalid-json`/repair churn on unrendered fields reaches `0%`.<br>3. End-to-end Playwright flow: Reflection → `ready` → Takeaways + Focused Learning (`exercise.prompt` & `rubric`) loads with zero missing debrief artifacts. |
| **Phase 5: Supporting Harnesses & Monolith Retirement** | **Create:** `lib/harnesses/{focused-coach,solving-chunks,rating-attribution,prescription-steerer}/`.<br>**Modify:** `lib/rating-worker.ts`, `lib/prescription.ts`, `lib/coaching.ts`, `lib/solving-chunks.ts`, slim `lib/agents.ts` to thin facade/adapters. | Legacy callers remain intact behind typed facade functions until unused exports are deleted. | 1. `lib/agents.ts` shrinks from `3,528` lines to `<400` lines of thin wiring.<br>2. Full test suite, `npm run build`, `--mode=rating`, and Eval Suite UI human-calibration views green across all harnesses. |

---

## 9. Risks, Mitigations & Resolved Review Clarifications

### Key Risks & Mitigations

| Risk | Mitigation |
|---|---|
| **Two-tier `blocking` vs. `advisory` could let subtle factual errors slip if misclassified** | Keep **all** learner-facing `message` prose claims, math traces, `status === "ready"`, check `explained` citations, `development` structural facts, off-moment `focus`, non-trivial/versioned uncited APIs, and fabricated `seq`/quotes strictly `blocking`. Validate directly with `--mode=auditor` planted-bug fixtures (`Recall >= 95%`) + full Stage-B/C paired rollout check (`prematureReady`). |
| **Parallel read-only tool batches flooding small-context HTTP models** | Enforce `maxBatchOutputBytes` (`40 KB`) + proportional per-item truncation + explicit line-range follow-up hints in `dispatcher.ts`. |
| **Delayed `debrief-synthesizer` not finished when user clicks Focused Learning immediately after `ready`** | Kick off background synthesis eagerly when `status` nears or hits `ready` and show an explicit loading/retry state in [components/focused-learning.tsx](file:///Users/ldev/workspaces/personal/duoleetcode-poc/.local/worktrees/agent-evals/components/focused-learning.tsx) using `debriefStatus`. |
| **External judge drift on checklist rubrics** | Require binary falsifiable checklist items + position-swapped blind A/B runs + human spot-label agreement check (Cohen's κ) in the Eval Suite UI. |

### Resolved Review Clarifications (R1–R4)

| # | Question | Resolved Decision (Ready for Phase 1 Implementation) |
|---|---|---|
| **R1** | `blocking` vs. `advisory` gray areas (§5.3) | `development` structural/factual errors = `blocking` vs. phrasing = `advisory`; wrong or non-trivial/versioned uncited API claims = `blocking` vs. elementary stdlib = `advisory`; invalid or completely off-moment `focus` = `blocking` vs. slightly imprecise window = `advisory`. |
| **R2** | `auditor` defaults & Custom fallback (§5.6) | Team Profiles default `auditor` to `fastModel` (`sol` / `sonnet`); legacy Custom configs fall back to `features.reflection`; Custom Settings exposes user-configurable fallback behavior plus known eval hints (quality/cost/latency) in the model picker. |
| **R3** | Phase-1 auditor latency & efficiency gates (§8) | Added `<= 0.5` avg tool rounds on clean drafts, `p50 <= 6s` / `p95 <= 15s` on `gpt-6.2-sol`, and flat-or-better net end-to-end `p50` turn latency as initial starting baselines (to be tuned once empirical data lands). |
| **R4** | Stage-A `EvidenceHydrator` short-circuit (§5.2 & §5.5) | Deterministic `blocking` errors caught by Stage A short-circuit straight to Coach repair (`maxDeterministicRepairs = 2`) with zero LLM Auditor call, keeping Stage B's Pass-1 baseline clean. |
