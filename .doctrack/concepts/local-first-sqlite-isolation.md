---
type: concept
related_features:
  - "[[features/storage-and-profiles]]"
  - "[[features/diagnostics-feedback-and-reports]]"
  - "[[features/ratings-memory-and-prescription]]"
  - "[[features/advent-of-code-workbench]]"
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Local-First SQLite Isolation"
summary: "Cue2Code isolates learner profiles, sandbox mode, AI diagnostics, and Advent of Code workspaces across dedicated local node:sqlite databases wrapped behind its async SqlDatabase and StorageProvider seam."
---

# Local-First SQLite Isolation

> [!abstract] At a glance
> Every profile stores practice, sandbox, Advent of Code, and AI diagnostic state in separate local SQLite files, keeping personal ratings and practice history out of test fixtures and trace logs. Request-scoped `StorageProvider` bindings prevent concurrent async requests from crossing tenant or profile boundaries.

## What it is
Cue2Code persists user data through its async `SqlDatabase` adapter (`lib/db/`), backed locally by Node's built-in `node:sqlite` (`NodeSqliteAdapter` in WAL mode with `PRAGMA foreign_keys=ON`). Every local database directory uses `0o700` permissions and every SQLite file uses `0o600`, coordinated across stores via `.generation` tokens and crash-recovery journals.

This isolation guarantees three invariants:
1. **Zero cross-profile or cross-tenant leakage**: Each profile owns an isolated disk directory, while `withStorageProvider(provider, fn)` resolves `database()`, `traces()`, and `aocDatabase()` from `AsyncLocalStorage` cached by `WeakMap<SqlDatabase, Store>`.
2. **Zero sandbox contamination**: `await database()` (`lib/store.ts`) verifies distinct practice and sandbox paths, `validateSnapshot()` (`lib/snapshot-schema.ts`) blocks personal memory inside sandbox archives, and `sandboxMode()` (`C2C_MODE=test`) disables rating jobs and profile mutations.
3. **Clean observability & AoC separation**: `TraceStore` (`*.diagnostics.sqlite`) holds AI traces and feedback apart from practice snapshots, while `AocStore` (`aoc.sqlite`) isolates untimed Advent of Code workspaces from timed ratings.

> [!info]- Details: database isolation boundaries
> - Per-profile paths: `practiceHome()` for `"default"`, `<practiceHome>/profiles/<uuid>/` for named profiles, containing `practice.sqlite`, `sandbox.sqlite`, `aoc.sqlite`, `sandbox-aoc.sqlite`, `diagnostics.sqlite`, `sandbox-diagnostics.sqlite`, `backups/`, `snapshots/`, and `aoc-workspaces/`.
> - Sandbox constraints: sandbox stores reject non-demonstration attempts, `validateSnapshot()` forbids personal learner memory or imported `historical_evidence` inside `sandbox` libraries, and `C2C_MODE=test` disables preference seeding, rating jobs, `/api/data`, and profile mutations.
> - Advent of Code disk projects live under `<year>/dayNN/<language>/`, isolated from timed LeetCode ratings and prescriptions.

## Where it appears

```mermaid
graph LR
    CON[local-first-sqlite-isolation] --> ST[storage-and-profiles]
    CON --> DIAG[diagnostics-feedback-and-reports]
    CON --> RAT[ratings-memory-and-prescription]
    CON --> AOC[advent-of-code-workbench]
    CON --> DEC[chose-local-sqlite-per-profile]
    ST --> PR[profile-registry]
    ST --> SAS[sqlite-attempt-store]
    DIAG --> ATW[agent-traces-and-workflow-graph]
    AOC --> ADS[aoc-disk-workspace-and-store]
    RAT --> LMS[learner-memory-store]
    RAT --> SRW[skill-ratings-and-worker]
    class CON,ST,DIAG,RAT,AOC,DEC,PR,SAS,ATW,ADS,LMS,SRW internal-link;
```

- [[features/storage-and-profiles|Storage and Profiles]]: [[components/storage-and-profiles/sql-database-adapter|SQL Database Adapter]], [[components/storage-and-profiles/profile-registry|Profile Registry]], [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]], and [[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]] manage paths, store caching, and dual-database snapshot swaps.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]: [[components/ratings-memory-and-prescription/learner-memory-store|Learner Memory Store]] (`LearnerMemory`) and [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]] (`RatingStore`) share `AttemptStore`'s `SqlDatabase` while disabling mutations in sandbox mode.
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]: [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]] opens `TraceStore` for runs, usage rollups, `AiFeedbackStore`, and `ReviewFlags`.
- [[features/advent-of-code-workbench|Advent of Code Workbench]]: [[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]] stores deduplicated file blobs and sessions inside `aocDatabase()` paired with disk directories under `aocWorkspacesRootFor(id, sandbox)`.

> [!info]- Details: storage seams by feature
> - `lib/db/*`, `lib/practice-storage.mjs`, `lib/profiles.ts`, `lib/data-environment.ts`, `lib/browser-data.ts`: `profiles.json` updates, browser `localStorage` / IndexedDB isolation, `.generation` rotation, and verified `VACUUM INTO` backups/snapshots.
> - `lib/store.ts`, `lib/snapshots.ts`, `lib/snapshot-schema.ts`, `tools/recover-data.ts`: `WeakMap<SqlDatabase, AttemptStore>`, `globalThis.duoPracticeStores`, `await closeProfileStores(profileId)`, `.pending-operation.json`, and dual-DB `practice` + `sandbox` replacements.
> - `lib/learner-memory.ts`: FTS5 skill evidence, coaching preferences, and event-sourced Glicko/FSRS rating ledgers scoped per profile.
> - `lib/agent-traces.ts`: `diagnosticsFileFor(activeProfileId(), sandboxMode())`, tables `agent_runs`, `agent_events`, `diagnostic_settings`, `agent_usage_ledger`, `ai_feedback`, `review_flags`, and `0o600` `review-screenshots/`. Raw trace pruning retains `agent_usage_ledger` rollups and embedded snapshot copies.
> - `lib/aoc-store.ts`, `lib/aoc-workspace.ts`: `aocFileFor(id, sandbox)`, SHA-256 deduplicated `aoc_file_blobs`, `aoc_snapshots`, `aoc_sessions`, `aoc_solutions`, `aoc_activity_events`, and path-traversal-safe disk workspaces.

## Key decisions
- [[decisions/chose-local-sqlite-per-profile|Chose Local SQLite per Profile]]: explains why Cue2Code isolates per-profile `node:sqlite` databases on disk instead of sharing a single database or external server.
- [[decisions/chose-async-sql-database-adapter|Chose Async SqlDatabase Adapter over DocumentDB and ORMs]]: covers wrapping `node:sqlite` behind `SqlDatabase` and `StorageProvider` for clean pluggability without external SDKs.
