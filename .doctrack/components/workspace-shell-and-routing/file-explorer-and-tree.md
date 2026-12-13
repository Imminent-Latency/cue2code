---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - lib/file-tree.ts
  - components/workbench/file-explorer.tsx
  - packages/workbench/src/components/file-explorer.tsx
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]"
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
related:
  - "[[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]"
aliases:
  - "File Explorer and Tree"
summary: "Validates and constructs deterministic hierarchical project trees (lib/file-tree.ts) and renders the interactive multi-file FileExplorer dock pane with inline CRUD, drag-and-drop reparenting,..."
---

# File Explorer and Tree

## Responsibility
Validates and constructs deterministic hierarchical project trees (`lib/file-tree.ts`) and renders the interactive multi-file `FileExplorer` dock pane with inline CRUD, drag-and-drop reparenting, folder auto-expansion, and portal context menus.

## Architecture & Key Symbols

### `lib/file-tree.ts`
- **`FileTreeNode`**: Discriminated union `{ kind: "folder"; name; path; children: FileTreeNode[] } | { kind: "file"; name; path }`.
- **`normalizeProjectPath(raw)`**:
  - Enforces string input, rejects ASCII control chars (`\u0000-\u001f`), normalizes backslashes to `/`, strips leading `./` or `/` and trailing `/`, collapses repeated slashes, and enforces max length `180`.
  - Rejects empty paths, `.` / `..` segments, reserved segments (`RESERVED_SEGMENTS`: `.cue2code`, `.git`, `.DS_Store`), and segments failing `VALID_SEGMENT_RE = /^[A-Za-z0-9._-]+$/`.
- **`parentFolderPath(projectPath)`**: Returns parent folder path or `""` for root-level entries.
- **`computeMovedPath(sourcePath, targetFolder, sourceIsFolder)`**: Normalizes source and target, returns `null` if unchanged or if moving a folder into itself or a descendant (`target === source || target.startsWith(`${source}/`)`).
- **`buildFileTree(files, folders?)`**: Materializes explicit empty `folders` and file paths from `files` into nested `FolderBucket`s, sorting folders before files alphabetically (`localeCompare`) at every depth.

### `components/workbench/file-explorer.tsx`
- **`FileExplorer`**: Dockable `<aside className="aoc-file-explorer" aria-label={ariaLabel}>` accepting `files`, `folders`, `activeFile`, `activeEntryPath`, `runnableSet`, `rootDir`, `rootLabel`, `readOnly`, CRUD callbacks (`onCreateFile`, `onCreateFolder`, `onRenamePath`, `onDeletePath`, `onSetEntryFile`, `onRefreshFiles`), and `footerActions`.
- **Tree State & Navigation**:
  - `expanded`: `Set<string>` defaulting to `new Set(["src"])`. Auto-expands ancestors whenever `activeFile` changes (`expandAncestors`), and remaps expanded prefixes (`remapExpandedPrefix`) when folders are renamed or moved.
  - `CODE_FILE_EXT_RE`: Distinguishes code icons (`<Code2>`) from generic text icons (`<FileText>`) across ".java", ".cpp/.cc/.cxx/.hpp/.hh/.hxx/.h", ".ts/.tsx/.js/.jsx", ".py".
- **Inline CRUD & Safety**:
  - `startCreate(kind, parent)` / `submitCreate()`: Inline `<input>` supporting nested paths (e.g., `a/b`) and `Enter`/`Escape`.
  - `submitRename()`: Inline rename supporting relative or path-qualified names; updates `expanded` prefixes on success.
  - Inline delete confirmation (`confirmDelete`) requiring explicit check/cancel click before invoking `onDeletePath`.
- **Drag-and-Drop (`DRAG_MIME = "application/x-cue2code-tree-node"`)**:
  - Uses both `draggingRef` and `dataTransfer` JSON payload (`{ path, kind }`) so drag-over validation works reliably across browsers (where `dataTransfer.getData` is restricted during `dragover`).
  - Validates moves via `computeMovedPath` before allowing drops on folders, sibling file rows (targeting `parentFolderPath`), header, or root scroll container (showing `"Drop here to move to project root"` hint).
  - Auto-expands collapsed folders after `550ms` hover (`scheduleFolderHoverExpand`).
- **Portal Context Menu & Root Path Copy**:
  - `openContextMenu(e, target)` opens the menu at the pointer and renders via `createPortal(..., document.body)` with role `"menu"`, closing on outside `mousedown`, `Escape`, `scroll`, or `blur`. A `useLayoutEffect` then fits it to the viewport from its measured size (shifting left/up only as far as needed to stay 8px inside), and `.aoc-tree-context-menu` scrolls within `100vh - 16px` (UI pass 2026-12-08; it used to clamp against a fixed 220×280 estimate, which lifted short menus far above the pointer).
  - An empty project shows `.aoc-tree-empty` ("No files yet. Add one with New file above.", or "No files yet." when read-only) instead of a blank pane.
  - Exposes `"Open"`, `"Set as Run entry"` (for `runnableSet` files), `"New file…"`, `"New folder…"`, `"Expand/Collapse folder"`, `"Rename"`, `"Move to project root"`, `"Copy relative path"`, `"Reload from disk"`, and `"Delete"`.
  - Sizing (UI pass 2026-12-07): header label is an 11px uppercase caption, header icon buttons are 26×26 and row icon buttons 22×22 (row actions show on hover or keyboard focus), and the drop hint and footer path use the 12px caption size.
  - Footer button (`copyRootPath`) copies `rootDir ?? rootLabel` to clipboard with `1500ms` confirmation feedback.

## Internal Logic

```mermaid
flowchart TD
    FILES[files + folders props] --> NORM[normalizeProjectPath]
    NORM --> BUILD[buildFileTree]
    BUILD --> EXP[FileExplorer Tree Rows]
    EXP -->|Drag / Drop| MOVE[computeMovedPath]
    MOVE --> RENAME[onRenamePath + remapExpandedPrefix]
    EXP -->|Right Click| PORTAL[createPortal Context Menu]
    EXP -->|Inline Form| CRUD[onCreateFile / onCreateFolder / onDeletePath]
```

## Relationships
- **Part of**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Used by**: [[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]], [[features/advent-of-code-workbench|Advent of Code Workbench]], [[features/agent-eval-suite|Agent Eval Suite]]
- **Connects to**: [[components/workspace-shell-and-routing/editor-surface-and-terminal|Editor Surface and Terminal]]
