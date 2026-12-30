---
feature: storage-and-profiles
type: feature
doctrack_version: "4.1.0"
files:
  - lib/db/types.ts
  - lib/db/node-sqlite.ts
  - lib/db/context.ts
  - lib/db/conformance.ts
  - lib/db/index.ts
  - lib/store.ts
  - lib/types.ts
  - lib/demo.ts
  - lib/profiles.ts
  - lib/practice-storage.mjs
  - lib/data-environment.ts
  - lib/browser-data.ts
  - app/api/profiles/route.ts
  - components/profile-switcher.tsx
  - lib/snapshots.ts
  - lib/snapshot-schema.ts
  - lib/snapshot-types.ts
  - app/api/data/route.ts
  - tools/practice-server.mjs
  - tools/recover-data.ts
  - tools/prepare-app.mjs
  - app/api/state/route.ts
  - lib/http.ts
  - lib/validation.ts
  - components/data-management.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Storage and Profiles"
summary: "Provides Cue2Code's local-first persistence layer, multi-profile filesystem/SQLite isolation, sandbox separation, crash-safe snapshot backup/restore/reset workflows, local-only HTTP security boundaries, and server startup/recovery lifecycle."
---

# Storage and Profiles

> [!abstract] At a glance
> Cue2Code isolates each profile into dedicated local SQLite databases (`practice`, `sandbox`, `aoc`, `diagnostics`) accessed through the async `SqlDatabase` / `StorageProvider` abstraction. Atomic snapshot diffs, recovery journals, generation headers, and loopback HTTP checks guard all state mutations.

## Purpose
Provides Cue2Code's local-first persistence layer, multi-profile filesystem/SQLite isolation, sandbox separation, crash-safe snapshot backup/restore/reset workflows, local-only HTTP security boundaries, and server startup/recovery lifecycle.

## Architecture

```mermaid
flowchart TD
    LIFE[practice-server-lifecycle] --> PROF[profile-registry]
    LIFE --> SNAP[snapshot-export-import]
    PROF --> STORE[sqlite-attempt-store]
    SNAP --> STORE
    SNAP --> PROF
    HTTP[http-and-validation] --> PROF
    UI[data-management-ui] --> SNAP
    UI --> PROF
    STORE --> MEM[ratings-memory-and-prescription]
    STORE --> REC[assessment-and-recording]
    STORE --> COACH[coaching-and-reflection]
    class LIFE,PROF,SNAP,STORE,HTTP,UI,MEM,REC,COACH internal-link;
```

### Components
- [[components/storage-and-profiles/sql-database-adapter|SQL Database Adapter]] — Thin async `SqlDatabase` / `SqlExecutor` contract (`lib/db/types.ts`), local `NodeSqliteAdapter` (`lib/db/node-sqlite.ts`), `AsyncLocalStorage` `StorageProvider` context (`lib/db/context.ts`), and `runSqlDatabaseConformanceSuite` (`lib/db/conformance.ts`).
- [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]] — Async `AttemptStore` (`SqlDatabase` adapter, `attempts`/`events`/`checkpoints`/`historical_evidence`/`library_meta` tables, append-only recording invariants, phase transitions, `LearnerMemory` + `RatingStore` coordination, and `demoProblem`).
- [[components/storage-and-profiles/profile-registry|Profile Registry]] — `practiceHome()` resolution, atomic `profiles.json` registry, per-profile SQLite/backup/AoC path isolation, verified `VACUUM INTO` snapshots/backups, `data-environment` `.generation`/extras, browser state cleanup, `/api/profiles`, and `ProfileSwitcher`.
- [[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]] — SHA-256 sealed JSON snapshots, full event-log replay validation (`validateSnapshot`), dry-run diff previews (`projectOperation`), two-DB atomic apply with `.pending-operation.json` recovery journal (`applyProjected`), and `/api/data`.
- [[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]] — `tools/practice-server.mjs` startup/CLI backup/restore, `tools/recover-data.ts` startup rollback, `tools/prepare-app.mjs` client asset staging, and `/api/state` workspace bootstrap + attempt launch.
- [[components/storage-and-profiles/http-and-validation|HTTP and Validation]] — `localRequest()` localhost/origin/JSON/recovery-journal/generation-header guard and shared `eventSchema`, `problemSchema`, `jobSchema` Zod schemas.
- [[components/storage-and-profiles/data-management-ui|Data Management UI]] — `DataManagement` and `LibraryChoices` UI for snapshot shelf management, selective restore/reset previews, read-only session inspection, and non-default profile deletion.

