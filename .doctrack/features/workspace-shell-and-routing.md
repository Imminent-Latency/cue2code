---
feature: workspace-shell-and-routing
type: feature
doctrack_version: "4.1.0"
files:
  - app/layout.tsx
  - app/page.tsx
  - app/[...slug]/page.tsx
  - app/not-found.tsx
  - app/error.tsx
  - app/global-error.tsx
  - app/page-load-error.tsx
  - app/page-load-error.module.css
  - lib/routes.ts
  - app/ide/page.tsx
  - components/standalone-ide.tsx
  - components/app-provider.tsx
  - app/mantine.css
  - app/globals.css
  - components/workspace.tsx
  - components/today-view.tsx
  - components/today-chat-view.tsx
  - components/today-chat-blocks.tsx
  - components/cue-thinking.tsx
  - lib/workbench-layout.ts
  - components/workbench/index.ts
  - components/workbench/workbench-shell.tsx
  - components/workbench/workbench-toolbar.tsx
  - components/workbench/use-workbench-layout.ts
  - components/split-pane.tsx
  - lib/file-tree.ts
  - components/workbench/file-explorer.tsx
  - components/workbench/editor-surface.tsx
  - components/workbench/terminal-pane.tsx
  - components/ui.tsx
  - lib/toast-queue.ts
  - components/overlay-toast.tsx
  - components/welcome-onboarding.tsx
  - components/whats-new.tsx
  - lib/release-notes.ts
  - components/onboarding-ide-step.tsx
  - components/editor-preferences-controls.tsx
  - components/platform-walkthrough.tsx
  - lib/onboarding-ide.ts
  - lib/platform-walkthrough.ts
  - components/settings-view.tsx
  - components/connections-view.tsx
  - components/puzzles-view.tsx
  - packages/workbench/src/components/workbench-shell.tsx
  - packages/workbench/src/components/workbench-toolbar.tsx
  - packages/workbench/src/components/split-pane.tsx
  - packages/workbench/src/components/editor-surface.tsx
  - packages/workbench/src/components/terminal-pane.tsx
  - packages/workbench/src/components/file-explorer.tsx
  - packages/workbench/src/components/file-type-icon.tsx
  - packages/workbench/src/workbench.css
  - packages/ide/src/default-workbench.tsx
  - packages/ide/src/offline-settings-section.tsx
last_updated: 2026-12-22
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Workspace Shell and Routing"
summary: "Owns Cue2Code's persistent App Router shell, canonical client path routing, Mantine dark theme tokens, dockable 3-zone workbench, priority toast deck, and onboarding or settings surfaces."
---

# Workspace Shell and Routing

> [!abstract] At a glance
> Every app URL hydrates one persistent `Workspace` client shell styled with Mantine v8 dark tokens so in-app navigation preserves timers, Web Locks, and Monaco state. Around the central editor sit a dockable 3-zone workbench, a priority-ordered toast deck, and onboarding or settings panels.

## Purpose
Owns the persistent Next.js App Router shell, canonical path routing without unmounting client state, Mantine dark theme and design tokens, the feature-flagged dockable IDE workbench (`WorkbenchShell`, `FileExplorer`, `EditorSurface`, `TerminalPane`, `SplitPane`), priority-ordered `ToastDeck` notifications, and the onboarding/settings/connections surfaces that coordinate every user-facing feature in Cue2Code.

## Architecture

```mermaid
flowchart TD
    AR[app-router-and-paths] --> WC[workspace-controller]
    AR --> OTS[overlay-toast-system]
    WC --> MWS[modular-workbench-shell]
    WC --> OTS
    WC --> OS[onboarding-and-settings]
    MWS --> FET[file-explorer-and-tree]
    MWS --> EST[editor-surface-and-terminal]
    WC --> ST[storage-and-profiles]
    WC --> ED[editor-and-languages]
    WC --> LC[leetcode-bridge-and-catalog]
    WC --> AS[assessment-and-recording]
    WC --> COACH[coaching-and-reflection]
    WC --> AOC[advent-of-code-workbench]
    WC --> DIAG[diagnostics-feedback-and-reports]
    WC --> EVAL[agent-eval-suite]
    class AR,WC,OTS,MWS,OS,FET,EST,ST,ED,LC,AS,COACH,AOC,DIAG,EVAL internal-link;
```

