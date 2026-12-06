---
type: concept
related_features:
  - storage-and-profiles
  - diagnostics-feedback-and-reports
  - ratings-memory-and-prescription
  - advent-of-code-workbench
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/claude
---

# Local-First SQLite Isolation

## What it is
Cue2Code persists all user data locally using Node's built-in `node:sqlite` (`DatabaseSync` in WAL mode with `PRAGMA foreign_keys=ON`), enforcing strict filesystem and database separation across **profiles**, **practice vs. sandbox modes**, and **operational concerns** (practice attempts/memory/ratings vs. AI diagnostics/feedback vs. untimed Advent of Code workspaces). Every database directory is created with `0o700` permissions and every SQLite file is `chmodSync`'d to `0o600`, while profile mutations, snapshot restores, and profile deletions coordinate across isolated stores through generation tokens and crash-recovery journals.

This isolation guarantees three invariants:
1. **Zero cross-profile leakage**: Each learner profile owns an isolated directory (`practiceHome()` for `"default"`, `<practiceHome>/profiles/<uuid>/` for named profiles) containing separate `practice.sqlite`, `sandbox.sqlite`, `aoc.sqlite` / `sandbox-aoc.sqlite`, `diagnostics.sqlite` / `sandbox-diagnostics.sqlite`, `backups/`, `snapshots/`, and `aoc-workspaces/`.
2. **Zero sandbox contamination**: `database()` (`lib/store.ts`) verifies that practice and sandbox never resolve to the same file, sandbox stores reject non-demonstration attempts, `validateSnapshot()` (`lib/snapshot-schema.ts`) forbids personal learner memory or imported `historical_evidence` inside `sandbox` libraries, and `sandboxMode()` (`DUO_MODE=test`) disables rating jobs, preference seeding, `/api/data`, and profile mutations.
3. **Clean observability & AoC separation**: AI traces, token usage ledgers, human feedback, and problem reports live in `TraceStore` (`*.diagnostics.sqlite`), never polluting practice snapshots; untimed Advent of Code disk projects (`<year>/dayNN/<language>/`) and telemetry live in `AocStore` (`aoc.sqlite`), never affecting timed LeetCode ratings or prescriptions.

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

- [[features/storage-and-profiles|Storage and Profiles]] — [[components/storage-and-profiles/profile-registry|Profile Registry]] (`lib/practice-storage.mjs`, `lib/profiles.ts`, `lib/data-environment.ts`, `lib/browser-data.ts`) resolves `practiceHome()`, maintains atomic `profiles.json` registry updates, isolates browser `localStorage` (`duo-practice-open-attempt-${profileId}`) and IndexedDB `duoleetcode-recovery` records, rotates `.generation` tokens (`X-Duo-Data-Generation`), and runs verified `VACUUM INTO` backups/snapshots. [[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]] (`lib/store.ts`) caches `AttemptStore` singletons on `globalThis.duoPracticeStores` with HMR prototype eviction and `closeProfileStores(profileId)` teardown. [[components/storage-and-profiles/snapshot-export-import|Snapshot Export and Import]] (`lib/snapshots.ts`, `lib/snapshot-schema.ts`) coordinates dual-DB `practice` + `sandbox` replacements guarded by `.pending-operation.json` and `tools/recover-data.ts`.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — [[components/ratings-memory-and-prescription/learner-memory-store|Learner Memory Store]] (`LearnerMemory`) and [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]] (`RatingStore`) share `AttemptStore`'s `DatabaseSync` connection inside `practice.sqlite` / `sandbox.sqlite`, scoping FTS5 skill evidence, coaching preferences, and event-sourced Glicko/FSRS rating ledgers per profile while disabling mutations in sandbox mode.
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] — [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]] (`lib/agent-traces.ts`) opens a separate `TraceStore` (`diagnosticsFileFor(activeProfileId(), sandboxMode())`, cached on `globalThis.duoTraceStores`) for `agent_runs`, `agent_events`, `diagnostic_settings`, and `agent_usage_ledger`, alongside `AiFeedbackStore` (`ai_feedback`) and `ReviewFlags` (`review_flags` + `0o600` `review-screenshots/`). Raw trace pruning preserves `agent_usage_ledger` rollups and embedded snapshot copies in `ai_feedback` / `review_flags`.
- [[features/advent-of-code-workbench|Advent of Code Workbench]] — [[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]] (`lib/aoc-store.ts`, `lib/aoc-workspace.ts`) isolates untimed AoC day state, SHA-256 deduplicated `aoc_file_blobs`, `aoc_snapshots`, `aoc_sessions`, `aoc_solutions`, and `aoc_activity_events` inside `aocFileFor(id, sandbox)` (cached on `globalThis.duoAocStores`), paired with path-traversal-safe real disk directories under `aocWorkspacesRootFor(id, sandbox)`.

## Key decisions
- [[decisions/chose-local-sqlite-per-profile|Chose Local SQLite per Profile]] — Why Cue2Code isolates per-profile `node:sqlite` databases on disk rather than using a single shared multi-tenant database or external server.
