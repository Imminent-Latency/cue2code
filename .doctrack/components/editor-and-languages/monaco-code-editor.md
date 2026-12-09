---
feature: editor-and-languages
type: component
files:
  - components/code-editor.tsx
  - lib/editor-context.ts
  - lib/runnable-lines.ts
last_updated: 2026-12-08
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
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
- **Editor Options & Theme**: Defines `"duo-dark"` (`vs-dark` base with dark slate/teal palette, `useShadowDOM: false` so overflow menus preserve theme CSS variables, `wordBasedSuggestions: "off"`, `snippetSuggestions: "top"`, `editContext: false`, compact gutter defaults `glyphMargin: false`, `lineNumbersMinChars: 3`, `lineDecorationsWidth: 6`, `folding: false`). Unbinds `CtrlCmd+Period` from `editor.action.quickFix`.
- **Edit Recording & Non-Jumping Replay Sync**: Captures `onDidChangeModelContent` (suppressed while `applying.current` is syncing external `value` props) and a DOM `paste` capture listener to emit `(value, Edit[], origin)` where `origin` is `"undo" | "redo" | "paste" | "editor"`. For read-only replay and diff updates (`readOnly` or `createDiffEditor`), applies minimal UTF-16 diffs via `minimalTextChange` + `model.applyEdits` rather than `model.setValue` and restores `{ scrollTop, scrollLeft }` via `target.setScrollPosition` unless `revealLine` is explicitly passed; editable file switches continue using `editor.setValue`. Similarly, `selectionResetKey` only updates position when a non-empty selection is active.
- **LSP Diagnostics (`scheduleDiagnostics`)**:
  - Debounced `450ms`; bypassed when `readOnly` without `onDiagnostics`, or cleared to `"Plain text"` when `disableLsp` is true.
  - Enforces single-flight (`checking` + `checkAgain`) and version-guard (`version !== model.getVersionId()`).
  - Routes `"diagnostics"` to `cpp().request` (`markerOwner: "clangd"`, `source: "C++23"`) or `java().request` (`markerOwner: "javacs"`, `source: "Java"`).
  - Supports manual restart via `diagnosticsRetry` (`cpp().request("restart", {})` or `java().stop()`).
- **Completions & Code Actions**:
  - `registerCompletionItemProvider`: trigger characters `[".", ">", ":"]` (C++) and `["."]` (Java). Merges `cppSnippets`/`javaSnippets` (gated by `shouldOfferSnippets` in C++); if a snippet label matches the exact word prefix, short-circuits to snippets. Otherwise queries `cpp().request("completion", ...)` or `javaCompletions(...)` (`lib/java-completions.ts`). Strips leading `• ` prefixes from clangd labels, resolves Java auto-imports via `importForCompletion` (`additionalTextEdits`), and supports lazy `resolveCompletionItem` for Java items via `java().request("resolve", ...)`.
  - `registerCodeActionProvider` + `duo.quick-fix` context menu action (precondition `!editorReadonly && duo.onDiagnostic`): requests `codeActions` for `"C++23"` markers (clangd fixes) or Java `compiler.err.cant.resolve` / `compiler.err.cant.resolve.location` markers (`importQuickFixes`).
  - C++ `registerHoverProvider`: queries `cpp().request("inspect", ...)`.
- **Promptbook Context (`mountChat`) & Report Context**:
  - Captures `EditorContextDraft` (`file`, `cursor`, `selection`), binds `CtrlCmd+Shift+H` (`duo.ask-help`) and the `"Ask Promptbook about this code"` context menu action, and triggers `onContextChange` / `onAskHelp`.
  - Registers diagnostic snapshot via `useRegisterReportContext("code-editor:${lang.id}", ...)` (`components/report-problem.tsx`).
- **Comment Spellchecking & Runnable Gutter**:
  - Calls `installSpelling(editor, monaco, lang.id)` from [[components/editor-and-languages/comment-spellchecker|Comment Spellchecker]].
  - `mountRunGlyphs` calls `findRunnableGutterLines` to mount single left-lane play button `IGlyphMarginWidget`s (`.editor-run-glyph`) and enables `glyphMargin` strictly when `onRunFile` is present and runnable targets exist (`hasRunner && targets.length > 0`), keeping all other buffers free of glyph-margin columns or lane spacers.

### `lib/editor-context.ts`
- **`editorContextSchema`**: Zod schema for `{ file, source: "recording" | "coached", seq?, cursor, selection? }`.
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
