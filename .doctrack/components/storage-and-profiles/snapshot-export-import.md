---
feature: "[[features/storage-and-profiles]]"
type: component
files:
  - lib/snapshots.ts
  - app/api/data/diagnostics/route.ts
  - lib/snapshot-schema.ts
  - lib/snapshot-types.ts
  - app/api/data/route.ts
last_updated: 2026-12-11
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/storage-and-profiles/data-management-ui|Data Management UI]]"
  - "[[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]]"
depends_on:
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
  - "[[components/storage-and-profiles/profile-registry|Profile Registry]]"
  - "[[components/storage-and-profiles/http-and-validation|HTTP and Validation]]"
related:
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]"
aliases:
  - "Snapshot Export and Import"
summary: "Provides integrity-verified JSON snapshot creation, legacy practice-export ingestion, deterministic diff/preview projection (restore and reset), crash-safe dual-database mutation with a recovery..."
---

# Snapshot Export and Import

## Responsibility
Provides integrity-verified JSON snapshot creation, legacy practice-export ingestion, deterministic diff/preview projection (`restore` and `reset`), crash-safe dual-database mutation with a recovery journal, and the `/api/data` endpoint.

## Architecture & Apply Flow

```mermaid
sequenceDiagram
    participant UI as data-management-ui
    participant API as /api/data
    participant SNAP as snapshot-export-import
    participant STORE as sqlite-attempt-store
    participant ENV as profile-registry

    UI->>API: POST action=preview
    API->>SNAP: projectOperation(current, source, op)
    SNAP-->>UI: DataPreview (64-hex token, counts, notes)
    UI->>API: POST action=apply (token, confirmation="APPLY")
    API->>SNAP: assertIdle(practice, sandbox)
    API->>SNAP: saveSnapshot(recovery)
    API->>SNAP: assertIdle() + verify fresh token
    API->>SNAP: applyProjected(practice, sandbox, before, projected, journal)
    SNAP->>STORE: practice.transaction(replaceLibrary)
    SNAP->>STORE: sandbox.transaction(replaceLibrary)
    SNAP->>ENV: writeExtras(projected) + advanceGeneration()
    API-->>UI: { ok: true, reloadRequired: true, recoveryId, browser, affectedAttempts }
```

## Internal Logic

### Archive Format & Cryptographic Sealing (`lib/snapshots.ts`, `lib/snapshot-types.ts`)
- **Snapshot Format (`SnapshotArchive`)**: `{ format: "cue2code-snapshot" | "duoleetcode-snapshot", version: 1, id, name, createdAt, profile?, practice: LibraryImage, sandbox: LibraryImage, settings, browser, pagesPreview, sha256 }`.
- **Canonical Hashing**: `canonical(value)` produces deterministic sorted-key JSON (stripping `undefined`), `digest(value)` computes SHA-256 hex, and `sealSnapshot(data)` attaches `sha256`.
- **Dual-Format Parsing (`parseSnapshot()`)**:
  - Upgrades legacy single-library exports (`format: "cue2code-practice" | "duoleetcode-practice"`, `version: 1`, produced by `AttemptStore.exportLibrary()`) into a full `cue2code-snapshot` archive with an empty `sandbox` library.
  - For full snapshots, verifies `sha256 === digest(data)` before running `validateSnapshot()`.
- **Atomic File Storage (`saveSnapshot`, `readSnapshot`, `listSnapshots`)**: Writes `.snapshot-<uuid>` with `flag: "wx"` and `mode: 0o600`, then hard-links via `linkSync` to `<id>.json`. On existing ID, checks `digest` equality before returning or throwing `"A different snapshot already has this ID."`.

