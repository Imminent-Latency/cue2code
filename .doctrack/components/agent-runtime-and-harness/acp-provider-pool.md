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
last_updated: 2026-12-14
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
summary: "Manages persistent ACP subprocesses (claude-acp, agy-acp, codex-acp), exposes dynamic tools over a 0o600 Unix-socket MCP bridge, enforces read-only allowlists, and repairs structured JSON responses."
---

# ACP Provider Pool

> [!abstract] At a glance
> `lib/acp-runtime.ts` pools ACP adapter subprocesses for `claude-acp`, `agy-acp`, and `codex-acp` behind `fs: false, terminal: false` sandboxing and `choosePermissionOption()` MCP gating. Scoped dynamic tools cross an ephemeral `0o600` Unix domain socket via `tools/acp-mcp-bridge.mjs` while `tools/cue2code-acp-host.mjs` serves the Chromium extension companion.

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
  - `claude-acp`: Spawns `node_modules/@agentclientprotocol/claude-agent-acp/dist/index.js` via `process.execPath` with ACP v1 protocol env flags, `ENABLE_CLAUDEAI_MCP_SERVERS=false`, and `CLAUDE_CODE_EXECUTABLE`.
  - `agy-acp`: Spawns `agy` (`findOutsideNodeModules("agy", C2C_AGY_BIN)`) with `--include-default-customizations=false --agent cue2code-sandbox`, after `ensureAgySandboxAgent()` locks `.agents/agents/cue2code-sandbox.md`.
  - `codex-acp`: Spawns `node_modules/@agentclientprotocol/codex-acp/dist/index.js` with `CODEX_PATH` from `findOutsideNodeModules("codex", C2C_CODEX_BIN)`.
- **JSON-RPC Transport (`AcpAdapterConnection`, `JsonLineDecoder`)**: Enforces `MAX_ACP_MESSAGE = 16 MiB` line framing, runs `initialize` (`protocolVersion: 1`, `fs: false`, `terminal: false`), keeps redacted `stderr` tails (`redactAcpDiagnostic()`), and routes `session/update` and `session/request_permission`.
- **Catalog Inspection (`inspectProvider`, `listModels`, `statuses`)**: Caches catalogs 60s via probe `session/new` (`mcpServers: []`), reads `model` / `thought_level` / `effort` `configOptions` and `availableModels`, and checks auth (`checkClaudeCliAuth()`, `ANTHROPIC_API_KEY`, `session._meta.antigravity.tier.name`).

> [!info]- Details: adapter spawn flags and probe options
> - `claude-acp` sets `CLAUDE_AGENT_ACP_PROTOCOL=v1`, `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false`, `ENABLE_TOOL_SEARCH=false`, `MCP_PROTOCOL_NEGOTIATION=legacy`, and optional `CLAUDE_CODE_EXECUTABLE` from `findOutsideNodeModules("claude", C2C_CLAUDE_BIN)` (also `C2C_CLAUDE_BIN`; `tools/setup-acp-companion.mjs` `detectProviders` also forces `ENABLE_CLAUDEAI_MCP_SERVERS=false`).
> - `agy-acp` launches `agy acp --process-per-session --include-default-customizations=false --agent cue2code-sandbox --sandbox --disable-telemetry`; `ensureAgySandboxAgent()` writes `.local/agent-workspace/.agents/agents/cue2code-sandbox.md` with `tools: []`, `subagent: false`, and `commandExecutionPolicy: off`.
> - `JsonLineDecoder` caps `MAX_ACP_STDERR_BYTES = 4096` and formats errors via `formatAcpJsonRpcError()`.
> - Catalog `claude-acp` probes pass `buildClaudeAcpSessionOptions([], undefined)` (`strictMcpConfig: true`, `persistSession: false`), verifying `claude auth status`.

### Private Unix-Socket Tool Broker & MCP Bridge (`AcpToolBroker`, `tools/acp-mcp-bridge.mjs`)
- **`AcpToolBroker`**: Lazily creates a `0o700` temp directory (`c2c-acp-*`) and `0o600` Unix domain socket (`tools.sock`). Each `openSession()` with `dynamicTools` registers an ephemeral UUID `token` bound to `definitions`, enforcing tool allowlists and `traceScope.run` logging.
- **`tools/acp-mcp-bridge.mjs`**: Stdio MCP bridge launched with `<socketPath> <sessionToken>`, advertising read-only tools and forwarding `{ token, ...payload }` to `AcpToolBroker` over `node:net` (`65s` timeout, `MAX_LINE = 16 MiB`).

