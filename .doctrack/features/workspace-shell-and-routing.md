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
  - components/settings-view.tsx
  - components/connections-view.tsx
  - packages/workbench/src/components/workbench-shell.tsx
  - packages/workbench/src/components/workbench-toolbar.tsx
  - packages/workbench/src/components/split-pane.tsx
  - packages/workbench/src/components/editor-surface.tsx
  - packages/workbench/src/components/terminal-pane.tsx
  - packages/workbench/src/components/file-explorer.tsx
  - packages/workbench/src/workbench.css
  - packages/ide/src/default-workbench.tsx
last_updated: 2026-12-12
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Workspace Shell and Routing"
summary: "Owns the persistent Next.js App Router shell, canonical path routing without unmounting client state, Mantine dark theme and design tokens, the feature-flagged dockable IDE workbench (WorkbenchShell, FileExplorer, EditorSurface, TerminalPane, SplitPane), priority-ordered ToastDeck notifications, and the onboarding/settings/connections surfaces that coordinate every user-facing feature in Cue2Code."
---

# Workspace Shell and Routing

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
- [[components/workspace-shell-and-routing/app-router-and-paths|App Router and Paths]] — Next.js App Router entry (`/` + catch-all `[...slug]`), `AppRoute` parser/formatter (`lib/routes.ts`), forced-dark `MantineProvider` (`components/app-provider.tsx`), and global/Mantine stylesheets (`app/globals.css`, `app/mantine.css`).
- [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]] — Persistent `Workspace` root orchestrating client `history.pushState`/`popstate` navigation, Web Lock attempt ownership, `Recorder` auto-pause/flush loops, bridge/runtime polling, profile switching teardown, live `Assessment` + post-attempt `Review`, and the pure `TodayView`.
- [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]] — Preset-driven (`leetcode`, `aoc`, `sandbox`) 3-zone dockable IDE (`WorkbenchShell`, `useWorkbenchLayout`, `lib/workbench-layout.ts`), `WorkbenchToolbar`, and responsive `SplitPane` dividers.
- [[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]] — Safe relative path normalization (`lib/file-tree.ts`) and interactive `FileExplorer` with inline CRUD, drag-and-drop reparenting, folder auto-expand, and portal context menus.
- [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]] — Center `EditorSurface` (single/multi-file tabs, split editor groups, virtual tabs, + save/diagnostics footer), `TerminalPane` (streaming live runs + historical run selector), and Mantine-backed shared primitives (`components/ui.tsx`).
- [[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench]] — **Built-in IDE Extensions, AI Assistant & Offline/PWA Sandbox (Phase 4)** (`packages/workbench/src/ext/*`, `packages/agents/src/ext/ai-assistant.tsx`, `packages/vfs/src/pwa.ts`, `packages/ide`): Toggleable built-in `search`, `outline`, `command-palette`, `settings`, and `status-bar` extensions, policy-gated right-dock AI assistant, selective offline WASM caching + optional PWA (`/ide` standalone sandbox via `app/ide/page.tsx`).
- [[components/workspace-shell-and-routing/overlay-toast-system|Overlay Toast System]] — Priority-sorted `ToastProvider`/`useManagedToast`/`ToastDeck` (`lib/toast-queue.ts`, `components/overlay-toast.tsx`) with RAF countdown rings, wheel/button deck cycling, and content-keyed dismissal.
- [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]] — 5-step `WelcomeOnboarding` setup wizard, the three-stage browser extension setup screen at `/extension` (`ExtensionSetupWizard`), `SettingsView` hub (Profiles, optional Account, AI, IDE, Connections, Data & snapshots, and Reports), and `ConnectionsView` / `ConnectionLine` diagnostics.

## Key Files
- `app/layout.tsx`, `app/page.tsx`, `app/[...slug]/page.tsx`, `app/not-found.tsx` — SSR root, catch-all route validation (`parseAppRoute` → `notFound()`), and the dark "Page not found" page that `notFound()` renders.
- `app/error.tsx` and `app/global-error.tsx` display the same reload and back controls for unexpected runtime or root-layout failures.
- `lib/routes.ts` — Canonical `AppRoute` union, `parseAppRoute`, `formatAppRoute`, `parseLegacyQueryRoute`, and href builders.
- `components/app-provider.tsx`, `app/globals.css`, `app/mantine.css` — Forced-dark Mantine theme (`mint` + `dark` palettes) and layout CSS tokens.
- `components/workspace.tsx` — Persistent client shell (`Workspace`, `Assessment`, `Review`, `Findings`).
- `components/today-view.tsx` — Pure Today landing view (`TodayView`).
- `lib/workbench-layout.ts`, `components/workbench/*`, `components/split-pane.tsx` — Dockable IDE layout state machine, rails, panes, file tree, editor chrome, and terminal.
- `lib/file-tree.ts` — Project path validation and sorted tree builder.
- `components/ui.tsx` — Shared Mantine adapters (`Button`, `PageHeader`, `PageTabs`, `SectionSwitch`, `EmptyState`, `StatTile`, `ConfirmButton`).
- `lib/toast-queue.ts`, `components/overlay-toast.tsx` — Priority toast queue and stacked deck overlay.
- `components/welcome-onboarding.tsx`, `components/settings-view.tsx`, `components/connections-view.tsx` — Onboarding wizard and Settings views, including Connections and platform Reports.

