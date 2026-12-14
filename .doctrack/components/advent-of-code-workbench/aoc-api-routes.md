---
feature: "[[features/advent-of-code-workbench]]"
type: component
files:
  - app/api/aoc/route.ts
  - app/api/aoc/day/[day]/route.ts
  - app/api/aoc/run/route.ts
  - app/api/aoc/help/route.ts
  - app/api/aoc/activity/route.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]"
depends_on:
  - "[[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]]"
  - "[[components/advent-of-code-workbench/aoc-local-runner|AoC Local Runner]]"
  - "[[components/advent-of-code-workbench/aoc-calendar-and-bridge|AoC Calendar and Bridge]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
aliases:
  - "AoC API Routes"
summary: "Exposes the Node.js Next.js App Router HTTP endpoints (/api/aoc, /api/aoc/day/[day], /api/aoc/run, /api/aoc/help, /api/aoc/activity) for Advent of Code calendar/day state, disk workspace file CRUD, NDJSON streaming terminal & batch code execution, Promptbook reference help, and visit/snapshot telemetry."
---

# AoC API Routes

> [!abstract] At a glance
> Defines the five localhost-only Node.js Next.js App Router endpoints under `/api/aoc` for puzzle state, disk workspace files, NDJSON streaming execution, Promptbook help, and session telemetry. Open this note when adding an `/api/aoc` action or debugging request validation (`localRequest`, Zod unions).

## Responsibility
Exposes the Node.js Next.js App Router HTTP endpoints (`/api/aoc`, `/api/aoc/day/[day]`, `/api/aoc/run`, `/api/aoc/help`, `/api/aoc/activity`) for Advent of Code calendar/day state, disk workspace file CRUD, NDJSON streaming terminal & batch code execution, Promptbook reference help, and visit/snapshot telemetry. All routes enforce `localRequest(req)` and validate payloads with Zod.

## Architecture & Key Symbols

### `app/api/aoc/route.ts` — Main AoC State & Filesystem Actions
`runtime = "nodejs"`. Resolves default language from the active user profile (`resolveProfileLanguage(database(), activeProfileId())`).
- **`GET /api/aoc`**: Returns `{ year: AOC_YEAR, calendar, days: store.listDaySummaries(), toolchain: probeAocToolchains() }`.
- **`POST /api/aoc`**: Zod discriminated union on `action`:
  - Calendar & Day Metadata: `"save-calendar"`, `"fetch-public-calendar"` (60s cache unless `force`), `"save-day"` (`sourceMode: "bridge" | "public"`), `"fetch-public-day"` (60s cache unless `force`, returns `502` if `part1Html` cannot be parsed).
  - Puzzle Data & Submissions: `"save-input"` (syncs `input.txt` to both `java` and `cpp` workspaces and returns `{ day, projects: { java, cpp } }`), `"save-code"`, `"reset-code"`, `"save-examples"`, `"record-submission"` (returns updated `day` and `days`).
  - Workspace File System: `"fs-write"` (writes file and updates `puzzleInput` or `saveCode`), `"fs-create-file"`, `"fs-create-folder"`, `"fs-rename"` (returns `{ project, day, days }`), `"fs-delete"`, `"fs-reset-day"`, `"set-entry-file"`.

### `app/api/aoc/day/[day]/route.ts` — Per-Day Hydration
`runtime = "nodejs"`.
- **`GET /api/aoc/day/[day]`**: Validates `day` (`1..25`, `400` otherwise), ensures both `java` and `cpp` disk workspaces via `store.ensureProjectForDay` (triggering one-time legacy VFS migration if needed), and returns `{ day, starters: { java, cpp }, projects: { java, cpp } }`.