### Components
- [[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]]: App Router entries (`/` + `[...slug]`), `AppRoute` (`lib/routes.ts`), forced-dark `MantineProvider` (`components/app-provider.tsx`), and stylesheets (`app/globals.css`, `app/mantine.css`).
- [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]: Persistent `Workspace` coordinating `history.pushState`/`popstate`, Web Locks, `Recorder` auto-pause/flush, polling, teardown, live `Assessment` + `Review`, and `TodayView` (labeled **Cue** in nav/header, switching between `Chat` and `Classic` layouts).
- [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]: Preset-driven (`leetcode`, `aoc`, `sandbox`) 3-zone dockable IDE (`WorkbenchShell`, `useWorkbenchLayout`, `lib/workbench-layout.ts`), `WorkbenchToolbar`, and responsive `SplitPane`.
- [[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]]: Path normalization (`lib/file-tree.ts`) and interactive `FileExplorer` with inline CRUD, drag-and-drop reparenting, folder auto-expand, and portal context menus.
- [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]: Center `EditorSurface` (tabs, split groups, save/diagnostics status), `TerminalPane` (streaming live runs and run selector), and Mantine adapters (`components/ui.tsx`).
- [[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench]]: Built-in `search`, `outline`, `command-palette`, `settings`, and `status-bar` extensions (`packages/workbench/src/ext/*`), AI assistant (`packages/agents/src/ext/ai-assistant.tsx`), and `/ide` PWA sandbox (`packages/vfs/src/pwa.ts`, `packages/ide`, `app/ide/page.tsx`).
- [[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]]: Priority-sorted `ToastProvider`/`useManagedToast`/`ToastDeck` (`lib/toast-queue.ts`, `components/overlay-toast.tsx`) with RAF rings, deck cycling, and content-keyed dismissal.
- [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]]: 6-step `WelcomeOnboarding` wizard (including live `OnboardingIdeStep` editor customization and post-setup tour option), `PlatformWalkthrough` guided tour (replayable from the sidebar menu or Settings → Profiles), `/extension` `ExtensionSetupWizard`, `SettingsView` tabs (Profiles, Account, AI, IDE, Connections, Data & snapshots, Problem library, Reports), and `ConnectionsView` / `ConnectionLine`.
- [[components/workspace-shell-and-routing/collected-puzzles-hub|Collected Puzzles Hub]]: Unified untimed `PuzzlesView` tab container at `/puzzles/aoc` and `/puzzles/systemscheck`.

## Key Files
- `app/layout.tsx`, `app/page.tsx`, `app/[...slug]/page.tsx`, `app/not-found.tsx` — SSR root, catch-all route validation (`parseAppRoute` -> `notFound()`), and the dark `"Page not found"` page rendered by `notFound()`.
- `app/error.tsx` and `app/global-error.tsx` display Reload and Go back controls for runtime or root-layout failures.
- `lib/routes.ts` — Canonical `AppRoute` union, `parseAppRoute`, `formatAppRoute`, `parseLegacyQueryRoute`, and href builders.
- `components/app-provider.tsx`, `app/globals.css`, `app/mantine.css` — Forced-dark Mantine theme (`mint` + `dark` palettes) and layout CSS tokens.
- `components/workspace.tsx` — Persistent client shell (`Workspace`, `Assessment`, `Review`, `Findings`).
- `components/today-view.tsx`, `components/today-chat-view.tsx`, `components/today-chat-blocks.tsx`, `components/cue-thinking.tsx`, `components/profile-settings.tsx` — Cue home coordinator (`Chat` | `Classic` switch synced with **Settings → Profiles → Cue page** via `localStorage`), full-window `TodayChatView` with Cue's proactive opening turn, inline `CueThinkingActivity` progress states, frosted floating `ChatComposer` overlay, inline typed blocks, plus preserved Classic 2-column dashboard.
- `lib/workbench-layout.ts`, `components/workbench/*`, `components/split-pane.tsx` — Dockable IDE layout state machine, rails, panes, file tree, editor chrome, and terminal.
- `lib/file-tree.ts` — Project path validation and sorted tree builder.
- `components/ui.tsx` — Shared Mantine adapters (`Button`, `PageHeader`, `PageTabs`, `SectionSwitch`, `EmptyState`, `StatTile`, `ConfirmButton`).
- `lib/toast-queue.ts`, `components/overlay-toast.tsx` — Priority toast queue and stacked deck overlay.
- `components/welcome-onboarding.tsx`, `components/onboarding-ide-step.tsx`, `components/platform-walkthrough.tsx`, `components/settings-view.tsx`, `components/connections-view.tsx`, `components/whats-new.tsx`, `lib/release-notes.ts` — Onboarding wizard with live IDE customization, guided platform walkthrough, Settings tabs, Connections, icon-only topbar What's new `Bell` trigger with unread dot, and Reports.

