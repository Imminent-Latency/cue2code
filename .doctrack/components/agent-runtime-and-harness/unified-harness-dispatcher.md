---
feature: "[[features/agent-runtime-and-harness]]"
type: component
files:
  - lib/harness/dispatcher.ts
  - lib/harness/receipts.ts
  - lib/harness/round-guard.ts
  - lib/harness/types.ts
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
depends_on:
  - "[[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]]"
  - "[[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]"
related:
  - "[[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]"
  - "[[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]]"
  - "[[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]"
  - "[[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]"
aliases:
  - "Unified Harness Dispatcher"
summary: "Provides the shared harness execution primitives (dispatchToolBatch, RoundBudgetGuard, ReceiptLedger, and ModelTransport / ToolSpec contracts) that govern parallel read-only vs. serial stateful..."
---

# Unified Harness Dispatcher

## Responsibility
Provides the shared harness execution primitives (`dispatchToolBatch`, `RoundBudgetGuard`, `ReceiptLedger`, and `ModelTransport` / `ToolSpec` contracts) that govern parallel read-only vs. serial stateful tool execution, round/wall-clock caps, UTF-8 batch payload budgeting, and tamper-evident tool receipts.

## Architecture

```mermaid
flowchart LR
    TYPES[harness-types] --> DISP[dispatchToolBatch]
    TYPES --> GUARD[RoundBudgetGuard]
    OAI[openai-compat-runtime] --> DISP
    OAI --> GUARD
    DISP --> PAR["read-only-parallel span (<=8 concurrent)"]
    DISP --> SER["stateful-serial barrier"]
    PAR --> BUD["enforceBatchPayloadBudget (40 KB)"]
    SER --> BUD
    RCPT[ReceiptLedger] -. SHA-256 receipts .-> HARNESS[Domain Harnesses]
    class OAI internal-link;
```

## Internal Logic

### Contracts & Tool Classification (`lib/harness/types.ts`)
- **Defaults (`DEFAULT_ROUND_BUDGET`)**: `maxRounds: 10`, `maxConcurrentTools: 8`, `maxBatchOutputBytes: 40_000`, `maxCallsPerRound: 24`.
- **Execution Classification (`classifyToolExecutionMode`)**: Applies explicit `overrides` first; otherwise marks `DEFAULT_SERIAL_TOOLS` (`run_notebook`, `verify_trace_math`, `suggest_coaching_preference`) and prefix matches (`save_`, `write_`, `update_`, `commit_`, `set_`) as `"stateful-serial"`, and all other tools as `"read-only-parallel"`.
- **Interfaces**: Defines `ToolSpec`, `ToolDeclaration`, `ToolCallRequest`, `ToolCallDispatchEntry`, `BatchDispatchResult`, `RoundBudget`, `TransportMessage`, `TransportTurnResponse`, and `ModelTransport`.

### Parallel Read-Only Dispatcher & Payload Budgeting (`lib/harness/dispatcher.ts`)
- **Span Partitioning (`dispatchToolBatch`)**: Scans a round's `calls` in order. Each `"stateful-serial"` call runs alone as an ordering barrier; each contiguous span of `"read-only-parallel"` calls runs via `runWithConcurrency()` capped at `maxConcurrentTools` while preserving original indices in `entries`.
- **Per-Call Guards & Tracing**: Checks `throwIfAborted(signal)` before spans and individual calls, rejects calls at `idx >= maxCallsPerRound`, parses JSON arguments safely, and emits `tool.batch.started`, `tool.started`, and `tool.completed`. If a parallel worker rejects with `AgentInterruptedError`, it rethrows immediately instead of converting it to a tool error.
- **Two-Pass Batch Payload Trimmer (`enforceBatchPayloadBudget`)**: Measures total UTF-8 bytes across `serializedContent`. When over `maxBatchOutputBytes`:
  1. Sorts entries largest-first and trims payloads exceeding `fairShare = max(512, floor(maxBatchOutputBytes / entries.length))`.
  2. Runs a second pass with `tightCap = max(280, floor(maxBatchOutputBytes / entries.length))` if medium payloads still push the batch over budget.
  Trimmed entries are replaced with `{ truncated: true, originalBytes, hint, preview }` via `truncateSerializedValue()`.

### Round & Deadline Guard + Receipt Ledger (`lib/harness/round-guard.ts`, `lib/harness/receipts.ts`)
- **`RoundBudgetGuard`**: Tracks `roundsUsed`, `remainingMs()`, `hasRemainingRound()`, and `startNextRound(label)` (throws if wall-clock `deadlineMs` expired or `roundsUsed > maxRounds`).
- **`ReceiptLedger`**: Content-addresses tool calls via 20-hex-char SHA-256 of `{ tool, input, result }` (`capture`, `get`, `has`, `listByTool`, `bundle`) for downstream evidence verification.

## Relationships
- **Part of**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]]
- **Used by**: [[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]]
- **Depends on**: [[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]], [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]
- **Concepts & Interfaces**: [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]], [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]], [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]], [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]
