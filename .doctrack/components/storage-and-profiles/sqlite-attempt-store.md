---
feature: "[[features/storage-and-profiles]]"
type: component
files:
  - lib/store.ts
  - lib/types.ts
  - lib/demo.ts
last_updated: 2026-12-29
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]]"
  - "[[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]]"
depends_on:
  - "[[components/storage-and-profiles/sql-database-adapter|SQL Database Adapter]]"
  - "[[components/storage-and-profiles/profile-registry|Profile Registry]]"
related:
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
  - "[[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]"
  - "[[decisions/chose-local-sqlite-per-profile|Chose Local SQLite per Profile]]"
  - "[[decisions/chose-async-sql-database-adapter|Chose Async SqlDatabase Adapter over DocumentDB and ORMs]]"
aliases:
  - "SQLite Attempt Store"
summary: "Owns the core Attempt domain schema, local-first SQLite persistence (AttemptStore), append-only event/checkpoint recording invariants, phase transitions, sandbox isolation, and the standalone local demoProblem fixture."
---

# SQLite Attempt Store

> [!abstract] At a glance
> `AttemptStore` persists attempts, append-only recording events, and 50-seq source checkpoints over `SqlDatabase`, coordinating `LearnerMemory`, `RatingStore`, deadline expiration, and sandbox separation. SQL summary projections return attempt lists cleanly while `demoProblem` enables offline test sessions.

## Responsibility
Owns the core `Attempt` domain schema, local-first SQLite persistence (`AttemptStore`), append-only event/checkpoint recording invariants, phase transitions, sandbox isolation, and the standalone local `demoProblem` fixture.

## Architecture & Storage Layout

```mermaid
flowchart TD
    STORE[sqlite-attempt-store] --> PROF[profile-registry]
    STORE --> SNAP[snapshot-export-import]
    STORE --> MEM[ratings-memory-and-prescription]
    STORE --> REC[assessment-and-recording]
    STORE --> COACH[coaching-and-reflection]
    class STORE,PROF,SNAP,MEM,REC,COACH internal-link;
```

`AttemptStore` (`lib/store.ts`) operates asynchronously over the pluggable `SqlDatabase` interface (`lib/db/`), backed locally by `openNodeSqlite()` (`NodeSqliteAdapter` over `node:sqlite` with WAL mode, `0o700` dirs, `0o600` files, and `PRAGMA foreign_keys=ON`). Callers should construct via `await AttemptStore.open(locationOrDb, isSandbox, opts)` (which also supports direct `SqlDatabase` injection) or lazily await `ready()` before executing queries.

### Core Tables & Schema Versioning (`PRAGMA user_version = 4`)
- `attempts(id TEXT PRIMARY KEY, data TEXT NOT NULL)`: Stores JSON-serialized `Attempt` objects with `events` and `checkpoints` stripped out (`const { events, checkpoints, ...data } = a` in `save()`).
- `events(attempt_id TEXT NOT NULL REFERENCES attempts(id), seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(attempt_id, seq))`: Append-only `EvidenceEvent` rows.
- `checkpoints(attempt_id TEXT NOT NULL REFERENCES attempts(id), seq INTEGER NOT NULL, source TEXT NOT NULL, PRIMARY KEY(attempt_id, seq))`: Full `source` snapshots written every `50` sequence numbers (`seq % 50 === 0`).
- `historical_evidence(id TEXT PRIMARY KEY, data TEXT NOT NULL)`: Imported/seeded prior practice rows; only populated with `historySeed` on initial creation when `!isSandbox && !isNonDefaultProfileFile`, guarded by `library_meta(key='seeded')`.
- `library_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)`: Metadata KV store (e.g., `'seeded'`).
- JSON-extract indexes (`user_version >= 1`): `attempts_created` on `json_extract(data, '$.createdAt') DESC` and `attempts_problem` on `json_extract(data, '$.problem.titleSlug')`.
- Sub-stores share the same `SqlDatabase`: `this.memory = new LearnerMemory(this.db, isSandbox)` and `this.ratings = new RatingStore(this.db, isSandbox)`. Databases with `user_version < 3` re-index `this.imported()` and `this.records()` into `LearnerMemory`, then bump `PRAGMA user_version = 4`. Databases with `user_version > 4` throw `"This practice database requires a newer app version."`.

The attempt summary query orders continuation dates by their original work segment position before aggregating them.

## Internal Logic

### Phase State Machine & Recording Invariants

```mermaid
stateDiagram-v2
    [*] --> active : create()
    active --> paused : transition("pause")
    paused --> active : transition("resume")
    active --> review : transition("finish") or expire()
    paused --> review : transition("finish")
    review --> learn : transition("learn")
    learn --> complete : transition("complete")
    learn --> review : transition("reflect")
    complete --> review : transition("reflect")
    complete --> learn : transition("learn")
```

- **Creation (`create()`)**: Forces `demonstration ||= this.isSandbox`, enriches `problem.supportCode[language]` via `analyzeLeetCodeSupport`, derives prior exposure only from previous non-demonstration attempts with `exposureSource === "reported"`, computes `provisionalDomain` and `baseDiff`/`standardMinutes`, and atomically saves the `Attempt` plus calls `this.ratings.recordLaunch(...)` inside `SAVEPOINT create_attempt`.
- **Event Appending (`append()`)**: Runs in `transaction()` (`BEGIN IMMEDIATE ... COMMIT`).
  - Re-sent events with `e.seq <= a.lastSeq` are idempotently ignored if `sameEvent(existing, e)` matches; otherwise throws `"Conflicting recording event. Reload to recover this attempt."`.
  - Rejects new events when `a.sealed` is true, when `e.seq !== seq + 1`, or when `e.at` falls outside `[a.createdAt, a.endedAt ?? (paused ? now : a.deadline)]`, exceeds `now + 5000`, or goes backwards relative to the last event.
  - For `type === "edit"`: rejects edits inside open/covering pauses (`a.pauses`), enforces `e.version === version + 1`, applies edits via `applyEdits()`, and caps `source.length` at `200,000` chars.
  - Calls `applyPauseEvent(a, e)`, inserts into `events`, writes `checkpoints` every 50 `seq`, updates `a.source`/`a.version`/`a.lastSeq`, and saves via `SAVEPOINT save_attempt` (which also calls `this.memory.indexAttempt(a)` and recomputes `a.workSegments = workSegments(a)`).
