---
type: spec
doctrack_version: "4.1.0"
files:
  - app/api/agent/activity/route.ts
  - app/api/agent/allowance/route.ts
  - app/api/agent/local-llm/route.ts
  - app/api/agent/providers/route.ts
  - app/api/agent/route.ts
  - app/api/agent/settings/route.ts
  - app/api/agent/symbols/route.ts
  - app/api/aoc/activity/route.ts
  - app/api/aoc/day/[day]/route.ts
  - app/api/aoc/help/route.ts
  - app/api/aoc/route.ts
  - app/api/aoc/run/route.ts
  - app/api/systemscheck/activity/route.ts
  - app/api/systemscheck/help/route.ts
  - app/api/systemscheck/mission/[mission]/route.ts
  - app/api/systemscheck/route.ts
  - app/api/systemscheck/run/route.ts
  - app/api/attempts/[id]/route.ts
  - app/api/catalog-sync/route.ts
  - app/api/cpp/lsp/route.ts
  - app/api/data/route.ts
  - app/api/diagnostics/route.ts
  - app/api/evals/labels/route.ts
  - app/api/evals/route.ts
  - app/api/evals/trace/route.ts
  - app/api/feedback/route.ts
  - app/api/java-help/route.ts
  - app/api/library/route.ts
  - app/api/memory/route.ts
  - app/api/prescription/route.ts
  - app/api/profiles/route.ts
  - app/api/ratings/route.ts
  - app/api/review-flags/route.ts
  - app/api/state/route.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/spec
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Spec: HTTP API Routes"
summary: "Machine specification of all 33 Next.js App Router Route Handlers (app/api/**/route.ts)."
---

# Spec: HTTP API Routes

Machine specification of all 33 Next.js App Router Route Handlers (`app/api/**/route.ts`). Every mutating route enforces loopback host/origin validation via `lib/http.ts`.

## Overview Graph

```mermaid
flowchart LR
    API[api-routes] --> ST[storage-and-profiles]
    API --> AR[agent-runtime-and-harness]
    API --> COACH[coaching-and-reflection]
    API --> PB[promptbook-reference-help]
    API --> RAT[ratings-memory-and-prescription]
    API --> AOC[advent-of-code-workbench]
    API --> DIAG[diagnostics-feedback-and-reports]
    API --> EVAL[agent-eval-suite]
    class ST,AR,COACH,PB,RAT,AOC,DIAG,EVAL internal-link;
```

## Endpoint Inventory

