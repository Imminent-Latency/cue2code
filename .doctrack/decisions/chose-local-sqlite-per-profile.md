---
type: decision
status: accepted
date: 2026-12-05
related_features:
  - "[[features/storage-and-profiles]]"
  - "[[features/assessment-and-recording]]"
  - "[[features/ratings-memory-and-prescription]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/diagnostics-feedback-and-reports]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Local SQLite per Profile"
summary: "Use Node's built-in node:sqlite (DatabaseSync) with WAL mode (PRAGMA journal_mode=WAL) and foreign keys (PRAGMA foreign_keys=ON), partitioned into independent SQLite files per profile and domain inside practiceHome() (lib/practice-storage.mjs, lib/profiles.ts, lib/store.ts)."
---

# Decision: Chose Local SQLite per Profile

> [!abstract] At a glance
> Isolating each learner profile into dedicated `node:sqlite` WAL files (`practice`, `sandbox`, `aoc`, and `diagnostics`) guarantees test runs and profile switches cannot touch personal history. Recovery journals (`.pending-operation.json`) and explicit handle closing (`closeProfileStores`) keep cross-file restores atomic.

## Status
**Accepted**

## Context
Cue2Code records high-frequency UTF-16 editor edit events, source checkpoints every 50 sequence numbers, pause/continuation segments, coaching transcripts, FTS5 learner memory, Glicko/FSRS skill ratings, Advent of Code runs, and AI agent traces for a single local learner. We needed a storage architecture that satisfies several strict constraints:
- **Zero cloud setup and strict privacy**: Practice history, learner reflections, and LeetCode problem attempts must stay on the learner's machine without requiring hosted database credentials or network round-trips during timed coding assessments.
- **High-frequency append-only writes with ACID invariants**: Every keystroke batch (`AttemptStore.append()`) runs sequentially with monotonic `seq`, `version`, checkpoint invariants, and cross-table updates (`attempts`, `events`, `checkpoints`, `memory`, `ratings`).
- **Strict sandbox and multi-profile isolation**: Test runs (`C2C_MODE=test`), demo/sandbox launches (`demonstration: true` or `demoProblem`), and secondary learner profiles must never pollute personal practice ratings, `historical_evidence`, or `LearnerMemory`.
- **Crash-safe backups and selective restore**: Learners must be able to take verified daily/manual backups and perform dry-run previewed selective resets/restores without losing active databases on mid-operation failure.

## Decision
Use Node's built-in `node:sqlite` (`DatabaseSync`) with WAL mode (`PRAGMA journal_mode=WAL`) and foreign keys (`PRAGMA foreign_keys=ON`), partitioned into **independent SQLite files per profile and domain** inside `practiceHome()` (`lib/practice-storage.mjs`, `lib/profiles.ts`, `lib/store.ts`):

- **Per-profile directory isolation**: The `"default"` profile lives at `practiceHome()` (`C2C_DATA_DIR`, defaulting to OS application-support/XDG paths), while additional UUID v4 profiles live under `<practiceHome>/profiles/<id>/` with an atomic `profiles.json` registry.
- **Per-domain SQLite files within each profile**:
  - `practice.sqlite` (personal assessed attempts, events, memory, ratings)
  - `sandbox.sqlite` (demonstration/test attempts, zero personal memory or imported evidence)
  - `aoc.sqlite` / `sandbox-aoc.sqlite` (Advent of Code state and workspaces)
  - `diagnostics.sqlite` / `sandbox-diagnostics.sqlite` (agent traces and durable `agent_usage_ledger`)
- **Verified backups and startup recovery**: `tools/practice-server.mjs` schedules verified `VACUUM INTO` daily backups (`dailyBackup()` at launch, +15s, and hourly) and supports non-overwriting `manualBackup()`. Cross-database snapshot operations (`lib/snapshots.ts`) write a `.pending-operation.json` recovery journal so `tools/recover-data.ts` automatically rolls back interrupted mutations before Next.js boots.
- **Environment locks for tests and CI**: `C2C_MODE=test` routes all launches to `sandbox.sqlite`, skips recovery/backups of personal DBs, and disables profile switching and `/api/data`; `C2C_DATABASE` locks to an explicit file override for isolated verification.

