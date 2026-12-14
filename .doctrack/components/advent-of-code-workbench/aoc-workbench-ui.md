---
feature: "[[features/advent-of-code-workbench]]"
type: component
files:
  - components/aoc-view.tsx
  - components/aoc-file-tree.tsx
  - components/aoc-workbench.tsx
last_updated: 2026-12-14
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
summary: "Implements the Advent of Code 2026 client experience: the 12-day calendar (AocView at /aoc), disk explorer adapter (AocFileTree), and dockable multi-file IDE (AocWorkbench at /aoc/day/[day]) with streaming terminal, LSP editing, submission guardrails, and telemetry."
---

# AoC Workbench UI

> [!abstract] At a glance
> Implements the client Advent of Code experience: the 12-day calendar grid (`AocView` at `/aoc`), the disk explorer wrapper (`AocFileTree`), and the dockable multi-file IDE (`AocWorkbench` at `/aoc/day/[day]`). Open this note when working on AoC panes, toolbar run configuration, streaming output updates, or bridge empty states.

## Responsibility
Implements the Advent of Code 2026 client experience: the 12-day calendar dashboard (`AocView` at `/aoc`), the disk-backed project explorer adapter (`AocFileTree`), and the dockable multi-file IDE workbench (`AocWorkbench` at `/aoc/day/[day]`) with NDJSON streaming terminal output, LSP-backed Monaco editing, submission guardrails inside the Submissions tab, and visit/activity telemetry.

## Architecture & Key Symbols

### `components/aoc-view.tsx` — Calendar Dashboard & Day Loader
- **`AocView({ connection, activeDayNumber?, onBridgeAction, onRecheckBridge, onOpenExtensionSetup, onActiveDayChange })`** (`onOpenExtensionSetup` opens `/extension`):
  - Fetches local calendar/day summaries and toolchain status from `GET /api/aoc` (`loadLocal`).
  - Auto-syncs calendar on mount or when bridge auth state flips (`connection.kind === "ready" && !calendar.isSignedIn`), using `bridge("aocCalendar", { year: AOC_YEAR })` + `POST /api/aoc` (`save-calendar`) when signed in or `fetch-public-calendar` otherwise.
  - Synchronizes with canonical path routing (`/aoc` vs `/aoc/day/{day}` via `activeDayNumber` and `onActiveDayChange`): `openDay(dayNum)` calls `GET /api/aoc/day/${dayNum}` to hydrate `AocDayRecord`, starter code, and one `AocProjectSnapshot` per language, then swaps into `<AocWorkbench />`.
  - Runs a 1-second timer (`tickNow`) for live unlock countdowns (`formatCountdown`), computes `displayedStars`, shows `Input` and last-language pills (`languageConfig(...).label`, e.g. `Python 3.14`, `Rust`), and surfaces errors via `useManagedToast("aoc-view-error", ...)`.
  - **Calendar grid layout**: `PageHeader` actions (star pill, `Sync calendar`, bridge action) stay in one `.aoc-header-actions` row (stacking below 900px) with the `.aoc-site-link` description and a 6-column `.aoc-calendar-grid` (`minmax(168px, 1fr)` at 1440px) whose locked next-day card shows the `.aoc-unlock-countdown` (`suppressHydrationWarning`).

> [!info]- Details: calendar loading state and countdown layout CSS
> - While a directly opened `/aoc/day/{day}` is loading, `AocView` renders an `Opening Day N…` state (`.aoc-day-loading`) in the full-height session layout instead of the calendar.
> - There is no separate header meta row, so the next-unlock countdown renders only inside `.aoc-day-card.locked.next` (less dimmed and dashed) with `Unlocks in` above `tabular-nums nowrap` `.aoc-unlock-time` (both the countdown text and locked-card titles carry `suppressHydrationWarning` to prevent SSR/client hydration mismatches, and content-sized cards avoid fixed `min-height`).

### `components/aoc-file-tree.tsx` — Disk Workspace Explorer Adapter
- **`AocFileTree`**: Thin wrapper over shared `<FileExplorer />` from `components/workbench`:
  - Labels the workspace root `dayNN/<language>` (e.g., `day01/java`, `day01/cpp`) while displaying the full disk `project.rootDir`.
  - Wires file selection, entry-file pinning (`onSetEntryFile`), create/rename/delete/refresh callbacks, and a footer `Fetch input.txt` button when `canFetchInput` (`connection.kind === "ready"`).

