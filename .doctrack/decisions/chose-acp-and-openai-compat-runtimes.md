---
type: decision
status: accepted
date: 2026-12-05
related_features:
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/agent-eval-suite]]"
  - "[[features/diagnostics-feedback-and-reports]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose ACP and OpenAI-Compat Runtimes"
summary: "Keep AgentRuntime (lib/agent-runtime.ts) as a single HMR-safe facade that dispatches by model-ID prefix across three complementary runtimes, configurable per feature slot in AgentSettings (lib/agent-settings.ts, lib/agent-settings-store.ts)."
---

# Decision: Chose ACP and OpenAI-Compat Runtimes

> [!abstract] At a glance
> Routing by model-ID prefix inside `AgentRuntime` lets Cue2Code run Codex `app-server`, ACP subprocess pools, and OpenAI-compatible HTTP endpoints behind one contract. A `0o600` Unix-socket MCP bridge and read-only capability downgrades preserve tool sandboxing across providers.

## Status
**Accepted**

## Context
Cue2Code initially ran all AI workflows through a local `codex app-server` subprocess backed by the learner's existing ChatGPT sign-in. While convenient for zero-API-key onboarding, relying solely on one vendor transport created four practical problems:
- **Single-vendor quota & rate-limit fragility**: Heavy multi-stage pipelines (`question-review`, `reflection`, `auditor`, `debrief`) could hit `429` or capacity limits on one provider without an alternative model family to route to.
- **Role specialization across providers**: Learners and eval suites benefit from pairing deep reasoning models with fast low-latency models across providers (e.g., `openai-low` Astra + Sol vs. `claude-low` Opus + Sonnet, or custom per-feature model slots for `reference`, `reflection`, `auditor`, `evaluation`, `coaching`, and `planning`).
- **Subscription CLI vs. HTTP API flexibility**: Some learners authenticate via existing Claude Code / Codex CLI subscriptions, while offline/cost-controlled workflows and the 8-model Stage-C eval suite (`ollama/*`, OpenRouter, local Ollama) require standard HTTP OpenAI Chat Completions endpoints.
- **Strict sandbox & tool-scoping invariants**: Every runtime must enforce read-only execution (no shell/filesystem mutation by coaching agents), expose Cue2Code's scoped dynamic tools (`replay`, `read_evidence`, `run_notebook`, etc.), emit unified traces to `diagnostics.sqlite`, and return validated structured JSON.

## Decision
Keep **`AgentRuntime` (`lib/agent-runtime.ts`)** as a single HMR-safe facade that dispatches by model-ID prefix across **three complementary runtimes**, configurable per feature slot in `AgentSettings` (`lib/agent-settings.ts`, `lib/agent-settings-store.ts`):

1. **Native Codex `app-server` (`codex`)**: Spawns `codex app-server --listen stdio://` in `.local/agent-workspace` (defaulting to `openai_http` via `https://chatgpt.com/backend-api/codex` unless `C2C_CODEX_TRANSPORT === "websocket"`), with built-in shell/apps/multi-agent tools disabled, scoped `item/tool/call` dispatch, idle-stall timers (`45s`/`40s`), and automatic `rateLimitCooldownMs` (`180s`) fallback to `gpt-6.2-sol`/`gpt-6.1-sol`.
2. **ACP Provider Pool + Private Unix-Socket MCP Bridge (`lib/acp-runtime.ts`, `tools/acp-mcp-bridge.mjs`)**:
   - Addresses models via `claude-acp/<rawModel>`, `agy-acp/<rawModel>` (`agy acp --process-per-session --include-default-customizations=false --agent cue2code-sandbox --sandbox --disable-telemetry` with workspace-local `.agents/agents/cue2code-sandbox.md` locking `tools: []` and `commandExecutionPolicy: off`), and `codex-acp/<rawModel>`.
   - Enforces `initialize` with `fs: false, terminal: false` and strict `choosePermissionOption()` sandboxing (approving only explicitly allowlisted Cue2Code MCP tool names, or `WebSearch` solely when `searchDomains` is set; `agy-acp` omits search tools and rejects `searchDomains`).
   - Bridges Cue2Code's dynamic tools into ACP adapters via `AcpToolBroker` over a `0o600` Unix domain socket (`tools.sock` inside a `0o700` temp directory) with ephemeral per-session UUID tokens and `tools/acp-mcp-bridge.mjs` stdio MCP negotiation (`2024-11-05`, `2025-03-26`, `2025-06-18`, `2025-11-25`, `server/discover`).
   - Performs balanced JSON extraction (`extractStructuredJson`) plus a single automatic JSON-repair turn (`min(timeoutMs, 60000)`) on malformed initial responses.
