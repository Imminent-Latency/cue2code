---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - components/code-editor.tsx
  - packages/code-editor/src/index.ts
  - lib/editor-context.ts
  - lib/runnable-lines.ts
last_updated: 2026-12-17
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
summary: "Provides the client-side Monaco editor and inline diff viewer (CodeEditor), wiring language diagnostics, semantic LSP completions, quick fixes, hover, Promptbook cursor/selection context capture, runnable entry-point gutter glyphs, comment spellchecking, and edit-stream recording."
---

# Monaco Code Editor

> [!abstract] At a glance
> Wraps the client Monaco editor and inline diff viewer (`CodeEditor`), wiring LSP diagnostics, completions, code actions, hover, runnable gutter glyphs, comment spellchecking, and edit recording. Read this note when changing Monaco lifecycle options, theme resolution, replay diffing, or editor-context validation.

## Responsibility
Provides the client-side Monaco editor and inline diff viewer (`CodeEditor`), wiring language diagnostics, semantic LSP completions, quick fixes, hover, Promptbook cursor/selection context capture, runnable entry-point gutter glyphs, comment spellchecking, and edit-stream recording.

## Architecture & Key Symbols

### `components/code-editor.tsx` & `@cue2code/code-editor`
- **Loader**: Configures `@monaco-editor/loader` to serve Monaco from `/monaco/vs` (`public/monaco/vs`), wrapping `@cue2code/code-editor` (`packages/code-editor/src/index.ts`, which exports `CoreCodeEditor`, `EditorLoadingPlaceholder`, `resolveEditorTheme`, `resolveComposedEditorTheme`, `serializeHostContextKey`, `fonts`, `themes`, `file-languages`, `indent-rainbow`, `types`, `diff-utils`, `spelling-client`, and `editor-spelling`).
- **Component**: `CodeEditor(props)` reads persisted preferences via `useEditorPreferences()` (merged with any explicit `preferences` prop) and renders `CoreCodeEditor` (`monaco.editor.createDiffEditor` when `diffFrom !== undefined`, or `monaco.editor.create`), overlaying the shape-matched `EditorLoadingPlaceholder` (`aria-busy={!editorReady || undefined}`) until Monaco mounts.
- **Auto Language Detection & Config Grammars (`packages/code-editor/src/file-languages.ts`)**: `detectFileLanguage` detects dotfiles (`.env`, `.gitignore`), config files (`TOML`, `YAML`, `JSON`, `Dockerfile`, `Shell`, `INI`, `SQL`, `HTML`/`CSS`), `Markdown`/`MDX`, and `#!` shebangs; `registerExtraMonacoLanguages` adds custom `dotenv` and `toml` Monarch tokenizers used across `CoreCodeEditor`, `DefaultWorkbench`, `WorkbenchStatusBar`, and `lib/aoc-project.ts`.
- **Themes & Workbench Palette (`packages/code-editor/src/themes.ts`)**: Provides `C2C_DARK_THEME` plus all 10 Atelier schemes (Dark and Light), 10 Base2Tone Dark schemes (MIT), and Monaco built-ins, with `resolveWorkbenchThemeTokens` (`ensureContrast` WCAG 2.1 AA contrast solving across text, accents, `switchOn`, `info`/`danger`/`warn`, and strong borders across all 35 built-ins, plus `{ includeDefault }` explicit dark tokens for mixed-theme isolation) and `workbenchThemeStyle` deriving matching pane CSS variables. `resolveEffectiveUiTheme` resolves the optional dashboard `uiTheme` (`"match"` default) independently of `theme`, `resolveComposedEditorTheme` pairs base colors with independent syntax rules, preview palettes expose theme `cursor`, and `EditorPreviewSnippet` shows the cursor beside a non-overlapping page-edge guide.
- **Fonts & Typography (`packages/code-editor/src/fonts.ts`, `packages/code-editor/src/types.ts`)**: Defaults to JetBrains Mono (`DEFAULT_EDITOR_FONT_FAMILY`); `EDITOR_FONT_PRESETS` adds Fira Code, Cascadia Code, IBM Plex Mono, Source Code Pro, Geist Mono, Roboto Mono, Inconsolata, Ubuntu Mono, System Mono, and custom CSS stacks, loaded on demand before `monaco.editor.remeasureFonts()`.
- **Word Wrap, Line Height & Language Page-Edge Guide (`packages/code-editor/src/types.ts`)**: Defaults `wordWrap` to `"bounded"` at `wordWrapColumn`, clamps `fontSize` (`10..28`), `tabSize` (`1..16`, `perLanguageTabSize: {}`), and optional `rulerColumn` (`null` or `40..200`). `resolveRulerColumn` uses language defaults (`python: 88`, `rust: 100`, others: `120`), and `resolveLineHeight` scales vertically with `fontSize`.
- **Editor Options, Cursor & Adaptive Minimap**: Configures `"c2c-dark"` (`#ebfff5` foreground / `#131516` background cursor, `#1f2326` line highlight, compact gutters, `wordBasedSuggestions: "off"`), disables built-in TS diagnostics when `@tsrs/wasm` (`markerOwner: "ts7"`) is active, toggles `bracketPairColorization` (`true` default), and dynamically scales minimap `maxColumn` (`computeAdaptiveMinimapOptions`, `28..120` cols) with file size.
- **Rainbow Tabs (`packages/code-editor/src/indent-rainbow.ts`)**: Optional `indentRainbow` preference (`false` default) applies theme-matched `--c2c-indent-0..3` and `--c2c-indent-err` inline decorations (`c2c-indent-rainbow-*`) across leading tabs and `tabSize` indent bands while suppressing redundant static indent guides.
- **Edit Recording & Replay Sync**: Captures `onDidChangeModelContent` (suppressed while `applying.current` syncs external `value` props) and DOM `paste` events to emit `(value, Edit[], origin)` (`"undo" | "redo" | "paste" | "editor"`), applying minimal UTF-16 diffs via `minimalTextChange` + `model.applyEdits` on read-only updates.

> [!info]- Details: theme fallback, gutter options, and replay scroll handling
> - **Theme fallback details**: `resolveEditorTheme(themeName, customThemes)` (exported from `@cue2code/code-editor`) keeps `"c2c-dark"`, Atelier Dark/Light, Base2Tone Dark, host themes in `customThemes`, or Monaco built-ins (`vs`, `vs-dark`, `hc-black`, `hc-light`), and maps anything else (such as `"duo-dark"`) to `"c2c-dark"` (`tests/editor-theme.test.ts`).
> - **Gutter & multi-file JS/TS models**: Compact defaults set `glyphMargin: false`, `lineNumbersMinChars: 3`, `lineDecorationsWidth: 6`, `folding: false`, while maintaining per-instance `/cue2code-<id>/...` multi-file JS/TS models for relative imports.
> - **Replay scroll preservation**: Read-only replay and diff updates (`readOnly` or `createDiffEditor`) avoid `model.setValue` and restore `{ scrollTop, scrollLeft }` via `target.setScrollPosition` unless `revealLine` is passed; editable file switches call `editor.setValue`, and `selectionResetKey` moves the cursor only when a non-empty selection exists.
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

