---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - components/workbench/editor-surface.tsx
  - components/workbench/terminal-pane.tsx
  - packages/workbench/src/components/editor-surface.tsx
  - packages/workbench/src/components/terminal-pane.tsx
  - components/ui.tsx
last_updated: 2026-12-15
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
  - "[[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]"
  - "[[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
aliases:
  - "Editor Surface and Terminal"
summary: "Provides the center editor chrome (EditorSurface with single/multi-file tabs and diagnostics/save status bar), the interactive TerminalPane for live compile/run output and run history, and the core Mantine-backed UI primitive wrappers (components/ui.tsx) shared across all workspace views."
---

# Editor Surface and Terminal

> [!abstract] At a glance
> `EditorSurface` renders single or multi-file tabs, optional split editor groups, and a compact save/diagnostic status bar around the editor slot, while `TerminalPane` streams live compile/run output and run history. Shared primitives in `components/ui.tsx` adapt Mantine v8 controls to workspace styling hooks.

## Responsibility
Provides the center editor chrome (`EditorSurface` with single/multi-file tabs and diagnostics/save status bar), the interactive `TerminalPane` for live compile/run output and run history, and the core Mantine-backed UI primitive wrappers (`components/ui.tsx`) shared across all workspace views.

## Architecture & Key Symbols

### `components/workbench/editor-surface.tsx`
- **`EditorSurface`**: Renders `.coding-pane.wb-center-pane` (`<Panel>`):
  - **Header (`.wb-editor-header`)**: Supports multi-file tabs (`multiFileTabs = true`, `role="tablist"`, close `X` at `24×24` plus middle-click `onAuxClick` whenever `onCloseTab` is provided—including the last remaining tab and virtual tabs—plus split tab close buttons falling back to `splitRight.onCloseSplit`) or a single-file badge (`singleFileLabel`, `<Code2>`) plus `headerControls`. Hidden automatically when zero tabs/splits are open in multi-file mode unless `headerControls` is supplied.
  - **Empty center canvas (`.wb-editor-empty`)**: When `multiFileTabs` is true and zero file/virtual tabs (and no split) are open, `breadcrumbs` are omitted and `.wb-editor-empty` renders centered clickable shortcut rows (`emptyShortcuts?: EditorEmptyShortcut[]` with SSR-safe `.wb-kbd` keycaps, without logos) or an optional `emptyState` override inside `.editor-section`.
  - **Tab strip overflow**: `.aoc-file-tabs` scrolls horizontally with faded edge overflow, clamping labels to 180px (`.aoc-open-tab-btn > span`) and revealing full paths via `title`.
  - **`showStatus`** (default `true`): `false` hides `.editor-status` for hosts displaying a global status bar.
  - **Split editor groups (`splitRight`)**: Splits `.wb-editor-header.is-split` into aligned `.wb-editor-header-group` strips above each `.wb-editor-group`, placing split toggle (`aria-pressed`) and header controls at the right edge.
  - **Editor & Status Bar (`.editor-section`)**: Mounts `editor` (Monaco `<CodeEditor>`) above `.editor-status`, displaying `saveStatus`, `diagnosticStatus` (`.error-text`, `diagnosticDetail`, `retryLabel`/`onRetryDiagnostics`), and `statusMeta`.

> [!info]- Details: editor groups and tab overflow
> - `useEffect` adjusts `scrollLeft` inside `.aoc-file-tabs` when `activeFile` or tab count changes (UI pass 2026-12-08).
> - In `/ide`, the second split tab strip uses `aria-label="Split editor files"` with no separate 30px header or `"Close split editor"` toggle duplication; `"Close split editor pane"` appears only when `splitRight` lacks `onToggleSplit`.
> - Inside `.wb-center-pane .editor-status`, `diagnosticErrors > 0` activates `.error-text`, while `statusMeta` (such as `"Tab accepts suggestions · 4 spaces"`) aligns right and hides `<= 1150px`.

### `components/workbench/terminal-pane.tsx`
- **Types**:
  - `TerminalLiveRun`: `{ phase: "compiling" | "running"; command: string; stdout: string; stderr: string; compileMs?: number }`
  - `TerminalRunRecord`: `{ id; status; command?; label?; compileError?; stdout; stderr; compileMs?; runMs?; exitCode?; stdoutTruncated?; stderrTruncated? }`
- **`TerminalPane`**:
  - **Toolbar (`.aoc-terminal-bar`)**: Hosts optional `argsValue`/`onArgsChange` (`argsLabel`, default `"Program arguments"`), `Run` / `Stop` toggle (`showRun={false}` hides idle Run), `Clear`, `toolbarExtras`, and Mantine `<Select>` (`withinPortal: true`) for historical `runs`.
  - **Output Screen (`.aoc-terminal-screen`, `aria-live="polite"`)**: Auto-scrolls on live output or `selectedRun.id` changes, rendering command/timing rows (`.aoc-term-cmd`), live streams, compile errors, truncated stdout/stderr, `readyTitle`/`readyHint`, and `bottomSlot`.

> [!info]- Details: terminal formatting and controls
> - Pressing `Enter` inside the args input triggers `onRun()` when not `busy`, and the historical run `<Select>` opens only when `!cleared && runs.length > 0`.
> - `.aoc-term-cmd` renders the command alongside `.aoc-term-status` or `.aoc-term-timing` (`"compile N ms · run N ms"`) and wraps cleanly inside narrow docks; `liveRun` streams active phases, and `selectedRun` renders completed outputs up to 256 KB truncation plus `compile-error` / `timeout` / exit codes.

### `components/ui.tsx`
Shared Mantine v8 control adapters preserving legacy CSS class hooks:
- **`Button`**: Maps variants to Mantine `ActionIcon` (`icon-button`/`workspace-home`/`modal-close`), `MantineButton` (`button`/`text-button`/`workspace-toggle`/`toggle`), or `UnstyledButton` for custom rows.
- **`TextInput` & `Textarea`**: Wrap `MantineTextInput` (`.duo-text-input`) and `MantineTextarea` (`.duo-textarea`).
- **`Panel`**: Wraps `Paper` (`component="section"`), adding border and `"lg"` radius when `"panel"` appears in `className`.
- **`PageHeader`**, **`PageTabs`** (`PageTab<T>`, `keepMounted={false}`), **`PageTabPanel`**, **`SectionSwitch`** (`SegmentedControl`), **`EmptyState`** (`"default" | "results"`), **`StatTile`** (`asCard` toggle), **`ConfirmButton`** (Confirm/Cancel inline guard).

> [!info]- Details: Button variant mapping
> - `MantineButton` maps `variant` as `primary` -> `filled`, `secondary` -> `default`, active `workspace-toggle` -> `light`, and default -> `subtle`.

## Internal Logic

```mermaid
flowchart LR
    WB[modular-workbench-shell] --> ES[EditorSurface]
    WB --> TP[TerminalPane]
    UI[components/ui.tsx] --> ES
    UI --> TP
    UI --> VIEWS[All Workspace Views]
    ES --> ED[CodeEditor slot]
    TP --> RUN[Live + Historical Runs]
```

