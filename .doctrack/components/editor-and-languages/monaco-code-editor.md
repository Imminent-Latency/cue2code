---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - components/code-editor.tsx
  - lib/editor-context.ts
  - lib/runnable-lines.ts
last_updated: 2026-12-10
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
depends_on:
  - "[[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]]"
  - "[[components/editor-and-languages/java-browser-lsp|Java Browser LSP]]"
  - "[[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]]"
  - "[[components/editor-and-languages/comment-spellchecker|Comment Spellchecker]]"
implements:
  - "[[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]"
related:
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
aliases:
  - "Monaco Code Editor"
summary: "Provides the client-side Monaco editor and inline diff viewer (CodeEditor), wiring language diagnostics, semantic LSP completions, quick fixes, hover, Promptbook cursor/selection context capture,..."
---

# Monaco Code Editor

## Responsibility
Provides the client-side Monaco editor and inline diff viewer (`CodeEditor`), wiring language diagnostics, semantic LSP completions, quick fixes, hover, Promptbook cursor/selection context capture, runnable entry-point gutter glyphs, comment spellchecking, and edit-stream recording.

## Architecture & Key Symbols

### `components/code-editor.tsx`
- **Loader**: Configures `@monaco-editor/loader` to serve Monaco from `/monaco/vs` (`public/monaco/vs`).
- **Component**: `CodeEditor(props)` renders either:
  - `monaco.editor.createDiffEditor` (`renderSideBySide: false`, `readOnly: true`) when `diffFrom !== undefined`, mounting `mountChat` on the modified editor.
  - `monaco.editor.create` with `mount`, `mountChat`, and `mountRunGlyphs` when editing or viewing a single buffer.
- **Theme name fallback**: `resolveEditorTheme(themeName, customThemes)` (exported from `@cue2code/code-editor`) returns the name to give Monaco: the name itself when it is `"c2c-dark"`, a host theme in `customThemes`, or a Monaco built-in (`vs`, `vs-dark`, `hc-black`, `hc-light`), and `"c2c-dark"` for anything else. Monaco shows its light `vs` theme, without an error, for a name it does not know, and saved preferences can hold one: `/ide` persists the whole `EditorPreferences` object, `theme` included, and the default theme was `"duo-dark"` before it was renamed. `ensureEditorTheme` sets and returns the resolved name, and both `editor.create` calls and `createDiffEditor` use it. The saved value is left as it is; storage is not rewritten, because the loader in `packages/workbench` does not know which host themes exist. Covered by `tests/editor-theme.test.ts`. Renaming a theme id again needs no migration, but a theme picker would have to read the resolved name, not the saved one.
- **Editor Options & Theme**: Uses idempotent `ensureEditorTheme` before creating either `createDiffEditor` or `editor.create` (`"c2c-dark"`, `vs-dark` base with dark slate/teal palette, `useShadowDOM: false` so overflow menus preserve theme CSS variables, `wordBasedSuggestions: "off"`, `snippetSuggestions: "top"`, `editContext: false`, compact gutter defaults `glyphMargin: false`, `lineNumbersMinChars: 3`, `lineDecorationsWidth: 6`, `folding: false`). Disables Monaco's built-in TypeScript validation when `@tsrs/wasm` (`markerOwner: "ts7"`) is active, maintains per-instance `/cue2code-<id>/...` multi-file JS/TS models for relative imports, and unbinds `CtrlCmd+Period` from `editor.action.quickFix`.
- **Edit Recording & Non-Jumping Replay Sync**: Captures `onDidChangeModelContent` (suppressed while `applying.current` is syncing external `value` props) and a DOM `paste` capture listener to emit `(value, Edit[], origin)` where `origin` is `"undo" | "redo" | "paste" | "editor"`. For read-only replay and diff updates (`readOnly` or `createDiffEditor`), applies minimal UTF-16 diffs via `minimalTextChange` + `model.applyEdits` rather than `model.setValue` and restores `{ scrollTop, scrollLeft }` via `target.setScrollPosition` unless `revealLine` is explicitly passed; editable file switches continue using `editor.setValue`. Similarly, `selectionResetKey` only updates position when a non-empty selection is active.
- **LSP Diagnostics (`scheduleDiagnostics`)**:
  - Debounced `450ms`; bypassed when `readOnly` without `onDiagnostics`, or cleared to `"Plain text"` when `disableLsp` is true. Keeps existing markers intact until new results arrive to prevent keystroke flicker, and subscribes to `monaco.editor.onDidChangeMarkers` for asynchronous JS worker status updates.
  - Keys diagnostics re-scheduling in `CoreCodeEditor` (`packages/code-editor/src/code-editor.tsx`) on a value-serialized `hostContextKey` (alongside `useMemo`-stabilized `supportContext` in `components/workspace.tsx`) so high-frequency timer re-renders (`250ms` clock ticks) cannot reset and starve the `450ms` diagnostics debounce timer.
  - Enforces single-flight (`checking` + `checkAgain`) and version-guard (`version !== model.getVersionId()`).
  - Routes `"diagnostics"` (or `"check"` for TS) to `getLanguageEngine(lang.id)` (`"clangd"`, `"javacs"`, `"ty_wasm"`, `"rust_lsp"`, `"ts7"`).
  - Supports manual restart via `diagnosticsRetry` (`activeEngine.request("restart", {})` or `java().stop()`).
