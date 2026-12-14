---
feature: agent-runtime-and-harness
type: feature
doctrack_version: "4.1.0"
files:
  - lib/agent-runtime.ts
  - lib/agents.ts
  - lib/agent-formatting.ts
  - lib/agent-evidence.ts
  - lib/research-types.ts
  - components/research-sources.tsx
  - lib/acp-runtime.ts
  - tools/acp-mcp-bridge.mjs
  - lib/openai-compat-runtime.ts
  - lib/openai-compat-store.ts
  - lib/local-llm-bridge.ts
  - lib/local-ollama-bridge.ts
  - app/api/agent/local-llm/route.ts
  - app/api/agent/providers/route.ts
  - components/openai-providers-card.tsx
  - components/use-local-llm-bridge.ts
  - lib/agent-settings.ts
  - lib/agent-settings-store.ts
  - app/api/agent/settings/route.ts
  - components/agent-settings.tsx
  - lib/harness/dispatcher.ts
  - lib/harness/receipts.ts
  - lib/harness/round-guard.ts
  - lib/harness/types.ts
  - lib/harnesses/evidence-auditor/auditor.ts
  - lib/harnesses/evidence-auditor/hydrator.ts
  - lib/harnesses/evidence-auditor/index.ts
  - lib/harnesses/evidence-auditor/repair-loop.ts
  - lib/harnesses/evidence-auditor/tools.ts
  - lib/harnesses/evidence-auditor/types.ts
  - lib/agent-abort.ts
  - lib/agent-retry.ts
  - lib/agent-symbols.ts
  - app/api/agent/symbols/route.ts
  - components/use-agent-symbols.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Agent Runtime and Harness"
summary: "Provides Cue2Code's multi-provider AI execution layer (Codex app-server, ACP subprocess adapters, and OpenAI-compatible HTTP endpoints), per-feature Low/Custom model routing, unified parallel/serial tool dispatch, two-stage evidence auditing and repair, cooperative abort/stall recovery, and live Java/C++ LSP symbol resolution."
---

# Agent Runtime and Harness

> [!abstract] At a glance
> `AgentRuntime` unifies Codex `app-server`, ACP subprocess pools, and OpenAI-compatible HTTP endpoints behind read-only sandboxing, per-feature Low/Custom routing, and cooperative `AbortSignal` cancellation. Extracted Layer 1 dispatchers and the two-stage Evidence Auditor enforce parallel tool budgets and claim verification across all domain harnesses.

## Purpose
Provides Cue2Code's multi-provider AI execution layer (Codex `app-server`, ACP subprocess adapters, and OpenAI-compatible HTTP endpoints), per-feature Low/Custom model routing, unified parallel/serial tool dispatch, two-stage evidence auditing and repair, cooperative abort/stall recovery, and live Java/C++ LSP symbol resolution.

## Architecture

```mermaid
flowchart TD
    SET[agent-settings-and-routing] --> CORE[agent-runtime-core]
    CORE --> ACP[acp-provider-pool]
    CORE --> OAI[openai-compat-runtime]
    OAI --> DISP[unified-harness-dispatcher]
    CORE --> AUD[evidence-auditor-harness]
    CORE --> ABT[agent-symbols-and-abort]
    COACH[coaching-and-reflection] --> CORE
    PB[promptbook-reference-help] --> CORE
    EVAL[agent-eval-suite] --> CORE
    CORE --> DIAG[diagnostics-feedback-and-reports]
    ABT --> ED[editor-and-languages]
    SET --> ST[storage-and-profiles]
    class SET,CORE,ACP,OAI,DISP,AUD,ABT,COACH,PB,EVAL,DIAG,ED,ST internal-link;
```

### Components
- [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]] — Singleton `AgentRuntime`, Codex `app-server` JSON-RPC lifecycle (`openai_http` transport, stall/429 Sol fallback), `lib/agents.ts` harness facade, `AgentEvidence` receipt ledger, `agentFormattingPolicy`, `ResearchBundle` types, and `ResearchSources`.
- [[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]] — `AcpRuntimePool` for `claude-acp` and `codex-acp` subprocesses, private `0o600` Unix-socket `AcpToolBroker` + stdio `tools/acp-mcp-bridge.mjs`, `choosePermissionOption()` sandboxing, and `extractStructuredJson()` with JSON repair.
- [[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]] — `OpenAiCompatRuntime` and ".local/openai-providers.json" (runtime config store) for Ollama Cloud, OpenRouter, local Ollama, and custom HTTP endpoints, with HTTP 400/422 capability downgrades, loop breaking, plain-text SDK REPL mode, `/api/agent/providers`, and `OpenAiProvidersCard`.
- [[components/agent-runtime-and-harness/local-llm-bridge-relay|Local LLM Bridge Relay]] — Loopback extension proxy (`lib/local-llm-bridge.ts`, `lib/local-ollama-bridge.ts`, `/api/agent/local-llm`, `useLocalLlmBridge`) routing localhost AI endpoints through Cue2Code Bridge v0.5.0+.
- [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]] — `agentFeatures` & Low/Custom presets (`resolveAgentChoice`, `resolveAuditorChoice`), role-paired team profiles, `.local/agent-settings.json` persistence/migration, `/api/agent/settings`, and `AgentSettings` UI.
- [[components/agent-runtime-and-harness/unified-harness-dispatcher|Unified Harness Dispatcher]] — `dispatchToolBatch()` (concurrent `read-only-parallel` spans vs. `stateful-serial` barriers and 40KB two-pass payload budgeting), `RoundBudgetGuard`, `ReceiptLedger`, and `ModelTransport` contracts.
- [[components/agent-runtime-and-harness/evidence-auditor-harness|Evidence Auditor Harness]] — Stage A deterministic `hydrateAndVerifyCandidate()` pre-verifier, Stage B `compactAuditPayload()` + bounded-tool `postProcessStatefulAudit()` (anti-goalpost & stdlib filters), and progress-gated `runEvidenceAuditRepairLoop()`.
- [[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]] — `AsyncLocalStorage` abort scopes & active-run registry (`agent-abort`), `shouldAutoRetryReflectError()`, and browser Java CheerpJ / server `clangd` symbol inspection (`agent-symbols`, `/api/agent/symbols`, `use-agent-symbols`).

