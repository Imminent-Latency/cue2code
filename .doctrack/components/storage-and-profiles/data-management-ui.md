---
feature: "[[features/storage-and-profiles]]"
type: component
files:
  - components/data-management.tsx
  - components/diagnostic-archives.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]]"
  - "[[components/storage-and-profiles/profile-registry|Profile Registry]]"
related:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
aliases:
  - "Data Management UI"
summary: "Provides the client UI (DataManagement and LibraryChoices) for saving, uploading, downloading, inspecting, selectively restoring, or selectively resetting local practice/sandbox libraries, browser preferences, and non-default profile accounts."
---

# Data Management UI

> [!abstract] At a glance
> `DataManagement` and `LibraryChoices` manage the Settings › Data & snapshots shelf, letting users inspect, restore, selectively reset, upload, or download practice/sandbox snapshots and diagnostic archives. Preview diffs bind changes to a confirmation token and sync `localStorage` and IndexedDB before reloading.

## Responsibility
Provides the client UI (`DataManagement` and `LibraryChoices`) for saving, uploading, downloading, inspecting, selectively restoring, or selectively resetting local practice/sandbox libraries, browser preferences, and non-default profile accounts.

## UI Workflow

```mermaid
flowchart TD
    UI[data-management-ui] -->|GET /api/data| SHELF[Snapshot Shelf]
    UI -->|POST snapshot or upload| API["/api/data"]
    UI -->|POST current| RESET[Start Fresh Selection]
    SHELF --> PICK[Select Parts via LibraryChoices]
    RESET --> PICK
    PICK -->|View recording & chat| INSPECT[SavedSession readOnly]
    PICK -->|POST preview| MODAL[Preview Diff Modal]
    MODAL -->|POST apply + token| API
    API -->|reloadRequired| BROWSER[finishDataChange + reload]
    UI -->|Confirm DELETE| PROF[onDeleteProfile]
    class UI internal-link;
```

## Internal Logic

### Snapshot Shelf & Upload (`components/data-management.tsx`)
- Loads `SnapshotSummary[]` from `GET /api/data` on mount (`SHELF_FIRST = 5` visible rows before `"Show all"`).
- **Save Snapshot**: Invokes optional `beforeSnapshot()` callback (e.g., to flush pending recording events), gathers browser state via `captureBrowserData(attemptIds)`, and posts `action: "snapshot"` to `/api/data`.
- **Upload Snapshot**: Enforces a 64 MB client-side file size limit before JSON-parsing and posting `action: "upload"` (adds to shelf without mutating the live library).
- **Download**: Direct link to `/api/data?id=<id>&download=1`.

### Diagnostic Archives
- Settings → Data & snapshots provides a separate diagnostic archive download and restore preview for Practice or Test. Preview lists new reports, feedback entries, and existing entries to keep. Restore uses the same uploaded file and a token bound to the active profile and selected library.
- Ordinary practice snapshots keep their existing format. Diagnostic archives include captured trace copies and omit screenshot files.

### Granular Selection & Read-Only Inspection (`LibraryChoices`)
- Supports two modes via `SectionSwitch`: `"restore"` (from a chosen snapshot on the shelf) and `"reset"` (fetches `action: "current"` to select live items to clear).
- `LibraryChoices` (`SESSIONS_FIRST = 8` rows before `"Show all"`) filters attempts by problem title, toggles `attempts`, `evidence`, `imported`, `preferences`, `coaching`, and `receipts`, and exposes inline inspection via `<SavedSession readOnly />` without modifying live state.
- Test/sandbox library hides `preferences`, `evidence`, `imported`, and `receipts` (`!sandbox`), matching the backend sandbox isolation invariant.
- Also exposes top-level toggles for `settings` (Agent settings), `browser` (browser layouts and reflection drafts), and `pagesPreview` (staged Pages import preview).

### Two-Step Preview, Confirmation & Browser Sync
- **Preview**: Posts `action: "preview"` with `{ operation, sourceId, browser }` and renders `DataPreview.counts` (`added`, `replaced`, `removed`, `kept`, `coachingCleared`) and `preview.notes` inside a modal. Any change to `source`, `selection`, `attemptMode`, `conflicts`, or `mode` invalidates `preview` and `confirmation`.
- **Apply**: Reset operations with changes require typing `"RESET"`. Posts `action: "apply"` with `preview.token` and `confirmation: "APPLY"`. Unless `result.unchanged`, runs `finishDataChange(result.browser, result.affectedAttempts, { profileId, activeAttemptIds: attemptIds })` to update `localStorage` and clear affected IndexedDB recovery entries, then triggers `window.location.reload()`.
- Profile deletion lives in Settings → Profiles. Selecting Delete profile requires the typed confirmation `DELETE`.

## Relationships
- **Calls**: [[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]] (`/api/data`), [[components/storage-and-profiles/profile-registry|Profile Registry]] (`captureBrowserData`, `finishDataChange`, `onDeleteProfile`)
- **Cross-feature**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`SavedSession`, `SectionSwitch`, `useManagedToast`)

Settings mounts the snapshot shelf and its diagnostic archive controls only after the workspace confirms snapshot support.
