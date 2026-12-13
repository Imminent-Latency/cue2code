---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - app/ide/page.tsx
  - components/standalone-ide.tsx
  - packages/workbench/src/index.ts
  - packages/workbench/src/ext/search.tsx
  - packages/workbench/src/ext/outline.tsx
  - packages/workbench/src/ext/command-palette.tsx
  - packages/workbench/src/ext/settings.tsx
  - packages/workbench/src/ext/status-bar.tsx
  - packages/ide/src/default-workbench.tsx
  - packages/agents/src/ext/ai-assistant.tsx
last_updated: 2026-12-10
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
related:
  - "[[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]"
  - "[[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]"
  - "[[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]]"
  - "[[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]"
  - "[[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]"
  - "[[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]]"
  - "[[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]"
aliases:
  - "Modular Dockable Workbench (Standalone IDE and Built-in Extensions)"
summary: "Assembles the packaged workbench shell into a batteries-included browser IDE (<DefaultWorkbench /> in @cue2code/ide), mounts it full-viewport at /ide, and provides the built-in extension panes that..."
---

# Modular Dockable Workbench (Standalone IDE and Built-in Extensions)

## Responsibility
Assembles the packaged workbench shell into a batteries-included browser IDE (`<DefaultWorkbench />` in `@cue2code/ide`), mounts it full-viewport at `/ide`, and provides the built-in extension panes that plug into the shell through `WorkbenchExtensionHost`: Search, Outline, Settings, the AI assistant, the command palette and the status bar. The shell itself (rails, dock headers, split panes, editor surface, terminal, file tree) is described in [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]] and [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]].

## Architecture & Key Symbols

### `app/ide/page.tsx` & `components/standalone-ide.tsx`
- `/ide` is a separate App Router page (not part of the persistent workspace shell). It sets the page title "Cue2Code Browser IDE" and the PWA manifest, and renders `StandaloneIde`.
- **`StandaloneIde`** imports `@cue2code/workbench/workbench.css` (the only page that loads the package stylesheet), wraps the IDE in a `100dvh` flex column (`.assessment-shell.ide-standalone-shell`) and passes `onRun`, which runs code in the browser through `runInBrowser` (no server call). Rust returns an error record explaining that execution needs a local `rustc` companion.

### `packages/workbench/src/index.ts`
Barrel for the shell (`WorkbenchShell`, `WorkbenchToolbar`, `EditorSurface`, `FileExplorer`, `TerminalPane`, `SplitPane`, `useWorkbenchLayout`), the layout state machine, policies (`createPolicy`) and the extension API (`WorkbenchExtensionHost`, `WorkbenchExtension`, `ExtensionDockPaneDef`, `VirtualEditorTab`, `StatusBarItemDef`). Built-in extensions are separate subpath exports (`@cue2code/workbench/ext/*`) so hosts import only what they enable.

### `packages/ide/src/default-workbench.tsx`
- **`createDefaultWorkbenchConfig`** registers every (or the allowed subset of) language pack's intelligence and runtime plugins and creates the VFS (`MemoryFileSystem` by default), policy (`createPolicy(mode)`) and extension host.
- **`DefaultWorkbench`** owns files, open tabs, the split file, virtual tabs, terminal runs and editor preferences, binds the host (`getActiveDocument`, `getFileSystem`, `onOpenFile`, `onOpenPane`), activates the built-in extensions unless `enabledExtensions` turns one off (the AI assistant also needs `policy.can("aiAssist")`), and keeps the VFS in sync with React state.
- **Windows**: `files` (left) and `terminal` (bottom) are host windows; every extension dock pane is appended with its `defaultZone`, `allowedZones` and `defaultCollapsed`, so the right dock (Settings, AI assistant, both `defaultCollapsed`) starts collapsed. Split initials are `left: 24`, `right: 78` (a narrow file tree, and an editor column that stays at least 720px wide at 1024 so the left dock does not stack when the right dock opens). On a first visit narrower than 900px (no saved `cue2code.default-ide.layout`), the left dock starts collapsed so the editor is not pushed down by the stacked file tree.
- **Toolbar** (`WorkbenchToolbar`, `.wb-toolbar*` classes): brand icon and title on the left; then the language select (readable names from `formatLanguageName`: Python, JavaScript, TypeScript, Java, C++, Rust; choosing one adds and opens that language's starter file) beside the primary **Run**; then the secondary actions **Open folder** (only where `showDirectoryPicker` exists; swaps in a `LocalDiskFileSystem`), **Save offline** (`pwa`; caches the active language's runtime assets through `OfflineAssetManager`, then reads "Saved Offline" for that language, with the file count in its tooltip) and **Install IDE** (only when the PWA is installable).
- **Terminal**: `TerminalPane` gets the input placeholder "Input (stdin)" (the value is passed as stdin) , the accessible name `argsLabel="Program input (stdin)"` and a ready hint pointing at the toolbar Run. `showRun={false}` omits the terminal's own idle Run button, so Run appears once; Stop and Clear stay in the terminal and Enter in the input still runs.
- **Status**: `onDiagnostics` updates the editor surface and also calls `extensionHost.emitDiagnosticsChange`, so the status bar shows live diagnostics. The editor pane's own footer (`.editor-status`: a constant "Saved", the same diagnostics, the file path already in the tab) is omitted on `/ide` with `EditorSurface showStatus={false}`. An "Offline" warning item is added only while the browser is offline.
- **Command palette**: Cmd/Ctrl+K and Cmd/Ctrl+P toggle `CommandPaletteModal` with every registered command plus every file.

