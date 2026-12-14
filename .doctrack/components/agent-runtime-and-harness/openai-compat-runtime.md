---
feature: "[[features/agent-runtime-and-harness]]"
type: component
files:
  - lib/openai-compat-runtime.ts
  - lib/openai-compat-store.ts
  - app/api/agent/providers/route.ts
  - components/openai-providers-card.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
depends_on:
  - "[[components/agent-runtime-and-harness/local-llm-bridge-relay|Local LLM Bridge Relay]]"
  - "[[components/agent-runtime-and-harness/unified-harness-dispatcher|Unified Harness Dispatcher]]"
  - "[[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]]"
  - "[[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]"
  - "[[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
related:
  - "[[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]]"
  - "[[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]"
aliases:
  - "OpenAI-Compat Runtime"
summary: "Manages OpenAI Chat Completions-compatible HTTP providers (Ollama Cloud, OpenRouter, local Ollama, and custom endpoints), persists encrypted-permissioned local provider configs (0o600), executes multi-round tool loops with automatic capability downgrade and stall detection, and exposes the /api/agent/providers endpoint and OpenAiProvidersCard UI."
---

# OpenAI-Compat Runtime

> [!abstract] At a glance
> `lib/openai-compat-store.ts` persists `0o600` provider configurations and normalizes `ollama/*` or `openrouter/*` aliases into `openai-compat/` model IDs. `OpenAiCompatRuntime` drives `/chat/completions` tool loops with capability downgrades, loop breakers, and JSON repair, exposed via `/api/agent/providers` and `OpenAiProvidersCard`.

## Responsibility
Manages OpenAI Chat Completions-compatible HTTP providers (Ollama Cloud, OpenRouter, local Ollama, and custom endpoints), persists encrypted-permissioned local provider configs (`0o600`), executes multi-round tool loops with automatic capability downgrade and stall detection, and exposes the `/api/agent/providers` endpoint and `OpenAiProvidersCard` UI.

## Architecture

```mermaid
flowchart TD
    UI[openai-providers-card] --> API["/api/agent/providers"]
    API --> STORE[openai-compat-store]
    API --> RT[openai-compat-runtime]
    RT --> STORE
    RT --> DISP[unified-harness-dispatcher]
    CORE[agent-runtime-core] --> RT
    CORE --> STORE
    class UI,RT,STORE,DISP,CORE internal-link;
```

## Internal Logic

### Provider Store & Model Addressing (`lib/openai-compat-store.ts`)
- **Built-in Presets (`BUILTIN_PRESETS`)**:
  - `ollama-cloud`: `https://ollama.com/v1` (or `OLLAMA_CLOUD_BASE_URL`), `OLLAMA_API_KEY`, `apiKeyRequired: true`, `supportsOllamaTagsFallback: true`.
  - `openrouter`: `https://openrouter.ai/api/v1` (or `OPENROUTER_BASE_URL`), `OPENROUTER_API_KEY`, adds `HTTP-Referer: http://127.0.0.1:4318` and `X-Title: Cue2Code`.
  - `ollama-local`: `http://127.0.0.1:11434/v1` (or `OLLAMA_HOST`), enabled by `OLLAMA_LOCAL_ENABLED === "1"`, `apiKeyRequired: false`, `supportsOllamaTagsFallback: true`.
- **Env & File Config (`readOpenAiCompatProviders`, `upsertOpenAiCompatProvider`, `deleteOpenAiCompatProvider`)**: Merges built-in presets, optional `OPENAI_COMPAT_BASE_URL` env custom provider, and records persisted atomically in `.local/openai-providers.json` (`C2C_OPENAI_PROVIDERS_FILE`, mode `0o600`). Computes `requiresExtension` (`isLocalhostBaseUrl()`) so `ollama-local` and loopback custom URLs route through [[components/agent-runtime-and-harness/local-llm-bridge-relay|Local LLM Bridge Relay]] unless `C2C_LOCAL_LLM_DIRECT === "1"`. Saved keys override env keys; `toPublicOpenAiCompatProvider()` masks secrets via `maskSecretPreview()`.
- **Model ID Normalization (`normalizeOpenAiCompatModelId`, `parseOpenAiCompatModelId`, `isOpenAiCompatModelId`)**: Rewrites shorthands (`ollama/*`, `ollama-cloud/*`, `ollama-local/*`, `openrouter/*`) into canonical `openai-compat/<providerId>/<rawModel>`.