- **Expiration & Transitions**: `get(id, now)` and `list()`/`history()` call `expire(a, now)`, auto-moving `active` attempts with `now >= a.deadline` into `review` with `endedAt = a.deadline`. `transition()` handles `pause`, `resume` (extending `deadline` by pause duration), `finish` (sealing and setting `endedAt = Math.min(now, a.deadline)`), `seal`, `reflect`, `learn` (preserving `learningExit` into `previousLearningExits` when re-opening from `complete`), and `complete` (gated by `canTransitionToComplete(a)` before calling `closeLearning`).
- **Locked Changes (`update(id, change)`)**: Reads, changes and saves one attempt in a single write transaction. Use it, or `transaction()`, for any change to an attempt that is still recording. `save()` writes the whole record, so saving a copy that was read outside the lock can move `lastSeq` behind the stored events. The next `append()` then fails with `UNIQUE constraint failed: events.attempt_id, events.seq`. `expire()` rereads under the lock for the same reason.
- **Continuations & Exposure**: `recordContinuation()` appends idempotent `WorkContinuation` entries to `workSegments` after `endedAt` is set. `setExposure()` records learner-reported familiarity (`"new" | "revisit" | "solved"`) in post-assessment phases.
- **Snapshot Export**: `exportLibrary(profile?)` runs inside a single `db.transaction(..., { mode: "read" })` snapshot, excluding `demonstration` attempts, and emits `{ format: "cue2code-practice", version: 1, exportedAt, profile?, attempts, importedEvidence, learnerMemory, ratings }`.

### Global Store Cache, Tenant Scoping & Sandbox Isolation
- When `getStorageProvider()` is active (`withStorageProvider`), `database(kind)` awaits `provider.openDatabase(kind)` and caches `AttemptStore` in a `WeakMap<SqlDatabase, AttemptStore>`, isolating concurrent async scopes per tenant.
- Outside an explicit `StorageProvider`, `globalThis.duoPracticeStores` caches `AttemptStore` instances keyed by `("sandbox:" | "practice:") + filename`, evicting stale HMR prototypes automatically.
- `await database(kind = "practice")` enforces that practice and sandbox never resolve to the same local file (`practiceFile()` vs `sandboxFile()`).
- `await store(id?)` returns the primary store unless `id` is missing from primary and exists in the sandbox store (skipped when `sandboxMode()` is active).
- `await closeProfileStores(profileId)` closes and removes both `practice:` and `sandbox:` handles for a given profile ID before profile deletion or restore.

### Summary reads
- `list()` uses SQL projections for attempts, including the last submit verdict, latest available evidence gap, and continuation dates. If a summary is overdue, the store rereads active candidates in the write transaction before applying expiry.
- `/api/state` shares its already-loaded practice history with the rating profile builder. Replay hydration still reads the attempt row, ordered events, and checkpoints.
- Profile counters use a shared SQL count, and prescription cache validation uses the newest attempt timestamp and consumed prescription IDs from `practicePrescriptionUsage()`. These scalar reads never hydrate bodies or expire attempts. State and attempt reads still handle expiry.
- Practice history and practice exports filter out demonstrations before transferring attempt rows. Full library snapshots still include the records belonging to the selected database.
- [[guides/storage-baseline|Storage Inventory and Baseline]] includes the benchmark and portability inventory.

## Key Types & Fixtures
- `lib/types.ts`: Defines `Phase`, `Exposure`, `Edit`, `EditorSelection`, `EditorContextDraft`, `EditorChatContext`, `EvidenceEvent`, `JavaHelp`, `Problem`, `JudgeJob`, `Finding`, `Moment`, `Evaluation`, `Annotation`, `Followup`, `Understanding`, `CoachingMessage`, `ReplayFocus`, `ReflectionCheck`, `ReflectionMessage`, `ReflectionIntake`, `LearningExit`, `WorkContinuation`, `WorkSegment`, `PendingReflectionDraft`, `Attempt`, and `AttemptSummary` (`list()`'s SQL projection also emits optional `coachingDeferred`, `checkInSettled`, and `remainingMs` without exposing `deadline` or hydrating attempt rows so client sidebar resolution stays accurate).
- `lib/demo.ts`: Exports `demoProblem` (`questionId: "demo"`, `questionFrontendId: "LAB"`, `title: "First repeated reading"`, `titleSlug: "local-repeated-reading"`, `"Easy"`) with Java/C++ starters for offline/unauthenticated sandbox verification without touching LeetCode or learner progress.

## Relationships
- **Depends on**: [[components/storage-and-profiles/sql-database-adapter|SQL Database Adapter]] (`SqlDatabase`, `withStorageProvider`), [[components/storage-and-profiles/profile-registry|Profile Registry]] for `practiceFile`, `sandboxFile`, `activeProfileId`, and `sandboxMode`

A provider can disable bundled learner data. Store initialization records the one-time cleanup in the same transaction as the memory schema. Concurrent requests for a provider database await its initialization.
