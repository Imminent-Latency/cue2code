---
feature: editor-and-languages
type: feature
doctrack_version: "3.0.0"
files:
  - lib/cue2code-intellisense.ts
  - lib/rust-lsp.ts
  - app/api/rust/lsp/route.ts
  - components/code-editor.tsx
  - lib/editor-context.ts
  - lib/runnable-lines.ts
  - lib/java.ts
  - lib/java-completions.ts
  - lib/java-imports.ts
  - spikes/java-browser/tools/prepare.mjs
  - spikes/java-browser/public/worker.js
  - spikes/java-browser/public/lsp-client.js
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
  - tools/generate-third-party-notices.mjs
  - lib/harnesses/reference-help/providers/web-doc-provider.ts
  - lib/harnesses/reference-help/providers/python.ts
  - lib/harnesses/reference-help/providers/javascript.ts
  - lib/harnesses/reference-help/providers/typescript.ts
  - lib/harnesses/reference-help/providers/rust.ts
  - lib/java-reference.ts
  - lib/java-research.ts
  - lib/cpp-reference.ts
  - lib/cpp-research.ts
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/claude
---

# Editor and Languages

## Purpose
Delivers Cue2Code's multi-language IDE experience for **all 6 languages** (**Java 25**, **C++23**, **Python 3.14**, **JavaScript ES2024**, **TypeScript 7**, and **Rust**) inside Monaco, pairing zero-companion browser WASM language servers (`javacs`, `@algoproclub/clangd-wasm` with local `clangd` fallback, `ty_wasm` + `ruff-wasm-web`, Monaco ES2024 JS/TS + `@tsrs/wasm` `--strict false`, and clean-room `MIT OR Apache-2.0` Rust stdlib LSP) with runnable entry-point detection, comment-only spellchecking, snapshot-validated Promptbook editor context, and verified official documentation/source research tools.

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
- [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]] — `CodeEditor` standalone/diff wrapper, custom `"duo-dark"` theme, compact gutter options, edit-origin capture (`editor`/`paste`/`undo`/`redo`), debounced diagnostics, completion/code-action/hover wiring, Promptbook `CtrlCmd+Shift+H` / context menu (`validateEditorContext`), and IntelliJ-style runnable gutter detection (`findRunnableGutterLines`).
- [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]] — Client-side `JavaEngine` running `javacs` inside a CheerpJ 5.0 Web Worker (`/java/worker.js`), synthetic LeetCode helper-type wrapping/unshifting, auto-import completion synthesis (`javaCompletions`), unresolved-type quick fixes (`importQuickFixes`), and `spikes/java-browser/` JAR preparation scripts.
- [[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]] — `CppEngine` supporting browser-first `@algoproclub/clangd-wasm` SharedWorker (`JSPI`) with automatic fallback to `POST/GET /api/cpp/lsp` (`CppLspServer` `-std=c++23`), single-file LeetCode wrapping, and multi-file AoC synchronization.
- [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]] — `ALL_LANGUAGE_IDS` / `LANGUAGE_CONFIGS` (`"java"`, `"cpp"`, `"python"`, `"javascript"`, `"typescript"`, `"rust"`), normalization (`python3`, `js`, `ts`, `rs`), `starterForLanguage`, and 6-language snippets (`snippetsForLanguage` in `lib/language-snippets.ts`).
- **Six-Language Browser LSP & WASM Runners** (`lib/browser-lsp/`, `lib/browser-runtimes/`): Unified `getLanguageEngine(id)` / `LanguageLspEngine` registry + `WorkerLspEngine` RPC bridge (`lib/browser-runtimes/workers/python-lsp-worker.ts`, `ts-check-worker.ts`, `rust-lsp-worker.ts`, with `python-lsp-worker.ts` mounting `sortedcontainers`, pruning closed files, and converting 1-indexed `ty_wasm` ranges / 0-indexed `CompletionKind`s cleanly) and unified `runInBrowser()` runner across Pyodide 3.14 (+ `sortedcontainers`), QuickJS-NG WASM (+ `@datastructures-js/*` & `lodash` & Sucrase), `@yowasp/clang` (masked exception guard, `selectCppCompileSources`, nested WASI `Directory` trees), and `@live-codes/java-wasm` TeaVM OpenJDK 25 (`lib/browser-runtimes/workers/java-exec-worker.ts` supporting multi-file packages, `TEAVMFS1` non-Java VFS, and `args`).
- **Modular Workspace Packages (Phase 2)** (`packages/{vfs,runtimes,intellisense,languages,code-editor,workbench,agents,ide}`): Decoupled zero-`@/` workspace packages consumed by Cue2Code via thin host adapters (`lib/cue2code-intellisense.ts`, `components/code-editor.tsx`, `components/workbench/*`, `lib/file-tree.ts`, `lib/workbench-layout.ts`, `lib/java.ts`, `lib/cpp.ts`, `lib/browser-lsp/*`), verified by `tests/package-boundaries.test.ts`.
- **Full 6-Language IDE IntelliSense & Hybrid Rust (Phase 3)**: Extended `@cue2code/intellisense/monaco` with `signatureHelp`, `definition`, `references`, `documentSymbols`, `format`, `inlayHints`, `rename`, and `CancellationToken`/`AbortController` cancellation; added split Java worker handlers (`public/java/worker.js`), `ty_wasm` + `ruffWorkspace` formatting/fixes + Python AST/indentation `extractPythonDocumentSymbols`, C++ full LSP methods (`CppEngine`, `lib/cpp-lsp.ts`), `@datastructures-js/*` + `lodash` stdlib TypeScript declarations (`packages/languages/src/jsts/stdlib-dts.ts`), and Hybrid Rust (`lib/rust-lsp.ts` + `/api/rust/lsp` optional local `rust-analyzer` + upgraded clean-room MIT/Apache-2.0 `rust-lsp-worker.ts`).
- **Built-in Extensions, Split Groups, AI Assistant & Standalone `/ide` (Phase 4)**: Upgraded `@cue2code/workbench` (`EditorSurface` split groups + virtual tabs, `WorkbenchExtensionHost` reactive panes), added toggleable built-in extensions (`packages/workbench/src/ext/search.tsx`, `outline.tsx`, `command-palette.tsx`, `settings.tsx`, `status-bar.tsx`), added policy-gated `packages/agents/src/ext/ai-assistant.tsx`, added `@cue2code/vfs/pwa` (`OfflineAssetManager`, `public/ide-sw.js`, `public/manifest.webmanifest`, `pwa: false` opt-out), and wired `<DefaultWorkbench />` + `/ide` (`app/ide/page.tsx`, `components/standalone-ide.tsx`).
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
- `lib/java-reference.ts`, `lib/java-research.ts`, `lib/cpp-reference.ts`, `lib/cpp-research.ts` — Official API/JLS/cppreference/eel.is readers and OpenJDK/libc++/libstdc++ research harnesses

