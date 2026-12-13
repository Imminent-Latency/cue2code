---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - lib/workbench-layout.ts
  - components/workbench/index.ts
  - components/workbench/workbench-shell.tsx
  - components/workbench/workbench-toolbar.tsx
  - components/workbench/use-workbench-layout.ts
  - components/split-pane.tsx
  - packages/workbench/src/components/workbench-shell.tsx
  - packages/workbench/src/components/workbench-toolbar.tsx
  - packages/workbench/src/components/split-pane.tsx
  - packages/workbench/src/workbench.css
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
related:
  - "[[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]]"
  - "[[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]"
  - "[[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]"
aliases:
  - "Modular Workbench Shell"
summary: "Implements the feature-flagged, dockable 3-zone IDE layout (left, right, bottom around a center editor stage) with drag-and-drop window docking, tab reordering, localStorage layout persistence,..."
---

# Modular Workbench Shell

## Responsibility
Implements the feature-flagged, dockable 3-zone IDE layout (`left`, `right`, `bottom` around a `center` editor stage) with drag-and-drop window docking, tab reordering, `localStorage` layout persistence, responsive `SplitPane` dividers, and a shared `WorkbenchToolbar`.

## Architecture & Key Symbols

### `lib/workbench-layout.ts`
Pure layout state machine and preset feature-flag resolver:
- **Types & Presets**:
  - `DockZone`: `"left" | "right" | "bottom"` (`DOCK_ZONES`)
  - `WorkbenchPresetId`: `"leetcode" | "aoc" | "sandbox"`
  - `WorkbenchFeatures`: Flags gating `allowMoveWindows`, `allowReorderTabs`, `allowCollapseZones`, `allowLayoutReset`, `multiFileTabs`, `fileExplorer`, `terminal`, `judgeTests`, `helpChat`, `runEntrySelector`.
  - `WORKBENCH_PRESETS`: `"leetcode"` enables `judgeTests` + `helpChat` (single-file); `"aoc"` and `"sandbox"` enable `multiFileTabs`, `fileExplorer`, `terminal`, `helpChat`, `runEntrySelector`.
  - `resolveWorkbenchFeatures(preset, overrides?)`: Merges preset defaults with optional partial overrides.
  - `WorkbenchWindowMeta`: `{ id, defaultZone, allowedZones?, defaultCollapsed? }`.
  - `WorkbenchLayoutState`: `{ version: 1, zones: Record<DockZone, string[]>, activeTab: Record<DockZone, string | null>, collapsed: Record<DockZone, boolean> }`.
- **State Transitions & Persistence**:
  - `isZoneAllowed(win, zone)`: Checks `allowedZones` constraint (defaults to all zones).
  - `createDefaultLayout(windows, initialCollapsed?)`: Places each window into `defaultZone` (or first `allowedZones` entry); collapses empty zones or zones where `initialCollapsed?.[zone]` is set or all windows have `defaultCollapsed`.
  - `reconcileLayout(saved, windows, initialCollapsed?)`: Safely merges persisted JSON against current `windows` definitions—deduplicates IDs, drops removed/disallowed windows, inserts newly added windows into defaults, repairs `activeTab`, and preserves valid `collapsed` booleans.
  - `findWindowZone(layout, windowId)`, `toggleRailWindow(layout, windowId)`, `openWindow(layout, windowId)`, `collapseZone(layout, zone, collapsed?)`, `moveWindowToZone(layout, windowId, targetZone, windows, targetIndex?)` (adjusts index when reordering within the same zone, collapses source zone when emptied, selects neighboring `activeTab`), `isLayoutCustomized(layout, defaultLayout)`.
  - `loadWorkbenchLayout(storageKey, windows, initialCollapsed?)` & `saveWorkbenchLayout(storageKey, layout)`: Safe `localStorage` helpers.

### `components/workbench/use-workbench-layout.ts`
- **`useWorkbenchLayout({ storageKey, windows, features, initialCollapsed })`**: React hook returning `WorkbenchLayoutController`:
  - Computes a deterministic `metaKey` from window IDs/zones so `stableWindows` updates only on structural metadata changes.
  - Initializes with `createDefaultLayout` (SSR-safe), hydrates from `localStorage` in `useEffect` (`hydratedRef.current = true`), and persists updates via `reconcileLayout` + `saveWorkbenchLayout`.
  - Respects `features.allowCollapseZones`, `features.allowMoveWindows`, and `features.allowReorderTabs` guards before mutating state.
  - Exposes `layout`, `defaultLayout`, `isCustomized`, `isWindowOpen(id)`, `findZone(id)`, `openWindow(id)`, `toggleWindow(id)`, `setZoneCollapsed(zone, collapsed?)`, `moveWindow(id, targetZone, targetIndex?)`, and `resetLayout()`.