| Path                   | Methods          | Owner Feature                               | Purpose                            |                                                                                      |
| ---------------------- | ---------------- | ------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------ |
| `/api/state`           | `GET`, `POST`    | [[features/storage-and-profiles\|storage-and-profiles]]             | Load app state, attempts, profiles, and start attempts                               |
| `/api/profiles`        | `GET`, `POST`    | [[features/storage-and-profiles\|storage-and-profiles]]             | List, create, switch, rename, and delete learner profiles                            |
| `/api/data`            | `GET`, `POST`    | [[features/storage-and-profiles\|storage-and-profiles]]             | Snapshot export (JSON/ZIP-like metadata) and validated restore/reset                 |
| `/api/attempts/[id]`   | `GET`, `POST`    | [[features/assessment-and-recording\|assessment-and-recording]]         | Fetch attempt detail; append recorded edit/pause/job events or finish                |
| `/api/catalog-sync`    | `GET`, `POST`    | [[features/leetcode-bridge-and-catalog\|leetcode-bridge-and-catalog]]      | Inspect/write LeetCode problem catalog metadata                                      |
| `/api/library`         | `GET`, `POST`    | [[features/leetcode-bridge-and-catalog\|leetcode-bridge-and-catalog]]      | Query/seed practice problem library & imported attempt history                       |
| `/api/cpp/lsp`         | `GET`, `POST`    | [[features/editor-and-languages\|editor-and-languages]]             | `clangd` C++23 availability check & LSP completion/hover/diagnostics RPC             |
| `/api/agent`           | `GET`, `POST`    | [[features/coaching-and-reflection\|coaching-and-reflection]]          | Agent auth status; reflection turns, intake, focused coaching, question review, stop |
| `/api/agent/activity`  | `GET`            | [[features/diagnostics-feedback-and-reports\|diagnostics-feedback-and-reports]] | Poll live in-flight reasoning/tool progress (`AgentActivityData`)                    |
| `/api/agent/allowance` | `GET`            | [[features/platform-runtime-and-blob-seams\|platform-runtime-and-blob-seams]]  | The host's reading of the account's AI allowance, or `null` (always `null` locally)  |
| `/api/agent/local-llm` | `GET`, `POST`    | [[features/agent-runtime-and-harness\|agent-runtime-and-harness]]        | Relay loopback OpenAI-compatible HTTP jobs through Cue2Code Bridge                     |
| `/api/agent/providers` | `GET`, `POST`    | [[features/agent-runtime-and-harness\|agent-runtime-and-harness]]        | Configure & probe OpenAI-compatible provider endpoints                               |
| `/api/agent/settings`  | `GET`, `POST`    | [[features/agent-runtime-and-harness\|agent-runtime-and-harness]]        | Read/update Low vs Custom feature model/effort settings + model hints                |
| `/api/agent/symbols`   | `GET`, `POST`    | [[features/agent-runtime-and-harness\|agent-runtime-and-harness]]        | Inspect LSP-resolved Java/C++ symbols collected during agent runs                    |
| `/api/java-help`       | `GET`, `POST`    | [[features/promptbook-reference-help\|promptbook-reference-help]]        | Cue language reference chat turns, stop, clear, and thread switching                 |
| `/api/memory`          | `GET`, `POST`    | [[features/ratings-memory-and-prescription\|ratings-memory-and-prescription]]  | Read/search/correct/delete Coach FTS5 learner memory & planning preferences          |
| `/api/ratings`         | `GET`, `POST`    | [[features/ratings-memory-and-prescription\|ratings-memory-and-prescription]]  | Domain skill ratings profile, FSRS concept ledger, and attribution drain retry       |
| `/api/prescription`    | `GET`, `POST`    | [[features/ratings-memory-and-prescription\|ratings-memory-and-prescription]]  | Next problem prescription, skip/refresh, and steering coach conversation             |
| `/api/aoc`             | `GET`, `POST`    | [[features/advent-of-code-workbench\|advent-of-code-workbench]]         | Calendar state, file CRUD/rename, entry file, puzzle/submission recording            |
| `/api/aoc/day/[day]`   | `GET`            | [[features/advent-of-code-workbench\|advent-of-code-workbench]]         | Load per-day AoC record, disk or DB-backed project tree, and language starters       |
| `/api/aoc/run`         | `POST`           | [[features/advent-of-code-workbench\|advent-of-code-workbench]]         | Stream NDJSON compile/run stdout/stderr, stop active process, or probe toolchain     |
| `/api/aoc/help`        | `GET`, `POST`    | [[features/promptbook-reference-help\|promptbook-reference-help]]        | Cue language help scoped to an AoC day and project files                             |
| `/api/aoc/activity`    | `GET`, `POST`    | [[features/advent-of-code-workbench\|advent-of-code-workbench]]         | Record/query lightweight AoC coding activity snapshots                               |
| `/api/systemscheck`    | `GET`, `POST`    | [[features/advent-of-code-workbench\|advent-of-code-workbench]]         | Systems Check manifest, mission sync, input, file CRUD, and submissions              |
| `/api/systemscheck/mission/[mission]` | `GET` | [[features/advent-of-code-workbench\|advent-of-code-workbench]]       | Load Systems Check mission record, project snapshot, and language starters           |
| `/api/systemscheck/run`| `POST`           | [[features/advent-of-code-workbench\|advent-of-code-workbench]]         | Stream NDJSON compile/run stdout/stderr, stop active process, or probe toolchain     |
| `/api/systemscheck/help` | `GET`, `POST`  | [[features/promptbook-reference-help\|promptbook-reference-help]]        | Cue language help scoped to a Systems Check mission                                  |
| `/api/systemscheck/activity` | `GET`, `POST` | [[features/advent-of-code-workbench\|advent-of-code-workbench]]      | Record/query Systems Check coding activity snapshots                                 |
| `/api/diagnostics`     | `GET`, `POST`    | [[features/diagnostics-feedback-and-reports\|diagnostics-feedback-and-reports]] | Query/export/clear SQLite workflow traces and root-to-child execution trees          |
| `/api/feedback`        | `GET`, `POST`    | [[features/diagnostics-feedback-and-reports\|diagnostics-feedback-and-reports]] | Store human AI ratings/notes and export JSONL datasets                               |
| `/api/review-flags`    | `GET`, `POST`    | [[features/diagnostics-feedback-and-reports\|diagnostics-feedback-and-reports]] | Save, query, resolve, and export global problem report bundles                       |
| `/api/evals`           | `GET`            | [[features/agent-eval-suite\|agent-eval-suite]]                 | List eval runs, load run/comparison matrices, leaderboards, and docs                 |
| `/api/evals/labels`    | `POST`, `DELETE` | [[features/agent-eval-suite\|agent-eval-suite]]                 | Create or remove human spot-labels on eval cells and rollouts                        |
| `/api/evals/trace`     | `GET`            | [[features/agent-eval-suite\|agent-eval-suite]]                 | List and inspect per-run `traces.sqlite` execution traces                            |

## Contracts
- [[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]
- [[interfaces/attempt-recording-and-timeline-schema|Attempt Recording and Timeline Schema]]
- [[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]
- [[interfaces/workspace-route-contract|Workspace Route Contract]]