- **Completions & Code Actions**:
  - `registerCompletionItemProvider`: trigger characters `[".", ">", ":"]` (C++), `[".", ":"]` (Rust), and `["."]` (others). Merges language snippets alongside semantic completions without exact-match snippet shadowing. Queries `activeEngine.request("completion", ...)` or `javaCompletions(...)` (`lib/java-completions.ts`). Strips leading `• ` prefixes from clangd labels, resolves Java-only auto-imports via `resolveJavaAutoImport`, and supports lazy `resolveCompletionItem` for Java items via `java().request("resolve", ...)`.
  - `registerCodeActionProvider` + `duo.quick-fix` context menu action (precondition `!editorReadonly && duo.onDiagnostic`): requests `codeActions` for `"C++23"` markers (clangd fixes) or Java `compiler.err.cant.resolve` / `compiler.err.cant.resolve.location` markers (`importQuickFixes(..., filePath)`).
  - Hover provider: queries `activeEngine.request("inspect", ...)` for C++, Python, and Rust.
- **Promptbook Context (`mountChat`) & Report Context**:
  - Captures `EditorContextDraft` (`file` preserving `filePath ?? canonicalFilename`, `cursor`, `selection`), binds `CtrlCmd+Shift+H` (`duo.ask-help`) and the `"Ask Promptbook about this code"` context menu action, and triggers `onContextChange` / `onAskHelp`.
  - Registers diagnostic snapshot via `useRegisterReportContext("code-editor:${lang.id}", ...)` (`components/report-problem.tsx`).
- **Comment Spellchecking & Runnable Gutter**:
  - Calls `installSpelling(editor, monaco, lang.id)` from [[components/editor-and-languages/comment-spellchecker|Comment Spellchecker]].
  - `mountRunGlyphs` calls `findRunnableGutterLines` to mount single left-lane play button `IGlyphMarginWidget`s (`.editor-run-glyph`) and enables `glyphMargin` strictly when `onRunFile` is present and runnable targets exist (`hasRunner && targets.length > 0`), keeping all other buffers free of glyph-margin columns or lane spacers.

### `lib/editor-context.ts`
- **`editorContextSchema` & `workspaceEditorContextSchema`**: `editorContextSchema` enforces canonical single-file filenames (`CANONICAL_FILENAMES`) for LeetCode snapshots, while `workspaceEditorContextSchema` permits safe relative workspace paths for AoC Promptbook queries (`/api/aoc/help`).
- **`validateEditorContext(a, input, expectedSeq?)`**: Verifies incoming Promptbook editor context against the persisted snapshot (`replay(a, context.seq)` for `"recording"`, or `a.followup.coachedCode` for `"coached"`)—never the unsaved live buffer. Checks UTF-16 1-based line/column bounds, exact `lineText`, and exact `selection.text` slice.
- **`sameEditorContext(a?, b?)`**: Structural equality check via `JSON.stringify`.
- **`minimalTextChange(prev, next)`**: Computes the minimal UTF-16 `{ startOffset, endOffset, text }` replacement span transforming `prev` into `next` (or `null` when equal) so read-only replay updates can use `model.applyEdits` without flushing cursor/scroll state.

### `lib/runnable-lines.ts`
- **`RunnableGutterTarget`**: `{ line: number; kind: "class" | "method"; symbol: string; label: string }`.
- **`maskCommentsAndLiterals(source, language)`**: Preserves `\n` character offsets while blanking `//` and `/* */` comments, `"..."` and `'...'` literals, Java `"""..."""` text blocks, C++ `R"delim(...)delim"` raw strings, and C++ `#` preprocessor lines (including `\` line continuations).
- **`findRunnableGutterLines(source, language, filePath?)`**:
  - Optional extension guard (".java" for Java; ".cpp"/".cc"/".cxx" for C++).
  - **Java (`findJavaRunnableLines`)**: Maintains a `JavaScope` stack (`type` vs `block`), blanks `@Annotation(...)` headers, allows Java 25 parameterless `void main()` plus `String[]` / `String...` / `String args[]` signatures, rejects non-static `main` in `interface` or `abstract` types, emits both `method` and enclosing `class` gutter targets, and drains unclosed scopes so mid-typing edits retain class play icons.
  - **C++ (`findCppRunnableLines`)**: Tracks `extern { ... }` vs non-extern brace depth (`nonExternDepth === 0`), strips `[[attributes]]`, matches `int main(...)` and `auto main(...) -> int` (with optional `noexcept(...)`), and emits `Run 'main()'`.
  - **Rust (`findRustRunnableLines`) & JS/TS (`findJsTsRunnableLines`)**: Distinguishes Rust lifetimes (`'a`, `'static`) from closed char literals in `maskCommentsAndLiterals`, and detects both `function main/part1/part2(...)` and `const`/`let`/`var` arrow/function-expression bindings (including async/typed forms) in JS/TS.
  - **`dedupAndSortTargets`**: Deduplicates by 1-based line, preferring `"method"` over `"class"` on same-line declarations.

## Internal Logic

```mermaid
flowchart TD
    CE[monaco-code-editor] -->|Java LSP| JLS[java-browser-lsp]
    CE -->|C++ LSP| CLS[cpp-clangd-lsp]
    CE -->|Snippets & Config| LANG[language-registry-and-runnables]
    CE -->|Comments| SP[comment-spellchecker]
    CE -->|EditorContextDraft| PB[promptbook-reference-help]
    class CE,JLS,CLS,LANG,SP,PB internal-link;
```

## Relationships
- **Part of**: [[features/editor-and-languages|Editor and Languages]]
- **Depends on**: [[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]], [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]], [[components/editor-and-languages/cpp-clangd-lsp|C++ Clangd LSP]], [[components/editor-and-languages/comment-spellchecker|Comment Spellchecker]]
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/assessment-and-recording|Assessment and Recording]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Implements**: [[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]
- **Related Concepts**: [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
