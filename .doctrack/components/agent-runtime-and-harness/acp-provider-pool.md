---
feature: "[[features/agent-runtime-and-harness]]"
type: component
files:
  - lib/acp-runtime.ts
  - lib/extension-acp-client.ts
  - tools/acp-mcp-bridge.mjs
  - tools/acp-companion-framing.mjs
  - tools/cue2code-acp-host.mjs
  - tools/setup-acp-companion.mjs
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]"
depends_on:
  - "[[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]"
  - "[[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
related:
  - "[[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]]"
  - "[[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]"
aliases:
  - "ACP Provider Pool"
summary: "Manages persistent Agent Client Protocol (ACP) adapter subprocesses (claude-acp, agy-acp, codex-acp), exposes Cue2Code's scoped dynamic tools over a private Unix-socket MCP bridge..."
---

# ACP Provider Pool

## Responsibility
Manages persistent Agent Client Protocol (ACP) adapter subprocesses (`claude-acp`, `agy-acp`, `codex-acp`), exposes Cue2Code's scoped dynamic tools over a private Unix-socket MCP bridge (`tools/acp-mcp-bridge.mjs`), enforces read-only/allowlisted tool permissions (plus a workspace-scoped `cue2code-sandbox` agent for `agy-acp`), and parses structured JSON responses with automatic single-turn JSON repair.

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
- **Model Addressing (`parseAcpModelId`, `isAcpModelId`)**: Prefixes ACP models with `claude-acp/<rawModel>`, `agy-acp/<rawModel>`, or `codex-acp/<rawModel>`.
- **Adapter Resolution (`resolveAcpAdapterSpec`)**:
  - `claude-acp`: Spawns `node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js` via `process.execPath` with `CLAUDE_AGENT_ACP_PROTOCOL=v1`, `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false`, `ENABLE_TOOL_SEARCH=false`, `ENABLE_CLAUDEAI_MCP_SERVERS=false`, `MCP_PROTOCOL_NEGOTIATION=legacy`, and optional `CLAUDE_CODE_EXECUTABLE` from `findOutsideNodeModules("claude", C2C_CLAUDE_BIN)`. Both `tools/setup-acp-companion.mjs` (`detectProviders`) and `lib/acp-runtime.ts` enforce `ENABLE_CLAUDEAI_MCP_SERVERS=false`.
  - `agy-acp`: Locates `agy` (`findOutsideNodeModules("agy", C2C_AGY_BIN)`) and spawns `agy acp --process-per-session --include-default-customizations=false --agent cue2code-sandbox --sandbox --disable-telemetry`. Before connecting, `ensureAgySandboxAgent()` writes `.agents/agents/cue2code-sandbox.md` inside `.local/agent-workspace` with `tools: []`, `subagent: false`, and `commandExecutionPolicy: off` so only session MCP tools are exposed to the model.
  - `codex-acp`: Spawns `node_modules/@agentclientprotocol/codex-acp/dist/index.js` with `CODEX_PATH` from `findOutsideNodeModules("codex", C2C_CODEX_BIN)`.
- **JSON-RPC Transport (`AcpAdapterConnection`, `JsonLineDecoder`)**: Enforces `MAX_ACP_MESSAGE = 16 MiB` line framing, runs ACP `initialize` (`protocolVersion: 1`, `fs: false`, `terminal: false`), keeps a `MAX_ACP_STDERR_BYTES = 4096` tail redacted via `redactAcpDiagnostic()` + `formatAcpJsonRpcError()`, and routes `session/update` notifications and `session/request_permission` requests per `sessionId`.
- **Catalog Inspection (`inspectProvider`, `listModels`, `statuses`)**: Caches provider catalogs for 60s by opening a probe `session/new` (`mcpServers: []`, and for `claude-acp` passing `buildClaudeAcpSessionOptions([], undefined)` with `strictMcpConfig: true` and `persistSession: false`), extracting `model` and `thought_level`/`effort` `configOptions` (plus `availableModels` effort variants), and closing the probe session if supported. For `claude-acp`, auth is verified via `claude auth status` (`checkClaudeCliAuth()`) or `ANTHROPIC_API_KEY`; for `agy-acp`, tier metadata is read from `session._meta.antigravity.tier.name`.

### Private Unix-Socket Tool Broker & MCP Bridge (`AcpToolBroker`, `tools/acp-mcp-bridge.mjs`)
- **`AcpToolBroker`**: Lazily creates a `0o700` temp directory (`c2c-acp-*`) and `0o600` Unix domain socket (`tools.sock`). Each `openSession()` with `dynamicTools` registers an ephemeral UUID `token` bound to its `definitions`, `AgentTrace`, and `handleTool`. Rejects unauthenticated tokens (`fatal: true`) and unlisted tools (`"Tool not permitted"`), and restores `traceScope.run` around `tool.started` / `tool.completed` tracing.
- **`tools/acp-mcp-bridge.mjs`**: Lightweight stdio MCP server launched by the ACP adapter with `<socketPath> <sessionToken>`. Handles `server/discover`, `initialize` (`2024-11-05`, `2025-03-26`, `2025-06-18`, `2025-11-25`), `ping`, `tools/list` (annotating all tools `readOnlyHint: true, destructiveHint: false, openWorldHint: false`), and `tools/call`, forwarding `{ token, ...payload }` to `AcpToolBroker` over `node:net` with a 65s timeout (`MAX_LINE = 16 MiB`).

