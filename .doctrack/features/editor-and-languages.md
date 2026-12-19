---
feature: editor-and-languages
type: feature
doctrack_version: "4.1.0"
files:
  - lib/cue2code-intellisense.ts
  - lib/rust-lsp.ts
  - app/api/rust/lsp/route.ts
  - components/code-editor.tsx
  - lib/editor-context.ts
  - lib/runnable-lines.ts
  - lib/java.ts
  - lib/java-lsp.ts
  - app/api/java/lsp/route.ts
  - lib/java-completions.ts
  - lib/java-imports.ts
  - toolchains/java-lsp-wasm/src/index.ts
  - toolchains/java-lsp-wasm/scripts/stage-artifacts.mjs
  - toolchains/rustc-wasm/src/index.ts
  - toolchains/rustc-wasm/scripts/stage-artifacts.mjs
  - toolchains/rustc-wasm/tests/conformance.mjs
  - app/api/rust/run/route.ts
  - lib/browser-runtimes/workers/java-lsp-worker.ts
  - lib/cpp.ts
  - lib/cpp-lsp.ts
  - app/api/cpp/lsp/route.ts
  - lib/languages.ts
  - lib/language-snippets.ts
  - lib/java-snippets.ts
  - lib/cpp-snippets.ts
  - lib/browser-lsp/index.ts
  - lib/browser-lsp/types.ts
  - lib/browser-lsp/worker-rpc.ts
  - lib/browser-lsp/python-engine.ts
  - lib/browser-lsp/jsts-engine.ts
  - lib/browser-lsp/rust-engine.ts
  - lib/browser-lsp/csharp-engine.ts
  - lib/browser-runtimes/asset-cache.ts
  - lib/browser-runtimes/runner.ts
  - lib/browser-runtimes/workers/python-lsp-worker.ts
  - lib/browser-runtimes/workers/python-exec-worker.ts
  - lib/browser-runtimes/workers/js-exec-worker.ts
  - lib/browser-runtimes/workers/ts-check-worker.ts
  - lib/browser-runtimes/workers/cpp-exec-worker.ts
  - lib/browser-runtimes/workers/java-exec-worker.ts
  - lib/browser-runtimes/workers/rust-lsp-worker.ts
  - lib/browser-runtimes/workers/rust-exec-worker.ts
  - lib/browser-runtimes/workers/csharp-runtime.ts
  - lib/browser-runtimes/workers/csharp-lsp-worker.ts
  - lib/browser-runtimes/workers/csharp-exec-worker.ts
  - toolchains/dotnet-wasm/src/index.ts
  - toolchains/dotnet-wasm/scripts/stage-artifacts.mjs
  - toolchains/dotnet-wasm/wasm/CSharpEngineCore.cs
  - toolchains/dotnet-wasm/wasm/DotNetWasmExports.cs
  - packages/languages/src/csharp/engine.ts
  - packages/languages/src/csharp/runnable.ts
  - tools/generate-third-party-notices.mjs
  - lib/harnesses/reference-help/providers/web-doc-provider.ts
  - lib/harnesses/reference-help/providers/python.ts
  - lib/harnesses/reference-help/providers/javascript.ts
  - lib/harnesses/reference-help/providers/typescript.ts
  - lib/harnesses/reference-help/providers/rust.ts
  - lib/harnesses/reference-help/providers/csharp.ts
  - lib/java-reference.ts
  - lib/java-research.ts
  - lib/cpp-reference.ts
  - lib/cpp-research.ts
  - packages/ide/src/default-workbench.tsx
  - packages/ide/src/offline-settings-section.tsx
  - packages/code-editor/src/code-editor.tsx
  - packages/intellisense/src/monaco.ts
  - packages/intellisense/src/completion-parens.ts
  - packages/code-editor/src/types.ts
  - packages/workbench/src/components/run-config-control.tsx
  - packages/workbench/src/components/file-type-icon.tsx
  - packages/vfs/src/pwa.ts
  - tools/ide-tooling-fixtures.mjs
  - tools/verify-ide-tooling.mjs
  - tests/ide-tooling-fixtures.test.ts
  - .agents/skills/ide-tooling-qa/SKILL.md
last_updated: 2026-12-18
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Editor and Languages"
summary: "Delivers Cue2Code's Monaco IDE across Java, C++, Python, JavaScript, TypeScript, Rust, and C# 14 (.NET 10) using browser WASM language servers with optional local fallbacks, runnable gutters, comment spellchecking, and verified research tools."
---

