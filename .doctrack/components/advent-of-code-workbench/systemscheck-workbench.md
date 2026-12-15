---
feature: "[[features/advent-of-code-workbench]]"
type: component
files:
  - lib/systemscheck-types.ts
  - lib/systemscheck-workspace.ts
  - lib/db-project-fs.ts
  - lib/systemscheck-store.ts
  - lib/systemscheck-bridge.ts
  - app/api/systemscheck/route.ts
  - app/api/systemscheck/mission/[mission]/route.ts
  - app/api/systemscheck/run/route.ts
  - app/api/systemscheck/help/route.ts
  - app/api/systemscheck/activity/route.ts
  - components/systemscheck-view.tsx
  - components/systemscheck-workbench.tsx
  - components/systemscheck-help.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]]"
  - "[[components/advent-of-code-workbench/aoc-local-runner|AoC Local Runner]]"
  - "[[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]"
  - "[[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
  - "[[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]]"
aliases:
  - "Systems Check Workbench"
summary: "Implements the untimed Systems Check (systemscheck.dev) workbench, shared SQLite sc_* persistence with zero-verbatim stripping, disk/DB multi-file workspaces, 6-language execution, Cue help, and dynamic 1..N part submissions."
---

# Systems Check Workbench

> [!abstract] At a glance
> Delivers an untimed Systems Check IDE (`/puzzles/systemscheck` and `/puzzles/systemscheck/mission/{1..999}`) across all six languages using shared `sc_*` SQLite tables, optional disk workspaces under `systemscheck/missionNN/<language>`, and extension-bridge sync for mission HTML, personal logs, and multi-part answers.

## Responsibility

Owns the Starship Orion Systems Check puzzle collection (`SYSTEMSCHECK_ORIGIN = "https://systemscheck.dev"`, mission bounds `1..999`, dynamic parts `1..N`), isolated from Cue2Code skill ratings and coaching assessments.

## Architecture & Key Symbols

```mermaid
flowchart TD
    UI[Systems Check Workbench UI] --> API["/api/systemscheck/**"]
    UI --> BR[lib/systemscheck-bridge.ts]
    UI --> CACHE[lib/client-problem-cache.ts]
    API --> STORE[lib/systemscheck-store.ts]
    STORE --> WS[lib/systemscheck-workspace.ts]
    API --> RUN[lib/aoc-runner.ts]
    STORE --> AOCDB[lib/aoc-store.ts aocDatabase]
```

### Persistence, Workspaces & Stripping (`lib/systemscheck-store.ts`, `lib/systemscheck-workspace.ts`)
- **`SystemsCheckStore`** shares `(await aocDatabase()).db` inside `sc_meta`, `sc_missions`, `sc_project_files`, `sc_project_folders`, `sc_file_blobs`, `sc_snapshots`, `sc_sessions`, `sc_solutions`, and `sc_activity_events`, without adding a separate `DatabaseKind`.
- Every mission write passes through `stripSystemsCheckMissionForStorage()` (`lib/problem-content.ts`) so third-party part HTML (`parts[].html`), scraped examples, and personal `puzzleInput` never land in SQLite or `sc_file_blobs`, while keeping SHA-256 digests and custom user examples.
- When the `aocWorkspaces` capability is active, `lib/systemscheck-workspace.ts` stores files under `<aocWorkspacesRoot>/systemscheck/missionNN/<lang>/` and syncs `input.txt` on fetch. When disabled, `SystemsCheckStore` uses `lib/db-project-fs.ts` (`sc_project_files`, `sc_project_folders`) while keeping `input.txt` strictly client-side (zero-verbatim policy: hash/flag metadata only on the server).

### API Routes & Execution (`app/api/systemscheck`)
- `GET` / `POST` `/api/systemscheck` (`app/api/systemscheck/route.ts`): reads the saved manifest and mission summaries, saves synced catalogs, stores `input.txt` metadata, records dynamic `1..N` part submissions, and exposes file/folder/reset/entry CRUD.
- `GET /api/systemscheck/mission/[mission]` (`app/api/systemscheck/mission/[mission]/route.ts`): awaits Next.js 16 `Promise` params, loads `SystemsCheckMissionRecord`, initializes per-language projects, and returns `SystemsCheckProjectSnapshot` objects.
- `POST /api/systemscheck/run` (`app/api/systemscheck/run/route.ts`): reuses `lib/aoc-runner.ts` (`part` widened to `number` across `1..N`) for toolchain probes, cancellation, batch runs, and NDJSON streamed terminal output.
- `GET` / `POST /api/systemscheck/help` (`app/api/systemscheck/help/route.ts`) & `components/systemscheck-help.tsx`: runs Cue language reference queries scoped via `systemsCheckHelpRunKey(mission)` (`lib/agent-abort.ts`), recording `"systemscheck-reference-help"` feedback (`lib/ai-feedback-types.ts`).
- `GET` / `POST` `/api/systemscheck/activity` (`app/api/systemscheck/activity/route.ts`): queries/records visit sessions, snapshots, solutions, and activity events.

### Bridge Client & Workbench UI (`lib/systemscheck-bridge.ts`, `components/systemscheck-*.tsx`)
- **`probeSystemsCheckBridge()`** requires `SC_MIN_BRIDGE_VERSION = "0.5.0"` and checks `meta.systemsCheckPermission` before sending `scStatus`. **`watchSystemsCheckLogin()`** polls for signed-in status after opening `SC_LOGIN_URL`.
- **`SystemsCheckView`** renders the mission manifest grid (filtering locked vs unlocked missions and pagination summaries) and switches to **`SystemsCheckWorkbench`** (`WorkbenchShell` preset `"aoc"`).
- **`SystemsCheckWorkbench`** renders DOMPurify-sanitized `parts[].html` with dynamic `Part 1..N` switchers, IndexedDB hydration via `lib/client-problem-cache.ts` (`cacheSystemsCheckMission`, `hydrateSystemsCheckMissionFromCache`), 6-language Browser WASM and local runs, `<AocFileTree />` (`rootLabel="systemscheck/missionNN/..."`), and answer transmission via `bridge("scSubmit", ...)`.

## Relationships
- **Used by**: [[components/workspace-shell-and-routing/collected-puzzles-hub|Collected Puzzles Hub]] (`components/puzzles-view.tsx`)
- **Depends on**: [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]], [[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]]