### `components/workbench/workbench-shell.tsx`
- **`WorkbenchWindowDef`**: Extends `WorkbenchWindowMeta` with `title`, `icon`, `badge?`, `headerActions?`, `disabled?`, `render({ zone, close })`.
- **`WorkbenchShell`**:
  - Filters out `disabled` windows and composes three nested `<SplitPane>` containers inside `.wb-stage` flanked by `.wb-rail-left`, `.wb-rail-right`, and `.wb-rail-bottom` edge rails:
    1. Outer horizontal `SplitPane` (`splitStorageKeys.right`, default `74%`) separating workspace from right dock.
    2. Inner horizontal `SplitPane` (`splitStorageKeys.left`, default `36%`) separating left dock from center column.
    3. Vertical `SplitPane` (`splitStorageKeys.bottom`, default `64%`) separating `center` from bottom dock.
  - **Bottom rail only when needed**: `.wb-rail-left` / `.wb-rail-right` are always shown (they are the only way to reopen a collapsed side dock), but `.wb-rail-bottom` renders only while the bottom dock is collapsed or empty (as a drop target). An expanded bottom dock already lists the same tabs, move menu, reset and collapse in its `.wb-dock-header`, so the rail would duplicate them (UI pass 2026-12-07). The rail's "Reset layout" button stays reachable through the dock header's move menu.
  - **Drag-and-Drop (`DND_MIME = "application/x-cue2code-wb-window"`)**: Rail buttons, dock headers, and individual dock tabs are draggable and droppable. Dropping on a rail or header appends to that zone; dropping on a tab inserts at `idx` (`wb-drop-before` indicator). Empty rails reveal `.is-empty-target` drop hints while dragging a compatible window.
  - **Dock Header Controls**: Renders `activeWin.headerActions`, a Mantine `<Menu>` ("Dock in" / "Move to {Zone}" + "Reset layout") when `features.allowMoveWindows`, and a collapse button when `features.allowCollapseZones`. Both icon buttons (`.wb-dock-action-btn`) are 28×28 with `title` + `aria-label` (a pressed toggle such as the split-editor button is styled through `aria-pressed`); rail labels, count badges (`.wb-rail-badge`, `.wb-tab-badge`) and rail utility buttons use the 12px caption size. `.wb-dock-tabs` fades its trailing 16px like the editor tab strip, so a tab cut off by the dock actions in a narrow dock reads as "more" (UI pass 2026-12-08).
  - **Two stylesheets**: the app styles the shell in `app/globals.css`; `packages/workbench/src/workbench.css` is the package's stand-alone copy, and `/ide` loads both (the package file loads later and wins ties). The shell, dock, rail and split-divider rules are kept identical in both (the divider is the app's 7px bar with a centred grip; `--wb-type-caption` falls back to 12px). The explorer, editor tab strip, terminal and editor status rules exist only in `globals.css`.
  - **Mount Preservation**: Inactive dock tab panels stay mounted with `style={{ display: visible ? "flex" : "none" }}` so embedded editors, test inputs, and Promptbook chat state survive tab switches.
  - Supports `inert` and `ariaHidden` on `.wb-workbench` (used when an active assessment is paused).

### `components/workbench/workbench-toolbar.tsx` & `components/workbench/index.ts`
- **`WorkbenchToolbar`**: Shared `.assessment-toolbar` header accepting `leading`, `title`, `titleTooltip`, `badges`, `center`, `actions`, and always appending `<ReportProblemButton compact />` on the right.
- **`components/workbench/index.ts`**: Barrel export for `WorkbenchShell`, `WorkbenchWindowDef`, `useWorkbenchLayout`, `WorkbenchLayoutController`, `EditorSurface`, `FileExplorer`, `TerminalPane`, `WorkbenchToolbar`, and layout types/presets from `@/lib/workbench-layout`.

### `components/split-pane.tsx`
- **`SplitPane`**: Resizable two-pane splitter (`direction: "horizontal" | "vertical"`, `initial = 35`, `firstHidden`, `secondHidden`, `storageKey`, `label`).
  - Clamps split percentage to `[18, 82]`, persists to `localStorage`, and uses `ResizeObserver` to flip `horizontal` splits to `vertical` (`compact`) when container width `< 720px`.
  - Uses Pointer Events (`setPointerCapture` / `releasePointerCapture`), supports keyboard adjustment (`ArrowLeft/Right/Up/Down` by ±3%, `Home` = 18%, `End` = 82%), double-click reset to `initial`, and hides panes via `display: none` (`firstHidden`/`secondHidden`) without unmounting children.

## Internal Logic

```mermaid
flowchart TD
    PRESET[resolveWorkbenchFeatures] --> HOOK[useWorkbenchLayout]
    STORE[localStorage layout JSON] --> RECON[reconcileLayout]
    RECON --> HOOK
    HOOK --> SHELL[WorkbenchShell]
    SHELL --> RAIL[Edge Dock Rails L/R/B]
    SHELL --> SPLIT[Nested SplitPanes]
    SPLIT --> DOCK[Dock Panes with Tabs]
    SPLIT --> CENTER[Center Editor Slot]
    DOCK -->|DnD / Menu| HOOK
    RAIL -->|Toggle / DnD| HOOK
```

## Relationships
- **Part of**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Used by**: [[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]], [[features/assessment-and-recording|Assessment and Recording]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Composes**: [[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]], [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]
- **Related Decisions**: [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]
