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
last_updated: 2026-12-17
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
summary: "Implements the feature-flagged, dockable 3-zone IDE layout (left, right, bottom around a center editor stage) with drag-and-drop window docking, tab reordering, localStorage layout persistence, responsive SplitPane dividers, and a shared WorkbenchToolbar."
---

# Modular Workbench Shell

> [!abstract] At a glance
> Preset feature flags govern a 3-zone dockable layout (`left`, `right`, `bottom` around the center editor) backed by `localStorage` persistence and drag-and-drop tab movement. Inactive dock panels stay mounted while responsive `SplitPane` dividers collapse horizontal splits on narrow screens.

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
  - `WorkbenchLayoutState`: `{ version: 1, zones: Record<DockZone, string[]>, activeTab: Record<DockZone, string | null>, collapsed: Record<DockZone, boolean>, closedTabs?: string[] }`.
- **State Transitions & Persistence**:
  - `isZoneAllowed(win, zone)`: Checks `allowedZones` constraint (defaults to all zones).
  - `getOpenZoneWindowIds(layout, zone)`: Returns open (non-closed) window IDs in `zone`.
  - `createDefaultLayout(windows, initialCollapsed?)`: Places each window into `defaultZone` (or first `allowedZones` entry), initializes `closedTabs: []`, and collapses empty zones or zones where `initialCollapsed?.[zone]` is set or all windows have `defaultCollapsed`.
  - `reconcileLayout(saved, windows, initialCollapsed?)`: Merges persisted JSON with current `windows`, deduplicating IDs, removing dropped panes, filtering `closedTabs`, adding new windows, and fixing `activeTab` and `collapsed` flags (forcing zones with zero open tabs collapsed).
  - `findWindowZone(layout, windowId)`, `closeWindowTab(layout, windowId)`, `toggleRailWindow(layout, windowId)`, `openWindow(layout, windowId)`, `collapseZone(layout, zone, collapsed?)`, `moveWindowToZone(layout, windowId, targetZone, windows, targetIndex?)`, and `isLayoutCustomized(layout, defaultLayout)` update zone ordering, closed-tab state (collapsing a pane when all of its tabs close and reopening via rail click/drag/expand), and active tabs.
  - `loadWorkbenchLayout(storageKey, windows, initialCollapsed?)` & `saveWorkbenchLayout(storageKey, layout)`: Safe `localStorage` helpers.

### `components/workbench/use-workbench-layout.ts`
- **`useWorkbenchLayout({ storageKey, windows, features, initialCollapsed })`**: React hook returning `WorkbenchLayoutController`:
  - Computes a deterministic `metaKey` from window IDs/zones so `stableWindows` updates only on structural metadata changes.
  - Initializes with `createDefaultLayout` (SSR-safe), hydrates from `localStorage` in `useEffect` (`hydratedRef.current = true`), and persists updates via `reconcileLayout` + `saveWorkbenchLayout`.
  - Respects `features.allowCollapseZones`, `features.allowMoveWindows`, and `features.allowReorderTabs` guards before mutating state.
  - Exposes `layout`, `defaultLayout`, `isCustomized`, `isWindowOpen(id)`, `findZone(id)`, `openWindow(id)`, `closeWindow(id)`, `toggleWindow(id)`, `setZoneCollapsed(zone, collapsed?)`, `moveWindow(id, targetZone, targetIndex?)`, and `resetLayout()`.

### `components/workbench/workbench-shell.tsx`
- **`WorkbenchWindowDef`**: Extends `WorkbenchWindowMeta` with `title`, `icon`, `badge?`, `headerActions?`, `disabled?`, `render({ zone, close })`.
- **`WorkbenchShell`**:
  - Filters out `disabled` windows and composes three nested `<SplitPane>` containers inside `.wb-stage` flanked by `.wb-rail-left`, `.wb-rail-right`, and `.wb-rail-bottom` edge rails:
    1. Outer horizontal `SplitPane` (`splitStorageKeys.right`, default `74%`) separating workspace from right dock.
    2. Inner horizontal `SplitPane` (`splitStorageKeys.left`, default `36%`) separating left dock from center column.
    3. Vertical `SplitPane` (`splitStorageKeys.bottom`, default `64%`) separating `center` from bottom dock.
  - **Bottom rail only when needed & Icon-only side rails**: `.wb-rail-left` and `.wb-rail-right` stay visible (`38px` wide, icon-only `16px` buttons with `aria-label` + tooltip, zero sideways text) to reopen side docks, whereas `.wb-rail-bottom` retains horizontal labels and renders only when collapsed or empty so dock header actions are not duplicated.
  - **Drag-and-Drop & Tab Closing (`DND_MIME = "application/x-wb-window"`)**:
    - Both `.wb-rail-btn` rail buttons (on side and bottom rails) and `.wb-dock-tab` wrappers are draggable drop targets supporting before/after half-hit insertion indicators (`.wb-drop-before`, `.wb-drop-after`, `.wb-rail-drop-end`, `.is-dragging`) at exact raw zone indices.
    - Individual dock tabs render a `24×24` `.wb-dock-tab-close` (`×`) button and support middle-click (`onAuxClick`) to call `layoutController.closeWindow(id)`; when all tabs in a zone close, that pane collapses while edge rails preserve reopen buttons.
  - **Dock Header Controls**: Renders `activeWin.headerActions`, a Mantine `<Menu>` (`"Dock in"` / `"Move to {Zone}"` + `"Reset layout"`) when `features.allowMoveWindows`, and a collapse button when `features.allowCollapseZones`.
  - **Two stylesheets**: `app/globals.css` styles the host shell while `packages/workbench/src/workbench.css` carries the package copy loaded after it on `/ide`.
  - **Mount Preservation & Per-Pane Theme Inheritance**: Inactive dock panels stay mounted with `display: none`. `.wb-workbench` applies CSS variables from `workbenchThemeStyle(resolveWorkbenchThemeTokens(..., { includeDefault: resolvedEditorTheme !== effectiveUiTheme }))` based on `WorkbenchShell`'s `theme` prop (defaulting to `useEditorPreferences()`), keeping mixed dashboard/editor pairs (e.g. light dashboard `uiTheme` + dark `c2c-dark` editor) isolated while panes coded with `inheritTheme: false` render `.wb-theme-isolated` to preserve the host neutral dark tokens.
  - Supports `inert` and `ariaHidden` on `.wb-workbench` (used when an active assessment is paused).