### Permission Sandboxing, Turn State & JSON Extraction
- **Strict Permission Gate (`choosePermissionOption`) & Trace Observability**: Only approves allowlisted Cue2Code MCP tools (plus `WebSearch` when `searchDomains` is set), logging every `session/request_permission` to `acp.permission`:
  - **`claude-acp`**: Matches `_meta.claudeCode.toolName`, `name`, or `title` (`mcp__cue2code__*` / legacy `duoleetcode`) against `allowedToolNames`, and permits `ToolSearch`/`WaitForMcpServers` fallback requests when `allowedToolNames.size > 0`.
  - **`agy-acp`**: Unwraps lazy MCP wrapper calls (`toolCall.name === "call_mcp_tool"`) using `rawInput ?? args` (`ServerName` / `ToolName`), approving strictly when `ServerName` is `"cue2code"`/`"duoleetcode"` and `allowedToolNames.has(ToolName)`.
  - **`codex-acp`**: Matches dot-separated `mcp.cue2code.<tool>` (`mcp[._]+(?:cue2code|duoleetcode)[._]+`) and structured `rawInput` (`server`/`tool`) when MCP metadata is present.
  - All other MCP servers (e.g. third-party servers), unlisted Cue2Code-prefixed tools, host shell/file tools (even with spoofed `rawInput`), and disallowed search calls are rejected or cancelled.
- **Adapter-Specific Hardening (`openSession`)**: Configures prompt injection (`systemPrompt`, `_meta.antigravity.systemPrompt.append`, or prepended `structuredInstruction`), blocks `searchDomains` on `agy-acp`, locks `claude-acp` / `codex-acp` sandboxes, and retries `session/new` once on `-32603`.
- **Turn Tracking, Cumulative Usage & Abort (`createAcpTurn`, `applyAcpTurnUpdate`, `finishAcpTurn`, `mergeAcpTurnUsage`)**: Aggregates streaming chunks, merges multi-turn token usage (`mergeAcpTurnUsage()` ignoring context-window frames), and aborts via `session/cancel` -> `AgentInterruptedError`.
- **Structured JSON Recovery (`extractStructuredJson`, `promptTurn`)**: Parses JSON, runs `repairInvalidJsonEscapes()`, scans balanced `{...}` blocks, and runs one repair prompt (`min(timeoutMs, 60000)`) after `validation.failed` (`stage: "json-initial"`).

### Extension Native Messaging Companion (`tools/cue2code-acp-host.mjs`, `lib/extension-acp-client.ts`, `tools/setup-acp-companion.mjs`)
- **`tools/cue2code-acp-host.mjs` & `tools/acp-companion-framing.mjs`**: Headless Chrome Native Messaging host (`com.cue2code.acp`) reusing `tools/acp-mcp-bridge.mjs` over `tools.sock` (`0o600`), enforcing `allowedOrigin` and `chooseHostPermissionOption` without a local server.
- **`tools/setup-acp-companion.mjs` & `lib/extension-acp-client.ts`**: `setup-acp-companion.mjs` installs/uninstalls `com.cue2code.acp.json` into Chromium `NativeMessagingHosts`; browser-safe `ExtensionAcpClient` + `probeExtensionAcpCapability()` speak `cue2code-acp-v1` over `chrome.runtime.connect`.

> [!info]- Details: broker protocol, adapter options, and companion host
> - `AcpToolBroker` rejects unauthenticated tokens (`fatal: true`) and unlisted tools (`"Tool not permitted"`), tracing `tool.started` / `tool.completed` alongside `acp.permission` (`provider`, `decision`, `optionId`, `name`, `title`, `serverName`, `mcpTool`).
> - `tools/acp-mcp-bridge.mjs` negotiates `server/discover`, `initialize` (`2024-11-05`, `2025-03-26`, `2025-06-18`, `2025-11-25`), `ping`, `tools/list` (`readOnlyHint: true, destructiveHint: false, openWorldHint: false`), and `tools/call`.
> - `openSession` checks `agentCapabilities.sessionCapabilities.systemPrompt`; for `claude-acp`, `buildClaudeAcpSessionOptions()` sets `_meta.claudeCode.options` (`settingSources: []`, `strictMcpConfig: true`, `persistSession: false`, `tools`/`allowedTools`/`permissions.allow`); for `codex-acp`, sets `mode: "read-only"`.
> - Turn updates handle `agent_message_chunk`, `agent_thought_chunk`, `tool_call`/`tool_call_update`, `plan`, and `usage_update` (`{ used, size }`), with preemption marking `traceStatus: "interrupted"`.
> - `tools/cue2code-acp-host.mjs` supports `agy-acp` (`cue2code-sandbox.md`), `codex-acp` (`read-only`), and BYOK `claude-acp` (`ANTHROPIC_API_KEY`), mirroring `choosePermissionOption` across `call_mcp_tool`, `mcp.cue2code.*`, and `ToolSearch`/`WaitForMcpServers`, and cleans up child process groups on disconnect.

## Relationships
- **Depends on**: [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`agent-traces`)
