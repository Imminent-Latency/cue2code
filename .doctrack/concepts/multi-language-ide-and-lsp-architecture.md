---
type: concept
related_features:
  - "[[features/editor-and-languages]]"
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/promptbook-reference-help]]"
last_updated: 2026-12-15
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Multi-Language IDE and LSP Architecture"
summary: "Cue2Code delivers an IDE across 7 languages (Java 25, C++23, Python 3.14, JavaScript, TypeScript 7, Rust, and C# 14 / .NET 10) for LeetCode and Advent of Code."
---

# Multi-Language IDE and LSP Architecture

> [!abstract] At a glance
> A shared preset-driven workbench wraps Monaco with browser WASM language servers and client-side runners across Java 25, C++23, Python 3.14, JavaScript, TypeScript, Rust, and C# 14 (.NET 10). Comment spellchecking and snapshot-verified chat bindings attach cleanly to the same editor instance across timed practice and Advent of Code modes.

## What it is
Cue2Code supports **all 7 languages** (**Java 25**, **C++23**, **Python 3.14**, **JavaScript ES2024**, **TypeScript 7**, **Rust**, and **C# 14 (.NET 10)**) across single-file LeetCode assessments and multi-file Advent of Code workspaces via four layers:
1. **Language Registry & Dockable Workbench Shell**: `ALL_LANGUAGE_IDS` and `LANGUAGE_CONFIGS` (`lib/languages.ts`) parameterize starters (`starterForLanguage`) and filenames, while `WorkbenchShell` + `useWorkbenchLayout` (`lib/workbench-layout.ts`) compose `"leetcode"`, `"aoc"`, and `"sandbox"` 3-zone docks around `EditorSurface`.
2. **Zero-Companion Browser WASM LSPs & Unified Runners**: `getLanguageEngine()` (`lib/browser-lsp/`) dispatches browser LSP workers for Java, C++, Python, JS/TS, Rust, and C# 14, while `runInBrowser()` (`lib/browser-runtimes/runner.ts`) executes workspaces client-side from assets staged under `public/runtimes/`.
3. **Comment-Only Spellchecking & Compact Single-Lane Gutters**: `CodeEditor` (`components/code-editor.tsx`) runs an `nspell` Web Worker (`installSpelling`) over `commentWords` with compact gutter defaults (`lineNumbersMinChars: 3`, `lineDecorationsWidth: 6`, `folding: false`) and a single entry glyph lane.
4. **Snapshot-Verified Promptbook & Agent Symbol Binding**: `useEditorChat` (`components/use-editor-chat.ts`) captures bounded cursor selections verified by `validateEditorContext` against `replay()`/`coachedCode`, while `/api/agent/symbols` queries Java or C++ symbol metadata.

> [!info]- Details: browser engines and symbol bridges
> - **LSP workers (`lib/browser-lsp/`)**: TeaVM OpenJDK 25 `javac` (`@cue2code/java-lsp-wasm`, `JavaEngine`), `@algoproclub/clangd-wasm` SharedWorker with `/api/cpp/lsp` fallback (`CppEngine`), `ty_wasm` + `ruff-wasm-web` (`python-lsp-worker.ts`), Monaco ES2024 JS/TS + `@tsrs/wasm` `--strict false` (`ts-check-worker.ts`), clean-room `MIT OR Apache-2.0` Rust stdlib LSP + `@cue2code/rustc-wasm` (`rust-lsp-worker.ts`), and single-threaded `.NET 10` Roslyn 5.0 C# 14 LSP (`@cue2code/dotnet-wasm`, `csharp-lsp-worker.ts`).
> - **Browser runtimes (`lib/browser-runtimes/runner.ts`)**: Pyodide 3.14 (+ `sortedcontainers`), QuickJS-NG (+ `@datastructures-js/*`, `lodash`, Sucrase), `@yowasp/clang`, `@live-codes/java-wasm`, `@cue2code/rustc-wasm`, and `@cue2code/dotnet-wasm`, with static assets staged outside Turbopack via `tools/prepare-app.mjs` -> `public/runtimes/`.
> - **Symbol & context binding**: `CtrlCmd+Shift+H` (<=12,000 chars) validated server-side (`validateEditorContext`); `/api/agent/symbols` bridges `requestJavaSymbol` (browser) vs. `requestCppSymbol` (server `clangd`).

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

- [[features/editor-and-languages|Editor and Languages]]: [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]], [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]], [[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]], [[components/editor-and-languages/comment-spellchecker|Comment Spellchecker]], and [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]] supply editing, LSP diagnostics, and snippets.
- [[features/workspace-shell-and-routing|Workspace Shell and Routing]]: [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]] and [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]] provide `WORKBENCH_PRESETS` docking, multi-file tabs, and mount-preserving panes.
- [[features/advent-of-code-workbench|Advent of Code Workbench]]: [[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]] activates the `"aoc"` preset (`multiFileTabs`, `fileExplorer`, `terminal`, `helpChat`, `runEntrySelector`) and connects to [[components/advent-of-code-workbench/aoc-local-runner|AoC Local Runner]].
- [[features/promptbook-reference-help|Promptbook Reference Help]]: [[components/promptbook-reference-help/editor-chat-binding|Editor Chat Binding]] captures editor context for [[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]] (`javaReferenceProvider` and `cppReferenceProvider`).

> [!info]- Details: feature component files
> - `components/code-editor.tsx` (`"c2c-dark"`), `lib/runnable-lines.ts`, `lib/editor-context.ts`, `lib/java.ts`, `lib/java-completions.ts`, `lib/java-imports.ts`, `spikes/java-browser/`, `lib/cpp.ts`, `lib/cpp-lsp.ts`, `app/api/cpp/lsp/route.ts`.
> - `components/workbench/workbench-shell.tsx`, `components/split-pane.tsx`, `EditorSurface`, `TerminalPane`.
> - `components/aoc-workbench.tsx` syncs `workspaceFiles` to `CodeEditor` / `CppLspServer` (`syncProjectFiles`); `lib/aoc-runner.ts` streams local JDK 25 and `c++23` runs.
> - `components/chat-code-context.tsx`, `JavaHelpChat`, `AocHelpChat`, `lib/harnesses/reference-help/`.

## Key decisions & references
- [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]: why Cue2Code replaced hardcoded splits with the shared preset-driven `WorkbenchShell`.
- [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]: licensing and sysroot design for browser WASM runtimes and clean-room Rust LSP.
- [[decisions/chose-dotnet-10-roslyn-browser-wasm|Chose .NET 10 Roslyn Browser WASM]]: single-threaded `.NET 10` + Roslyn 5.0 C# 14 browser toolchain design and latency benchmarks.
- [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]: defines `EditorContextDraft`, `EditorChatContext`, staleness invalidation, and `validateEditorContext`.
- [[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]]: empirical validation of executable-JAR `javacs` inside CheerpJ 5.0 Web Workers.
