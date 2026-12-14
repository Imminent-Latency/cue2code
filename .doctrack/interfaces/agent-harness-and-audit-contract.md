---
type: interface
implementors:
  - lib/harness/types.ts
  - lib/harness/dispatcher.ts
  - lib/harness/round-guard.ts
  - lib/harness/receipts.ts
  - lib/harnesses/evidence-auditor/types.ts
  - lib/harnesses/evidence-auditor/repair-loop.ts
  - lib/agent-runtime.ts
consumers:
  - features/agent-runtime-and-harness
  - features/coaching-and-reflection
  - features/promptbook-reference-help
  - features/assessment-and-recording
  - features/ratings-memory-and-prescription
  - features/agent-eval-suite
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/interface
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Interface: Agent Harness and Audit Contract"
summary: "Defines the provider-neutral model transport, tool-batch dispatching, round-budget enforcement, and two-stage Evidence Auditor + progress-gated repair loop shared across Codex app-server, ACP providers, OpenAI-compatible HTTP runtimes, and the Stage-C Python Coach SDK runner."
---

# Interface: Agent Harness and Audit Contract

> [!abstract] At a glance
> Every agent provider implements `ModelTransport` so `dispatchToolBatch`, round-budget guards, and SHA-256 `ReceiptLedger` tracking behave identically across Codex, ACP, HTTP, and Python SDK backends. Downstream outputs pass through Stage-A hydration and Stage-B semantic auditing before reaching users.

Defines the provider-neutral model transport, tool-batch dispatching, round-budget enforcement, and two-stage Evidence Auditor + progress-gated repair loop shared across Codex `app-server`, ACP providers, OpenAI-compatible HTTP runtimes, and the Stage-C Python Coach SDK runner. See [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]], [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]], and [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]].

## Contract

```mermaid
classDiagram
    class ModelTransport {
        +AgentProviderId id
        +generateTurn(req) Promise~TransportTurnResponse~
    }
    class ToolCallRequest {
        +string id
        +string name
        +string rawArguments
    }
    class ToolCallDispatchEntry {
        +string callId
        +string toolName
        +unknown parsedArgs
        +string argError
        +ToolExecutionMode mode
        +boolean ok
        +unknown data
        +string serializedContent
        +number durationMs
        +boolean truncated
    }
    class BatchDispatchResult {
        +ToolCallDispatchEntry[] entries
        +number totalBytes
        +number truncatedCount
        +number parallelCount
        +number serialCount
    }
    class AuditIssueV2 {
        +string id
        +AuditSeverity severity
        +AuditIssueKindV2 kind
        +AuditIssueDomain domain
        +string fieldPath
        +string message
        +number[] sequences
        +string repairHint
        +boolean goalpostDowngraded
        +string source
    }
    class AuditResultV2 {
        +boolean ok
        +AuditIssueV2[] blockingIssues
        +AuditIssueV2[] advisoryIssues
        +PriorIssueResolution[] priorResolutions
        +number goalpostDowngradedCount
        +number toolRounds
    }
    ModelTransport --> ToolCallRequest : returns
    BatchDispatchResult *-- ToolCallDispatchEntry
    AuditResultV2 *-- AuditIssueV2
```

```mermaid
sequenceDiagram
    participant RT as agent-runtime-core
    participant DISP as unified-harness-dispatcher
    participant LOOP as evidence-auditor-harness
    RT->>DISP: dispatchToolBatch(calls, round, handleTool)
    DISP-->>RT: BatchDispatchResult (within 40KB budget)
    RT->>LOOP: runEvidenceAuditRepairLoop(initialDraft)
    LOOP->>LOOP: Stage A Hydrator fast check
    LOOP->>RT: Stage B invokeAuditor (maxRounds=3, Pass 2+ diff)
    alt blockingIssues remain and progress made
        LOOP->>RT: invokeRepair(draft, blockingIssues, stage)
    else stalled or budget exhausted
        LOOP-->>RT: onAuditFailed checkpoint + EvidenceAuditError
    end
    LOOP-->>RT: Verified output value + trace metadata
```

### 1. Unified Harness & Tool Dispatch (`lib/harness/types.ts`, `lib/harness/dispatcher.ts`)

