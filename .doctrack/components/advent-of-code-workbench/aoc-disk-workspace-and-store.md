---
feature: "[[features/advent-of-code-workbench]]"
type: component
files:
  - lib/aoc-types.ts
  - lib/aoc-project.ts
  - lib/aoc-workspace.ts
  - lib/db-project-fs.ts
  - lib/aoc-store.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/advent-of-code-workbench/aoc-api-routes|AoC API Routes]]"
  - "[[components/advent-of-code-workbench/aoc-local-runner|AoC Local Runner]]"
  - "[[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]"
depends_on:
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
aliases:
  - "AoC Disk Workspace and Store"
summary: "Defines the Advent of Code domain types, submission guardrails, multi-file project helpers, per-day/per-language real-disk workspace filesystem (day01/java, day01/cpp), and the SQLite-backed AocStore managing day state, content-addressed code snapshots, session telemetry, activity events, and solved solutions."
---

# AoC Disk Workspace and Store

> [!abstract] At a glance
> Owns Advent of Code domain types, submission guardrails (`computeSubmissionGuardrails`), per-day disk workspaces (`day01/java`, `day01/cpp`), and the SQLite `AocStore` with SHA-256 code snapshots and session telemetry. Open this note when working on disk path safety, SQLite schema tables, or submission validation.

## Responsibility
Defines the Advent of Code domain types, submission guardrails, multi-file project helpers, per-day/per-language real-disk workspace filesystem (`day01/java`, `day01/cpp`), and the SQLite-backed `AocStore` managing day state, content-addressed code snapshots, session telemetry, activity events, and solved solutions.

## Architecture & Key Symbols

### `lib/aoc-types.ts` — Domain Types, Calendar Defaults & Submission Guardrails
- **Constants & Calendar Defaults**:
  - `AOC_YEAR = 2026`, `AOC_DEFAULT_DAYS = 12` (calendar supports days `1..25` in validation/routing while defaulting to 12 days).
  - `defaultAocCalendar(now?)`: Computes unlock status for days `1..12` at midnight EST (`2026-12-DDT05:00:00Z`) and populates `nextUnlockDay` and `nextUnlockEtaSeconds`.
- **Core Records**:
  - `AocCalendar` / `AocCalendarDay`: Sign-in state, username, `totalStars`, `totalDays`, per-day `unlocked` and `stars: 0 | 1 | 2`.
  - `AocDayRecord`: Year, day, `title`, `part1Html`, `part2Html?`, `stars`, `solvedAnswers: { part1?, part2? }`, `examples: AocExampleCase[]`, `puzzleInput?`, `puzzleInputSource?: "bridge" | "manual"`, `activeLanguage`, `activePart: 1 | 2`, `entryFiles?: { java?, cpp? }`, `sources`, `runs` (capped at `MAX_STORED_RUNS = 20`), `submissions`, `help`.
  - `AocDaySummary`: Dashboard summary row (`day`, `title`, `stars`, `hasPart2`, `hasInput`, `hasCode`, `runCount`, `lastLanguage?`).
  - `AocRunResult` (`AocRunStatus`: `"ok" | "compile-error" | "runtime-error" | "timeout"`), `AocSubmission` (`AocSubmissionVerdict`: `"correct" | "wrong" | "too-low" | "too-high" | "rate-limited" | "already-solved" | "unknown"`), `AocHelpEntry` (links `threadId?`, `research?: ResearchBundle`, `editor?: EditorChatContext`, `snapshotId?`, `sessionId?`).
  - `AocToolchainStatus` (`AocJavaToolchainInfo`, `AocCppToolchainInfo` targeting `"c++23"`).
- **Telemetry & Snapshot Types**:
  - `AocActivityEventKind`: `"problem-opened" | "problem-left" | "run" | "test-run" | "examples-saved" | "help-asked" | "help-answered" | "help-failed" | "help-cleared" | "submission" | "solution-captured" | "workspace-reset"`.
  - `AocSessionLeaveReason`: `"navigate-back" | "switch-day" | "unmount" | "pagehide"`.
  - `AocSnapshotMeta`, `AocHydratedSnapshot`, `AocSessionRecord`, `AocSolutionRecord`, `AocActivityEvent`, `AocActivitySummary`.
