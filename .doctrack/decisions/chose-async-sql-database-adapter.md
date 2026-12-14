---
feature: "[[features/storage-and-profiles]]"
type: decision
status: accepted
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
related:
  - "[[decisions/chose-local-sqlite-per-profile|Chose Local SQLite Per Profile]]"
  - "[[components/storage-and-profiles/sql-database-adapter|SQL Database Adapter]]"
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
  - "[[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]"
aliases:
  - "Decision: Chose Async SqlDatabase Adapter over DocumentDB and ORMs"
summary: "Introduce a thin, asynchronous SqlDatabase / SqlExecutor interface (lib/db/types.ts) with a local NodeSqliteAdapter (lib/db/node-sqlite.ts), an AsyncLocalStorage-backed StorageProvider injection seam (lib/db/context.ts), and a shared conformance suite (lib/db/conformance.ts), keeping the core repository free of third-party database SDK dependencies."
---

# Decision: Chose Async SqlDatabase Adapter over DocumentDB and ORMs

> [!abstract] At a glance
> Wrapping `node:sqlite` behind the async `SqlDatabase` interface and `AsyncLocalStorage`-backed `StorageProvider` enables per-request multi-tenant isolation while preserving existing SQL queries, FTS5 indexes, and zero third-party SDK dependencies. Pluggable external drivers verify parity via `runSqlDatabaseConformanceSuite`.

## Context

Cue2Code originally bound every persistence store (`AttemptStore`, `LearnerMemory`, `RatingStore`, `TraceStore`, `AiFeedbackStore`, `ReviewFlags`, and `AocStore`) directly to synchronous `node:sqlite` (`DatabaseSync`) prepare/get/all/run calls and global filesystem caches. Decoupling persistence from direct filesystem singletons required an asynchronous, pluggable database abstraction and per-request scope isolation without rewriting SQL queries or breaking local-first CLI/desktop usage.

## Decision

Introduce a thin, asynchronous `SqlDatabase` / `SqlExecutor` interface (`lib/db/types.ts`) with a local `NodeSqliteAdapter` (`lib/db/node-sqlite.ts`), an `AsyncLocalStorage`-backed `StorageProvider` injection seam (`lib/db/context.ts`), and a shared conformance suite (`lib/db/conformance.ts`), keeping the core repository free of third-party database SDK dependencies.

```mermaid
flowchart LR
    STORES[Domain Stores] --> IFACE[SqlDatabase and SqlExecutor]
    CTX[withStorageProvider AsyncLocalStorage] --> IFACE
    IFACE --> NODE[NodeSqliteAdapter node:sqlite]
    IFACE -. custom driver .-> ALT[Pluggable SqlDatabase Drivers]
    class STORES,IFACE,CTX internal-link;
```

## Alternatives Rejected

1. **Migrate to a document or NoSQL store**: Rejected because existing analytics, FTS5 skill evidence search (`skill_evidence_search`), partial unique indexes (`WHERE kind = 'attempt-graded'`), `json_extract` timeline projections, and content-addressed blob deduplication (`aoc_file_blobs`) already rely cleanly on relational SQL + JSON columns.
2. **Adopt a heavy ORM (Prisma / Drizzle)**: Rejected to avoid codegen overhead, bundle bloat, and losing explicit control over reentrant `SAVEPOINT` transactions, `PRAGMA` settings, and zero-dependency Node built-in `node:sqlite`.
3. **Bundle third-party remote database SDKs in this repository**: Rejected so the core package retains zero external database dependencies; external drivers implement `SqlDatabase` and validate against `runSqlDatabaseConformanceSuite()`.

## Consequences

- **Positive**:
  - All core domain stores (`AttemptStore`, `LearnerMemory`, `RatingStore`, `TraceStore`, `AiFeedbackStore`, `ReviewFlags`, `AocStore`) accept an injected `SqlDatabase` or resolve via ambient `StorageProvider`.
  - Concurrent requests run isolated inside `withStorageProvider(provider, fn)` with `WeakMap<SqlDatabase, Store>` caching, zero global path singletons, and zero cross-scope leakage.
  - Alternative `SqlDatabase` drivers can be verified directly via `runSqlDatabaseConformanceSuite()`.
- **Negative / Tradeoffs**:
  - Store methods, routes, tools, and tests transitioned from sync to async (`Promise<T>`), requiring disciplined awaiting (`flush()` in `TraceStore`, `try ... finally` checkpoints in reflection/coaching).
  - Offline/local-disk-only helpers (`lib/practice-storage.mjs`, offline eval tools in `tools/notebook-benchmark-eval.ts`, `lib/eval-suite-store.ts`, `lib/coaching-eval.ts`) intentionally remain synchronous on `DatabaseSync` when reading local `.sqlite` artifacts directly from disk.