### Built-in extensions (`packages/workbench/src/ext/*`)
- **Search** (`search.tsx`, left dock, command "Search Across Workspace"): `searchFiles(files, query, { caseSensitive, regex, maxResults })` is a pure line matcher (invalid regex returns no results). The pane has a search input with two 28px toggles (`.wb-ext-toggle`: "Aa" match case, ".*" regex), a status line (`.wb-ext-meta`: "Type to search workspace files." / "N matches" / "No matches in workspace files.") and result rows (`.wb-search-result`: accent `path:line`, monospace preview truncated with the full text in `title`) that open the file and reveal the match.
- **Outline** (`outline.tsx`, left dock, command "Go to Symbol in Editor"): asks the active language engine for `documentSymbols` on every content change and renders a nested list (`.wb-outline-item`, 12px indent per level, muted `detail`), or "No symbols found in this file.". `OutlineBreadcrumbs` renders a symbol chain for a line (`.wb-ext-breadcrumbs`); no host mounts it yet.
- **Settings** (`settings.tsx`, right dock collapsed by default, plus a "settings" virtual tab opened by "Open editor settings"): `EditorSettingsPanel` groups preferences under two section labels, **Text** (Font size number input with a "px" suffix, Tab size select, Word wrap select) and **Editor features** (Minimap, Code folding, Sticky scroll, Inlay type hints, Spellcheck comments as on/off switches: checkboxes with `role="switch"` drawn by `.wb-settings-switch`). Sections are capped at 380px so controls stay near their labels in a wide virtual tab. `loadEditorPreferences` / `saveEditorPreferences` persist to `cue2code.editor.preferences` through a `StorageAdapter`. The saved object includes `theme` although the panel has no theme control, so a stale theme id can outlive a rename; the editor resolves it (`resolveEditorTheme`, see [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]).
- **Command palette** (`command-palette.tsx`): `filterPaletteItems` ranks substring hits above fuzzy subsequence matches over "category label". `CommandPaletteModal` (`.wb-palette-*`) shows rows as category column, label and a `kbd` chip; `formatKeybinding` renders "Mod+Shift+F" as "⌘⇧F" on Apple platforms and "Ctrl+Shift+F" elsewhere. Arrow keys and pointer movement move the selection; Enter runs it; Escape or a backdrop click closes.
- **Status bar** (`status-bar.tsx`): `WorkbenchStatusBar` renders left and right groups of `.wb-status-item` at 12px with `tone-ok` / `tone-warning` / `tone-error` colours. `createStatusBarExtension` registers diagnostics (left; the engine's status text such as "No JS errors" or "1 JS error", detail in the tooltip), cursor "Ln N, Col N" and the language name (right). `formatLanguageName` maps language ids to display names and is shared with the toolbar select.

### `packages/agents/src/ext/ai-assistant.tsx`
- Right-dock pane (collapsed by default), command "Open AI assistant", activated only when the policy allows `aiAssist` (never in timed assessments). Without a host `provider` it talks to an OpenAI-compatible endpoint through `DirectBrowserByokProvider` (default `qwen2.5-coder:7b` at `http://127.0.0.1:11434/v1`; key kept in memory only).
- Layout: an endpoint disclosure (`.wb-ai-endpoint`, summary "model · host", fields for base URL, model and key), a context line ("Context: main.js · can read and edit" or "read-only"), the thread (`.wb-ai-thread`) and a composer (`.wb-ai-composer`: input plus a primary `.wb-ext-btn` Send). User messages are right-aligned chat bubbles and replies are plain text, with no speaker labels (same treatment as Promptbook); `file.ext:line` references become `.wb-ai-ref` buttons that open the file at that line. An empty thread shows "Ask about the open file." (the file-reference tip is in its tooltip), a pending reply shows "Thinking…", and a network failure reads "Could not reach <url>. Check that the server is running, or change the endpoint above." instead of "Failed to fetch". Editor tools come from `createPolicyGatedEditorTools`.

### Styles (`packages/workbench/src/workbench.css`, last section)
Package UI uses plain elements and `.wb-*` classes only (`packages/agents` cannot use Mantine). The section "Split Editor Groups, Virtual Tabs & Built-in Extensions" holds `.wb-ext-pane`, `.wb-ext-input`, `.wb-ext-btn`, `.wb-ext-toggle`, `.wb-ext-meta`, `.wb-ext-empty`, the Search, Outline, palette, AI and Settings rules, the shared native-select look (no OS chrome, one muted chevron, used by `.wb-toolbar-select` and `.wb-settings-select`). No readable text in these panes is below 12px; 11px is used only for uppercase section labels.

## Internal Logic

```mermaid
flowchart TD
    PAGE[app/ide/page.tsx] --> SIDE[StandaloneIde]
    SIDE -->|onRun runInBrowser| DW[DefaultWorkbench]
    DW --> CFG[createDefaultWorkbenchConfig]
    CFG --> HOST[WorkbenchExtensionHost]
    DW -->|activate| EXT[Search / Outline / Settings / Palette / Status bar / AI assistant]
    EXT -->|registerDockPane, registerCommand, registerStatusBarItem, openVirtualTab| HOST
    HOST -->|getDockPanes + host windows| SHELL[WorkbenchShell]
    DW -->|toolbar, center EditorSurface, statusBar| SHELL
    DW -->|emitContentChange / emitSelectionChange / emitDiagnosticsChange| HOST
```

## Relationships
- **Part of**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Composes**: [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]], [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]], [[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]]
- **Related Decisions**: [[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]], [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]], [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]]
- **Conventions**: [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]

The standalone IDE forwards optional trailing actions into the workbench toolbar.