### Deep Replay & Memory Validation (`lib/snapshot-schema.ts`)
`validateSnapshot(raw)` parses `snapshotSchema` (Zod) and then verifies cross-record invariants on a `structuredClone`:
- Unique attempt IDs across both `practice` and `sandbox` libraries, and strict separation `!!a.demonstration === (kind === "sandbox")`.
- Full event-log replay per attempt: `a.lastSeq === a.events.length`, contiguous `e.seq === i + 1`, non-decreasing `e.at`, sequential `e.version === ++version` on `edit` events, exact `applyEdits()` match at every checkpoint `seq`, and final `source === a.source` / `version === a.version`.
- Nested validation of `research` bundles, `understanding`, `checks`, `editor` contexts, and `focus` bounds (`startSeq <= endSeq <= a.lastSeq` and `pauseSeq` inside range).
- Memory table consistency: unique IDs, matching `preferenceRevisions` for every active preference, `evidence` identity consistency (`id`, `skill_id`, `attempt_id`), `corrections` referencing existing `evidence`, `uses` receipt consistency, and zero personal memory/imported evidence inside `sandbox`.
- `browserDataSchema` restricts keys via `isBrowserDataKey()` to `browserPreferenceKeys` (`c2c-java-help-width`, `c2c-problem-width`, `duo-editor-height-page`, `c2c-reflection-split`, `c2c-reflection-follow`, `c2c-preferred-language`) and `c2c-reflection-intake-*`.

### Dry-Run Projection & Crash-Safe Apply (`lib/snapshots.ts`, `app/api/data/route.ts`)
- **`projectOperation()` & `projectLibrary()`**: Purely computes `projected` and `DataPreview` (`token = digest({ current, source, operation })`, `counts`, `notes`, `changed`).
  - `attemptMode === "coaching"` on `reset` calls `clearLearning()` (strips `reflection`, `solvingChunks`, `followup`, `learningExit`, `previousLearningExits`, `evaluations`, `annotations`, rotates `evidenceEpoch`, resets `exposure` to `"new"`, preserves code/events/jobs/workSegments).
  - `restoredAttempt()` pauses `active` attempts (or seals expired ones to `"review"`), converts `sending`/`judging` `JudgeJob`s to `"unknown"`, and marks `pending` `javaHelp` as `"failed"`.
  - Maintains `evidence_suppression` when restoring attempts without their skill evidence so `LearnerMemory.indexAttempt()` does not silently regenerate suppressed evidence, respects `forgotten` preference tombstones, and merges `RatingLedgerSnapshot` via `mergeRatingSnapshots()`.
- **`assertIdle(practice, sandbox)`**: Refuses mutation if `globalThis.duoAgentLocks` or `duoReferenceLocks` is non-empty, any attempt is `active` or `paused`, or any judge job is `sending` or `judging`.
- **`applyProjected()`**: Atomically writes the pre-operation `before` snapshot to `.pending-operation.json` (`operationJournal()`), runs `practice.transaction(() => replaceLibrary(...))`, `sandbox.transaction(() => replaceLibrary(...))`, and `writeExtras(projected)`, then deletes the journal. On failure, restores `before` to both databases and extras; if rollback itself throws, the journal stays on disk for startup recovery.
- **`app/api/data/route.ts`**: Local-only (`localRequest(req)`), disabled in `sandboxMode()`, enforces a 64 MB POST payload cap, supports `GET` (list / inspect / attachment download `cue2code-[<slug>-]<id>.json`) and `POST` (`upload`, `current`, `snapshot`, `preview`, `apply`). On `apply`, performs a synchronous second `assertIdle()` + token verification immediately after writing the `"Before <action>"` recovery snapshot (with no `await` between check and `applyProjected()`), calls `advanceGeneration()`, and returns `reloadRequired: true` with `affectedAttempts`.

Diagnostic archive export and restore are available in Settings through `/api/data/diagnostics` and through the standalone command. Settings restore adds missing reports by ID and missing feedback by ID or subject in a single transaction in one diagnostics database. The dry run token verifies the scope, archive checksum, and exact entries to add. SQLite rolls back any partial insertion. The existing library recovery journal still handles operations that change several stores. See [[guides/diagnostic-artifact-rollback|Diagnostic Artifact Compatibility and Rollback]].

## Relationships
- **Part of**: [[features/storage-and-profiles|Storage and Profiles]]
- **Depends on**: [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]], [[components/storage-and-profiles/profile-registry|Profile Registry]], [[components/storage-and-profiles/http-and-validation|HTTP and Validation]]
- **Used by**: [[components/storage-and-profiles/data-management-ui|Data Management UI]], [[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]] (`recover-data.ts`)
- **Cross-feature**: [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] (`mergeRatingSnapshots`, `evidenceFromAttempt`), [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agentSettingsSchema`, `lowSettings`)
- **Concepts**: [[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]