- **Submission Guardrails (`computeSubmissionGuardrails`)**:
  - Evaluates `submissions` for a given `part` against `candidateAnswer` and `solvedAnswer`:
    - Blocks if `alreadySolved` (`solvedAnswer !== undefined` or prior `"correct"` / `"already-solved"` verdict).
    - Blocks empty answers, multiline answers, or answers `> 500` chars.
    - Enforces active rate-limit cooldown (`cooldownRemainingSec` computed from latest `"rate-limited"` submission's `submittedAt + waitSeconds * 1000`).
    - Blocks exact duplicate failed guesses (`alreadyTried` against `"wrong"`, `"too-low"`, `"too-high"`).
    - Tracks integer `BigInt` bounds (`minExclusive` from `"too-low"`, `maxExclusive` from `"too-high"`) and blocks `outOfBounds` numeric candidates (`candidateNum <= minExclusive` or `candidateNum >= maxExclusive`).

### `lib/aoc-project.ts` — Multi-File Project Helpers & Entry Discovery
Re-exports `buildFileTree`, `normalizeProjectPath`, and `AocTreeNode` (`FileTreeNode`) from `lib/file-tree.ts`.
- **Limits & Naming**: `MAX_PROJECT_FILES = 200`, `MAX_FILE_BYTES = 2_000_000`, `dayFolderName(day)` (`day01`..`day25`), `defaultEntryPath(language)` (`"src/Main.java"` or `"src/main.cpp"`).
- **Starter Generators**: `dayStarterFile(language, day)` ("src/Main.java" / "src/main.cpp") and `starterFileContent(language, rawFilePath)` (infers Java `package` from `src/...` subdirectories, generates `#pragma once` headers, C++ `main` vs helper headers/sources).
- **Code Inspection (comment/string-stripped)**:
  - `inferJavaMainClass(filePath, source)`: Extracts `package` + `public class|record|interface|enum` name (falling back to filename stem).
  - `hasJavaRunnableMethod(source)`, `hasCppMainFunction(source)`, `hasCppRunnableEntry(source)`: Detect `main(`, `part1(`, or `part2(`.
  - `listRunnableEntries(language, files)`: Ranks runnable files ("src/Main.java" / "src/main.cpp" first, then `src/` files, then `main.*` basenames, then lexicographical).
  - `selectCppCompileSources(entryPath, files)`: Always includes `entryPath` plus all other ".cpp"/".cc"/".cxx" files in sorted order that do NOT define their own `main()` (preventing duplicate `main` symbol linker errors).
  - `parseShellArgs(raw)`: Shell-free argument tokenizer supporting whitespace, `'...'`, `"..."`, and `\` escapes.
  - `editorLanguageForPath(filePath, fallback)`: Maps extensions to Monaco language IDs and `supportsLsp`.

### `lib/aoc-workspace.ts` — Real-Disk Per-Day Workspaces
Manages the on-disk directory layout under `aocWorkspacesRoot()` (`<rootBase>/<year>/dayNN/<language>/`, e.g. `2026/day01/java/` and `2026/day01/cpp/`).
- **Security & Path Traversal**: `resolveSafeWorkspacePath(projectDir, rawPath)` normalizes via `normalizeProjectPath` and verifies `abs === root || abs.startsWith(root + path.sep)`; `assertNoFileAncestor` prevents creating paths under an existing file; `deleteWorkspacePath` blocks deleting the workspace root.
- **Directory Walking (`readWorkspaceSnapshot`)**: Recursively reads directories (skipping `.DS_Store`, `.git`, `.cue2code`, `node_modules`, symlinks, `.class` files, files `> MAX_FILE_BYTES`, and NUL-byte binary files) into sorted `files` and `folders` records.
- **Initialization & Legacy Migration (`ensureDayWorkspace`)**:
  - When uninitialized (`!alreadyInitialized`) and no non-`input.txt` files exist on disk, populates `src/` from `legacyCustomFiles` (mapping legacy "dayNN/Solution.java" or "dayNN/main.cpp" into `src/` via `mapLegacyFilePath`) or writes `dayStarterFile`, plus `input.txt`.
  - If already initialized or files exist, backfills empty/missing `input.txt` when `puzzleInput` is provided.
- **CRUD & Helpers**: `syncPuzzleInputToWorkspace`, `writeWorkspaceFile`, `createWorkspaceFile`, `createWorkspaceFolder`, `renameWorkspacePath` (blocks moving a folder inside itself), `deleteWorkspacePath`, `resetWorkspaceStarter`, `workspaceHasCustomCode`.

### `lib/aoc-store.ts` — Async SQLite Persistence, Snapshots & Activity Telemetry
`AocStore` operates asynchronously over the `SqlDatabase` adapter (`lib/db/`), via `await AocStore.open(locationOrDb?)` (or lazy `ready()`), backed locally by `openNodeSqlite()` with WAL mode, foreign keys, and `0o700`/`0o600` file permissions. Uses reentrant `db.transaction()` instead of manual savepoint tracking, batches `aoc_file_blobs` writes (`captureWorkspaceSnapshotInTx()`), and fetches hydrated blobs without N+1 queries (`getSnapshot()`). When `getStorageProvider()` is active, `await aocDatabase()` caches instances in `WeakMap<SqlDatabase, AocStore>`; otherwise caches on `globalThis.duoAocStores` with `await closeProfileAocStores(profileId)` cleanup. When `aocWorkspaces` is disabled, `AocStore` delegates multi-file CRUD to `lib/db-project-fs.ts` (`aoc_project_files`, `aoc_project_folders` keyed with `dayNN/` prefixes) while keeping `input.txt` strictly client-side (zero-verbatim policy). (Pure disk workspace helpers `projectDirFor` and synchronous `getProject` fallback remain synchronous.)
- **SQLite Schema**:
  - `aoc_meta(key, value)` — stores `calendar:<year>` JSON, `ws-init:<year>:<day>:<language>` disk migration flags, and `db-init:<year>:<day>:<language>` DB project seeding flags.
  - `aoc_days(year, day, data)` — JSON-serialized `AocDayRecord`.
  - `aoc_project_files`, `aoc_project_folders` — virtual project tree tables (`dayNN/...` prefixed paths) supporting full multi-file CRUD via `lib/db-project-fs.ts` when `aocWorkspaces` is disabled, as well as legacy migration inspection in `ensureProjectForDay`.
  - `aoc_file_blobs(sha256, content, bytes, created_at)` — deduplicated file content blobs.
  - `aoc_snapshots(id, year, day, language, manifest_sha256, manifest_json, file_count, code_files, code_lines, code_bytes, has_custom_code, created_at)` — content-addressed workspace snapshots (`UNIQUE(year, day, language, manifest_sha256)`).
  - `aoc_sessions(id, year, day, opened_at, left_at, last_seen_at, elapsed_ms, active_ms, open_language, leave_language, open_part, leave_part, open_stars, leave_stars, open_snapshot_id, leave_snapshot_id, leave_reason)` — per-visit timing and state transitions.
  - `aoc_solutions(id, year, day, part, language, entry_path, answer, submission_id, session_id, snapshot_id, captured_at)` — verified solved snapshots.
  - `aoc_activity_events(id, year, day, part, language, kind, session_id, entity_id, snapshot_id, occurred_at, payload_json)` — append-only event log (truncates run stdout/stderr/compileError at `MAX_EVENT_TEXT_CHARS = 32_768`).
- **Key Workflows**:
  - `ensureProjectForDay(day, language, year)`: Performs one-time migration from legacy `aoc_project_files` / `aoc_days.sources` into disk workspace (`ws-init:*` flag), syncs `entryFiles[language]`, and returns `AocProjectSnapshot`.
  - `putProjectFile` / `renameProjectPath` / `resetDayStarter`: Mirror `input.txt` edits back to `aoc_days.puzzleInput`, update `entryFiles[language]` on rename, and capture a pre-reset snapshot + `"workspace-reset"` event on reset.
  - `captureWorkspaceSnapshot` / `getSnapshot`: Hashes each disk file into `aoc_file_blobs`, computes `manifestSha256`, deduplicates `aoc_snapshots`, and hydrates file trees back by SHA-256.
  - `appendRuns`, `recordSubmission`, `upsertHelp`, `markPendingHelpStopped`, `clearHelp`: Persist domain records, auto-capture workspace snapshots, emit activity events (`"run"`, `"test-run"`, `"submission"`, `"solution-captured"`, `"help-asked"`, `"help-answered"`, `"help-failed"`, `"help-cleared"`), and advance `stars` / `activePart` on `"correct"` Part 1 submissions.
  - `openSession`, `pauseSession`, `leaveSession`, `listSessions`, `listSolutions`, `listActivityEvents`, `getActivitySummary`: Full visit-level telemetry and aggregate reporting.

## Internal Logic

```mermaid
flowchart TD
    STORE[AocStore SQLite] --> META[aoc_meta and aoc_days]
    STORE --> DISK[aoc-workspace Disk FS]
    DISK --> SNAP[captureWorkspaceSnapshot]
    SNAP --> BLOB[aoc_file_blobs SHA256]
    SNAP --> MANIFEST[aoc_snapshots Manifest]
    STORE --> SESS[aoc_sessions]
    STORE --> EV[aoc_activity_events]
    STORE --> SOL[aoc_solutions]
    MANIFEST --> SESS
    MANIFEST --> EV
    MANIFEST --> SOL
```

## Relationships
- **Depends on**: [[features/storage-and-profiles|Storage and Profiles]] (`lib/practice-storage.mjs` for `aocFile`, `aocFileFor`, `aocWorkspacesRoot`; `closeProfileAocStores` on profile switch), [[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]] (`lib/file-tree.ts`), [[features/editor-and-languages|Editor and Languages]] (`LanguageId`), [[features/promptbook-reference-help|Promptbook Reference Help]] (`lib/promptbook.ts`, `lib/research-types.ts`)
