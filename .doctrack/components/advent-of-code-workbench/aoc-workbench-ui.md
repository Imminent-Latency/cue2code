---
feature: "[[features/advent-of-code-workbench]]"
type: component
files:
  - components/aoc-view.tsx
  - components/aoc-file-tree.tsx
  - components/aoc-workbench.tsx
last_updated: 2026-12-12
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/advent-of-code-workbench/aoc-api-routes|AoC API Routes]]"
  - "[[components/advent-of-code-workbench/aoc-calendar-and-bridge|AoC Calendar and Bridge]]"
  - "[[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]]"
  - "[[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]"
  - "[[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]"
  - "[[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]]"
  - "[[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]]"
aliases:
  - "AoC Workbench UI"
summary: "Implements the Advent of Code 2026 client experience: the 12-day calendar dashboard (AocView at /aoc), the disk-backed project explorer adapter (AocFileTree), and the dockable multi-file IDE..."
---

# AoC Workbench UI

## Responsibility
Implements the Advent of Code 2026 client experience: the 12-day calendar dashboard (`AocView` at `/aoc`), the disk-backed project explorer adapter (`AocFileTree`), and the dockable multi-file IDE workbench (`AocWorkbench` at `/aoc/day/[day]`) with NDJSON streaming terminal output, LSP-backed Monaco editing, submission guardrails inside the Submissions tab, and visit/activity telemetry.

## Architecture & Key Symbols

