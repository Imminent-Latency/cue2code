---
type: concept
related_features:
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/diagnostics-feedback-and-reports]]"
last_updated: 2026-12-14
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

> [!abstract] At a glance
> Model-ID prefixes and per-feature presets route AI turns from `AgentRuntime` to Codex `app-server`, an ACP subprocess pool, or OpenAI-compatible HTTP endpoints. All three backends share unified cancellation, credential redaction, and latency-annotated trace telemetry.

## What it is
`AgentRuntime` (`lib/agent-runtime.ts`) routes every AI workflow across **three execution transports** selected by model-ID prefix and per-feature settings:
1. **Codex `app-server` JSON-RPC** (`openai_http` wire API): Manages ChatGPT-authenticated Codex threads (`approvalPolicy: "never"`, `sandbox: "read-only"`), idle-stall detection (`45s`/`40s`), stream grace (`30s`), and `resolveSolFallbackChoice()`.
2. **ACP Subprocess Pool** (`claude-acp/*`, `codex-acp/*` in `lib/acp-runtime.ts`): Runs `@agentclientprotocol/claude-agent-acp` and `@agentclientprotocol/codex-acp` (`fs: false, terminal: false`) bridged to Cue2Code tools via `AcpToolBroker` and `tools/acp-mcp-bridge.mjs`.
3. **OpenAI-Compatible HTTP Endpoints** (`openai-compat/<providerId>/*`): Queries Ollama Cloud, OpenRouter, or custom providers from `0o600` `.local/openai-providers.json` with capability downgrades, loop breakers, and JSON repair.

> [!info]- Details: transport mechanics
> - ACP permissions route through `choosePermissionOption()` over an ephemeral `0o600` Unix socket (`AcpToolBroker` + stdio MCP `tools/acp-mcp-bridge.mjs`).
> - OpenAI-compatible transport (`lib/openai-compat-runtime.ts`, `lib/openai-compat-store.ts`) uses `dispatchToolBatch()` + `RoundBudgetGuard`, HTTP `400`/`422` capability downgrades (`tools` / `reasoning_effort` / `json_schema` -> `json_object` -> `prompt`), tool loop breakers (`updateLoopBreaker`), plain-text REPL mode (`openTextReplSession`), and structured JSON repair.

All three backends share **per-feature Low/Custom routing**, **cooperative cancellation**, **credential-redacted trace logging**, and **performance-annotated model pickers**.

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

- [[features/agent-runtime-and-harness|Agent Runtime and Harness]]: [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]], [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]], [[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]], [[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]], and [[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]] handle routing, transport dispatch, and cancellation.
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]: [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]] normalizes event streams, redacts credentials, tracks usage, and feeds `ConnectionsView` / `AgentsHub`.
- [[features/agent-eval-suite|Agent Eval Suite]]: [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]] and [[components/agent-eval-suite/cli-eval-runners|CLI Eval Runners]] benchmark providers and feed performance badges into `AgentSettings`.

> [!info]- Details: transport callers by feature
> - `lib/agent-settings.ts`, `lib/agent-settings-store.ts`: routes 6 feature slots (`reference`, `reflection`, `auditor`, `evaluation`, `coaching`, `planning`) across Low (`baselineAgentModel()`) vs. Custom presets and role-paired teams (`"openai-low"`, `"claude-low"`).
> - `lib/agent-runtime.ts` (`globalThis.duoAgent`): dispatches Codex `app-server`, `isAcpModelId()`, and `isOpenAiCompatModelId()`; `lib/agent-abort.ts` manages `AsyncLocalStorage` `AbortSignal` scopes and `cancelAndWait()` across Codex `turn/interrupt`, ACP `session/cancel`, and HTTP `AbortController`.
> - `lib/agent-traces.ts`, `lib/agent-trace-presentation.ts`: normalizes `message.delta`, `tool.started`/`tool.completed`, `usage.updated`, `model.fallback`, `turn.idle_stall`, and `tool.stall_breaker`, runs `redact()`, and tracks `agent_usage_ledger` by `(feature, stage, model)`.
> - `lib/eval-model-hints.ts`: aggregates `.local/evals/` `report.json` benchmarks via `collectEvalModelHints()` into `GET /api/agent/settings` and `components/agent-settings.tsx`; `tools/acp-smoke.ts`, `tools/acp-workflow-eval.ts`, and `tools/coaching-model-eval.ts` run side-by-side evals.

## Key decisions
- [[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]: explains adding `AcpRuntimePool` (over private Unix-socket MCP bridging) and `OpenAiCompatRuntime` alongside Codex `app-server` instead of building per-provider loops everywhere.
