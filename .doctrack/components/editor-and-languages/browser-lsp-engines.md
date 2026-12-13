---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - lib/browser-lsp/index.ts
  - lib/browser-lsp/types.ts
  - lib/browser-lsp/worker-rpc.ts
  - lib/browser-lsp/python-engine.ts
  - lib/browser-lsp/jsts-engine.ts
  - lib/browser-lsp/rust-engine.ts
last_updated: 2026-12-13
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]"
  - "[[components/editor-and-languages/java-browser-lsp|Java Browser LSP]]"
  - "[[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]]"
  - "[[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]]"
used_by:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
  - "[[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]"
  - "[[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]"
related:
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
  - "[[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]"
  - "[[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]"
aliases:
  - "Browser LSP Engines"
summary: "Gives app code one client-side entry point that looks up the language engine for each of the six languages in the shared IntelliSense registry and checks whether an engine state reads as ready."
---

# Browser LSP Engines

## Responsibility
`lib/browser-lsp/` is a thin client-side facade over the `IntelliSenseRegistry` singleton from `cue2codeIntelliSenseRegistry()` in `lib/cue2code-intellisense.ts`. It returns the engine for a `LanguageId` and checks engine readiness. It starts no workers itself.

## How a lookup works

```mermaid
flowchart TD
    UI[workspace, AoC workbench, onboarding] --> IDX[lib/browser-lsp/index.ts]
    IDX --> REG[cue2codeIntelliSenseRegistry]
    REG --> ENG[getEngine creates engine on first call]
    MCE[monaco-code-editor]
    REG -.defined in.-> MCE
    class MCE internal-link;
```

Every file starts with `"use client"`, which marks it as a Next.js client module.

`getLanguageEngine(language)` calls `cue2codeIntelliSenseRegistry().getEngine(language)`. The registry in `packages/intellisense/src/registry.ts` creates the engine with `entry.plugin.createEngine(entry.hooks)` on the first call and caches it. Later calls return the same instance. An unknown id throws `No IntelliSense plugin registered for "${id}"`.

`allLanguageEngines()` maps `ALL_LANGUAGE_IDS` through `getLanguageEngine`. That list holds `"java"`, `"cpp"`, `"python"`, `"javascript"`, `"typescript"` and `"rust"`, so the call creates all six engines.

`engineReadyForLanguage` passes a language and a state string to `isReady` on the registry. `isReady` returns false for an unregistered id. Otherwise it tests the state string against `/ready$/i`. It does not look at the engine object.

## Per-language accessors

`lib/browser-lsp/index.ts` re-exports six accessor functions. Each one is a named shortcut for a single registry lookup.

| Export | Source | Return type |
| --- | --- | --- |
| `java` | `lib/java.ts` | `JavaEngine` |
| `cpp` | `lib/cpp.ts` | `CppEngine` |
| `python` | `lib/browser-lsp/python-engine.ts` | `WorkerLspEngine` |
| `javascriptEngine` | `lib/browser-lsp/jsts-engine.ts` | `LanguageLspEngine` |
| `typescriptEngine` | `lib/browser-lsp/jsts-engine.ts` | `WorkerLspEngine` |
| `rust` | `lib/browser-lsp/rust-engine.ts` | `WorkerLspEngine` |

`python`, `typescriptEngine` and `rust` cast the registry result with `as WorkerLspEngine`. The cast is unchecked. `javascriptEngine` keeps the plain `LanguageLspEngine` type.

The engine files also re-export state labels from `@cue2code/languages`:

- `lib/browser-lsp/python-engine.ts`: `PYTHON_READY_STATE` ("Python 3.14 ready"), `PYTHON_SLEEPING_STATE`, `PYTHON_UNAVAILABLE_STATE`, `PYTHON_IDLE_STATES` and `PYTHON_ERROR_RE`.
- `lib/browser-lsp/jsts-engine.ts`: `JS_READY_STATE` ("JS ready") and `TS_READY_STATE` ("TS 7 ready").
- `lib/browser-lsp/rust-engine.ts`: `RUST_READY_STATE` ("Rust ready"), `RUST_SLEEPING_STATE` and `RUST_UNAVAILABLE_STATE`.

Each ready label ends in "ready", so `engineReadyForLanguage` accepts it.

## Type and RPC re-exports

`lib/browser-lsp/types.ts` re-exports the `LanguageLspEngine` type from `@cue2code/intellisense`. `lib/browser-lsp/index.ts` re-exports the same type. `lib/browser-lsp/worker-rpc.ts` re-exports the `WorkerLspEngine` class and the `WorkerLspOptions` type from the same package. The class lives in `packages/intellisense/src/worker-rpc.ts`. These two files hold no logic, and no app file imports them directly.

## Callers

`components/workspace.tsx` calls `getLanguageEngine` in `warmLanguage` and `verifyLanguage`, which call `verify` on the engine. It also reads `.state` into an `engineStatus` field. `components/aoc-workbench.tsx` calls `getLanguageEngine(language)` and runs `prepare()` when `ready` is false. `components/welcome-onboarding.tsx` calls `engineReadyForLanguage(langId, readyStatus)` for each language row.