```ts
export type ToolExecutionMode = "read-only-parallel" | "stateful-serial";

export type HarnessTraceSink = { event: (kind: string, data?: unknown) => void };

export type ToolDeclaration = {
  type: "function";
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  mode?: ToolExecutionMode;
};

export type ToolResult<TOutput = unknown> = { ok: boolean; data: TOutput };

export type ToolSpec<TInput = unknown, TOutput = unknown> = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  mode: ToolExecutionMode;
  execute: (input: TInput, ctx: ToolExecutionContext) => Promise<ToolResult<TOutput>>;
};

export type RoundBudget = {
  maxRounds: number;
  maxConcurrentTools: number;
  maxBatchOutputBytes: number;
  maxCallsPerRound?: number;
  deadlineMs: number;
};

export const DEFAULT_ROUND_BUDGET: Omit<RoundBudget, "deadlineMs"> = {
  maxRounds: 10,
  maxConcurrentTools: 8,
  maxBatchOutputBytes: 40_000,
  maxCallsPerRound: 24,
};
```

- **Mode classification (`classifyToolExecutionMode`)**: Honors explicit `overrides[toolName]`; otherwise classifies `run_notebook`, `verify_trace_math`, `suggest_coaching_preference`, and any name starting with `save_`, `write_`, `update_`, `commit_`, or `set_` as `"stateful-serial"`. All other tools default to `"read-only-parallel"`.
- **Execution semantics (`dispatchToolBatch`)**: Contiguous `"read-only-parallel"` spans run concurrently via `runWithConcurrency(..., maxConcurrentTools)`; `"stateful-serial"` calls act as strict sequential barriers; output entries remain in original call order. `AgentInterruptedError` is re-thrown immediately rather than wrapped as a failed tool result.
- **Model transport (`ModelTransport`)**: Exposes `id: AgentProviderId` and `generateTurn({ choice, systemPrompt, messages, tools?, outputJsonSchema?, signal?, timeoutMs }) => Promise<TransportTurnResponse>` (`text`, `toolCalls`, `finishReason?`, `usage?`).
- **Round & receipt primitives**: `RoundBudgetGuard.startNextRound()` enforces `deadlineMs` and `maxRounds`; `ReceiptLedger.capture(tool, input, result)` hashes `JSON.stringify({ tool, input, result })` into a 20-char SHA-256 hex receipt ID.

### 2. Evidence Auditor V2 & Repair Loop (`lib/harnesses/evidence-auditor/types.ts`, `lib/harnesses/evidence-auditor/repair-loop.ts`)

- **Zod schemas**:
  - `auditSeveritySchema`: `"blocking" | "advisory"`
  - `auditIssueKindV2Schema`: `"contradicted-claim" | "unsupported-interpretation" | "fabricated-citation" | "premature-ready" | "missing-evidence" | "invalid-evidence" | "invalid-response"`
  - `auditIssueDomainSchema`: `"recording" | "technical" | "learner" | "response"`
  - `auditIssueV2Schema`: `{ id, severity, kind, domain, fieldPath (default "root"), message, sequences (int > 0, max 8), repairHint, goalpostDowngraded?, source?: "hydrator" | "auditor" }`
  - `evidenceAuditV2ModelSchema`: `{ ok: boolean, issues: AuditIssueV2ModelItem[] (max 6), priorResolutions: { issueId, status: "resolved" | "unresolved", note }[] }`
- **Fingerprinting & normalization**:
  - `issueFingerprint({ domain, kind, fieldPath, sequences, message })` emits `${domain}:${kind}:${fp}:${sortedSeqsOrNormAnchor}` (`40`-char normalized slug fallback when `sequences` is empty).
  - `normalizeAuditResultV2(raw)` accepts both V2 objects/JSON strings and legacy V1 `{ ok, issues }` (defaulting omitted `severity` to `"blocking"` and inferring `fieldPath` from `message`/`domain`).
  - `diffCandidateFields(prevRaw, nextRaw)` returns changed top-level and dotted `key.subKey` paths (skipping `technicalClaims`) for Pass-2+ `PriorAuditContext`.
- **Loop contract (`runEvidenceAuditRepairLoop`)**:
  - Stages: `"response-validation"` -> Stage-A `"evidence-hydrator"` -> Stage-B `"evidence-audit"` (with `compactAuditPayload` and `evidenceAuditPolicyV2`).
  - `invokeRepair` receives `{ draft, issues, blockingIssues, retrievedEvidence, unavailableEvidence, stage }`.
  - `onAuditFailed` emits a resumable checkpoint `{ draft, issues, retrievedEvidence, sources, model, effort }`.