## Dependencies
- **Internal**: [[features/storage-and-profiles|Storage and Profiles]], [[features/editor-and-languages|Editor and Languages]], [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]], [[features/assessment-and-recording|Assessment and Recording]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]], [[features/advent-of-code-workbench|Advent of Code Workbench]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback and Reports]], [[features/agent-eval-suite|Agent Eval Suite]]
- **Concepts**: [[concepts/canonical-path-routing-without-unmount|Canonical Path Routing Without Unmount]], [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]
- **Decisions**: [[decisions/chose-persistent-workspace-path-routing|Chose Persistent Workspace Path Routing]], [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]], [[decisions/chose-condensed-nested-layouts-over-long-pages|Chose Condensed, Nested Layouts over Long Pages]], [[decisions/chose-one-control-per-action-and-merged-row-cards|Chose One Control per Action and Merged Row Cards]], [[decisions/chose-near-neutral-ramp-and-single-accent|Chose a Near-Neutral Ramp and a Single Accent]], [[decisions/chose-c-squared-placeholder-logo|Chose the "c squared" Mark as a Placeholder Logo]]
- **Interfaces**: [[interfaces/workspace-route-contract|Workspace Route Contract]]
- **References**: [[references/imported/AGENTS|AGENTS.md]], [[references/imported/README|README.md]]
- **External**: `next`, `react`, `@mantine/core`, `lucide-react`

## API Surface
- **Canonical Routes (`lib/routes.ts`)**: `/`, `/today`, `/catalog`, `/aoc`, `/aoc/day/{1..25}`, `/progress[/{tab}]`, `/agents[/{tab}[/{id}]]`, `/evals`, `/evals/docs`, `/evals/runs/{runId}[/matrix|/traces[/{traceId}]]`, `/settings[/{page}]`, `/attempt/{attemptId}`.
- **Modular Workbench Exports (`components/workbench/index.ts`)**: `WorkbenchShell`, `useWorkbenchLayout`, `WorkbenchToolbar`, `EditorSurface`, `FileExplorer`, `TerminalPane`, `WORKBENCH_PRESETS`, `resolveWorkbenchFeatures`.
- **Toast Hooks (`components/overlay-toast.tsx`)**: `ToastProvider`, `useManagedToast`, `OverlayToast`, `ToastDeck`, `ToastStack`.
- **UI Primitives (`components/ui.tsx`)**: `Button`, `TextInput`, `Textarea`, `Panel`, `PageHeader`, `PageTabs`, `PageTabPanel`, `SectionSwitch`, `EmptyState`, `StatTile`, `ConfirmButton`.

## Notes
- Browser tab titles start with Cue2Code and identify the visible page. During an assessment, the title shows the current phase and problem name, including when the session pauses in the background.
- **Persistent Shell Invariant**: Both `/` and `[...slug]` render `<Workspace initialPath={...} />`, while in-app navigation uses `window.history.pushState` rather than Next `<Link>` router transitions so live timers, `Recorder` buffers, Web Locks, and Monaco/JVM state are preserved (active attempts are explicitly auto-paused when navigating away).
- **Tab Mount Preservation**: Both `WorkbenchShell` dock panels (`display: none`) and `SplitPane` collapsed halves (`display: none`) keep children mounted, whereas `PageTabs` in `SettingsView` uses `keepMounted={false}` so heavy settings/data panels mount only when active.
- **Toast Keying Gotcha**: `ToastProvider` tracks dismissal by `(id, contentKey)`. Repeated transient errors that share the exact same `contentKey` stay suppressed unless a counter (such as `connectionReshowSeq`) changes `contentKey`.

An optional account settings panel joins the Settings tabs at `/settings/account`. Account controls render independently of practice data and are accessible while bridge checks run. The standalone IDE accepts actions in its existing toolbar.

Workspace state reports the snapshot capability alongside eval availability. Settings uses it for tab visibility and bookmark handling.
