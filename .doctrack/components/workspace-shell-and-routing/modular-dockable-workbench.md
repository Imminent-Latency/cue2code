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
  - packages/ide/src/index.ts
  - packages/ide/src/default-workbench.tsx
  - packages/agents/src/ext/ai-assistant.tsx
  - packages/workbench/src/components/run-config-control.tsx
last_updated: 2026-12-14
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
summary: "Assembles the standalone browser IDE (<DefaultWorkbench /> in @cue2code/ide) at /ide and wires built-in WorkbenchExtensionHost panes for Search, Outline, Settings, AI assistant, command palette, and status bar."
---

# Modular Dockable Workbench (Standalone IDE and Built-in Extensions)

> [!abstract] At a glance
> Packages `<DefaultWorkbench />` (`@cue2code/ide`) and `StandaloneIde` (`app/ide/page.tsx`) into the full-viewport `/ide` browser IDE with extension panes for Search, Outline, Settings, Command Palette, Status Bar, and AI Assistant. Read this note when wiring `WorkbenchExtensionHost` panes, PWA asset controls, or `/ide` layout defaults.

## Responsibility
Assembles the packaged workbench shell into a batteries-included browser IDE (`<DefaultWorkbench />` in `@cue2code/ide`), mounts it full-viewport at `/ide`, and provides the built-in extension panes that plug into the shell through `WorkbenchExtensionHost`: Search, Outline, Settings, the AI assistant, the command palette and the status bar. The shell itself (rails, dock headers, split panes, editor surface, terminal, file tree) is described in [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]] and [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]].

## Architecture & Key Symbols

