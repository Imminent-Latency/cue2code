---
feature: "[[features/storage-and-profiles]]"
type: component
files:
  - tools/practice-server.mjs
  - tools/recover-data.ts
  - tools/prepare-app.mjs
  - app/api/state/route.ts
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
  - "[[components/storage-and-profiles/profile-registry|Profile Registry]]"
  - "[[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]]"
  - "[[components/storage-and-profiles/http-and-validation|HTTP and Validation]]"
related:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
  - "[[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]"
aliases:
  - "Practice Server Lifecycle"
summary: "Orchestrates local-first startup, crash recovery, legacy SQLite separation, periodic verified backups, CLI backup/restore, static browser runtime, editor and spellchecker asset staging, and the..."
---

# Practice Server Lifecycle

## Responsibility
Orchestrates local-first startup, crash recovery, legacy SQLite separation, periodic verified backups, CLI backup/restore, static browser runtime, editor and spellchecker asset staging, and the `/api/state` workspace bootstrap and attempt-launch endpoint.

## Startup & Recovery Sequence

```mermaid
sequenceDiagram
    participant CLI as practice-server-lifecycle
    participant REC as recover-data
    participant STOR as profile-registry
    participant NEXT as Next.js (127.0.0.1:4318)
    participant API as /api/state

    CLI->>REC: spawnSync tsx tools/recover-data.ts
    REC->>STOR: check .pending-operation.json per profile
    REC-->>CLI: exit 0 (restored or clean)
    CLI->>STOR: bootstrapLegacy(.local/duoleetcode.sqlite)
    CLI->>STOR: dailyBackup()
    CLI->>NEXT: spawn next dev/start (C2C_MODE=practice|test)
    Note over CLI,NEXT: Periodic dailyBackup at +15s and every 60m
    NEXT->>API: GET /api/state (hydrate workspace)
    NEXT->>API: POST /api/state (launch practice or sandbox attempt)
```

## Internal Logic

### Local and contributor entry points

`npm run local` installs the lockfile (including build-time dependencies), stages assets during the production build and invokes `npm start`. An unbuilt checkout directs `npm start` to the local bootstrap before recovery. The launcher prints the browser URL and absolute unpacked-extension path. `npm run setup:dev` installs and stages the same assets and typechecks the checkout. See [[guides/setup|Local Setup]] and [[guides/development|Contributor Development]].

### Server Launcher & CLI (`tools/practice-server.mjs`)
- **Practice/Dev/Test Server**:
  - Determines `testing = command === "test" || process.env.C2C_MODE === "test"`.
  - In practice mode (`!testing`), runs `tools/recover-data.ts` synchronously via `tsx` (aborting startup on non-zero exit), migrates `.local/duoleetcode.sqlite` via `bootstrapLegacy()`, and takes an initial `dailyBackup()`. Test mode skips recovery, migration, and backups so test runs never touch personal databases.
  - Spawns Next.js (`start` or `dev`) bound exclusively to `127.0.0.1` on `process.env.C2C_PORT || "4318"` with `C2C_MODE` set to `"test"` or `"practice"`.
  - Schedules `dailyBackup()` 15 seconds after launch and hourly (`60 * 60 * 1000` ms), forwarding `SIGINT` and `SIGTERM` to Next.js.
- **`backup` Subcommand**: Invokes `manualBackup()` and logs the verified SQLite backup path.
- **`restore <SNAPSHOT> <NEW_DATABASE>` Subcommand**: Resolves `protectedFiles` (`practiceFile()`, `sandboxFile()`, and every registered profile's `practiceFileFor`/`sandboxFileFor`), refuses to overwrite any live database, and writes a verified copy via `snapshot(source, target)`.

### Startup Crash Recovery (`tools/recover-data.ts`)
- Scans either the `C2C_DATABASE` override or every profile in `readProfileRegistry().profiles`.
- When `operationJournal(profile.id)` (`.pending-operation.json`) exists, parses and validates the pre-operation `SnapshotArchive` (`parseSnapshot()`), opens both `practice` and `sandbox` `AttemptStore` instances, restores `before.practice` and `before.sandbox` inside `transaction(() => replaceLibrary(...))`, restores `writeExtras(before, profileId)`, calls `advanceGeneration(profileId)`, deletes the journal, and closes both SQLite handles.

### Static Asset Staging (`tools/prepare-app.mjs`)
Stages client-side assets into `public/` prior to build/dev:
- Copies English Hunspell dictionary files (`index.aff`, `index.dic`, `license`) from `dictionary-en` to `public/spell/`.
- Bundles `lib/spelling-worker.ts` with `esbuild` (`platform: "browser"`, `format: "iife"`, `minify: true`) to `public/spell/worker.js`.
- Stages the six language runtimes and bundles their workers into `public/runtimes/`. On the first run it extracts Python source from a checksum-pinned sortedcontainers wheel using Node. It stages the versioned Java bundle and the pinned Rust release. See [[decisions/version-java-lsp-for-local-setup|Version the Java browser bundle]].
- Recursively copies `node_modules/monaco-editor/min/vs` to `public/monaco/vs`.

### Workspace State & Attempt Creation API (`app/api/state/route.ts`)
- **`GET /api/state`**: Guarded by `localRequest(req)`. Loads `practice` (`database()`) and `sandbox` (`sandboxMode() ? [] : database("sandbox").list()`), returning `attempts` (sorted newest first), `sandboxMode`, `defaultLanguage`, `profiles` (`listProfiles()`), `importedHistory`, `recommendation`, `ratings` (`buildRatingProfile(practice)`), `insights` (`buildPracticeInsights(history)`), `skills` (strengths labeled `"explained in reflection"` vs `"observed"`), `followups` (outcome, reflection check counts, `learningExit`), and `serverTime`.
- **`POST /api/state`**: Guarded by `localRequest(req)`. Validates `problemSchema`, `budgetMs` (60,000–5,400,000 ms), `demonstration`, `language`, `prescriptionId`, `selectionSpoilerRevealed`, and `isPremium`.
  - Routes to `"sandbox"` if `sandboxMode() || body.demonstration || body.problem.titleSlug === demoProblem.titleSlug`.
  - Enforces `nextAssessmentGate(target.history())` for practice (or checks for active/paused attempts in sandbox) and rejects `body.problem.locked`.
  - If `prescriptionId` is provided in practice mode, resolves it against `listSavedPrescriptionsById(target)` via `resolveLaunchPrescription()` (throwing HTTP `409` via `httpError()` on conflict), merges prescribed `supportCode`, computes `isManualTimeboxRated()`, and creates the attempt via `target.create(...)`.

## Relationships
- **Part of**: [[features/storage-and-profiles|Storage and Profiles]]
- **Depends on**: [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]], [[components/storage-and-profiles/profile-registry|Profile Registry]], [[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]], [[components/storage-and-profiles/http-and-validation|HTTP and Validation]]
- **Cross-feature**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/assessment-and-recording|Assessment and Recording]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]
- **Concepts**: [[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]
