---
type: concept
related_features:
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/diagnostics-feedback-and-reports]]"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Multi-Provider Agent Execution"
summary: "Cue2Code executes every AI workflow through a single logical AgentRuntime (lib/agent-runtime.ts) that dispatches across three heterogeneous execution transports based on model-ID prefix and per-feature settings."
---

# Multi-Provider Agent Execution

## What it is
Cue2Code executes every AI workflow through a single logical `AgentRuntime` (`lib/agent-runtime.ts`) that dispatches across **three heterogeneous execution transports** based on model-ID prefix and per-feature settings:
1. **Codex `app-server` JSON-RPC** (`openai_http` wire API by default, avoiding WebSocket hangs): Manages ChatGPT-authenticated Codex threads (`approvalPolicy: "never"`, `sandbox: "read-only"`), idle-stall detection (`45s` / `40s` mid-stream), active-stream deadline grace (`30s`), and automatic 429/capacity fallback (`resolveSolFallbackChoice()`).
2. **ACP Subprocess Pool** (`claude-acp/*`, `codex-acp/*` in `lib/acp-runtime.ts`): Spawns `@agentclientprotocol/claude-agent-acp` and `@agentclientprotocol/codex-acp` subprocesses with `fs: false, terminal: false`, bridging Cue2Code's dynamic read-only tools through an ephemeral `0o600` Unix-socket `AcpToolBroker` and `tools/acp-mcp-bridge.mjs` stdio MCP server, enforced by `choosePermissionOption()`.
3. **OpenAI-Compatible HTTP Endpoints** (`openai-compat/<providerId>/*` in `lib/openai-compat-runtime.ts`, `lib/openai-compat-store.ts`): Connects to Ollama Cloud, OpenRouter, local Ollama, or custom endpoints stored in `0o600` ".local/openai-providers.json", using `dispatchToolBatch()` + `RoundBudgetGuard`, HTTP `400`/`422` capability downgrades (`tools` / `reasoning_effort` / `json_schema` -> `json_object` -> `prompt`), tool loop breakers (`updateLoopBreaker`), plain-text REPL mode (`openTextReplSession`), and structured JSON repair.

Across all three backends, Cue2Code enforces uniform **per-feature Low/Custom routing**, **cooperative cancellation**, **credential-redacted trace observability**, and **performance-annotated model pickers**.

## Where it appears

```mermaid
graph LR
    CON[multi-provider-agent-execution] --> AR[agent-runtime-and-harness]
    CON --> DIAG[diagnostics-feedback-and-reports]
    CON --> EVAL[agent-eval-suite]
    CON --> DEC[chose-acp-and-openai-compat-runtimes]
    AR --> SET[agent-settings-and-routing]
    AR --> CORE[agent-runtime-core]
    AR --> ACP[acp-provider-pool]
    AR --> OAI[openai-compat-runtime]
    AR --> ABT[agent-symbols-and-abort]
    DIAG --> ATW[agent-traces-and-workflow-graph]
    EVAL --> HINT[eval-suite-store-and-hints]
    class CON,AR,DIAG,EVAL,DEC,SET,CORE,ACP,OAI,ABT,ATW,HINT internal-link;
```

- [[features/agent-runtime-and-harness|Agent Runtime and Harness]] — [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]] (`lib/agent-settings.ts`, `lib/agent-settings-store.ts`) routes six feature slots (`reference`, `reflection`, `auditor`, `evaluation`, `coaching`, `planning`) via Low (`baselineAgentModel()`) vs. Custom presets and synthesizes role-paired team profiles (`"openai-low"`, `"claude-low"`). [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]] (`lib/agent-runtime.ts`) maintains an HMR-safe singleton (`globalThis.duoAgent`), executes Codex `app-server` turns, and dispatches `isAcpModelId()` to [[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]] and `isOpenAiCompatModelId()` to [[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]]. [[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]] (`lib/agent-abort.ts`) coordinates `AsyncLocalStorage` `AbortSignal` scopes and `cancelAndWait()` across Codex `turn/interrupt`, ACP `session/cancel`, and HTTP `AbortController`.
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] — [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]] (`lib/agent-traces.ts`, `lib/agent-trace-presentation.ts`) normalizes event streams from all three transports (`message.delta`, `tool.started`/`tool.completed`, `usage.updated` coalescing, `model.fallback`, `turn.idle_stall`, `tool.stall_breaker`), runs `redact()` before SQLite persistence, tracks `agent_usage_ledger` tokens by `(feature, stage, model)`, and surfaces provider status in `ConnectionsView` / `AgentsHub`.
- [[features/agent-eval-suite|Agent Eval Suite]] — [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]] (`lib/eval-model-hints.ts`) aggregates report.json benchmarks under .local/evals/ across Codex, ACP, and OpenAI-compatible models into `collectEvalModelHints()`, powering latency/pass-rate badges in `GET /api/agent/settings` and the `AgentSettings` UI (`components/agent-settings.tsx`), while [[components/agent-eval-suite/cli-eval-runners|CLI Eval Runners]] (`tools/acp-smoke.ts`, `tools/acp-workflow-eval.ts`, `tools/coaching-model-eval.ts`) benchmark providers side-by-side.

## Key decisions
- [[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]] — Why Cue2Code added `AcpRuntimePool` (over private Unix-socket MCP bridging) and `OpenAiCompatRuntime` alongside Codex `app-server` instead of building provider-specific SDK loops everywhere.
