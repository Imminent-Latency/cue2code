---
feature: "[[features/agent-runtime-and-harness]]"
type: component
files:
  - lib/agent-abort.ts
  - lib/agent-retry.ts
  - lib/agent-symbols.ts
  - app/api/agent/symbols/route.ts
  - components/use-agent-symbols.ts
last_updated: 2026-12-08
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]"
  - "[[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]]"
  - "[[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]]"
  - "[[components/agent-runtime-and-harness/unified-harness-dispatcher|Unified Harness Dispatcher]]"
  - "[[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
depends_on:
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
aliases:
  - "Agent Symbols and Abort"
summary: "Provides cross-turn cooperative cancellation (AsyncLocalStorage abort scopes and active-run registry), reflection auto-retry classification, and bidirectional Java (browser CheerpJ LSP bridge) and..."
---

# Agent Symbols and Abort

## Responsibility
Provides cross-turn cooperative cancellation (`AsyncLocalStorage` abort scopes and active-run registry), reflection auto-retry classification, and bidirectional Java (browser CheerpJ LSP bridge) and C++ (`clangd` server LSP) symbol resolution for evidence-backed coaching.

## Architecture & Browser Symbol Bridge

```mermaid
sequenceDiagram
    participant RT as agent-runtime-core
    participant SYM as agent-symbols
    participant API as "/api/agent/symbols"
    participant HOOK as use-agent-symbols
    participant LSP as java-browser-lsp

    HOOK->>API: GET ?id=attemptId (every 500ms)
    API->>SYM: recordSymbolBridgePoll() + pendingSymbolJobs()
    RT->>SYM: requestJavaSymbol(attempt, input, 20s, noBridgeTimeout=1.5s)
    SYM-->>API: queued SymbolJob (with SHA-256 sourceHash)
    API-->>HOOK: { jobs }
    HOOK->>LSP: java().request("inspect", { text, position, supportContext })
    LSP-->>HOOK: { hover, signatures, definition }
    HOOK->>API: POST { attemptId, id, sourceHash, result }
    API->>SYM: completeSymbolJob() -> resolves JavaSymbolEvidence (javaProfile: 25)
```

## Internal Logic

### Cooperative Cancellation & Active Run Registry (`lib/agent-abort.ts`)
- **`AgentInterruptedError` & `isAgentInterruptedError`**: Marks user-initiated or preempted interruptions with `interrupted = true` and `traceStatus = "interrupted"`.
- **AsyncLocalStorage Scope**: `globalThis.duoAbortScope` binds an `AbortSignal` across async call stacks via `withAbortSignal()`, `currentAbortSignal()`, and `throwIfAborted()`.
- **Active Run Registry (`globalThis.duoActiveAgentRuns`)**: Maps canonical run keys—`agentRunKey(attemptId)` (`agent:<id>`), `javaHelpRunKey(attemptId)` (`java-help:<id>`), and `PRESCRIPTION_COACH_RUN_KEY` (`"prescription:coach"`)—to `{ runId, controller, settled }`. `registerActiveRun()` ensures `release()` only deletes matching `runId`s; `cancelActiveRun()` and `cancelAndWait(key, timeoutMs = 5000)` abort in-flight runs cleanly before replacement or user stop.

### Auto-Retry Classification (`lib/agent-retry.ts`)
- **`shouldAutoRetryReflectError(message)`**: Permits one automatic client/route retry only when `message` matches `RETRYABLE_REFLECT_PATTERNS` (timeouts, network/socket drops, unreadable/unverified response, interrupted turn, invalid recording range) and does NOT match `NON_RETRYABLE_REFLECT_PATTERNS` (missing intake, already running, auth required, pending reflection lock, abort/stopped by user).

### Java & C++ Symbol Inspection (`lib/agent-symbols.ts`, `app/api/agent/symbols/route.ts`, `components/use-agent-symbols.ts`)
- **Snapshot Validation (`symbolSnapshot`)**: Validates `symbolArgs` (`document: "recording" | "coached"`, `seq`, 1-based `line`, `column`), replays the target buffer (`replay()` or `attempt.followup.coachedCode`), checks bounds, and computes SHA-256 `sourceHash`.
- **Browser Java Bridge (`requestJavaSymbol`, `pendingSymbolJobs`, `completeSymbolJob`)**:
  - Tracks live browser pollers in `globalThis.duoSymbolHeartbeats` (`hasActiveSymbolBridge`, TTL `5_000ms`). If `noBridgeTimeout` (`1500ms` from `agent-runtime-core`) is set and no poller is active, the job fails fast unless a `GET /api/agent/symbols` poll arrives in time and promotes the timer to `fullTimeoutMs` (`20000ms`).
  - `completeSymbolJob()` verifies `attemptId` and `sourceHash` match, rejects responses > `60000` chars, requires non-empty `hover`, `signatures`, or `definition`, and resolves `JavaSymbolEvidence` with `javaProfile: 25`.
  - Respects `browserSymbolsDisabled(disableOption)` (`disableOption || C2C_DISABLE_BROWSER_SYMBOLS === "1"`).
- **Direct C++ Inspection (`requestCppSymbol`)**: Invokes `cppLsp().inspect()` on the server with 0-based coordinates and `supportContext`, returning `JavaSymbolEvidence` tagged `language: "cpp"`, `languageProfile: "C++23"`.
- **Endpoint & Hook (`/api/agent/symbols`, `useAgentSymbols`)**: Local-only (`localRequest`) `GET`/`POST` routes paired with a 500ms polling React hook that calls `java().request("inspect", ...)` and deduplicates in-flight `job.id`s.

## Relationships
- **Part of**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]]
- **Used by**: [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]], [[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]], [[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]], [[components/agent-runtime-and-harness/unified-harness-dispatcher|Unified Harness Dispatcher]], [[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Depends on**: [[features/editor-and-languages|Editor and Languages]] (`java-browser-lsp`, `cpp-clangd-lsp`), [[features/assessment-and-recording|Assessment and Recording]] (`recording`), [[features/storage-and-profiles|Storage and Profiles]] (`http-and-validation`)
