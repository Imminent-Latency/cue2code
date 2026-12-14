---
feature: "[[features/agent-runtime-and-harness]]"
type: component
files:
  - packages/agents/src/index.ts
  - packages/agents/src/bridge.ts
  - packages/agents/src/providers.ts
  - packages/agents/src/editor-tools.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]]"
depends_on:
  - "[[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]"
related:
  - "[[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]"
  - "[[components/agent-runtime-and-harness/acp-provider-pool|ACP Provider Pool]]"
aliases:
  - "Agents Package"
summary: "Exports browser-safe agent transports (ChromeExtensionBridgeTransport, HttpWsBridgeTransport), AgentProvider implementations, and policy-gated editor tools from @cue2code/agents."
---

# Agents Package

> [!abstract] At a glance
> Packages the `@cue2code/agents` entrypoint (`packages/agents/src/index.ts`), local bridge transports (`LocalBridgeTransport`), streaming `AgentProvider` adapters, and policy-gated workbench editor tools. Open this note when adding browser-to-daemon agent transports, BYOK providers, or workbench tool bindings.

## How it works

```mermaid
flowchart LR
    IDX[packages/agents/src/index.ts] --> BR[bridge.ts: LocalBridgeTransport]
    IDX --> PR[providers.ts: AgentProvider]
    IDX --> TL[editor-tools.ts: createPolicyGatedEditorTools]
    PR --> BR
    TL --> UI[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench]
    class UI internal-link;
```

- `packages/agents/src/index.ts` re-exports everything from `bridge.ts`, `providers.ts`, and `editor-tools.ts`, while the UI extension stays at the `@cue2code/agents/ext/ai-assistant` subpath (`packages/agents/src/ext/ai-assistant.tsx`).
- `packages/agents/src/bridge.ts` defines `LocalBridgeTransport` with two implementations (`ChromeExtensionBridgeTransport` over a Chrome external port and `HttpWsBridgeTransport` over local HTTP/WebSocket) plus `isBridgeVersionAtLeast`.
- `packages/agents/src/providers.ts` implements the streaming `AgentProvider` contract across `AcpBridgeAgentProvider` (`local-bridge`), `HostProxyAgentProvider` (`host-proxy`), and `DirectBrowserByokProvider` (`browser-byok` with keys kept in memory only).
- `packages/agents/src/editor-tools.ts` builds `PolicyGatedEditorTool` bindings via `createPolicyGatedEditorTools`, checking `ExtensionPolicy` capabilities (`readCode`, `virtualTabs`, `aiAssist`) before listing files, reading buffers, running diagnostics, inspecting symbols, opening diffs, or applying edits.

## Key Symbols

| Symbol | File | Role |
| --- | --- | --- |
| `LocalBridgeTransport` | `packages/agents/src/bridge.ts` | Transport interface for browser-to-local-agent bridge calls and streaming turns. |
| `ChromeExtensionBridgeTransport` | `packages/agents/src/bridge.ts` | Connects to the local bridge daemon through a `ChromeExternalPort`. |
| `HttpWsBridgeTransport` | `packages/agents/src/bridge.ts` | Connects to the local bridge daemon over direct HTTP and WebSocket channels. |
| `isBridgeVersionAtLeast` | `packages/agents/src/bridge.ts` | Compares reported extension or bridge versions against a minimum requirement. |
| `AgentProvider` | `packages/agents/src/providers.ts` | Streaming model listing and turn execution interface for IDE assistants. |
| `AcpBridgeAgentProvider` | `packages/agents/src/providers.ts` | Routes turns through a `LocalBridgeTransport` ACP provider. |
| `HostProxyAgentProvider` | `packages/agents/src/providers.ts` | Delegates turns through host-proxied endpoints. |
| `DirectBrowserByokProvider` | `packages/agents/src/providers.ts` | Streams OpenAI-compatible browser requests using an in-memory key. |
| `createPolicyGatedEditorTools` | `packages/agents/src/editor-tools.ts` | Exposes `list_files`, `read_file`, `get_diagnostics`, `reveal_range`, `inspect_symbol`, `open_diff`, and `apply_edits` guarded by `ExtensionPolicy`. |

## Relationships

- `packages/agents/src/editor-tools.ts` consumes `ExtensionPolicy` and `WorkbenchExtensionContext` from `@cue2code/workbench`, and [[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]] mounts the right-dock AI assistant over these exports.