# Editor and Languages

> [!abstract] At a glance
> Delivers Cue2Code's Monaco IDE across 7 languages (Java 25, C++23, Python 3.14, JavaScript ES2024, TypeScript 7, Rust, and C# 14 / .NET 10) using browser WASM language servers with optional local fallbacks. Read this note for the language server matrix, modular `@cue2code/*` packages, and links to component specs.

## Purpose
Delivers Cue2Code's multi-language IDE experience for **all 7 languages** (**Java 25**, **C++23**, **Python 3.14**, **JavaScript ES2024**, **TypeScript 7**, **Rust**, and **C# 14 (.NET 10)**) inside Monaco, pairing zero-companion open-source browser WASM language servers (`@cue2code/java-lsp-wasm` TeaVM WasmGC OpenJDK 25 `javac` with optional `/api/java/lsp` fallback, `@algoproclub/clangd-wasm` with local `clangd` fallback, `ty_wasm` + `ruff-wasm-web`, Monaco ES2024 JS/TS + `@tsrs/wasm` `--strict false`, clean-room `MIT OR Apache-2.0` Rust stdlib LSP + `@cue2code/rustc-wasm` `--emit metadata` borrow-checker/type diagnostics, and `@cue2code/dotnet-wasm` `.NET 10` Roslyn 5.0 C# 14 WASM LSP + compiler) with runnable entry-point detection, comment-only spellchecking, snapshot-validated Promptbook editor context, and verified official documentation/source research tools.

The root notice file (`THIRD-PARTY-NOTICES.md`, generated from `tools/generate-third-party-notices.mjs` alongside `LICENSE`, `NOTICE`, and verbatim texts in `LICENSES/`) lists the browser WASM runtime packages, shipped Next.js/spellcheck dependencies (`APP_PACKAGES`), transitive distribution notes (`@anthropic-ai/claude-agent-sdk`, `@img/sharp-libvips-*`, `caniuse-lite`, Google Fonts), and contributor development tooling (`DEV_TOOLING`: `doctrack` and `unslop`), while `public/runtimes/` embeds the full runtime license texts for served assets.

## Architecture

```mermaid
flowchart TD
    MON[monaco-code-editor] --> LANG[language-registry-and-runnables]
    MON --> JLS[java-browser-lsp]
    MON --> CLS[cpp-clangd-lsp]
    MON --> SP[comment-spellchecker]
    MON --> PB[promptbook-reference-help]
    MON --> AS[assessment-and-recording]
    WS[workspace-shell-and-routing] --> MON
    AOC[advent-of-code-workbench] --> MON
    AOC --> CLS
    PB --> RES[language-reference-research]
    AS --> RES
    class MON,LANG,JLS,CLS,SP,RES,PB,AS,WS,AOC internal-link;
```

