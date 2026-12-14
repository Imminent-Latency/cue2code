---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - lib/agent-traces.ts
  - lib/agent-trace-types.ts
  - lib/agent-trace-presentation.ts
  - lib/agent-workflow-graph.ts
  - app/api/diagnostics/route.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]]"
  - "[[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
depends_on:
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]"
aliases:
  - "Agent Traces and Workflow Graph"
summary: "Provides the profile-isolated SQLite trace and token-usage ledger (TraceStore, AgentTrace, traced()), stream-folding event presentation (presentTraceDetail), agent roster & workflow DAG/waterfall layout engines (buildWorkflowGraph, buildWorkflowWaterfall), and the local-only /api/diagnostics HTTP boundary."
---

# Agent Traces and Workflow Graph

> [!abstract] At a glance
> `TraceStore` persists redaction-clean LLM run spans, events, and non-overlapping `agent_usage_ledger` token rollups inside each profile's diagnostics SQLite database. `presentTraceDetail`, `buildWorkflowGraph`, and `buildWorkflowWaterfall` turn those raw event streams into condensed timelines and DAG layouts for `/api/diagnostics`.

## Responsibility
Provides the profile-isolated SQLite trace and token-usage ledger (`TraceStore`, `AgentTrace`, `traced()`), stream-folding event presentation (`presentTraceDetail`), agent roster & workflow DAG/waterfall layout engines (`buildWorkflowGraph`, `buildWorkflowWaterfall`), and the local-only `/api/diagnostics` HTTP boundary.

## Architecture & Data Flow

```mermaid
flowchart TD
    AR[agent-runtime-and-harness] --> TS[TraceStore and traced]
    TS --> DB[storage-and-profiles]
    API[diagnostics API route] --> TS
    API --> PRES[presentTraceDetail]
    API --> ST[storage-and-profiles]
    PRES --> WFG[agent-workflow-graph]
    WFG --> UI[agents-hub-and-diagnostics-ui]
    class AR,DB,ST,UI internal-link;
```

## Internal Logic

### Trace Storage, Redaction & Usage Ledger (`lib/agent-traces.ts`, `lib/agent-trace-types.ts`)
- **Database Resolution (`traceFile`, `traces`, `closeProfileTraceStores`)**: Resolves `"diagnostics"` via `getStorageProvider()` or `diagnosticsFileFor(activeProfileId(), sandboxMode())`, caching stores and draining writes cleanly on teardown.
- **Write Queue & Non-Blocking Spans**: `TraceStore.open()` serializes mutations through a FIFO `writeQueue` flushed automatically by reads, while `AgentTrace.event()` and `AgentTrace.update()` run non-blocking via `safeAsync()`.
- **SQLite Schema**:
  - `agent_runs` (`id` PK, `parentId`, `rootId`, `role`, `kind`, `attemptId`, `subjectId`, `mode` `'practice'|'test'`, `model`, `effort`, `startedAt`, `endedAt`, `status` `'running'|'succeeded'|'failed'|'interrupted'|'timed-out'`, `error`, `threadId`, `usage`, `ownerPid`, `ownerInstance`), indexed on `rootId` and `startedAt DESC`.
  - `agent_events` (`runId` FK ON DELETE CASCADE, `seq`, `at`, `kind`, `data` JSON, PK `(runId, seq)`). Sequence numbers are allocated atomically via `SELECT COALESCE(MAX(seq),0)+1`.
  - `diagnostic_settings` (singleton row `id=1`, `retentionDays`, defaults to `30`; allowed values `7`, `30`, `90`, `365`, or `null`).
  - `agent_usage_ledger` (`id` PK, `rootId`, `parentId`, `feature`, `stage`, `role`, `kind`, `mode`, `attemptId`, `model`, `effort`, `startedAt`, `endedAt`, `status`, `inputTokens`, `cachedInputTokens`, `outputTokens`, `reasoningTokens`, `totalTokens`), indexed on `startedAt DESC`.