## Key Files
| File(s) | Role |
| --- | --- |
| `lib/db/types.ts`, `lib/db/node-sqlite.ts`, `lib/db/context.ts`, `lib/db/conformance.ts`, `lib/db/index.ts` | `SqlDatabase` / `SqlExecutor` adapter interface, `openNodeSqlite()`, `withStorageProvider()`, and driver conformance suite |
| `lib/store.ts` | Async `AttemptStore`, `database()`, `store()`, `closeProfileStores()` |
| `lib/types.ts` | Core `Attempt`, `EvidenceEvent`, `Evaluation`, `ReflectionMessage`, `WorkSegment` types |
| `lib/demo.ts` | Standalone `demoProblem` (`local-repeated-reading`) |
| `lib/practice-storage.mjs` | Filesystem layout, `profiles.json` I/O, `snapshot()`, `bootstrapLegacy()`, `dailyBackup()`, `manualBackup()` |
| `lib/profiles.ts` | Multi-profile CRUD, read-only inactive profile summarization, language resolution |
| `lib/data-environment.ts` | `.generation` token, `.pending-operation.json` path, `readExtras()`/`writeExtras()` |
| `lib/browser-data.ts` | Profile-scoped `localStorage` keys and IndexedDB `duoleetcode-recovery` cleanup |
| `lib/snapshots.ts` | Snapshot sealing, legacy import upgrade, `projectOperation()`, `assertIdle()`, `applyProjected()` |
| `lib/snapshot-schema.ts` | Zod schemas + deep replay/memory invariant checker (`validateSnapshot()`) |
| `lib/snapshot-types.ts` | `SnapshotData`, `SnapshotArchive`, `DataOperation`, `browserPreferenceKeys` |
| `lib/http.ts` | `localRequest()`, `json()`, `httpError()`, `failure()` |
| `lib/validation.ts` | `eventSchema`, `problemSchema`, `jobSchema` |
| `app/api/state/route.ts` | `GET /api/state` workspace hydration and `POST /api/state` attempt launch |
| `app/api/profiles/route.ts` | `GET/POST /api/profiles` profile lifecycle and language mutation |
| `app/api/data/route.ts` | `GET/POST /api/data` snapshot shelf, download, preview, and apply |
| `components/profile-switcher.tsx` | `ProfileSwitcher` sidebar/pill menu, Settings card and the Manage profiles dialog |
| `components/data-management.tsx` | `DataManagement` and `LibraryChoices` |
| `tools/practice-server.mjs` | Server runner (`dev`/`start`/`test`) and `backup`/`restore` CLI |
| `tools/recover-data.ts` | Pre-startup crash recovery from `.pending-operation.json` |
| `tools/prepare-app.mjs` | Stages Hunspell, Monaco and six browser runtimes for local and contributor entry points (see [[guides/setup\|Setup]]) |

## Dependencies
- **Internal**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/assessment-and-recording|Assessment and Recording]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]], [[features/advent-of-code-workbench|Advent of Code Workbench]]
- **Concepts**: [[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]
- **Decisions**: [[decisions/chose-local-sqlite-per-profile|Chose Local SQLite per Profile]], [[decisions/chose-async-sql-database-adapter|Chose Async SqlDatabase Adapter over DocumentDB and ORMs]], [[decisions/chose-host-managed-practice-profiles|Chose a Host-Managed Practice Profile Seam]]
- **References**: [[references/imported/IMPLEMENTATION|Implementation Log]], [[references/imported/VALIDATION|Validation Log]]
- **External**: `node:sqlite` (`DatabaseSync` wrapped behind `NodeSqliteAdapter`), `zod`, `idb`, `@mantine/core`, `esbuild`

## API Surface & Guarantees
- **Local-only boundary**: Server binds `127.0.0.1:${C2C_PORT || 4318}`, and every route calls `localRequest(req)` to enforce localhost `Host`, same-origin `Origin`, JSON `Content-Type`, absence of `.pending-operation.json`, and `X-C2C-Data-Generation` freshness on mutations.
- **Profile & Sandbox Isolation**: Each profile gets independent `practice.sqlite`, `sandbox.sqlite`, `aoc.sqlite`, `diagnostics.sqlite`, `backups/`, and `snapshots/`. Practice and sandbox files must never collide (`database()`), sandbox rejects non-demonstration saves, and `validateSnapshot()` forbids personal memory or imported evidence in sandbox libraries.
- **Crash-Safe Mutations**: Dual-database snapshot apply/reset writes `.pending-operation.json` before mutating SQLite or extras; `tools/recover-data.ts` automatically rolls back any interrupted operation before Next.js boots.

## Notes
- `C2C_DATABASE` locks the app to a single database file and disables profile create/switch/rename/delete; `C2C_MODE=test` (`sandboxMode()`) forces all launches into sandbox and disables profile switching and `/api/data`.
- When a request runs inside `withStorageProvider()`, `database()`, `traces()`, and `aocDatabase()` resolve databases via the ambient `StorageProvider` and cache store instances in per-store `WeakMap<SqlDatabase, Store>` maps; outside `withStorageProvider()`, stores fall back to local `openNodeSqlite()` handles cached on `globalThis`. `closeProfileStores()`, `closeProfileTraceStores()`, and `closeProfileAocStores()` must still be awaited before deleting profile directories.

Storage providers can set `includeBundledLearnerData` to false when opening individual learner databases. These practice stores start with empty imported history and coaching memory. Existing stores remove unchanged bundled records on first open under this policy.

A runtime that disables the local registry gets a single active profile summary from its bound practice store. The summary includes the practice language, onboarding status and non-demonstration attempt count. A runtime that also supplies a `PracticeProfileHost` gets the full profile menu: the host lists, creates, selects, renames and removes profiles and binds each one's storage, and the app summarizes and seeds them.