## Components
- [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]] — `CodeEditor` standalone/diff wrapper, custom `"c2c-dark"` theme, compact gutter options, edit-origin capture (`editor`/`paste`/`undo`/`redo`), debounced diagnostics, completion/code-action/hover wiring, Promptbook `CtrlCmd+Shift+H` / context menu (`validateEditorContext`), and IntelliJ-style runnable gutter detection (`findRunnableGutterLines`).
- [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]] — Open-source TeaVM WasmGC Java 25 LSP (`@cue2code/java-lsp-wasm`, `/runtimes/java/lsp-worker.js`) running OpenJDK 25 `javac` against a stripped 7,367-class `jdk25-api-stubs.bin` archive (zero CheerpJ), with optional `/api/java/lsp` local JDK `javacs` fallback, synthetic LeetCode helper-type wrapping/unshifting, auto-import completion synthesis (`javaCompletions`), and unresolved-type quick fixes (`importQuickFixes`).
- [[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]] — `CppEngine` supporting browser-first `@algoproclub/clangd-wasm` SharedWorker (`JSPI`) with automatic fallback to `POST/GET /api/cpp/lsp` (`CppLspServer` `-std=c++23`), single-file LeetCode wrapping, and multi-file AoC synchronization.
- [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]] — `ALL_LANGUAGE_IDS` / `LANGUAGE_CONFIGS` (`"java"`, `"cpp"`, `"python"`, `"javascript"`, `"typescript"`, `"rust"`, `"csharp"`), normalization (`python3`, `js`, `ts`, `rs`, `cs`, `dotnet`), `starterForLanguage`, and 7-language snippets (`snippetsForLanguage` in `lib/language-snippets.ts`).
- **Seven-Language Browser LSP & WASM Runners** (`lib/browser-lsp/`, `lib/browser-runtimes/`, `toolchains/*`) — Unified `getLanguageEngine(id)` / `LanguageLspEngine` registry + `WorkerLspEngine` RPC bridge (`lib/browser-runtimes/workers/python-lsp-worker.ts`, `ts-check-worker.ts`, `java-lsp-worker.ts`, `rust-lsp-worker.ts`, `csharp-lsp-worker.ts`) and unified `runInBrowser()` runner across Pyodide 3.14, QuickJS-NG, `@yowasp/clang`, `@live-codes/java-wasm`, `@cue2code/rustc-wasm` (`/api/rust/run` local fallback), and `@cue2code/dotnet-wasm` (C# 14 / .NET 10 Roslyn single-threaded WASM, MIT).
- **Modular Workspace Packages (Phase 2)** (`packages/{vfs,runtimes,intellisense,languages,code-editor,workbench,agents,ide}`, `toolchains/{rustc-wasm,java-lsp-wasm,dotnet-wasm}`) — Decoupled zero-`@/` workspace packages and OSS toolchain packages consumed by Cue2Code via thin host adapters (`lib/cue2code-intellisense.ts`, `components/code-editor.tsx`, `components/workbench/*`, `lib/file-tree.ts`, `lib/workbench-layout.ts`, `lib/java.ts`, `lib/cpp.ts`, `lib/browser-lsp/*`), verified by `tests/package-boundaries.test.ts`.
- **Full 7-Language IDE IntelliSense & Hybrid Rust (Phase 3)** — Extended `@cue2code/intellisense/monaco` with signature help, definitions, references, symbols, formatting, inlay hints, rename, and `CancellationToken` / `AbortController` cancellation across TeaVM Java WasmGC, Python (`ty_wasm`, `ruffWorkspace`), C++ (`CppEngine`, `lib/cpp-lsp.ts`), JS/TS stdlib declarations, Hybrid Rust (`lib/rust-lsp.ts`, `/api/rust/lsp`), and Roslyn C# 14 (`csharp-lsp-worker.ts`).
- **Built-in Extensions, Split Groups, AI Assistant & Standalone `/ide` (Phase 4)** — Upgraded `@cue2code/workbench`, added built-in `search`, `outline`, `command-palette`, `settings`, and `status-bar` extensions, the Cue4Code assistant (`ai-assistant.tsx`), `RunConfigControl` (`5s`–`60s` presets and `1 to 300s` custom timeout), `@cue2code/vfs/pwa` (`IdeOfflineSettingsSection` for PWA app install and offline languages in Settings), and native runnable gutter play glyphs (`onRunTarget` / `.editor-run-glyph` in `packages/workbench/src/workbench.css` and `DefaultWorkbench`) across all 7 languages (including class-scoped `Main`/`main` in Java, C#, JS/TS, Python `async def`, C++, and Rust).
- **Editor Themes, Per-Language Overrides & File Icons** — Separates `bracketPairGuides` (default `false`) from `bracketPairColorization` (default `true`), supports scoped `languageOverrides` (`resolveEditorPreferencesForLanguage`) across `EditorPreferencesControls` (`IdeSettings` and `OnboardingIdeStep`), renders pure-vector `FileTypeIcon` glyphs across file trees and tabs, and exposes live Monaco workspace previewing (`lib/onboarding-ide.ts`) during onboarding.
- **Cross-Language IDE Tooling QA Harness & Autocomplete Ranking** (`tools/ide-tooling-fixtures.mjs`, `tools/verify-ide-tooling.mjs`, `tests/ide-tooling-fixtures.test.ts`, `.agents/skills/ide-tooling-qa/SKILL.md`) — Playwright end-to-end verification suite (`npm run verify:ide-tooling`) covering all 7 languages plus `json`/`toml`/`yaml`/`dotenv`/`markdown` syntax highlighting, `@tsrs/wasm` JSON diagnostic normalization (`normalizeTsrsDiagnostics` reading `fileName`, `text`, and 0-indexed `startPosition`/`endPosition` in `ts-check-worker.ts`), Monaco squiggles, hover, autocomplete ranking & member-access snippet guards (Python relevance-preserving tiering with `encodings.*`/`__dunder__` demotion, JS/TS `lib: ["es2024"]` + QuickJS globals, Java local-first tiering over `Object`/`javax.*`, C++ `ranges::to` `filterText` + `ExecutionPolicy`/`*_t` demotion, Rust `.` vs `::` / struct fields / local bindings, C# intrinsic-before-LINQ tiering and dynamic `findCSharpRunnableLines` filename labels), WASM execution (with `DefaultWorkbench.handleRun` auto-opening the `terminal` dock window), and screenshot gallery generation.
- **Workbench Editor Parity & Monaco Lifecycle**: `CoreCodeEditor` (`packages/code-editor/src/code-editor.tsx`) gates plugin defaults with `samePluginLanguage`, mounts spelling only when `spellcheck && !disableLsp && samePluginLanguage`, disables `occurrencesHighlight` on `readOnly` views, defers model disposal, and filters unbacked URIs in `@cue2code/intellisense/monaco` via `resolveBackedTargetUri()`.

> [!info]- Details: browser WASM language runtimes, parity, and phase-3 LSP symbols
> - **Workbench parity & disposal**: `EditorSurface` clears stale diagnostics when tabs close, `components/code-editor.tsx` passes `resolvedFile`, `CoreCodeEditor` detaches models (`setModel(null)`) and uses `deferDisposeModel()` past Monaco's async `createModelReference` microtasks, and `@cue2code/intellisense/monaco` drops unbacked external URIs via `resolveBackedTargetUri()` so `InMemoryTextModelService` never throws `Model not found`.
> - **Browser LSP workers & runners**: `lib/browser-runtimes/workers/rust-lsp-worker.ts` runs instant clean-room syntax checks and lazy `rustc.wasm --emit metadata` diagnostics; `runInBrowser()` bundles Pyodide 3.14 (`+ sortedcontainers`), QuickJS-NG WASM (`+ @datastructures-js/*`, `lodash`, Sucrase), `@yowasp/clang`, `@live-codes/java-wasm` TeaVM OpenJDK 25, and `@cue2code/rustc-wasm` (`rustc.wasm`, `sysroot-wasip1.bundle`, Cranelift wasm32-wasip1 + WASI in `rust-exec-worker.ts`).
> - **Phase-3 IntelliSense symbols**: `@cue2code/intellisense/monaco` wires `signatureHelp`, `definition`, `references`, `documentSymbols`, `format`, `inlayHints`, and `rename`; Python adds `extractPythonDocumentSymbols`; JS/TS loads `@datastructures-js/*` and `lodash` types from `packages/languages/src/jsts/stdlib-dts.ts`.
> - **Auto-complete Parentheses**: `completeFunctionCalls` (`null` = Auto by language) defaults `true` for Java/C#/C++/Rust and `false` for Python/JS/TS; `applyFunctionCallCompletion()` (`packages/intellisense/src/completion-parens.ts`) appends `()$0` or `($1)$0` (with `()` skipped when redundant or on non-Rust `::`, and stripped when disabled), wired through `monaco.ts`, JS/TS worker wrappers, `EditorPreferencesControls`, and `WorkbenchSettings`.
- [[components/editor-and-languages/comment-spellchecker|Comment Spellchecker]] — `installSpelling` + `SpellingClient` + `nspell` Web Worker (`/spell/worker.js`) checking only comment prose (`commentWords`) with a curated `codingVocabulary` allowlist and Quick Fix suggestions/session ignores.
- [[components/editor-and-languages/language-reference-research|Language Reference and Research]] — Allowlisted official doc readers (`read_java_reference`, `read_cpp_reference`) and verified multi-tier research harnesses (`JavaResearch`, `CppResearch`) enforcing source-receipt integrity on coaching `technicalClaims`.

## Key Files
- `components/code-editor.tsx` — Client Monaco editor & inline diff editor component (`CodeEditor`)
- `lib/languages.ts` — Canonical `LanguageId` (`"java" | "cpp"`), `LANGUAGE_CONFIGS`, and normalization helpers
- `lib/editor-context.ts` — Snapshot-verified `validateEditorContext` for Promptbook cursor/selection attachments
- `lib/runnable-lines.ts` — Lexical masking (`maskCommentsAndLiterals`) and `findRunnableGutterLines` for Java 25 & C++23 `main` entry points
- `lib/java.ts` & `lib/java-completions.ts` & `lib/java-imports.ts` — Browser `JavaEngine` and auto-import completion/quick-fix adapters
- `lib/cpp.ts` & `lib/cpp-lsp.ts` & `app/api/cpp/lsp/route.ts` — Client `CppEngine`, local HTTP JSON-RPC route, and `CppLspServer`
- `components/editor-spelling.ts`, `lib/spelling.ts`, `lib/spelling-client.ts`, `lib/spelling-worker.ts` — Comment-only `nspell` Web Worker spellchecker
- `tools/ide-tooling-fixtures.mjs`, `tools/verify-ide-tooling.mjs`, `tests/ide-tooling-fixtures.test.ts` — 7-language + config Playwright IDE tooling QA harness & HTML screenshot gallery generator
- `lib/java-reference.ts`, `lib/java-research.ts`, `lib/cpp-reference.ts`, `lib/cpp-research.ts` — Official API/JLS/cppreference/eel.is readers and OpenJDK/libc++/libstdc++ research harnesses

## Dependencies
- **Internal**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/assessment-and-recording|Assessment and Recording]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Concepts**: [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
- **Decisions**: [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]], [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]], [[decisions/chose-dotnet-10-roslyn-browser-wasm|Chose .NET 10 Roslyn Browser WASM]], [[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]], [[decisions/chose-one-control-per-action-and-merged-row-cards|Chose One Control per Action and Merged Row Cards]]
- **Interfaces**: [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]
- **References**: [[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]]
- **External**: `@monaco-editor/loader`, `monaco-editor`, `nspell`, `zod`, TeaVM `0.14.1` WasmGC + OpenJDK 25 `javac` (`@cue2code/java-lsp-wasm`), `rustc.wasm` (`@cue2code/rustc-wasm`), local `clangd`/`rustc` optional fallback binaries

## API Surface
- `CodeEditor` (`components/code-editor.tsx`)
- `LANGUAGE_CONFIGS`, `languageConfig`, `normalizeLanguage`, `attemptLanguage`, `starterForLanguage`, `availableLanguages` (`lib/languages.ts`)
- `validateEditorContext`, `sameEditorContext`, `editorContextSchema` (`lib/editor-context.ts`)
- `findRunnableGutterLines`, `maskCommentsAndLiterals` (`lib/runnable-lines.ts`)
- `java()`, `JavaEngine` (`lib/java.ts`) & `cpp()`, `CppEngine` (`lib/cpp.ts`) & `cppLsp()`, `CppLspServer` (`lib/cpp-lsp.ts`)
- `GET` / `POST /api/cpp/lsp` (`app/api/cpp/lsp/route.ts`)
- `installSpelling` (`components/editor-spelling.ts`), `commentWords`, `codingVocabulary` (`lib/spelling.ts`)
- `readJavaReference`, `JavaResearch`, `readCppReference`, `CppResearch` (`lib/java-reference.ts`, `lib/java-research.ts`, `lib/cpp-reference.ts`, `lib/cpp-research.ts`)

## Local runtime setup

The application stages the bundled Java language server, a verified Rust release and npm runtime assets through `npm run prepare-app`. Local practice and contributor setup share this pipeline. See [[decisions/version-java-lsp-for-local-setup|Version the Java browser bundle]].

## Notes
- **Coordinate Shifting**: Both `JavaEngine` and `CppLspServer` wrap LeetCode starter code with synthetic helper definitions (`ListNode`, `TreeNode`, etc.) and shift positions/ranges back before returning diagnostics, completions, quick fixes, hover, or definitions to Monaco.
- **Snapshot Verification**: `validateEditorContext` strictly validates `EditorChatContext` against persisted recording replay or saved `coachedCode` rather than the unsaved live Monaco model.
- **Gutter Single-Lane Layout**: `CodeEditor` uses compact gutter defaults (`lineNumbersMinChars: 3`, `lineDecorationsWidth: 6`, `folding: false`, `glyphMargin: false`), enabling a single left glyph lane (`GlyphMarginLane.Left`) only when `onRunFile` detects runnable targets (`findRunnableGutterLines`). Promptbook triggers live in `CtrlCmd+Shift+H`, the right-click menu, and the composer bar rather than an editor gutter column.