### `app/api/aoc/run/route.ts` — Execution & NDJSON Streaming Runner
`runtime = "nodejs"`, `maxDuration = 120`.
- **`POST /api/aoc/run`**: Zod discriminated union on `action`:
  - `"toolchain"`: Returns `{ toolchain: probeAocToolchains() }`.
  - `"stop"`: Calls `stopAocRun(body.runId)` and returns `{ stopped }`.
  - `"run-terminal"`: Ensures disk workspace and persists `entryPath`, then streams `Content-Type: application/x-ndjson; charset=utf-8` via `ReadableStream`:
    - Forwards `AocTerminalStreamEvent` objects (`status`, `stdout`, `stderr`) line-by-line as NDJSON.
    - Appends the finished `AocRunResult` to `store.appendRuns` (capturing a workspace snapshot and `"run"` activity event) and emits `{ type: "done", result, day }` (or `{ type: "error", error }` on failure).
  - `"run"`: Persists `entryPath` file if provided, executes `runAocBatch` across up to 20 targets (`"example"` | `"puzzle"`), appends results via `store.appendRuns` (`"test-run"` / `"run"` events), and returns `{ results, day, project? }`.

### `app/api/aoc/help/route.ts` — Promptbook Reference Help
`runtime = "nodejs"`, `maxDuration = 300`. Maintains per-day concurrency locks (`globalThis.duoAocHelpLocks`) and abort keys (`aoc-help:${day}`).
- **`GET /api/aoc/help?day=<1..25>`**: Returns `{ help: store.getHelp(day, AOC_YEAR) }`.
- **`POST /api/aoc/help`**:
  - `"ask"`: Rejects concurrent requests for the same `day`, saves a `"pending"` `AocHelpEntry` via `store.upsertHelp` (capturing a workspace snapshot), wraps `answerJavaReference(...)` inside `withAbortSignal` and `traced({ role: "java help", subjectId: body.id, kind: "workflow" })` with prior ready history scoped to the same `(language, normalizePromptbookThreadId(threadId))`, and updates the entry to `"ready"` or `"failed"` (`"Stopped by user."` on abort).
  - `"stop"`: Calls `cancelAndWait(aocHelpRunKey(body.day), 5000)` and marks pending entries stopped if the lock is released.
  - `"clear"`: Cancels active help and calls `store.clearHelp` (optionally scoped to `threadId`).

### `app/api/aoc/activity/route.ts` — Telemetry & Snapshot Inspection
`runtime = "nodejs"`.
- **`GET /api/aoc/activity`**:
  - If `?snapshot=<id>` is present, returns `{ snapshot: store.getSnapshot(id) }` (`404` if missing).
  - Otherwise parses optional `year`, `day`, comma-separated `kind` (`EVENT_KIND_VALUES`), `sessionId`, and `limit`, returning `{ year, day?, summary, sessions, solutions, events }`.
- **`POST /api/aoc/activity`**: Handles `"session-open"`, `"session-pause"`, and `"session-leave"` (`reason`: `"navigate-back" | "switch-day" | "unmount" | "pagehide"`). For `"session-pause"` and `"session-leave"`, flushes an optional `unsavedFile` to disk (`store.putProjectFile`) before recording session timing/snapshots (`openSession`, `pauseSession`, `leaveSession`).

## Internal Logic

```mermaid
sequenceDiagram
    participant UI as AoC Workbench UI
    participant API as /api/aoc/run
    participant RUN as aoc-local-runner
    participant DB as AocStore
    UI->>API: POST action="run-terminal"
    API->>DB: ensureProjectForDay + setDayEntryFile
    API->>RUN: runAocTerminal(onEvent)
    RUN-->>API: status compiling / running / stdout / stderr
    API-->>UI: NDJSON line chunks
    RUN-->>API: AocRunResult
    API->>DB: appendRuns + captureWorkspaceSnapshot
    API-->>UI: NDJSON done(result, day)
```

## Relationships
- **Depends on**: [[features/storage-and-profiles|Storage and Profiles]] (`lib/http.ts`, `lib/store.ts`, `lib/profiles.ts`, `lib/practice-storage.mjs`), [[features/promptbook-reference-help|Promptbook Reference Help]] (`lib/agents.ts`, `lib/promptbook.ts`, `lib/editor-context.ts`)
