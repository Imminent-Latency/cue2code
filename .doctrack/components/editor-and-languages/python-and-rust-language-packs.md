---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - packages/languages/src/python/index.ts
  - packages/languages/src/python/runnable.ts
  - packages/languages/src/rust/index.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/editor-and-languages/language-registry-and-runnables|Language Registry and Runnables]]"
  - "[[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]]"
depends_on:
  - "[[components/editor-and-languages/intellisense-package|Intellisense Package Core]]"
related:
  - "[[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]"
  - "[[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]"
aliases:
  - "Python and Rust Language Packs"
summary: "Provides the modular Python 3.14 and Rust 2024 language packs (createPythonPack, createRustPack), worker-backed LSP engines, comment/string masking, runnable target detectors, and unshifted coordinate adapters."
---

# Python and Rust Language Packs

> [!abstract] At a glance
> `packages/languages/src/python/` and `packages/languages/src/rust/index.ts` assemble self-contained LSP engines, runtime plugins, snippet catalogs, and comment masking helpers for Python 3.14 and Rust 2024. Both packs share `WorkerLspEngine` orchestration and `runtimeWorkerUrl` loading while keeping runnable entry-point detection and response unshifting language-specific.

## Responsibility
Implements the modular Python (`createPythonPack`) and Rust (`createRustPack`) intelligence and runtime packs under `@cue2code/languages`, uniting `WorkerLspEngine` LSP communication, snippet completions, comment extraction, coordinate unshifting, and runnable target detection.

## Architecture & Key Symbols

| Module | Key Exports | Behavior |
|---|---|---|
| `packages/languages/src/python/index.ts` | `createPythonEngine`, `createPythonIntelligencePlugin`, `createPythonRuntimePlugin`, `createPythonPack`, `unshiftPythonResponse`, `pythonSnippets`, `PYTHON_*_STATE` | Drives the browser Python LSP worker, unshifts diagnostics/completions/hover/inlay hints across `CoordinateMap`, and binds the Python runtime plugin. |
| `packages/languages/src/python/runnable.ts` | `maskPythonSource`, `findPythonRunnableLines` | Blanks `#` comments and triple-quoted strings via `maskSourceWithOptions` and detects `def main/part1/part2(...)` and `if __name__ == '__main__':` entry points. |
| `packages/languages/src/rust/index.ts` | `createRustEngine`, `createRustIntelligencePlugin`, `createRustRuntimePlugin`, `createRustPack`, `rustSnippets`, `RUST_*_STATE` | Wraps `HybridRustEngine` (`/runtimes/rust/lsp-worker.js`, optional native fallback, `90_000`ms diagnostics timeout) and pairs with Rust runtime execution. |

## Relationships
- **Depends on**: [[components/editor-and-languages/intellisense-package|Intellisense Package Core]] (`WorkerLspEngine`, `maskSourceWithOptions`, `dedupAndSortTargets`)
- **Consumed by**: [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Runnables]], [[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]]