### `app/ide/page.tsx` & `components/standalone-ide.tsx`
- `/ide` is a separate App Router page (launched directly from the workspace sidebar's `"Web IDE"` link). It sets the page title `"Cue2Code Web IDE"` and PWA manifest, and renders `StandaloneIde`.
- **`StandaloneIde`** imports `@cue2code/workbench/workbench.css` (the only page that loads the package stylesheet), wraps the IDE in a `100dvh` flex column (`.assessment-shell.ide-standalone-shell`) and passes `onRun`, which runs code in the browser through `runInBrowser` (no server call). Rust returns an error record explaining that execution needs a local `rustc` companion.

### `packages/workbench/src/index.ts`
Barrel for the shell (`WorkbenchShell`, `WorkbenchToolbar`, `EditorSurface`, `FileExplorer`, `TerminalPane`, `SplitPane`, `useWorkbenchLayout`), the layout state machine, policies (`createPolicy`) and the extension API (`WorkbenchExtensionHost`, `WorkbenchExtension`, `ExtensionDockPaneDef`, `VirtualEditorTab`, `StatusBarItemDef`). Built-in extensions are separate subpath exports (`@cue2code/workbench/ext/*`) so hosts import only what they enable.

### `packages/ide/src/default-workbench.tsx` & `packages/ide/src/index.ts`
- **Package Barrel (`packages/ide/src/index.ts`)**: Re-exports `./default-workbench` alongside `@cue2code/vfs`, `@cue2code/runtimes`, `@cue2code/intellisense`, `@cue2code/languages`, `@cue2code/code-editor`, `@cue2code/workbench`, and `@cue2code/agents`.
- **`createDefaultWorkbenchConfig`** registers every (or the allowed subset of) language pack's intelligence and runtime plugins and creates the VFS (`MemoryFileSystem` by default), policy (`createPolicy(mode)`) and extension host.
- **`DefaultWorkbench`** owns files, open tabs, the split file, virtual tabs, terminal runs and editor preferences, binds the host (`getActiveDocument`, `getFileSystem`, `onOpenFile`, `onOpenPane`), activates the built-in extensions unless `enabledExtensions` turns one off (the AI assistant also needs `policy.can("aiAssist")`), and keeps the VFS in sync with React state.
- **Windows**: `files` (left) and `terminal` (bottom) are host windows, while extension dock panes use their `defaultZone`, `allowedZones` and `defaultCollapsed` so Settings and AI assistant start collapsed in the right dock (`left: 24`, `right: 78`).
- **Toolbar** (`WorkbenchToolbar`, `.wb-toolbar*` classes): Places the brand icon and title left, then the native split **Run** + **Run configuration** control (`RunConfigControl`) center, followed by **Open folder** (`showDirectoryPicker`), **Install offline** (`pwa`), and **Install IDE**.
- **Terminal**: `TerminalPane` gets the input placeholder "Input (stdin)" (the value is passed as stdin) , the accessible name `argsLabel="Program input (stdin)"` and a ready hint pointing at the toolbar Run. `showRun={false}` omits the terminal's own idle Run button, so Run appears once; Stop and Clear stay in the terminal and Enter in the input still runs.
- **Status**: `onDiagnostics` updates the editor surface and also calls `extensionHost.emitDiagnosticsChange`, so the status bar shows live diagnostics. The editor pane's own footer (`.editor-status`: a constant "Saved", the same diagnostics, the file path already in the tab) is omitted on `/ide` with `EditorSurface showStatus={false}`. An "Offline" warning item is added only while the browser is offline.
- **Command palette**: Cmd/Ctrl+K and Cmd/Ctrl+P toggle `CommandPaletteModal` with every registered command plus every file.

> [!info]- Details: dock split breakpoints and toolbar filesystem/PWA buttons
> - **Dock breakpoints**: Split initials `left: 24`, `right: 78` keep the editor column at least 720px wide at 1024px so the left dock does not stack when the right dock opens. On a first visit narrower than 900px (no saved `cue2code.default-ide.layout`), the left dock starts collapsed so the editor is not pushed down by the stacked file tree.
> - **Toolbar actions**: **Run configuration** exposes Entry file, Program arguments (with clickable input-file chips), Execution timeout, and C++ optimization; **Open folder** renders only where `showDirectoryPicker` exists and swaps in a `LocalDiskFileSystem`; **Install offline** hydrates and caches language assets through `OfflineAssetManager` and persists `"Installed offline"` across reloads; **Install IDE** shows only when Installable.

### Built-in extensions (`packages/workbench/src/ext/*`)
- **Search** (`search.tsx`, left dock, command "Search Across Workspace"): `searchFiles(files, query, { caseSensitive, regex, maxResults })` is a pure line matcher (invalid regex returns no results) with 28px `.wb-ext-toggle` buttons, `.wb-ext-meta` counts, and `.wb-search-result` links that open and reveal matches.
- **Outline** (`outline.tsx`, left dock, command "Go to Symbol in Editor"): asks the active language engine for `documentSymbols` on every content change and renders a nested list (`.wb-outline-item`, 12px indent per level, muted `detail`), or "No symbols found in this file.". `OutlineBreadcrumbs` renders a symbol chain for a line (`.wb-ext-breadcrumbs`); no host mounts it yet.
- **Settings** (`settings.tsx`, right dock collapsed by default, plus a "settings" virtual tab opened by "Open editor settings"): `EditorSettingsPanel` groups **Text** and **Editor features** (`role="switch"` checkboxes drawn by `.wb-settings-switch`), persisting `cue2code.editor.preferences` via `loadEditorPreferences` / `saveEditorPreferences` (`StorageAdapter`).
- **Command palette** (`command-palette.tsx`): `filterPaletteItems` ranks substring hits above fuzzy subsequence matches over "category label". `CommandPaletteModal` (`.wb-palette-*`) shows rows as category column, label and a `kbd` chip; `formatKeybinding` renders "Mod+Shift+F" as "⌘⇧F" on Apple platforms and "Ctrl+Shift+F" elsewhere. Arrow keys and pointer movement move the selection; Enter runs it; Escape or a backdrop click closes.
- **Status bar** (`status-bar.tsx`): `WorkbenchStatusBar` renders left and right `.wb-status-item` controls at 12px (`tone-ok` / `tone-warning` / `tone-error`), and `createStatusBarExtension` wires diagnostics, cursor `Ln N, Col N`, and an interactive bottom-right language selector (`LanguageModePopover`) for switching runnable starters or overriding file syntax.

> [!info]- Details: search UI states, settings controls, and status bar labels
> - **Search states**: `.wb-ext-toggle` provides "Aa" (match case) and ".*" (regex); `.wb-ext-meta` displays "Type to search workspace files.", "N matches", or "No matches in workspace files."; `.wb-search-result` shows accent `path:line` and truncated monospace text with full text in `title`.
> - **Settings fields**: **Text** holds the Font size number input ("px" suffix), Tab size select, and Word wrap select; **Editor features** holds Minimap, Code folding, Sticky scroll, Inlay type hints, and Spellcheck comments capped at 380px. The saved object keeps `theme` without a UI control, and the editor maps stale theme IDs via `resolveEditorTheme` (see [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]).
> - **Status bar items**: Left displays engine diagnostics ("No JS errors" or "1 JS error" with tooltip detail); right shows cursor position and the interactive language picker button (`aria-label="Select language"`).

### `packages/agents/src/ext/ai-assistant.tsx`
- **Cue4Code** right-dock pane (collapsed by default), title `"Cue4Code"`, command `"Open Cue4Code"`, activated only when the policy allows `aiAssist` (never in timed assessments). Without a host `provider` it talks to an OpenAI-compatible endpoint through `DirectBrowserByokProvider` (default `qwen2.5-coder:7b` at `http://127.0.0.1:11434/v1`; key kept in memory only).
- **Assistant UI**: Renders an endpoint disclosure (`.wb-ai-endpoint`, "model · host" for base URL, model, key), a context status line, a `.wb-ai-thread` of plain replies (`file.ext:line` `.wb-ai-ref` buttons), a `.wb-ai-composer` with `.wb-ext-btn` Send, and `createPolicyGatedEditorTools`.

> [!info]- Details: AI assistant thread states and error messages
> - Context line shows `"Context: main.js · can read and edit"` or `"read-only"`.
> - User messages appear as right-aligned chat bubbles without speaker labels (matching Promptbook).
> - Empty threads display `"Ask Cue4Code about the open file."` (file-reference tip in tooltip), pending replies show `"Thinking…"`, and network errors read `"Could not reach <url>. Check that the server is running, or change the endpoint above."` rather than `"Failed to fetch"`.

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

The standalone IDE forwards optional trailing actions into the workbench toolbar.