## Key Files
- `lib/agent-runtime.ts`, `lib/agents.ts` — `AgentRuntime` singleton (`agent()`), `evaluate()`, `answerJavaReference()`, and harness re-exports
- `lib/agent-evidence.ts`, `lib/agent-formatting.ts`, `lib/research-types.ts`, `components/research-sources.tsx` — Evidence receipts, GFM formatting rules, and citation UI
- `lib/acp-runtime.ts`, `tools/acp-mcp-bridge.mjs` — ACP subprocess pool and stdio-to-Unix-socket MCP bridge
- `lib/openai-compat-runtime.ts`, `lib/openai-compat-store.ts`, `app/api/agent/providers/route.ts`, `components/openai-providers-card.tsx` — OpenAI-compatible HTTP transport, config store, API, and Connections card
- `lib/agent-settings.ts`, `lib/agent-settings-store.ts`, `app/api/agent/settings/route.ts`, `components/agent-settings.tsx` — Feature routing, Low/Custom presets, team profiles, and Settings UI
- `lib/harness/dispatcher.ts`, `lib/harness/receipts.ts`, `lib/harness/round-guard.ts`, `lib/harness/types.ts` — Shared tool-batch dispatcher, round/deadline guard, and receipt ledger
- `lib/harnesses/evidence-auditor/auditor.ts`, `lib/harnesses/evidence-auditor/hydrator.ts`, `lib/harnesses/evidence-auditor/index.ts`, `lib/harnesses/evidence-auditor/repair-loop.ts`, `lib/harnesses/evidence-auditor/tools.ts`, `lib/harnesses/evidence-auditor/types.ts` — Two-stage Evidence Auditor & repair loop
- `lib/agent-abort.ts`, `lib/agent-retry.ts`, `lib/agent-symbols.ts`, `app/api/agent/symbols/route.ts`, `components/use-agent-symbols.ts` — Cancellation, retry gating, and Java/C++ symbol resolution

## Dependencies
- **Internal**: [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]], [[features/agent-eval-suite|Agent Eval Suite]], [[features/storage-and-profiles|Storage and Profiles]], [[features/editor-and-languages|Editor and Languages]]
- **Concepts**: [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]], [[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]], [[concepts/evidence-backed-coaching-and-auditing|Evidence-Backed Coaching and Auditing]]
- **Decisions**: [[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]], [[decisions/chose-low-effort-model-shortlist-and-profiles|Chose Low-Effort Model Shortlist, Best-Balance Default, and Rejected Clef Gate]], [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]]
- **Interfaces**: [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
- **References**: [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]
- **External**: `codex` CLI (`app-server`), `@agentclientprotocol/claude-agent-acp`, `@agentclientprotocol/codex-acp`, `@pydantic/monty`, `zod`, `@mantine/core`

## API Surface & Guarantees
- **Read-Only Sandboxed Execution**: Codex runs with `approvalPolicy: "never"`, `sandbox: "read-only"`, `features.shell_tool=false`, and `web_search="disabled"` (except domain-restricted `searchTechnical`); ACP runs with `fs: false`, `terminal: false`, strict `choosePermissionOption()`, and `0o600` Unix-socket MCP tool bridging; OpenAI-compat runs exclusively over `/chat/completions` with sanitized schemas and loop breakers.
- **Evidence & Audit Integrity**: Every coaching/reflection turn with research enabled passes through Stage A deterministic hydration/invariant checks (`hydrateAndVerifyCandidate`) and Stage B bounded-tool auditing (`runEvidenceAuditRepairLoop`) with progress gating and `PendingReflectionDraft` checkpointing on failure.
- **Deterministic Routing & Cancellation**: Settings snapshot once per turn; `registerActiveRun()`, `withAbortSignal()`, and `cancelAndWait()` enforce cooperative cancellation across Codex `turn/interrupt`, ACP `session/cancel`, and OpenAI-compat `AbortController`.

## Notes
- `AgentRuntime`, active run registries (`duoActiveAgentRuns`), abort scopes (`duoAbortScope`), and browser symbol bridge queues (`duoSymbolJobs`, `duoSymbolHeartbeats`) all live on `globalThis` with prototype/map preservation across Next.js HMR reloads.
- `runReflectionCoachSdkTurn()` in `lib/agent-runtime.ts` supports the Stage-C Python Coach SDK eval pilot exclusively over `OpenAiCompatRuntime` (`openTextReplSession`).