### `components/aoc-view.tsx` — Calendar Dashboard & Day Loader
- **`AocView({ connection, activeDayNumber?, onBridgeAction, onRecheckBridge, onOpenExtensionSetup, onActiveDayChange })`** (`onOpenExtensionSetup` opens the `/extension` screen):
  - Fetches local calendar/day summaries and toolchain status from `GET /api/aoc` (`loadLocal`).
  - Auto-syncs calendar on mount or when bridge auth state flips (`connection.kind === "ready" && !calendar.isSignedIn`), using `bridge("aocCalendar", { year: AOC_YEAR })` + `POST /api/aoc` (`save-calendar`) when signed in or `fetch-public-calendar` otherwise.
  - Synchronizes with canonical path routing (`/aoc` vs `/aoc/day/{day}` via `activeDayNumber` and `onActiveDayChange`): `openDay(dayNum)` calls `GET /api/aoc/day/${dayNum}` to hydrate `AocDayRecord`, starter code, and one `AocProjectSnapshot` per language, then swaps into `<AocWorkbench />`. While a directly opened `/aoc/day/{day}` is still loading, it renders an `Opening Day N…` state (`.aoc-day-loading`) in the full-height session layout instead of the calendar.
  - Runs a 1-second timer (`tickNow`) for live unlock countdowns (`formatCountdown`), computes `displayedStars`, displays per-day `Input` and last-language pills (the language's `languageConfig(...).label`, e.g. `Python 3.14`, `Rust`), and surfaces errors via `useManagedToast("aoc-view-error", ...)`.
  - Layout: `PageHeader` actions (star pill, `Sync calendar`, bridge action) stay on one row (`.aoc-header-actions` nowrap; the heading stacks below 900px). The description ends with the adventofcode.com link (`.aoc-site-link`); there is no separate meta row, so the next-unlock countdown appears only on its card. Locked next-day cards (`.aoc-day-card.locked.next`, less dimmed and dashed) render the countdown as a stacked `.aoc-unlock-countdown` (`Unlocks in` label above `tabular-nums nowrap` `.aoc-unlock-time`), preventing proportional-digit width changes from wrapping lines and resizing `.aoc-calendar-grid` rows every second. The countdown text and locked-card titles carry `suppressHydrationWarning` because the server-rendered clock differs from the client by a second. `.aoc-calendar-grid` uses `minmax(168px, 1fr)` (6 columns at 1440, 12 days in two rows); cards are content-sized, no fixed min-height.

### `components/aoc-file-tree.tsx` — Disk Workspace Explorer Adapter
- **`AocFileTree`**: Thin wrapper over shared `<FileExplorer />` from `components/workbench`:
  - Labels the workspace root `dayNN/<language>` (e.g., `day01/java`, `day01/cpp`) while displaying the full disk `project.rootDir`.
  - Wires file selection, entry-file pinning (`onSetEntryFile`), create/rename/delete/refresh callbacks, and a footer `Fetch input.txt` button when `canFetchInput` (`connection.kind === "ready"`).

### `components/aoc-workbench.tsx` — Dockable Multi-File AoC IDE
Built on `<WorkbenchShell />` using `resolveWorkbenchFeatures("aoc")` and `useWorkbenchLayout` (`storageKey: "cue2code-wb-layout-v1:aoc"`).
- **Dock Windows (`WorkbenchWindowDef[]`)**:
  - `puzzle` (`defaultZone: "left"`, tab titled `Puzzle`): Renders `DOMPurify`-sanitized `part1Html` and `part2Html` (`sanitizeAocHtml` rewrites relative `/...` links to `https://adventofcode.com/...` with `target="_blank"`), solved answer pills, Part 2 lock banner, and a compact `Refresh` header action (`.aoc-pane-action`, 24px to match the dock icon buttons).
  - `files` (`defaultZone: "left"`): Renders `<AocFileTree />`.
  - `terminal` (`defaultZone: "bottom"`): Renders `<TerminalPane />` showing live streaming phase/stdout/stderr (`terminalLive`), Stop/Clear controls (`showRun={false}`: Run appears once, in the page toolbar; `Fetch input.txt` lives only in the Files footer), and right-aligned historical run selector (`day.runs`, labelled `<time> · <entry file name>` so the fixed-width selector never clips the time; the language is named only when there is no entry path). CLI args/stdin live inside the consolidated Run Configuration popover while `<TerminalPane />` still renders a dynamic `readyHint` showing which input file (`input.txt` or overridden arg) runs by default.
  - `submissions` (`defaultZone: "bottom"`): Houses the **Submit Part 1 / Part 2** form directly inside the Submissions tab (alongside a `Use last line: ...` quick-fill button from the latest `ok` terminal run, live `computeSubmissionGuardrails` feedback with `Known > min` / `Known < max` bounds and cooldown/duplicate/already-solved blocks, and reverse-chronological submission history with `verdictBadgeClass` / `verdictLabel`).
  - `help` (`defaultZone: "right"`, `defaultCollapsed: true`): Embeds `<AocHelpChat />` (Promptbook reference assistant) bound to `useEditorChat` (`chatEditor`), `activePart`, `activeFile`, `activeEntryPath`, and `sessionId`.
- **Toolbar**: Part switch (`Part 1` / `Part 2`, a lock icon plus a visually hidden "(locked)" while Part 2 is locked), a language `Select` listing the six full language names, and a split run control (`.aoc-run-group`): `Run` (or `Stop` while busy) joined to the IntelliJ-style **Run configuration** `<Popover>` trigger (`.aoc-run-config-btn`: entry file name, a dot when customised, caret; the name hides below 860px and stays in the button title). The popover opens under the toolbar (`max-height: calc(100dvh - 72px)`, scrolls when short) with the toolchain chip, `Execution runtime` (with an amber hint when the local toolchain is missing), `Entry file`, `Program arguments` + up to four workspace `.txt` chips, `Execution timeout`, C++ `-O2`/`-O0`, and `Reset defaults` / `Run`. All popover text is 12px or larger. Every toolbar control (Part switch, language `Select`, both halves of the run control and the compact Report a problem button) is 32px tall.
- **Center `<EditorSurface />` & Language Tooling**:
  - Supports multi-file tabs (`openTabs[language]`); the editor header holds only the `ConfirmButton` labelled `Reset <starter file>` (e.g. `Reset Main.java`; `fs-reset-day` restores just that starter file, other files are kept).
  - Lazy-loads `<CodeEditor />` (`ssr: false`), prepares `java()` / `cpp()` LSP runtimes (`lib/java.ts`, `lib/cpp.ts`), passes `lspWorkspaceFiles` + `workspaceRevision`, supports gutter `onRunFile` (`handleRunFromGutter`), and debounces edits (`500ms` -> `POST /api/aoc` `fs-write`).
- **NDJSON Streaming Execution (`handleRunTerminal`)**:
  - Flushes pending saves, posts `action: "run-terminal"` to `/api/aoc/run`, reads the `ReadableStream` line-by-line, incrementally updates `terminalLive` on `status`/`stdout`/`stderr` events, and applies `{ type: "done", result, day }` on completion through `applyServerDay` (`preserveHydratedAocDay` in `lib/client-problem-cache.ts`), which also wraps file saves, entry selection, renames, reset, and submission saves so zero-verbatim stripped server mutations never drop hydrated puzzle HTML, personal input, or scraped examples.
- **Visit & Session Telemetry**:
  - Generates a per-visit `visitId` (`sessionId`), waits `100ms` before sending `session-open` to `/api/aoc/activity`, tracks visible active time (`activeMsRef`), flushes `session-pause` (plus pending `unsavedFile` up to 48 KB) via `apiKeepalive` on `visibilitychange -> hidden`, and sends `session-leave` (`"navigate-back"`, `"pagehide"`, `"unmount"`) via `apiKeepalive`.
  - Registers crash/problem report context via `useRegisterReportContext("aoc-workbench", ...)`.

## Internal Logic

```mermaid
flowchart TD
    VIEW[AocView /aoc] -->|openDay| API_DAY[GET /api/aoc/day/day]
    API_DAY --> WB[AocWorkbench /aoc/day/day]
    WB --> SHELL[WorkbenchShell Preset aoc]
    SHELL --> L[Left: puzzle + files]
    SHELL --> C[Center: EditorSurface + CodeEditor]
    SHELL --> B[Bottom: terminal + submissions]
    SHELL --> R[Right: help AocHelpChat]
    B -->|Submit Part 1 or 2| BR[bridge aocSubmit]
    BR --> REC[POST /api/aoc record-submission]
```

## Relationships
- **Part of**: [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Calls**: [[components/advent-of-code-workbench/aoc-api-routes|AoC API Routes]], [[components/advent-of-code-workbench/aoc-calendar-and-bridge|AoC Calendar and Bridge]]
- **Uses**: [[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]] (`aoc-types.ts`, `aoc-project.ts`), [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]], [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]], [[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]], [[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]
- **Depends on**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/editor-and-languages|Editor and Languages]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]]

Bridge states follow the catalog's ([[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]]): while the bridge is checked or unreachable, `/aoc` and `/aoc/day/N` show an `EmptyState` inside a `Panel` (a spinner while checking; "Open extension setup" and "Check again" otherwise). Reachable and signed out, the calendar works from the public puzzle list and the day's puzzle pane shows one `.inline-notice` row ("Sign in to Advent of Code for your personal input and answer submissions." with "Sign in to AoC"). The header's bridge action carries `ArrowUpRight` when it opens the site and `RotateCcw` when it checks again.

When filesystem projects are unavailable, each day opens one saved solution per language. The browser runs the solution, and autosave and session leave persist source in the practice database. Local installations can also use multi-file projects and native toolchains.
