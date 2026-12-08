---
feature: editor-and-languages
type: feature
doctrack_version: "3.0.0"
files:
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
  - lib/java-snippets.ts
  - lib/cpp-snippets.ts
  - components/editor-spelling.ts
  - lib/spelling.ts
  - lib/spelling-client.ts
  - lib/spelling-worker.ts
  - lib/java-reference.ts
  - lib/java-research.ts
  - lib/cpp-reference.ts
  - lib/cpp-research.ts
last_updated: 2026-12-08
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/claude
---

# Editor and Languages

## Purpose
Delivers Cue2Code's multi-language IDE experience for **Java 25** and **C++26** inside Monaco, pairing real compiler-backed language servers (in-browser CheerpJ `javacs` for Java, server-side `clangd` for C++26) with runnable entry-point detection, comment-only spellchecking, snapshot-validated Promptbook editor context, and verified official documentation/source research tools for coaching and reference agents.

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
- [[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]] — `CppEngine` + `POST/GET /api/cpp/lsp` + `CppLspServer` managing a persistent local `clangd` (`-std=c++26`) process with pre-warmed C++26 preamble (`CPP_PREAMBLE`), single-file LeetCode wrapping, and multi-file AoC project synchronization.
- [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]] — `LANGUAGE_CONFIGS` (`"java"` / `"cpp"`), normalization and starter-code helpers, plus `javaSnippets` and `cppSnippets` (`shouldOfferSnippets`).
- [[components/editor-and-languages/comment-spellchecker|Comment Spellchecker]] — `installSpelling` + `SpellingClient` + `nspell` Web Worker (`/spell/worker.js`) checking only comment prose (`commentWords`) with a curated `codingVocabulary` allowlist and Quick Fix suggestions/session ignores.
- [[components/editor-and-languages/language-reference-research|Language Reference and Research]] — Allowlisted official doc readers (`read_java_reference`, `read_cpp_reference`) and verified multi-tier research harnesses (`JavaResearch`, `CppResearch`) enforcing source-receipt integrity on coaching `technicalClaims`.

## Key Files
- `components/code-editor.tsx` — Client Monaco editor & inline diff editor component (`CodeEditor`)
- `lib/languages.ts` — Canonical `LanguageId` (`"java" | "cpp"`), `LANGUAGE_CONFIGS`, and normalization helpers
- `lib/editor-context.ts` — Snapshot-verified `validateEditorContext` for Promptbook cursor/selection attachments
- `lib/runnable-lines.ts` — Lexical masking (`maskCommentsAndLiterals`) and `findRunnableGutterLines` for Java 25 & C++26 `main` entry points
- `lib/java.ts` & `lib/java-completions.ts` & `lib/java-imports.ts` — Browser `JavaEngine` and auto-import completion/quick-fix adapters
- `lib/cpp.ts` & `lib/cpp-lsp.ts` & `app/api/cpp/lsp/route.ts` — Client `CppEngine`, local HTTP JSON-RPC route, and `CppLspServer`
- `components/editor-spelling.ts`, `lib/spelling.ts`, `lib/spelling-client.ts`, `lib/spelling-worker.ts` — Comment-only `nspell` Web Worker spellchecker
- `lib/java-reference.ts`, `lib/java-research.ts`, `lib/cpp-reference.ts`, `lib/cpp-research.ts` — Official API/JLS/cppreference/eel.is readers and OpenJDK/libc++/libstdc++ research harnesses

## Dependencies
- **Internal**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/assessment-and-recording|Assessment and Recording]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Concepts**: [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
- **Decisions**: [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]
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