- **Execution Scoping (`traceScope`, `startTrace`, `traced`, `tracedRoot`, `AgentTrace`)**: Uses `AsyncLocalStorage` (`globalThis.duoTraceScope`) to attach `parent?.id`/`parent?.rootId`, while `tracedRoot()` exits the scope for standalone background debrief runs.
- **Credential Redaction & Payload Caps (`redact`, `encode`, `traceHash`)**: Recursively strips `Bearer` tokens, keys, passwords, and nested JSON credentials, truncating payloads over `16 MiB` to a `64,000`-char `{ truncated: true, bytes, sha256, preview }`.
- **Crash Recovery, Pruning & Rollups (`recover`, `prune`, `syncUsage`, `backfillUsage`)**:
  - `recover()` marks stale `status='running'` rows with dead PIDs (`process.kill(ownerPid, 0)`) or old `ownerInstance` values as `"interrupted"` inside `db.transaction()`.
  - `prune()` deletes root families where `SUM(status='running')=0` and `MAX(endedAt) < now - retentionDays * 86400000`.
  - `syncUsage()` and `backfillUsage()` classify `(feature, stage)` rows via `classifyUsage()`, while `usageSummary(mode, now)` aggregates rolling windows (`byFeature`, `byStage`, `byModel`, and non-overlapping `byAgentModel`).
  - `list()`, `export()`, and `getActivityFamily()` paginate root families and read full run/event trees in single batched read transactions without N+1 queries.

> [!info]- Details: storage resolution, write methods, redaction keys, and ledger windows
> - Wraps async `SqlDatabase` (`lib/db/`): `await traces()` caches in `WeakMap<SqlDatabase, TraceStore>` under `getStorageProvider()`, or falls back to `C2C_TRACE_DATABASE`, `:memory:` (`TraceStore.open(sqlDb)`), `${C2C_DATABASE}.diagnostics.sqlite`, or `diagnosticsFileFor(activeProfileId(), sandboxMode())` cached on `globalThis.duoTraceStores`; `await closeProfileTraceStores(id)` awaits pending writes.
> - Schema init `ready()`; queued writes `start`, `event`, `update` (`update()` coalesces model/effort/threadId/usage SQL `UPDATE`), `finish`, `setRetention`, `recover`, `prune`, `clear` via `flush()` awaited by `detail`, `list`, `export`, `usageSummary`, and `close()`; `await trace.finish()` awaits completion (`trace.finish()`).
> - `scheduleBackgroundDebrief()` uses `traceScope.exit()` (`role: "debrief"`). `await startTrace()` / `traced(meta, fn)` await `store.start()`, honor `err.traceStatus` or match `/too long|did not respond in time/` as `"timed-out"`, and await `trace.finish()`; `safeAsync()` writes warnings to `globalThis.duoTraceWarning` (`traceHealth()`).
> - Redacted tokens/keys: `sk-...`, PEM private keys, `LEETCODE_SESSION`, `csrftoken`, `api_key`, `access_token`, `refresh_token`, `authorization`, `password`, and nested `inputText`.
> - `syncUsage()` skips `"workflow"` / `"question-review"` containers (`extractTokens()`). `usageSummary` covers `last5h`, `last24h`, `last7d`, `last30d`, `allTime`; `agentIdForUsage()` isolates `stage === "audit"` to `"auditor"` so `"coach"`, `"evaluator"`, and `"reference"` avoid double-counting. `list()` returns 50 runs + `familySummaries`; `export()` uses `db.transaction(..., { mode: "read" })` with format `{ format: "cue2code-agent-diagnostics", version: 1, exportedAt, profile?, retentionDays, runs }`.

### Condensed Event Presentation (`lib/agent-trace-presentation.ts`)
- **`presentTraceDetail(detail)`**: Non-destructively transforms raw `TraceEvent[]` into `view: "condensed"` with `rawEventCount`:
  1. Folds `message.delta` runs into matching `message.completed` events (preserving `stream: { chunks, seqRange, durationMs }` and unwrapping embedded JSON into `output`) or into standalone `message.stream` items when unfinished/interrupted by a tool boundary.
  2. Folds `reasoning.summary.delta` runs (matched by `itemId`) into `reasoning.summary.completed` or `reasoning.summary.stream` (`assembleReasoningSummary`).
  3. Pairs `tool.started` with `tool.completed` / `tool.abandoned` (by `callId`, falling back to `tool` name) into a single `tool.call` event, unwrapping Codex `contentItems` JSON text via `unwrapToolResult()`.
  4. Coalesces adjacent `usage.updated` events (common in ACP runtimes) into a single summary event with `latest` and `updates[]`.
  5. Attaches human-readable `summary` strings for workflow, audit (`audit.hydrator`, `audit.result`), fallback (`model.fallback`, `turn.idle_stall`), and tool batch events (`tool.batch.started`, `tool.stall_breaker`).