> [!info]- Details: rails, dock controls, and dual stylesheets
> - `moveWindowToZone` adjusts index when reordering inside the same zone, collapses source zones when emptied, and selects neighboring `activeTab`.
> - When `.wb-rail-bottom` is hidden (expanded bottom dock), `"Reset layout"` remains accessible in `.wb-dock-header` move menu (UI pass 2026-12-07).
> - `.wb-dock-action-btn` buttons are 28×28 with `title` + `aria-label` (`aria-pressed` on split toggle); `.wb-rail-badge`, `.wb-tab-badge`, rail labels, and rail utilities use 12px caption sizing, and `.wb-dock-tabs` fades its trailing 16px (UI pass 2026-12-08).
> - Shared shell, dock, rail, and split-divider rules (7px bar with centred grip, `--wb-type-caption` 12px fallback) match between `app/globals.css` and `packages/workbench/src/workbench.css`; explorer, editor tab strip, terminal, and editor status styles live only in `app/globals.css` (`globals.css`).

### `components/workbench/workbench-toolbar.tsx` & `components/workbench/index.ts`
- **`WorkbenchToolbar`**: Shared `.assessment-toolbar` header accepting `leading`, `title`, `titleTooltip`, `badges`, `center`, `actions`, and always appending `<ReportProblemButton compact />` on the right.
- **`components/workbench/index.ts`**: Barrel export for `WorkbenchShell`, `WorkbenchWindowDef`, `useWorkbenchLayout`, `WorkbenchLayoutController`, `EditorSurface`, `FileExplorer`, `TerminalPane`, `WorkbenchToolbar`, and layout types/presets from `@/lib/workbench-layout`.

### `components/split-pane.tsx`
- **`SplitPane`**: Resizable two-pane splitter (`direction: "horizontal" | "vertical"`, `initial = 35`, `firstHidden`, `secondHidden`, `storageKey`, `label`).
  - Clamps split percentage to `[18, 82]`, persists to `localStorage`, and uses `ResizeObserver` to flip `horizontal` splits to `vertical` (`compact`) when container width `< 720px`.
  - Uses Pointer Events (`setPointerCapture` / `releasePointerCapture`), supports keyboard adjustment (`ArrowLeft/Right/Up/Down` by ±3%, `Home` = 18%, `End` = 82%), double-click reset to `initial`, and hides panes via `display: none` (`firstHidden`/`secondHidden`) without unmounting children.

### `packages/workbench/src/ext/settings.tsx` & `components/ide-settings.tsx`
- **`useEditorPreferences` / `loadEditorPreferences` / `saveEditorPreferences`**: Persist normalized `EditorPreferences` under `cue2code.editor.preferences` (`DEFAULT_PREFS_STORAGE_KEY`) and synchronize open editors across Cue2Code (`components/code-editor.tsx`), Settings → IDE (`components/ide-settings.tsx`), and Standalone `/ide` (`DefaultWorkbench`) via `EDITOR_PREFS_EVENT` and `storage` events.
- **`EditorPreviewSnippet` & `EditorSettingsPanel`**: Render a shared live preview card (including theme cursor and non-overlapping page-edge guide) plus grouped editor, dashboard (`uiTheme`, defaulting to `"match"` for automatic site-wide syncing), and syntax theme selects, monospace font presets with custom stack input, clamped `fontSize` (`10..28`) and `tabSize` (`1..16`), and a language-aware `Guide column` selector (`Auto (by language)`, `80`/`88`/`100`/`120`, or custom `40..200`).
- **Cue2Code Settings UI (`components/ide-settings.tsx`)**: Surfaces those preferences in Cue2Code's Settings → IDE panel via Mantine controls with theme color swatches and `Reset defaults`.
- **Adaptive Minimap (`computeAdaptiveMinimapOptions` & `CoreCodeEditor`)**: Auto-hides the minimap and overview ruler when a file fits in the viewport, scales `maxColumn` by scrollable length/width, and disables `hideCursorInOverviewRuler` / `overviewRulerBorder`.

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

