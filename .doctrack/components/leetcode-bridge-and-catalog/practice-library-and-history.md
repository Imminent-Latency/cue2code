---
feature: "[[features/leetcode-bridge-and-catalog]]"
type: component
files:
  - components/practice-library.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
depends_on:
  - "[[components/leetcode-bridge-and-catalog/catalog-sync-and-support|Catalog Sync and Support]]"
  - "[[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
aliases:
  - "Practice Library and History"
summary: "Implements the saved session history browser (PracticeLibrary), staged Pages import preview (ImportPreview), full saved-attempt replay/judge/coaching inspector (SavedSession), and post-assessment continuation logger (WorkSegmentLog)."
---

# Practice Library and History

> [!abstract] At a glance
> Learners browse live, sandbox, and imported practice histories here, resuming active sessions or inspecting finished ones across recording replay, judge snapshots, and coaching threads. Finished attempts also accept manual work-segment continuations and manual library backups.

## Responsibility
Implements the saved session history browser (`PracticeLibrary`), staged Pages import preview (`ImportPreview`), full saved-attempt replay/judge/coaching inspector (`SavedSession`), and post-assessment continuation logger (`WorkSegmentLog`).

## Architecture & Key Symbols

### `components/practice-library.tsx`
- **`PracticeLibrary` (default export)**:
  - Receives attempt summaries, the active profile and sandbox mode, the selected outcome filter, and the set of timed-out attempt IDs from Progress.
  - Switches between `"practice"`, `"sandbox"` (`Test sessions`), and `"preview"` (`Pages import preview`) tabs when not in `sandboxMode` (defaulting to `"sandbox"` when `sandboxMode` is true).
  - Filters `attempts` by `Boolean(a.demonstration) === (tab === "sandbox")`, case-insensitive title substring `query`, and `outcome` (`"all" | "accepted" | "other" | "pending" | "timed-out"`). The Timed out filter and amber row badges use the same attempt IDs as the Overview count. Batches list rendering at `ROW_BATCH = 15` with a toggle to show all rows.
  - Clicking an `active` or `paused` attempt invokes `onOpen(a.id)` directly to resume; clicking a completed/review attempt fetches `GET /api/attempts/{a.id}` and opens `<SavedSession />`.
  - Each row shows the attempt's phase as a readable tag from **`SESSION_PHASE_LABELS`** (named export: `active` "Coding", `paused` "Paused", `review` "Review", `learn` "Focused practice", `complete` "Completed"), never the raw phase id. `components/workspace.tsx` imports the same map for the tab title.
  - Fetches `GET /api/library` on mount (outside `sandboxMode`) to display last verified snapshot timestamp, and provides `"Back up now"` (`POST /api/library { action: "backup" }`) and `"Export JSON"` (`<a href="/api/library?kind=export" download>`).
- **`ImportPreview` (internal)**:
  - Fetches `GET /api/library?kind=preview` and renders proposed historical sessions + linked fluency observations (`data.rows`, `data.sources`, `data.fluency`), validating external links against `/^https:\/\/chatgpt\.com\/space\/page_[a-f0-9]+$/`.
- **`SavedSession` (named export)**:
  - Props: `{ attempt: Attempt; onUpdated: (attempt: Attempt) => void; onBack: () => void; onContinue: () => void; readOnly?: boolean }`.
  - Computes active solving time (`endedAt - createdAt - sum(pauses)`), and switches across 3 views via `SectionSwitch`:
    1. `"recording"`: Scrubs sequence `0..a.lastSeq` via `replay(a, seq)` (`lib/recording.ts`) and `timeAtSequence(a, seq)` (`lib/reflection.ts`), integrates `<TimelineOverlayTrack />` + `<TimelineInspectorCard />` (`buildTimelineProjection` + `useAttemptReviewFlags`), renders `<WorkSegmentLog />` (or read-only segment list when `readOnly`), and lists `a.annotations`.
    2. `"judge"`: Renders `<JudgeResults jobs={a.jobs} problem={a.problem} />` plus expandable per-job `j.source` snapshots.
    3. `"coaching"`: Displays `a.evaluations`, `a.reflection?.intake`, `a.reflection?.messages`, `a.followup` (first response, feedback, chat, `coachedCode`), `a.javaHelp`, and `a.followup?.next` using `<CoachText />` and `<ResearchSources />`.
- **`WorkSegmentLog` (internal)**:
  - Displays timed assessment segments and logged continuations (`a.workSegments`), and when `attempt.endedAt !== undefined`, provides an idempotent continuation form (`date`, optional `minutes` `1..1440`, optional `note` `<= 1000` chars) keyed by `crypto.randomUUID()` that posts `{ action: "record-continuation", segment }` to `POST /api/attempts/{attempt.id}`.

## Internal Logic

```mermaid
flowchart TD
    LIB[PracticeLibrary] -->|practice / sandbox| FILTER[Search + Outcome Filter]
    LIB -->|preview| PREV[ImportPreview via GET /api/library?kind=preview]
    LIB -->|backup / export| APILIB[GET/POST /api/library]
    FILTER -->|active or paused| OPEN[onOpen attemptId]
    FILTER -->|completed / review| FETCH[GET /api/attempts/id]
    FETCH --> SAVED[SavedSession]
    SAVED --> REC[Recording Replay + Timeline + WorkSegmentLog]
    SAVED --> JDG[JudgeResults + Job Source]
    SAVED --> COA[Evaluations + Reflection + Followup]
```

## Relationships
- **Uses**: [[components/leetcode-bridge-and-catalog/catalog-sync-and-support|Catalog Sync and Support]] (`/api/library`), [[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]] (`api`), [[features/assessment-and-recording|Assessment and Recording]] (`replay`, `JudgeResults`, `/api/attempts/{id}`), [[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]] (`buildTimelineProjection`, `TimelineOverlayTrack`, `TimelineInspectorCard`, `useAttemptReviewFlags`, `timeAtSequence`), [[features/editor-and-languages|Editor and Languages]] (`languageConfig`)
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`/progress` history/sessions views)
