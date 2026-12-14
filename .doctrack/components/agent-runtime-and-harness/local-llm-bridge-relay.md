---
feature: "[[features/agent-runtime-and-harness]]"
type: component
files:
  - lib/local-llm-bridge.ts
  - lib/local-ollama-bridge.ts
  - app/api/agent/local-llm/route.ts
  - components/use-local-llm-bridge.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]]"
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
  - "[[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]"
depends_on:
  - "[[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
aliases:
  - "Local LLM Bridge Relay"
summary: "Relays loopback OpenAI-compatible AI requests (such as Local Ollama at 127.0.0.1:11434) from server runtimes through the open browser tab and Cue2Code Bridge v0.5.0+ so localhost endpoints work in both local and hosted deployments."
---

# Local LLM Bridge Relay

> [!abstract] At a glance
> `OpenAiCompatRuntime` delegates localhost AI requests (`requiresExtension === true`) to `lib/local-llm-bridge.ts`, which pairs with `/api/agent/local-llm`, `useLocalLlmBridge`, and Cue2Code Bridge `localLlmRequest` so both local and hosted sessions reach Local Ollama on `127.0.0.1` or `localhost`.

## Responsibility

Relays `GET /models`, `GET /api/tags`, and `POST /chat/completions` traffic for loopback providers through the active browser extension, while tracking extension reachability and `'ollama'` host-permission heartbeats.

## Architecture & Key Symbols

```mermaid
sequenceDiagram
    participant RT as OpenAiCompatRuntime
    participant Q as lib/local-llm-bridge.ts
    participant API as /api/agent/local-llm
    participant HOOK as useLocalLlmBridge
    participant EXT as Cue2Code Bridge
    participant OL as Local Ollama 127.0.0.1:11434
    RT->>Q: requestLocalLlmViaBridge()
    HOOK->>API: GET ?ext=1&perm=1&v=0.5.0
    API->>Q: recordLocalLlmBridgePoll() + pendingLocalLlmJobs()
    HOOK->>EXT: bridge("localLlmRequest", job)
    EXT->>OL: fetch without Origin header
    OL-->>EXT: HTTP response
    HOOK->>API: POST result / errorCode
    API->>Q: completeLocalLlmJob()
    Q-->>RT: resolved HTTP text + status
```

### Server Queue & Bypass (`lib/local-llm-bridge.ts`, `app/api/agent/local-llm/route.ts`)
- **`localLlmBridgeScopeKey()`** scopes queues and heartbeats by `tenantId :: practiceProfileId`.
- **`recordLocalLlmBridgePoll()`** records `extReachable`, `hasPermission`, and `version` on each `GET /api/agent/local-llm` poll (`localRequest(req)` guarded).
- **`requestLocalLlmViaBridge()`** fast-fails with `BRIDGE_NOT_DETECTED` or `LOCAL_LLM_PERMISSION_MISSING` when a recent heartbeat reports missing setup, promotes pending jobs once polled, and honors `AbortSignal` by rejecting with `AgentInterruptedError`.
- **`localLlmDirectBypassEnabled()`** returns `true` only when `C2C_LOCAL_LLM_DIRECT === "1"`, letting headless Node tests hit loopback mock servers directly without a browser tab.

### Client Probe & Poller (`lib/local-ollama-bridge.ts`, `components/use-local-llm-bridge.ts`)
- **`probeLocalOllamaBridge()`** enforces `LOCAL_OLLAMA_MIN_BRIDGE_VERSION = "0.5.0"` and checks `ping.localOllamaPermission` (no site login required, `requiresSignIn: false` in `lib/extension-setup.ts`).
- **`useLocalLlmBridge(connection, enabled)`** mounts in `Workspace` when `showAiSettings` is enabled, polls `/api/agent/local-llm` every 500 ms while running, and forwards jobs to `bridge("localLlmRequest", ..., { timeoutMs })`.

## Relationships
- **Used by**: [[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]], [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]
- **Depends on**: [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]]