### `components/aoc-workbench.tsx` — Dockable Multi-File AoC IDE
Built on `<WorkbenchShell />` using `resolveWorkbenchFeatures("aoc")` and `useWorkbenchLayout` (`storageKey: "cue2code-wb-layout-v1:aoc"`).
- **Dock Windows (`WorkbenchWindowDef[]`)**:
  - `puzzle` (`defaultZone: "left"`, tab titled `Puzzle`): Renders `DOMPurify`-sanitized `part1Html` and `part2Html` (`sanitizeAocHtml` rewrites relative `/...` links to `https://adventofcode.com/...` with `target="_blank"`), solved answer pills, Part 2 lock banner, and a 24px `Refresh` header action (`.aoc-pane-action`).
  - `files` (`defaultZone: "left"`): Renders `<AocFileTree />`.
  - `terminal` (`defaultZone: "bottom"`): Renders `<TerminalPane />` (`showRun={false}`) showing streaming `terminalLive` output, Stop/Clear buttons, historical `day.runs` (`<time> · <entry file name>`), and a `readyHint` for default stdin (`input.txt` or CLI override).
  - `submissions` (`defaultZone: "bottom"`): Houses the **Submit Part 1 / Part 2** form inside Submissions (with `Use last line: ...`, `computeSubmissionGuardrails` `Known > min` / `Known < max` feedback, cooldown/duplicate blocks, and reverse-chronological history using `verdictBadgeClass` / `verdictLabel`).
  - `help` (`defaultZone: "right"`, `defaultCollapsed: true`): Embeds `<AocHelpChat />` (Promptbook reference assistant) bound to `useEditorChat` (`chatEditor`), `activePart`, `activeFile`, `activeEntryPath`, and `sessionId`.
- **Toolbar**: Keeps all controls 32px tall: Part switch (`Part 1` / `Part 2` with lock icon and visually hidden `"(locked)"`), 6-language `Select`, split run control (`.aoc-run-group` joining `Run`/`Stop` to the **Run configuration** `<Popover>` trigger `.aoc-run-config-btn`), and compact Report a problem button.

> [!info]- Details: run configuration popover fields and terminal layout choices
> - `Run` appears once (in the toolbar), and `Fetch input.txt` lives only in the Files footer; `<TerminalPane />` formats historical `day.runs` labels as `<time> · <entry file name>` (naming the language only when `entryPath` is absent) so fixed-width selectors never clip timestamps.
> - `.aoc-run-config-btn` displays the entry file name, a dot when customized, and a caret (hiding the name below 860px while keeping it in `title`). The popover (`max-height: calc(100dvh - 72px)`) holds the toolchain chip, `Execution runtime` (with an amber missing-toolchain hint), `Entry file`, `Program arguments` + up to 4 `.txt` chips, `Execution timeout`, C++ `-O2`/`-O0`, and `Reset defaults` / `Run` (>= 12px text).
- **Center `<EditorSurface />` & Language Tooling**:
  - Supports multi-file tabs (`openTabs[language]`); the editor header holds only the `ConfirmButton` labelled `Reset <starter file>` (e.g. `Reset Main.java`; `fs-reset-day` restores just that starter file, other files are kept).
  - Lazy-loads `<CodeEditor />` (`ssr: false`), prepares `java()` / `cpp()` LSP runtimes (`lib/java.ts`, `lib/cpp.ts`), passes `lspWorkspaceFiles` + `workspaceRevision`, supports gutter `onRunFile` (`handleRunFromGutter`), and debounces edits (`500ms` -> `POST /api/aoc` `fs-write`).
- **NDJSON Streaming Execution (`handleRunTerminal`)**:
  - Flushes pending saves, posts `action: "run-terminal"` to `/api/aoc/run`, reads the `ReadableStream` line-by-line, and updates `terminalLive` on `status`/`stdout`/`stderr` events.
  - Applies `{ type: "done", result, day }` and all file/reset/submission responses through `applyServerDay` (`preserveHydratedAocDay` in `lib/client-problem-cache.ts`) so stripped server responses never drop hydrated puzzle HTML, personal input, or examples.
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
- **Uses**: [[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]] (`aoc-types.ts`, `aoc-project.ts`)

Bridge states follow the catalog's ([[decisions/chose-two-view-ai-settings-and-inline-bridge-notices|Chose Two Views for AI Settings and Inline Notices for Bridge States]]): while the bridge is checked or unreachable, `/aoc` and `/aoc/day/N` show an `EmptyState` inside a `Panel` (a spinner while checking; "Open extension setup" and "Check again" otherwise). Reachable and signed out, the calendar works from the public puzzle list and the day's puzzle pane shows one `.inline-notice` row ("Sign in to Advent of Code for your personal input and answer submissions." with "Sign in to AoC"). The header's bridge action carries `ArrowUpRight` when it opens the site and `RotateCcw` when it checks again.

When filesystem projects are unavailable, each day opens one saved solution per language. The browser runs the solution, and autosave and session leave persist source in the practice database. Local installations can also use multi-file projects and native toolchains.