## Dependencies
- **Internal**: [[features/storage-and-profiles|Storage and Profiles]], [[features/editor-and-languages|Editor and Languages]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]], [[features/assessment-and-recording|Assessment and Recording]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]], [[features/advent-of-code-workbench|Advent of Code Workbench]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]], [[features/agent-eval-suite|Agent Eval Suite]]
- **Concepts**: [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]], [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]
- **Decisions**: [[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]], [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]], [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]], [[decisions/chose-one-control-per-action-and-merged-row-cards|Chose One Control per Action and Merged Row Cards]], [[decisions/chose-near-neutral-ramp-and-single-accent|Chose a Near-Neutral Ramp and a Single Accent]], [[decisions/chose-c-squared-placeholder-logo|Chose the "c squared" Mark as a Placeholder Logo]]
- **Interfaces**: [[interfaces/workspace-route-contract|Workspace Route Contract]]
- **References**: [[references/imported/AGENTS|AGENTS.md]], [[references/imported/README|README.md]]
- **External**: `next`, `react`, `@mantine/core`, `lucide-react`

## API Surface
- **Canonical Routes (`lib/routes.ts`)**: `/`, `/today`, `/puzzles/aoc`, `/puzzles/aoc/day/{1..25}`, `/puzzles/systemscheck`, `/puzzles/systemscheck/mission/{1..999}`, `/progress[/{tab}]`, `/agents[/{tab}[/{id}]]`, `/evals`, `/evals/docs`, `/evals/runs/{runId}[/matrix|/traces[/{traceId}]]`, `/settings[/{page}]` (including `/settings/library`, aliasing `/catalog`), `/attempt/{attemptId}`.
- **Modular Workbench Exports (`components/workbench/index.ts`)**: `WorkbenchShell`, `useWorkbenchLayout`, `WorkbenchToolbar`, `EditorSurface`, `FileExplorer`, `TerminalPane`, `WORKBENCH_PRESETS`, `resolveWorkbenchFeatures`.
- **Toast Hooks (`components/overlay-toast.tsx`)**: `ToastProvider`, `useManagedToast`, `OverlayToast`, `ToastDeck`, `ToastStack`.
- **UI Primitives (`components/ui.tsx`)**: `Button`, `TextInput`, `Textarea`, `Panel`, `PageHeader`, `PageTabs`, `PageTabPanel`, `SectionSwitch`, `EmptyState`, `StatTile`, `ConfirmButton`.

## Notes
- Browser tab titles start with Cue2Code and identify the visible page, showing the current phase and problem name during assessments even when paused.
- **Sidebar Sections**: Primary workspace navigation keeps **Today** and **Progress** top-level, followed by the **Code** (`Puzzles`, `Web IDE` -> `/ide`) and conditional **AI** (`Agents`, `Eval suite`) sections (`components/workspace.tsx`), collapsing section headings into hairline-divided icon groups at narrow widths (`<= 900px`).
- **Persistent Shell Invariant**: Both `/` and `[...slug]` render `<Workspace initialPath={...} />`, using `window.history.pushState` instead of Next `<Link>` transitions so timers, `Recorder` buffers, Web Locks, and Monaco/JVM state stay live.
- **Tab Mount Preservation**: `WorkbenchShell` dock panels and `SplitPane` collapsed halves use `display: none` to keep children mounted, whereas `SettingsView` `PageTabs` sets `keepMounted={false}` so heavy settings panels mount only when active.
- **Workbench Theme & Light-Scheme Parity**: `WorkbenchShell`, `ReflectionWorkspace`, and the Coached workspace apply `workbenchThemeStyle` + `data-wb-theme`/`data-wb-scheme` tokens; `workbench.css` and `globals.css` pair them with `[data-wb-scheme="light"]` surface/control overrides, while interactive menus, selects, and popovers use `withinPortal={false}` so they remain scoped inside the active theme container.
- **Toast Keying Gotcha**: `ToastProvider` tracks dismissal by `(id, contentKey)` so repeated transient errors remain hidden until a counter such as `connectionReshowSeq` changes `contentKey`.

An optional account settings panel joins the Settings tabs at `/settings/account`. Account controls render independently of practice data and are accessible while bridge checks run. The standalone IDE accepts actions in its existing toolbar.

Workspace state reports the snapshot capability alongside eval availability. Settings uses it for tab visibility and bookmark handling. `Workspace` also tracks active `revisitChain` ancestors from `/api/attempts/[id]` and seeds them during `startRevisit()` so multi-round coaching stays continuous without leaving the shell.