## Dependencies
- **Internal**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/assessment-and-recording|Assessment and Recording]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Concepts**: [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
- **Decisions**: [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]], [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]], [[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]
- **Interfaces**: [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]
- **References**: [[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]]
- **External**: `@monaco-editor/loader`, `monaco-editor`, `nspell`, `zod`, CheerpJ 5.0 runtime + `javacs`, local `clangd` binary

## API Surface
- `CodeEditor` (`components/code-editor.tsx`)
- `LANGUAGE_CONFIGS`, `languageConfig`, `normalizeLanguage`, `attemptLanguage`, `starterForLanguage`, `availableLanguages` (`lib/languages.ts`)
- `validateEditorContext`, `sameEditorContext`, `editorContextSchema` (`lib/editor-context.ts`)
- `findRunnableGutterLines`, `maskCommentsAndLiterals` (`lib/runnable-lines.ts`)
- `java()`, `JavaEngine` (`lib/java.ts`) & `cpp()`, `CppEngine` (`lib/cpp.ts`) & `cppLsp()`, `CppLspServer` (`lib/cpp-lsp.ts`)
- `GET` / `POST /api/cpp/lsp` (`app/api/cpp/lsp/route.ts`)
- `installSpelling` (`components/editor-spelling.ts`), `commentWords`, `codingVocabulary` (`lib/spelling.ts`)
- `readJavaReference`, `JavaResearch`, `readCppReference`, `CppResearch` (`lib/java-reference.ts`, `lib/java-research.ts`, `lib/cpp-reference.ts`, `lib/cpp-research.ts`)

## Notes
- **Coordinate Shifting**: Both `JavaEngine` and `CppLspServer` wrap LeetCode starter code with synthetic helper definitions (`ListNode`, `TreeNode`, etc.) and shift positions/ranges back before returning diagnostics, completions, quick fixes, hover, or definitions to Monaco.
- **Snapshot Verification**: `validateEditorContext` strictly validates `EditorChatContext` against persisted recording replay or saved `coachedCode` rather than the unsaved live Monaco model.
- **Gutter Single-Lane Layout**: `CodeEditor` uses compact gutter defaults (`lineNumbersMinChars: 3`, `lineDecorationsWidth: 6`, `folding: false`, `glyphMargin: false`), enabling a single left glyph lane (`GlyphMarginLane.Left`) only when `onRunFile` detects runnable targets (`findRunnableGutterLines`). Promptbook triggers live in `CtrlCmd+Shift+H`, the right-click menu, and the composer bar rather than an editor gutter column.
