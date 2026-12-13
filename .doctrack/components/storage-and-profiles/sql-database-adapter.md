---
feature: "[[features/storage-and-profiles]]"
type: component
files:
  - lib/db/types.ts
  - lib/db/node-sqlite.ts
  - lib/db/context.ts
  - lib/db/conformance.ts
  - lib/db/index.ts
last_updated: 2026-12-06
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
  - "[[components/ratings-memory-and-prescription/learner-memory-store|Learner Memory Store]]"
  - "[[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]]"
  - "[[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]]"
  - "[[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]]"
  - "[[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]]"
  - "[[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]]"
related:
  - "[[decisions/chose-async-sql-database-adapter|Chose Async SqlDatabase Adapter over DocumentDB and ORMs]]"
aliases:
  - "SQL Database Adapter"
summary: "Provides the runtime-agnostic async SqlDatabase / SqlExecutor contract, the local node:sqlite implementation (NodeSqliteAdapter), AsyncLocalStorage-scoped StorageProvider multi-tenant resolution,..."
---

# SQL Database Adapter

## Responsibility
Provides the runtime-agnostic async `SqlDatabase` / `SqlExecutor` contract, the local `node:sqlite` implementation (`NodeSqliteAdapter`), `AsyncLocalStorage`-scoped `StorageProvider` multi-tenant resolution, and the reusable driver conformance test suite (`runSqlDatabaseConformanceSuite`).

## Architecture & Core Primitives

```mermaid
flowchart TD
    TYPES[lib/db/types.ts] --> NODE[lib/db/node-sqlite.ts]
    TYPES --> CTX[lib/db/context.ts]
    TYPES --> CONF[lib/db/conformance.ts]
    CTX --> PROV[StorageProvider openDatabase kind]
    NODE --> SQLITE[node:sqlite DatabaseSync]
    CONF --> VERIFY[Tests and External Drivers]
```

## Internal Logic

### Async Query & Transaction Interface (`lib/db/types.ts`)
- **`SqlValue` & `SqlResult`**: Standardized scalar primitives (`string | number | bigint | Uint8Array | null`) and write metadata (`changes`, `lastInsertRowid`).
- **`SqlExecutor`**: Exposes `get<T>(sql, params?)`, `all<T>(sql, params?)`, `run(sql, params?)`, `exec(sql)`, and atomic `batch(statements)` (`Array<{ sql: string; params?: readonly SqlValue[] }>`).
- **`SqlDatabase` extends `SqlExecutor`**: Adds `readonly location: string`, reentrant `transaction<T>(fn: (tx: SqlExecutor) => Promise<T>, options?: SqlTransactionOptions): Promise<T>`, and `close(): Promise<void>`.
- **`DatabaseKind` & `StorageProvider`**: Maps logical database kinds (`"practice" | "diagnostics" | "aoc"`) to `Promise<SqlDatabase>` via `openDatabase(kind)` with optional `scopeId` and `closeScope?(scopeId)`.

### Local `NodeSqliteAdapter` (`lib/db/node-sqlite.ts`)
- **`openNodeSqlite(location, options?)`**: Opens `DatabaseSync` (creating parent directories with `0o700` and database files with `0o600`, configuring `PRAGMA journal_mode=WAL`, `busy_timeout=5000`, and `foreign_keys=ON` unless `readOnly: true`).
- **Transaction Serialization & Reentrant Savepoints**:
  - Top-level `transaction()` calls enqueue behind an internal async mutex (`txQueue`) using `BEGIN IMMEDIATE` (or `BEGIN` when `mode === "read"`).
  - Nested `transaction()` calls automatically create and release/rollback SQLite savepoints (`sp_1`, `sp_2`, ...) inside the active transaction lock.
  - Guards against stale `tx` executor reuse after commit/rollback and clones returned row objects with `structuredClone` / prototype normalization.

### Request-Scoped `StorageProvider` Context (`lib/db/context.ts`)
- **Async Context (`storageContext`)**: Wraps Node's `AsyncLocalStorage<StorageProvider>` (`globalThis` singleton-safe under Next.js HMR).
- **`withStorageProvider(provider, fn)` / `getStorageProvider()` / `requireStorageProvider()`**: Lets custom adapters bind per-scope/per-request databases without mutating process-global state. Stores (`database()`, `traces()`, `aocDatabase()`) check `getStorageProvider()` first and cache store instances in `WeakMap<SqlDatabase, Store>` so concurrent async scopes never share mutable store singletons.
- **`createLocalSqliteStorageProvider(resolveLocation, options?)`**: Convenience provider wrapping `openNodeSqlite()` per `(kind)` with scoped cleanup via `closeScope()`.

### Driver Conformance Suite (`lib/db/conformance.ts`)
- **`runSqlDatabaseConformanceSuite(name, openFn)`**: Shared `node:test` harness verifying CRUD, parameter binding, row cloning, top-level and in-transaction `batch()` atomicity, transaction commit/rollback/stale-handle guards, nested savepoints, concurrent async transaction serialization, foreign keys + `ON DELETE CASCADE`, `json_extract()`, partial unique indexes, FTS5 search, and idempotent `close()`.

## Relationships
- **Part of**: [[features/storage-and-profiles|Storage and Profiles]]
- **Decided in**: [[decisions/chose-async-sql-database-adapter|Chose Async SqlDatabase Adapter over DocumentDB and ORMs]]
- **Used by**: [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]], [[components/ratings-memory-and-prescription/learner-memory-store|Learner Memory Store]], [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]], [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]], [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]], [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]], [[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]]

`StorageProvider.includeBundledLearnerData` controls inclusion of the default profile’s example history and project preferences. Setting it to false opts into cleanup of existing unmodified bundled data.