### Permission Sandboxing, Turn State & JSON Extraction
- **Strict Permission Gate (`choosePermissionOption`) & Trace Observability**: Only approves tool calls routed to Cue2Code's allowlisted MCP tools (plus `WebSearch` solely when `searchDomains` is set), emitting an `acp.permission` `AgentTrace` event (`provider`, `decision`, `optionId`, `name`, `title`, `serverName`, `mcpTool`) on every `session/request_permission` callback so denials are never silent:
  - **`claude-acp`**: Matches `_meta.claudeCode.toolName`, `name`, or `title` (`mcp__cue2code__*` / legacy `duoleetcode`) against `allowedToolNames`, and permits `ToolSearch`/`WaitForMcpServers` fallback requests when `allowedToolNames.size > 0`.
  - **`agy-acp`**: Unwraps lazy MCP wrapper calls (`toolCall.name === "call_mcp_tool"`) using `rawInput ?? args` (`ServerName` / `ToolName`), approving strictly when `ServerName` is `"cue2code"`/`"duoleetcode"` and `allowedToolNames.has(ToolName)`.
  - **`codex-acp`**: Matches dot-separated `mcp.cue2code.<tool>` (`mcp[._]+(?:cue2code|duoleetcode)[._]+`) and structured `rawInput` (`server`/`tool`) when MCP metadata is present.
  - All other MCP servers (e.g. third-party servers), unlisted Cue2Code-prefixed tools, host shell/file tools (even with spoofed `rawInput`), and disallowed search calls are rejected or cancelled.
- **Adapter-Specific Hardening (`openSession`)**: Passes `systemPrompt` override when `agentCapabilities.sessionCapabilities.systemPrompt` is advertised, or `_meta.antigravity.systemPrompt.append` for `agy-acp` when advertised (otherwise prepends `structuredInstruction` to the prompt). Rejects `searchDomains` on `agy-acp` (sandboxed without web search). For `claude-acp`, `buildClaudeAcpSessionOptions()` sets `_meta.claudeCode.options` with `settingSources: []`, `strictMcpConfig: true`, `persistSession: false`, and explicit `tools`/`allowedTools`/`permissions.allow` (also enforced in `tools/cue2code-acp-host.mjs`); for `codex-acp`, sets `mode: "read-only"`. Retries `session/new` once on transient `-32603`/startup disconnects.
- **Turn Tracking, Cumulative Usage & Abort (`createAcpTurn`, `applyAcpTurnUpdate`, `finishAcpTurn`, `mergeAcpTurnUsage`)**: Aggregates `agent_message_chunk`, `agent_thought_chunk`, `tool_call`/`tool_call_update`, `plan`, and `usage_update` events. `mergeAcpTurnUsage()` accumulates token counters across multi-turn sessions (e.g., JSON repair or audit repair) while ignoring context-window-only `{ used, size }` `usage_update` frames. AbortSignal cancellation or background preemption fires `session/cancel` and throws `AgentInterruptedError` or a preempted error (`traceStatus: "interrupted"`).
- **Structured JSON Recovery (`extractStructuredJson`, `promptTurn`)**: Parses direct JSON, runs `repairInvalidJsonEscapes()` on stray backslashes, checks Markdown fences, and scans balanced top-level `{...}` blocks. On initial parse failure (`validation.failed` `stage: "json-initial"`), automatically sends one follow-up repair prompt (`min(timeoutMs, 60000)`) before throwing.

### Extension Native Messaging Companion (`tools/cue2code-acp-host.mjs`, `lib/extension-acp-client.ts`, `tools/setup-acp-companion.mjs`)
- **`tools/cue2code-acp-host.mjs` & `tools/acp-companion-framing.mjs`**: Headless Chrome Native Messaging host (`com.cue2code.acp`) reusing `tools/acp-mcp-bridge.mjs` over `tools.sock` (`0o600`) so local or hosted Cue2Code tabs can drive `agy-acp` (with `cue2code-sandbox.md`), `codex-acp` (`read-only`), or BYOK `claude-acp` (`ANTHROPIC_API_KEY`) without running a local webserver. Validates `allowedOrigin`, enforces method allowlists and host-side `chooseHostPermissionOption` gating (matching `choosePermissionOption` across `agy-acp` `call_mcp_tool`, `codex-acp` `mcp.cue2code.*`, and `claude-acp` `ToolSearch`/`WaitForMcpServers`), and terminates the child process group cleanly on disconnect.
- **`tools/setup-acp-companion.mjs` & `lib/extension-acp-client.ts`**: `setup-acp-companion.mjs` installs/uninstalls `com.cue2code.acp.json` into Chromium `NativeMessagingHosts`; browser-safe `ExtensionAcpClient` + `probeExtensionAcpCapability()` speak `cue2code-acp-v1` over `chrome.runtime.connect`.

## Relationships
- **Part of**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]]
- **Used by**: [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]
- **Depends on**: [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]], [[components/agent-runtime-and-harness/agent-symbols-and-abort|Agent Symbols and Abort]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`agent-traces`)
- **Concepts & Decisions**: [[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]], [[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]