```mermaid
flowchart TD
    PROF[profile-registry] --> PRAC[sqlite-attempt-store]
    PROF --> SAND[sandbox-sqlite]
    PROF --> AOC[aoc-disk-workspace-and-store]
    PROF --> DIAG[agent-traces-and-workflow-graph]
    SNAP[snapshot-export-import] --> PRAC
    SNAP --> SAND
    LIFE[practice-server-lifecycle] --> SNAP
    LIFE --> PROF
    class PROF,PRAC,AOC,DIAG,SNAP,LIFE internal-link;
```

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|-------------|------|------|--------------|
| Hosted cloud database (Postgres / Supabase / Firebase) | Multi-device sync out of the box; managed backups | Requires user accounts, hosting credentials, and network latency; risks leaking personal coaching transcripts and violates local-only security model | Violates Cue2Code's local-first privacy invariant and adds operational friction for a single-learner workbench |
| Shared single SQLite file with `profile_id` / `is_sandbox` columns | Simpler connection management; single file to back up | Risk of query-level bugs leaking sandbox/test data into personal ratings or memory; `VACUUM INTO` backups and per-profile deletion/reset require row-level filtering instead of file-level isolation; concurrent test suites risk locking the personal DB | File-level isolation guarantees `database("practice")` and `database("sandbox")` never collide and makes profile deletion, `C2C_MODE=test` sandboxing, and verified backups trivial and airtight |
| Browser-only persistence (IndexedDB / OPFS) | No server filesystem access needed | Server-side Node agents (Codex/ACP), CLI eval runners, and `tools/practice-server.mjs` backups cannot read/write browser storage directly; harder to inspect with standard SQLite tooling | Server-side agent harnesses, FTS5 learner memory, and automated backup/restore CLIs require direct Node filesystem access (IndexedDB `duoleetcode-recovery` is retained only as a browser crash buffer) |
| Third-party native SQLite addon (`better-sqlite3`) | Mature synchronous API | Requires native C++ compilation (`node-gyp`) across macOS/Linux Node upgrades | Node's built-in `node:sqlite` (`DatabaseSync`) provides zero-dependency synchronous SQLite with `VACUUM INTO` and WAL support |

## Consequences
- **Strong isolation and safety**: `database()` in `lib/store.ts` asserts that practice and sandbox never resolve to the same file, `C2C_MODE=test` cannot mutate personal profiles, and `diagnostics.sqlite` trace expiry/clearing never affects `practice.sqlite` attempts or ratings.
- **Atomic cross-file coordination required**: Because `practice.sqlite`, `sandbox.sqlite`, and profile extras (`agent-settings-store`, `pages-import-preview.json`) live in separate files, `/api/data` snapshot applies require two-phase commit protection via `.pending-operation.json`, `.generation` tokens (`X-C2C-Data-Generation`), and `tools/recover-data.ts` startup rollback.
- **Process-local store cache**: When running without an explicit `StorageProvider`, `globalThis.duoPracticeStores` caches open `AttemptStore` instances per profile path; profile deletion, restore, and Next.js HMR must explicitly await `closeProfileStores()` (plus `closeProfileTraceStores()` and `closeProfileAocStores()`) before replacing or deleting underlying SQLite files. (Note: `[[decisions/chose-async-sql-database-adapter]]` layers an async `SqlDatabase` + `StorageProvider` adapter over `node:sqlite` for clean per-scope and custom driver pluggability.)

## Related Documentation
- [[decisions/chose-async-sql-database-adapter|Chose Async SqlDatabase Adapter over DocumentDB and ORMs]]
- [[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]
- [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]
- [[components/storage-and-profiles/profile-registry|Profile Registry]]
- [[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]]
- [[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]]
- [[references/imported/IMPLEMENTATION|Implementation Log]]
