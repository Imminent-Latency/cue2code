---
type: concept
related_features:
  - "[[features/editor-and-languages]]"
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/promptbook-reference-help]]"
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Multi-Language IDE and LSP Architecture"
summary: "Cue2Code delivers an IntelliJ/VS Code-grade IDE for all 6 languages (Java 25, C++23, Python 3.14, JavaScript ES2024, TypeScript 7, and Rust) across both single-file timed LeetCode assessments and multi-file Advent of Code workspaces, built on four coordinated layers."
---

# Multi-Language IDE and LSP Architecture

## What it is
Cue2Code delivers an IntelliJ/VS Code-grade IDE for **all 6 languages** (**Java 25**, **C++23**, **Python 3.14**, **JavaScript ES2024**, **TypeScript 7**, and **Rust**) across both single-file timed LeetCode assessments and multi-file Advent of Code workspaces, built on four coordinated layers:
1. **Language Registry & Dockable Workbench Shell**: `ALL_LANGUAGE_IDS` & `LANGUAGE_CONFIGS` (`lib/languages.ts`) parameterize all 6 languages across starters (`starterForLanguage`), filenames, and prompts, while `WorkbenchShell` + `useWorkbenchLayout` (`lib/workbench-layout.ts`) compose preset-driven (`"leetcode"`, `"aoc"`, `"sandbox"`) 3-zone dockable panels around a central `EditorSurface`.
2. **Zero-Companion Browser WASM LSPs & Unified Runners with Coordinate Shifting**: `getLanguageEngine()` (`lib/browser-lsp/`) dispatches across CheerpJ 5.0 `javacs` (`JavaEngine`), `@algoproclub/clangd-wasm` SharedWorker with `/api/cpp/lsp` fallback (`CppEngine`), `ty_wasm` + `ruff-wasm-web` (`python-lsp-worker.ts`), Monaco ES2024 JS/TS + `@tsrs/wasm` `--strict false` (`ts-check-worker.ts`), and clean-room `MIT OR Apache-2.0` Rust stdlib LSP (`rust-lsp-worker.ts`). `runInBrowser()` (`lib/browser-runtimes/runner.ts`) executes AoC workspaces client-side via Pyodide 3.14 (+ `sortedcontainers`), QuickJS-NG (+ `@datastructures-js/*`, `lodash`, Sucrase), `@yowasp/clang`, and `@live-codes/java-wasm`. Static assets stage outside Turbopack via `tools/prepare-app.mjs` -> `public/runtimes/`.
3. **Comment-Only Spellchecking & Compact Single-Lane Gutters**: `CodeEditor` (`components/code-editor.tsx`) pairs an `nspell` Web Worker (`installSpelling`) restricted to `commentWords` with compact gutter defaults (`lineNumbersMinChars: 3`, `lineDecorationsWidth: 6`, `folding: false`) and enables a single left glyph lane only when runnable entry points exist.
4. **Snapshot-Verified Promptbook & Agent Symbol Binding**: `useEditorChat` (`components/use-editor-chat.ts`) binds source-matched cursor/selection context (<=12,000 chars) via `CtrlCmd+Shift+H`, editor context menu, or composer attach, validated server-side against persisted `replay()` / `coachedCode` snapshots (`validateEditorContext`), while coaching agents inspect live symbol metadata through `/api/agent/symbols` (`requestJavaSymbol` browser bridge vs. `requestCppSymbol` server `clangd`).

## Where it appears

```mermaid
graph LR
    CON[multi-language-ide-and-lsp-architecture] --> ED[editor-and-languages]
    CON --> WS[workspace-shell-and-routing]
    CON --> AOC[advent-of-code-workbench]
    CON --> PRH[promptbook-reference-help]
    CON --> DEC[chose-modular-dockable-workbench]
    CON --> INT[promptbook-editor-context-contract]
    CON --> REF[spikes-java-browser-README]
    WS --> MWS[modular-workbench-shell]
    ED --> MON[monaco-code-editor]
    ED --> JLS[java-browser-lsp]
    ED --> CLS[cpp-clangd-lsp]
    PRH --> ECB[editor-chat-binding]
    AOC --> AUI[aoc-workbench-ui]
    class CON,ED,WS,AOC,PRH,DEC,INT,REF,MWS,MON,JLS,CLS,ECB,AUI internal-link;
```

- [[features/editor-and-languages|Editor and Languages]] — [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]] (`components/code-editor.tsx`, `lib/runnable-lines.ts`, `lib/editor-context.ts`) hosts Monaco `"c2c-dark"`, edit-origin recording, runnable gutter entry detection, and snapshot-verified context validation; [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]] (`lib/java.ts`, `lib/java-completions.ts`, `lib/java-imports.ts`, `spikes/java-browser/`) delivers zero-server Java 25 `javacs` completions, hover, diagnostics, and auto-imports; [[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]] (`lib/cpp.ts`, `lib/cpp-lsp.ts`, `app/api/cpp/lsp/route.ts`) manages single-file and multi-file `clangd` workspaces; [[components/editor-and-languages/comment-spellchecker|Comment Spellchecker]] and [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]] supply comment-only spellcheck and language presets.
- [[features/workspace-shell-and-routing|Workspace Shell and Routing]] — [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]] (`lib/workbench-layout.ts`, `components/workbench/workbench-shell.tsx`, `components/split-pane.tsx`) and [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]] (`EditorSurface`, `TerminalPane`) provide preset feature flags (`WORKBENCH_PRESETS`), drag-and-drop docking, multi-file tab bars, and mount-preserving panes shared across assessment and AoC modes.
- [[features/advent-of-code-workbench|Advent of Code Workbench]] — [[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]] (`components/aoc-workbench.tsx`) activates the `"aoc"` preset (`multiFileTabs`, `fileExplorer`, `terminal`, `helpChat`, `runEntrySelector`) and passes disk `workspaceFiles` to both `CodeEditor` / `CppLspServer` (`syncProjectFiles`) and [[components/advent-of-code-workbench/aoc-local-runner|AoC Local Runner]] (`lib/aoc-runner.ts`) for local JDK 25 / `c++23` streaming execution.
- [[features/promptbook-reference-help|Promptbook Reference Help]] — [[components/promptbook-reference-help/editor-chat-binding|Editor Chat Binding]] (`components/use-editor-chat.ts`, `components/chat-code-context.tsx`) captures staleness-safe cursor/selection context from `CodeEditor` for `JavaHelpChat` and `AocHelpChat`, routing questions through [[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]] (`lib/harnesses/reference-help/`) to language-specific `javaReferenceProvider` / `cppReferenceProvider` doc tools.

## Key decisions & references
- [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]] — Why Cue2Code replaced hardcoded split views with the preset-driven `WorkbenchShell` shared across LeetCode, AoC, and Sandbox modes.
- [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]] — Architecture and licensing choices for zero-companion 6-language WASM runtimes, sysroot notices, and clean-room Rust LSP.
- [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]] — Defines `EditorContextDraft`, `EditorChatContext`, staleness invalidation, and server-side `validateEditorContext` rules.
- [[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]] — Empirical validation establishing executable-JAR `javacs` inside CheerpJ 5.0 Web Workers as the browser Java LSP runtime.