### HTTP Execution, Capability Downgrade & Loop Breaking (`lib/openai-compat-runtime.ts`)
- **Catalog Discovery (`listModels`, `statuses`, `testProvider`)**: Caches per-provider catalogs for `MODEL_CATALOG_TTL_MS = 60_000`. Queries `GET /models` (1.5s localhost / 5s remote; 2.5s / 8s on `testProvider`) and falls back to `/api/tags` (`ollamaTagsUrl`) when `supportsOllamaTagsFallback` is set. Prioritizes popular coding models and caps unpinned OpenRouter catalogs at `DEFAULT_OPENROUTER_CAP = 40` (`200` for others).
- **Structured Session (`openSession`)**:
  - Rejects `searchDomains` (web search is unsupported on generic Chat Completions endpoints).
  - Strips `$schema` recursively (`sanitizeJsonSchemaForOpenAi`) and runs `POST /chat/completions` inside a `RoundBudgetGuard` (`MAX_TOOL_ROUNDS = 24`, or caller override) + `dispatchToolBatch()`.
  - **Adaptive Compatibility Downgrade**: On HTTP `400`/`422`, automatically disables `tools`, drops `reasoning_effort`, or steps `response_format` down from `json_schema` → `json_object` → `prompt` and retries.
  - **Transient Retries & Hard-Quota Fast-Fail**: Retries transient `429`/`502`/`503`/`504` up to 2 times (`retryAfterMs()`, `waitWithSignal()`), fast-fails on `isHardQuotaError()`, and strips secrets (`sanitizeHttpErrorBody`).

> [!info]- Details: backoff bounds
> - `retryAfterMs()` honors `Retry-After` bounded to `[200ms, 10000ms]` using ref'd timers (`waitWithSignal()`) so Node CLI/eval runners await cleanly instead of draining the event loop to exit 0; Bearer/`sk-` tokens are redacted before error surfacing.
  - **Tool Loop Breaker (`updateLoopBreaker`)**: Halts tools (`tool.stall_breaker`) after 2 consecutive identical or trivial `run_notebook` rounds (`pass`/`...`/`print("ok")`) or 3 consecutive identical tool-error rounds. Also handles models that emit JSON `{ name, args|arguments }` as text instead of native `tool_calls`.
  - **JSON Extraction & Repair**: Strips `<think>...</think>` blocks (`stripThinkTags`), parses via `extractStructuredJson()`, and performs up to `maxJsonRepairs = 2` syntax-repair turns with error-position context.
- **Stage-C Plain-Text REPL (`openTextReplSession`)**: Multi-turn helper for the Python Coach SDK pilot that omits `tools` and `response_format` so HTTP models emit fenced Python blocks and Markdown, with defensive extraction if a model still emits a `run_notebook` `tool_call`.

### API & Connections UI (`app/api/agent/providers/route.ts`, `components/openai-providers-card.tsx`)
- **`/api/agent/providers`**: Protected by `localRequest(req)`. `GET` returns public masked provider summaries; `POST` handles `save`, `delete`, and `test` actions, clearing `agent().openaiCompat.clearCache()` on mutations.
- **`OpenAiProvidersCard`**: Renders a compact `.provider-list` (`"N of M providers ready"`, `"Add endpoint"`) where expanding `.provider-row-toggle` one at a time opens `.provider-form` for keys, URLs, pinned models, and testing.

> [!info]- Details: provider row and form fields
> - Each `.provider-row` inside `connection-card` shows name, host, `.provider-key` chip (env/saved/needed/no key), pinned count or `"Unsaved changes"`, and an enable `Switch` (auto-expanding the row on toggle); `.provider-form` exposes base URL, masked API key (`clearApiKey`), `Test & list models` (`.provider-test` with `"Add to pinned"` chips), Clear saved key / Remove, Save, and storage-path footnote.

## Relationships
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`connections-view`)
- **Depends on**: [[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]] (`extractStructuredJson`), [[features/storage-and-profiles|Storage and Profiles]] (`http-and-validation`)
