---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - packages/intellisense/src/index.ts
  - packages/intellisense/src/queue.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]"
  - "[[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]]"
depends_on:
  - "[[components/editor-and-languages/language-registry-and-runnables|Language Registry and Runnables]]"
related:
  - "[[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]"
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
aliases:
  - "Intellisense Package Core"
summary: "Provides the @cue2code/intellisense public barrel and LSP request serialization and virtual coordinate mapping primitives (RequestQueue, identityCoordinateMap, createLineOffsetMap, createInsertLineMap)."
---

# Intellisense Package Core

> [!abstract] At a glance
> `@cue2code/intellisense` exposes the shared contracts, registries, worker RPC clients, and queueing utilities consumed by language engines and Monaco adapters. `queue.ts` serializes single-flight LSP requests with `AbortSignal` support and translates line coordinates across synthetic wrapper headers.

## Responsibility
Exposes the `@cue2code/intellisense` package entry point (`packages/intellisense/src/index.ts`) alongside single-flight LSP promise serialization and line-offset coordinate translators (`packages/intellisense/src/queue.ts`) used across wrapped C++, Java, and browser language engines.

## Architecture & Key Symbols

| Symbol | Source | Purpose |
|---|---|---|
| Package barrel | `packages/intellisense/src/index.ts` | Re-exports `./types`, `./queue`, `./worker-rpc`, `./registry`, `./spelling`, and `./runnable`. |
| `RequestQueue` | `packages/intellisense/src/queue.ts` | Chains async tasks sequentially via `enqueue(task, signal?)` and rejects aborted signals before queueing or running. |
| `identityCoordinateMap` | `packages/intellisense/src/queue.ts` | No-op `CoordinateMap` for unwrapped editor buffers (`isSyntheticLine` returns `false`). |
| `createLineOffsetMap` | `packages/intellisense/src/queue.ts` | Shifts `LspPosition` and `LspRange` line indices by `lineOffset` for prepended support headers (`line < lineOffset` synthetic). |
| `createInsertLineMap` | `packages/intellisense/src/queue.ts` | Maps lines around an injected block of `addedLines` starting at `insertLine` while flagging synthetic lines. |

## Relationships
- **Used by**: [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]], [[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]]
- **Coordinates with**: [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Runnables]], [[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]