### 3. `AgentRuntime` Public Entrypoints (`lib/agent-runtime.ts`)

- **`AgentRuntime.run(role, instructions, input, schema, attempt?, override?, options?)`**: Wraps `runInternal` in `traced()` (`traceStore`), recording `request` (`promptHash`, `schemaHash`) and `result` events, returning `{ value, threadId, model, effort?, sources?, research?, retrievedEvidence?, traceId? }`.
- **`AgentRuntime.runReflectionCoachSdkTurn(params)`**: Stage-C OpenAI-compat REPL runner (`runReflectionCoachSdk`) wired to `auditRunner` (`AgentRuntime.run(..., { audit: true })`) and `searchTechnicalFn`.
- **Timeouts & stripping**: Defaults `turnTimeoutMs = 180000`, `idleStallMs = 45000`, `midStreamIdleStallMs = 40000`, `activeStreamGraceMs = 30000`, `finalAuditAllowanceMs = 30000`, `rateLimitCooldownMs = 180000`. `stripInternalAuditFields` strips `askedQuestionIds`, `surfacedQuestionIds`, and `coachingSelectionNote` from both candidate and JSON schema before auditing.

## Implementors
- [[components/agent-runtime-and-harness/unified-harness-dispatcher|Unified Harness Dispatcher]] (`lib/harness/types.ts`, `lib/harness/dispatcher.ts`, `lib/harness/round-guard.ts`, `lib/harness/receipts.ts`) — Tool batch scheduling, byte budgeting, round guards, and SHA-256 receipt ledger.
- [[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]] (`lib/harnesses/evidence-auditor/types.ts`, `lib/harnesses/evidence-auditor/repair-loop.ts`, `lib/harnesses/evidence-auditor/auditor.ts`, `lib/harnesses/evidence-auditor/hydrator.ts`, `lib/harnesses/evidence-auditor/tools.ts`) — Stage-A hydration, Stage-B stateful auditing, goalpost downgrade protection, and progress-gated repair loop.
- [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]] (`lib/agent-runtime.ts`) — Orchestrates Codex `app-server`, [[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]], and [[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]] over this contract.

## Consumers
- [[features/agent-runtime-and-harness|Agent Runtime and Harness]] — Runtime execution, provider routing, and fallback (`resolveSolFallbackChoice`).
- [[features/coaching-and-reflection|Coaching and Reflection]] — Reflection turns, Question Review, debrief synthesis, and focused coaching.
- [[features/promptbook-reference-help|Promptbook Reference Help]] — Spoiler-guarded reference research with verified receipts.
- [[features/assessment-and-recording|Assessment and Recording]] — Background solving-chunk segmentation.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — Rating attribution and problem steering.
- [[features/agent-eval-suite|Agent Eval Suite]] — Isolated rollouts and Stage-C SDK evaluations.

## Validation rules
1. **Per-round & per-batch caps**: Calls at index `>= maxCallsPerRound` (`24`) fail fast without executing (`ok: false`, `durationMs: 0`). After execution, `enforceBatchPayloadBudget` trims largest `serializedContent` entries down to `max(512, floor(maxBatchOutputBytes / entries.length))` (and a `280`-byte second pass if needed) so total UTF-8 output stays `<= maxBatchOutputBytes` (`40_000` bytes).
2. **Invalid tool JSON arguments**: Unparseable `rawArguments` skip `handleTool`, populate `argError`, and return `{ ok: false, data: { error: argError } }` to the model.
3. **Audit issue bounds**: `evidenceAuditV2ModelSchema` and `normalizeAuditResultV2` cap returned issues at `6` and `sequences` per issue at `8` positive integers (`seq > 0`, deduplicated; `seq 0` is permitted by `evidenceAuditPolicyV2` on snapshot/focus fields and `[0, N]` ranges, though rejected for `[0, 0]` zero-width ranges).
4. **Stateful audit & SDK restrictions**: `runReflectionCoachSdkTurn` rejects non-OpenAI-compatible models via `isOpenAiCompatModelId`. `AgentRuntime.runInternal` aborts immediately when `AbortSignal` triggers (`AgentInterruptedError`) and checks `deadline` before every round.