3. **OpenAI-Compatible HTTP Runtime (`lib/openai-compat-runtime.ts`, `lib/openai-compat-store.ts`)**:
   - Addresses models via `openai-compat/<providerId>/<rawModel>` (normalizing `ollama/*`, `ollama-cloud/*`, `ollama-local/*`, and `openrouter/*` shorthands).
   - Supports built-in presets (`ollama-cloud`, `openrouter`, `ollama-local` at `127.0.0.1:11434/v1`) and custom endpoints persisted at `0o600` in ".local/openai-providers.json".
   - Executes parallel/serial tool loops via `dispatchToolBatch()` + `RoundBudgetGuard` (`MAX_TOOL_ROUNDS = 24`), automatically downgrades unsupported parameters (`json_schema` → `json_object` → `prompt`, `tools`, `reasoning_effort`) on `400`/`422`, retries transient `429`/`502`/`503`/`504`, strips `<think>...</think>` blocks, breaks repeated tool-call loops (`updateLoopBreaker`), and supports plain-text REPL mode (`openTextReplSession`) for SDK evals.

```mermaid
flowchart TD
    SET[agent-settings-and-routing] --> CORE[agent-runtime-core]
    CORE -->|default / chatgpt| CODEX[Codex app-server stdio]
    CORE -->|claude-acp / codex-acp| ACP[acp-provider-pool]
    CORE -->|openai-compat/*| OAI[openai-compat-runtime]
    ACP --> SOCK[AcpToolBroker 0600 Unix Socket]
    SOCK --> BRIDGE[acp-mcp-bridge.mjs]
    OAI --> DISP[unified-harness-dispatcher]
    CORE --> AUD[evidence-auditor-harness]
    class SET,CORE,ACP,OAI,DISP,AUD internal-link;
```

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|-------------|------|------|--------------|
| Single-vendor lock-in to Codex `app-server` | One transport to maintain; native `item/tool/call` and ChatGPT web search | Exposes the entire app to one provider's rate limits/downtime; blocks Anthropic Claude CLI users, local Ollama models, and multi-model eval cohorts | Insufficient resilience and prevents cross-provider benchmarking (`STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md` tested 8 Ollama Cloud models) |
| Direct Anthropic / OpenAI raw HTTP SDKs only (skipping ACP) | Simpler HTTP clients; no adapter subprocesses | Forces every user to paste paid API keys instead of reusing authenticated Claude Code / Codex CLI plans; requires reimplementing adapter session management | ACP lets Cue2Code leverage existing CLI subscriptions (`claude auth status`) while maintaining `fs: false, terminal: false` tool isolation |
| Direct HTTP localhost server for ACP tool callbacks instead of Unix socket | Familiar HTTP routing | Exposes a local TCP port where other local processes could probe tool endpoints without filesystem permissions | `0o700` directory + `0o600` Unix socket (`tools.sock`) + per-session UUID token limits tool callbacks strictly to the spawned child process user |

## Consequences
- **Provider-agnostic role routing & evals**: Users can toggle one-click `Low` vs. `Custom` presets or role-paired team profiles (`openai-low`, `claude-low`) in Settings → Connections, and `tools/coaching-model-eval.ts` can compare Codex, Claude ACP, and OpenAI-compatible models side by side under identical `EvidenceAuditor` and trace contracts.
- **Capability asymmetry handled at the boundary**: Generic OpenAI-compat endpoints lack Codex's domain-restricted `WebSearch` tool (`searchDomains` is rejected in `OpenAiCompatRuntime` and `search_java_reference`/`search_cpp_reference` are omitted from `researchTools`), and `OpenAiCompatRuntime` must perform adaptive `response_format` / `tools` downgrade and `<think>` tag stripping for heterogeneous models.
- **Lifecycle & secret hygiene**: `AgentRuntime.close()` must tear down Codex, `AcpRuntimePool` subprocesses/sockets, and `OpenAiCompatRuntime` caches on exit, while provider API keys in ".local/openai-providers.json" are stored `0o600`, masked in `/api/agent/providers`, and redacted from HTTP error diagnostics (`sanitizeHttpErrorBody`).

## Related Documentation
- [[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]]
- [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]
- [[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]]
- [[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]]
- [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]
- [[components/agent-runtime-and-harness/unified-harness-dispatcher|Unified Harness Dispatcher]]
- [[references/imported/IMPLEMENTATION|Implementation Log]]
