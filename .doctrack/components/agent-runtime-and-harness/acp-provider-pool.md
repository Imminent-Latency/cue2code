---
feature: agent-runtime-and-harness
type: component
files:
  - lib/acp-runtime.ts
  - tools/acp-mcp-bridge.mjs
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
---

# ACP Provider Pool

## Responsibility
Manages persistent Agent Client Protocol (ACP) adapter subprocesses (`claude-acp`, `codex-acp`), exposes Cue2Code's scoped dynamic tools over a private Unix-socket MCP bridge (`tools/acp-mcp-bridge.mjs`), enforces read-only/allowlisted tool permissions, and parses structured JSON responses with automatic single-turn JSON repair.

## Architecture & Bridge Mechanics

```mermaid
sequenceDiagram
    participant RT as agent-runtime-core
    participant POOL as acp-provider-pool
    participant BRK as AcpToolBroker (0600 Unix Socket)
    participant ADP as ACP Adapter (claude-acp / codex-acp)
    participant MCP as acp-mcp-bridge.mjs (stdio)

    RT->>POOL: openSession(modelId, dynamicTools, handleTool)
    POOL->>BRK: register(token, definitions, handleTool)
    POOL->>ADP: session/new (mcpServers: [cue2code bridge], _meta)
    ADP->>MCP: spawn stdio & initialize / tools/list
    MCP->>BRK: {token, op: "list"}
    BRK-->>MCP: tool definitions
    POOL->>ADP: session/prompt
    ADP->>MCP: tools/call (name, arguments)
    MCP->>BRK: {token, op: "call", name, arguments}
    BRK->>RT: traceScope.run -> handleTool()
    ADP-->>POOL: session/update chunks & stopReason
```

## Internal Logic

### Adapter Discovery & Subprocess Pool (`lib/acp-runtime.ts`)
- **Model Addressing (`parseAcpModelId`, `isAcpModelId`)**: Prefixes ACP models with `claude-acp/<rawModel>` or `codex-acp/<rawModel>`.
- **Adapter Resolution (`resolveAcpAdapterSpec`)**:
  - `claude-acp`: Spawns `node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js` via `process.execPath` with `CLAUDE_AGENT_ACP_PROTOCOL=v1`, `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false`, `ENABLE_TOOL_SEARCH=false`, `MCP_PROTOCOL_NEGOTIATION=legacy`, and optional `CLAUDE_CODE_EXECUTABLE` from `findOutsideNodeModules("claude", DUO_CLAUDE_BIN)`.
  - `codex-acp`: Spawns `node_modules/@agentclientprotocol/codex-acp/dist/index.js` with `CODEX_PATH` from `findOutsideNodeModules("codex", DUO_CODEX_BIN)`.
- **JSON-RPC Transport (`AcpAdapterConnection`, `JsonLineDecoder`)**: Enforces `MAX_ACP_MESSAGE = 16 MiB` line framing, runs ACP `initialize` (`protocolVersion: 1`, `fs: false`, `terminal: false`), keeps a `MAX_ACP_STDERR_BYTES = 4096` tail redacted via `redactAcpDiagnostic()` + `formatAcpJsonRpcError()`, and routes `session/update` notifications and `session/request_permission` requests per `sessionId`.
- **Catalog Inspection (`inspectProvider`, `listModels`, `statuses`)**: Caches provider catalogs for 60s by opening a probe `session/new` (`mcpServers: []`), extracting `model` and `thought_level`/`effort` `configOptions` (plus `availableModels` effort variants), and closing the probe session if supported. For `claude-acp`, auth is verified via `claude auth status` (`checkClaudeCliAuth()`) or `ANTHROPIC_API_KEY`.

### Private Unix-Socket Tool Broker & MCP Bridge (`AcpToolBroker`, `tools/acp-mcp-bridge.mjs`)
- **`AcpToolBroker`**: Lazily creates a `0o700` temp directory (`duo-acp-*`) and `0o600` Unix domain socket (`tools.sock`). Each `openSession()` with `dynamicTools` registers an ephemeral UUID `token` bound to its `definitions`, `AgentTrace`, and `handleTool`. Rejects unauthenticated tokens (`fatal: true`) and unlisted tools (`"Tool not permitted"`), and restores `traceScope.run` around `tool.started` / `tool.completed` tracing.
- **`tools/acp-mcp-bridge.mjs`**: Lightweight stdio MCP server launched by the ACP adapter with `<socketPath> <sessionToken>`. Handles `server/discover`, `initialize` (`2024-11-05`, `2025-03-26`, `2025-06-18`), `ping`, `tools/list` (annotating all tools `readOnlyHint: true, destructiveHint: false, openWorldHint: false`), and `tools/call`, forwarding `{ token, ...payload }` to `AcpToolBroker` over `node:net` with a 65s timeout (`MAX_LINE = 16 MiB`).

### Permission Sandboxing, Turn State & JSON Extraction
- **Strict Permission Gate (`choosePermissionOption`)**: Only approves tool calls whose name/title/`_meta.claudeCode.toolName` matches Cue2Code's MCP prefix (`mcp__cue2code__*`, `cue2code.*`, etc.) or an allowlisted `allowedToolNames` entry (plus `WebSearch` solely when `searchDomains` is set). All other permissions are rejected or cancelled.
- **Adapter-Specific Hardening (`openSession`)**: Passes `systemPrompt` override when `agentCapabilities.sessionCapabilities.systemPrompt` is advertised (otherwise prepends `structuredInstruction` to the prompt). For `claude-acp`, sets `_meta.claudeCode.options` with `settingSources: []` and explicit `tools`/`allowedTools`/`permissions.allow`; for `codex-acp`, sets `mode: "read-only"`. Retries `session/new` once on transient `-32603`/startup disconnects.
- **Turn Tracking & Abort (`createAcpTurn`, `applyAcpTurnUpdate`, `finishAcpTurn`)**: Aggregates `agent_message_chunk`, `agent_thought_chunk`, `tool_call`/`tool_call_update`, `plan`, and `usage_update` events. AbortSignal cancellation or background preemption fires `session/cancel` and throws `AgentInterruptedError` or a preempted error (`traceStatus: "interrupted"`).
- **Structured JSON Recovery (`extractStructuredJson`, `promptTurn`)**: Parses direct JSON, runs `repairInvalidJsonEscapes()` on stray backslashes, checks Markdown fences, and scans balanced top-level `{...}` blocks. On initial parse failure (`validation.failed` `stage: "json-initial"`), automatically sends one follow-up repair prompt (`min(timeoutMs, 60000)`) before throwing.

## Relationships
- **Part of**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]]
- **Used by**: [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]
- **Depends on**: [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]], [[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`agent-traces`)
- **Concepts & Decisions**: [[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]], [[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]