### Agent Roster & Workflow Graph Layout (`lib/agent-workflow-graph.ts`)
- `formatDurationMs` delegates to `formatDuration` in `lib/timecode.ts`: `271ms`, `24.7s`, then timecode from a minute up (`01:06`, formerly "1m 6s").
- **`AGENT_ROSTER` & `WORKFLOW_DEFINITIONS`**: Maps the 6 `agentFeatures` roster slots, `AgentBlueprint` node/edge specs, and 9 workflow role definitions (`reflect` through `debrief`).
- **Stage Classification & Formatting (`stageMeta`, `workflowMeta`, `extractRunTotalTokens`, `formatCompactTokens`, `formatDurationMs`)**: Maps `TraceRun` `(role, kind)` (including `reference-help` -> `Promptbook reply` and `evaluation-reply` -> `Debrief reply`) into display labels, `StageTone` (`workflow`, `analysis`, `research`, `model`, `audit`, `evaluator`), and `isContainer` flags.
- **DAG & Waterfall Builders (`buildWorkflowGraph`, `buildWorkflowWaterfall`)**:
  - Orders `family` runs chronologically (`orderFamilyRuns`), disambiguates duplicate sibling labels (`#1`, `#2` via `buildSiblingLabels`), and computes peak concurrency (`computeMaxParallelism`, sorting `-1` end events before `+1` start events at equal timestamps so handoffs count as 1).
  - `buildWorkflowGraph()` lays out a tree (`NODE_W=196`, `NODE_H=66`, `COL_GAP=54`, `ROW_GAP=18`), centering parent `y` over child leaves, computing cubic Bezier edges (dashed for `audit` and `research` tones), and calculating `tokenSharePct`.
  - `buildWorkflowWaterfall()` draws depth-indented timeline bars (`[0, 25, 50, 75, 100]`% ticks) with `WaterfallMarker` pins for tool, audit, warning, error, and completion events.
- **Usage Rollup Helpers (`summarizeAgentUsage`, `tokenComposition`)**: Computes `uncachedInputTokens`, `successRate`, `cacheHitRate`, `avgDurationMs`, and largest-remainder rounded token percentages from `byAgentModel` or stage/feature fallbacks.

> [!info]- Details: roster definitions, waterfall markers, and usage fields
> - `AGENT_ROSTER`: `"coach"` / Reflection Coach, `"auditor"` / Evidence Auditor, `"focused"` / Focused Coach, `"reference"` / Promptbook, `"evaluator"` / Skill Evaluator, `"planner"` / Problem Planner; each links `AgentFeature` IDs, `usageFeatures`/`usageStages`, `workflowRoles`/`recentKind`, and Phase 1–5 unified harness `tools`. 9 workflow roles: `reflect`, `prepare`, `solving analysis`, `java help`, `problem prescription`, `rating attribution`, `coach`, `evaluate`, `debrief`.
> - `WaterfallMarker` pins: `tool.call`/`tool.started`/`tool.batch.started` (`tool`), clean `audit.hydrator`/`audit.result`/`question-review.index` (`audit`), `validation.failed`/`audit.failed`/`tool.stall_breaker`/`question-review.sanitized`/failing or downgraded audits (`warn`), `error`/`turn.failed` (`error`), and `message.completed` (`done`).
> - `summarizeAgentUsage` uses `inputTokens - clampedCached` and prefers non-overlapping `window.byAgentModel` filtered by active `model` before falling back to `window.byStage`/`window.byFeature`; `tokenComposition` outputs `uncachedInputPct`, `cachedInputPct`, `visibleOutputPct`, and `reasoningPct`.

### HTTP Endpoint (`app/api/diagnostics/route.ts`)
- Enforces `localRequest(req)` on both `GET` and `POST` (`runtime = "nodejs"`).
- **`GET`**: Validates query params with Zod (`id`, `raw=1`, `export=1`, `usage=1`, `role`, `roles` comma-separated up to 20, `kind`, `roots=1`, `status`, `mode`, `attemptId`, `offset`). Branches to `db.usageSummary()`, `db.export()` (attaching `activeProfileRecord()`), `db.detail()` (raw or `presentTraceDetail()`), or `db.list()`.
- **`POST`**: Discriminated union on `action`: `"retention"` (`days: 7|30|90|365|null`) or `"clear"` (`confirmed: true`, optional `id` UUID; rejects clearing running families).

`traces(scope)` resolves the explicit Practice or Test diagnostics database for Settings archives and defaults to the current runtime mode for other callers. The artifact reader uses the bound trace store scope rather than the page runtime mode.

