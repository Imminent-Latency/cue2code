---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - app/api/evals/route.ts
  - app/api/evals/labels/route.ts
  - app/api/evals/trace/route.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]]"
depends_on:
  - "[[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
related:
  - "[[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]"
aliases:
  - "Eval API Routes"
summary: "Exposes local-only Node.js Next.js App Router endpoints for querying eval runs, leaderboards, paired comparisons, architecture docs, human feedback labels, and SQLite trace digests."
---

# Eval API Routes

> [!abstract] At a glance
> `/api/evals`, `/api/evals/labels`, and `/api/evals/trace` expose local-only Node.js handlers backed by `eval-suite-store` with Zod parameter validation. They serve eval run details, cross-run leaderboards, Stage-B vs. Stage-C comparisons, trace digests, and spot-label mutations.

## Responsibility
Exposes local-only Node.js Next.js App Router endpoints for querying eval runs, leaderboards, paired comparisons, architecture docs, human feedback labels, and SQLite trace digests.

## Endpoint Dispatch Flow

```mermaid
flowchart TD
    UI[evals-dashboard-and-trace-viewer] -->|GET /api/evals| ER[evals/route.ts]
    UI -->|POST / DELETE /api/evals/labels| EL[evals/labels/route.ts]
    UI -->|GET /api/evals/trace| ET[evals/trace/route.ts]
    ER --> STORE[eval-suite-store-and-hints]
    EL --> STORE
    ET --> STORE
    HTTP[lib/http localRequest] --> ER
    HTTP --> EL
    HTTP --> ET
    class UI,ER,EL,ET,STORE internal-link;
```

## Internal Logic

### Main Evals Endpoint (`app/api/evals/route.ts`)
- **`runtime = "nodejs"`**: Required for synchronous `node:fs` and `node:sqlite` access inside `eval-suite-store`.
- **`GET /api/evals`**: Enforces `localRequest(req)` and validates query parameters with `zod`, branching by priority:
  1. `doc`: Returns `{ doc: getRecommendation(q.doc), docs: listRecommendations() }` for allowlisted design docs.
  2. `leaderboard` (one of the 8 `EvalLeaderboardMode` values) + optional `preset`: Returns `{ leaderboard: getEvalLeaderboard(...) }`.
  3. `preset === "stage-b-vs-c"`: Returns `{ comparison: compareStageBVsStageC({ excludeModels }) }` (splitting `exclude` CSV up to 20 model specs).
  4. `baseline` + `candidate`: Returns `{ comparison: compareEvalRuns(...) }`.
  5. `run`: Returns `{ detail: getEvalRunDetail(q.run) }`.
  6. Default (no selector): Returns `{ runs: listEvalRuns(), docs: listRecommendations() }`.

### Human Label Endpoint (`app/api/evals/labels/route.ts`)
- **`POST /api/evals/labels`**: Guards with `localRequest(req)`, validates `{ runId, key, verdict: "pass" | "fail", note? }` (note max 600 chars), and calls `saveHumanLabel()` returning updated `{ labels, summary }` with recalculated Cohen's kappa and agreement rate.
- **`DELETE /api/evals/labels`**: Validates `{ runId, key }` and calls `deleteHumanLabel()`, returning updated `{ labels, summary }`.

### Trace Inspection Endpoint (`app/api/evals/trace/route.ts`)
- **`GET /api/evals/trace`**: Guards with `localRequest(req)` and validates `{ run, list?, id? (uuid), raw?, model?, status?, search? }`.
  - When `list === "1"` or `id` is omitted, calls `listEvalTraces(q.run, { model, status, search })`.
  - When `id` is provided, calls `getEvalTraceDetail(q.run, q.id, q.raw === "1")` returning `{ runId, detail, digest }`.

## Relationships
- **Depends on**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`lib/http` `localRequest`, `json`, `failure`)
