---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - components/workbench/editor-surface.tsx
  - components/workbench/terminal-pane.tsx
  - packages/workbench/src/components/editor-surface.tsx
  - packages/workbench/src/components/terminal-pane.tsx
  - components/ui.tsx
last_updated: 2026-12-09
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
summary: "Provides the center editor chrome (EditorSurface with single/multi-file tabs and diagnostics/save status bar), the interactive TerminalPane for live compile/run output and run history, and the core..."
---

# Editor Surface and Terminal

## Responsibility
Provides the center editor chrome (`EditorSurface` with single/multi-file tabs and diagnostics/save status bar), the interactive `TerminalPane` for live compile/run output and run history, and the core Mantine-backed UI primitive wrappers (`components/ui.tsx`) shared across all workspace views.

## Architecture & Key Symbols

### `components/workbench/editor-surface.tsx`
- **`EditorSurface`**: Renders `.coding-pane.wb-center-pane` (`<Panel>`):
  - **Header (`.wb-editor-header`)**: Switches between multi-file tab strip (`multiFileTabs = true`, `role="tablist"`, clickable tab buttons with close `X` when `openTabs.length > 1 && onCloseTab`) and single-file badge (`singleFileLabel` with `<Code2>`), alongside optional `headerControls` (e.g., language badge or run-entry controls).
  - **Tab strip overflow**: `.aoc-file-tabs` scrolls horizontally with a thin scrollbar and a faded trailing edge; a `useEffect` keeps the active tab scrolled into view (adjusting only the strip's own `scrollLeft`) when `activeFile` or the tab count changes. Tab labels cap at 180px and ellipsize (`.aoc-open-tab-btn > span`); every tab button carries the full path as its `title` (UI pass 2026-12-08).
  - **`showStatus`** (default `true`): `false` omits the `.editor-status` footer for hosts that have a global status bar.
  - **Split editor groups** (`splitRight`, used by `/ide`): the header becomes `.wb-editor-header.is-split` with two `.wb-editor-header-group` segments that divide at the same point as the `.wb-editor-group`s below, so each group's tabs (`aria-label="Split editor files"` for the second) sit above its own editor and both editors start on the same line. The header controls and the split toggle (`aria-pressed` while split, title "Close split editor") sit at the end of the second segment; the second group has no separate 30px tab row or "×" any more. A "Close split editor pane" button is rendered only when the host passes `splitRight` without `onToggleSplit`.
  - **Editor & Status Bar (`.editor-section`)**: Hosts the `editor` slot (Monaco `<CodeEditor>`), and renders `.editor-status` with three segments: `saveStatus`, `diagnosticStatus` (styled with `.error-text` when `diagnosticErrors > 0`, tooltipped with `diagnosticDetail`, plus optional `retryLabel`/`onRetryDiagnostics` button), and `statusMeta` (e.g., `"Tab accepts suggestions · 4 spaces"`). Inside the workbench (`.wb-center-pane .editor-status`) the save and check states sit together on the left with a divider and `statusMeta` is right-aligned and ellipsized (hidden ≤ 1150px, as before).

### `components/workbench/terminal-pane.tsx`
- **Types**:
  - `TerminalLiveRun`: `{ phase: "compiling" | "running"; command: string; stdout: string; stderr: string; compileMs?: number }`
  - `TerminalRunRecord`: `{ id; status; command?; label?; compileError?; stdout; stderr; compileMs?; runMs?; exitCode?; stdoutTruncated?; stderrTruncated? }`
- **`TerminalPane`**:
  - **Toolbar (`.aoc-terminal-bar`)**: Optional `argsValue`/`onArgsChange` input (accessible name from `argsLabel`, default "Program arguments"; a host that feeds it to stdin can rename it) (`Enter` triggers `onRun()` when not `busy`), `Run` / `Stop` toggle button (`showRun={false}` omits the idle Run for hosts whose toolbar has one; Stop still shows while busy), `Clear` button, `toolbarExtras` slot (e.g., entry file selector), and a Mantine `<Select>` (`withinPortal: true`) listing `runs` in reverse chronological order when `!cleared && runs.length > 0`.
  - **Output Screen (`.aoc-terminal-screen`, `aria-live="polite"`)**: Auto-scrolls to bottom on `liveRun` stdout/stderr/phase changes or `selectedRun.id` changes. The command line (`.aoc-term-cmd`) shows the command on the left and either the live phase (`.aoc-term-status`) or the run timing (`.aoc-term-timing`, "compile N ms · run N ms", omitted when neither is known) on the same baseline at the right; the row wraps, so in a narrow dock the status/timing drops under the command instead of squeezing it into a one-word column. Renders active `liveRun` spinner/streams, completed `selectedRun` compile errors + stdout/stderr (with 256 KB truncation notices) + exit status (`compile-error` / `timeout` / exit code + timing), or `readyTitle`/`readyHint` empty state. Supports `bottomSlot`.

### `components/ui.tsx`
Shared Mantine v8 control adapters preserving legacy CSS class hooks:
- **`Button`**: Routes `icon-button`/`workspace-home`/`modal-close` to Mantine `ActionIcon`; routes `button`/`text-button`/`workspace-toggle`/`toggle` to `MantineButton` with mapped `variant` (`filled` for `primary`, `default` for `secondary`, `light` for active `workspace-toggle`, else `subtle`); falls back to `UnstyledButton` for custom list rows.
- **`TextInput` & `Textarea`**: Wrap `MantineTextInput` (`.duo-text-input`) and `MantineTextarea` (`.duo-textarea`).
- **`Panel`**: Wraps `Paper` (`component="section"`), enabling border + `"lg"` radius whenever `"panel"` is in `className`.
- **`PageHeader`**, **`PageTabs`** (`PageTab<T>`, `keepMounted={false}`), **`PageTabPanel`**, **`SectionSwitch`** (`SegmentedControl`), **`EmptyState`** (`"default" | "results"`), **`StatTile`** (`asCard` toggle), **`ConfirmButton`** (two-step inline Confirm/Cancel guard).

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

## Relationships
- **Part of**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Used by**: [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]], [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]], [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]], [[features/advent-of-code-workbench|Advent of Code Workbench]], [[features/assessment-and-recording|Assessment and Recording]], [[features/editor-and-languages|Editor and Languages]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]], [[features/agent-eval-suite|Agent Eval Suite]]
