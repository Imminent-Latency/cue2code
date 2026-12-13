---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - lib/agent-traces.ts
  - lib/agent-trace-types.ts
  - lib/agent-trace-presentation.ts
  - lib/agent-workflow-graph.ts
  - app/api/diagnostics/route.ts
last_updated: 2026-12-11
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
summary: "Provides the profile-isolated SQLite trace and token-usage ledger (TraceStore, AgentTrace, traced()), stream-folding event presentation (presentTraceDetail), agent roster & workflow DAG/waterfall..."
---

# Agent Traces and Workflow Graph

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
- **Database Resolution (`traceFile`, `traces`, `closeProfileTraceStores`)**: Wraps the async `SqlDatabase` adapter (`lib/db/`). When `getStorageProvider()` is active, `await traces()` opens `"diagnostics"` from the ambient `StorageProvider` and caches `TraceStore` in a `WeakMap<SqlDatabase, TraceStore>`. Outside `withStorageProvider`, resolves to `C2C_TRACE_DATABASE`, `:memory:` (or `TraceStore.open(sqlDb)` for direct DI), `${C2C_DATABASE}.diagnostics.sqlite`, or `diagnosticsFileFor(activeProfileId(), sandboxMode())`, caching on `globalThis.duoTraceStores` keyed by path (with HMR prototype eviction). `await closeProfileTraceStores(id)` awaits queued writes and closes open handles cleanly.
- **Write Queue & Non-Blocking Spans**: `TraceStore.open()` eagerly initializes schema (`ready()`), while mutations (`start`, `event`, `update`, `finish`, `setRetention`, `recover`, `prune`, `clear`) serialize sequentially through an internal FIFO `writeQueue` with a single `flush()` barrier awaited automatically by all read methods (`detail`, `list`, `export`, `usageSummary`) and `close()`. `AgentTrace.event()` and `AgentTrace.update()` fire via `safeAsync()` so streaming hot paths stay non-blocking, while `await trace.finish()` awaits completion; `update()` coalesces model/effort/threadId/usage updates into a single SQL `UPDATE`.
- **SQLite Schema**:
  - `agent_runs` (`id` PK, `parentId`, `rootId`, `role`, `kind`, `attemptId`, `subjectId`, `mode` `'practice'|'test'`, `model`, `effort`, `startedAt`, `endedAt`, `status` `'running'|'succeeded'|'failed'|'interrupted'|'timed-out'`, `error`, `threadId`, `usage`, `ownerPid`, `ownerInstance`), indexed on `rootId` and `startedAt DESC`.
  - `agent_events` (`runId` FK ON DELETE CASCADE, `seq`, `at`, `kind`, `data` JSON, PK `(runId, seq)`). Sequence numbers are allocated atomically via `SELECT COALESCE(MAX(seq),0)+1`.
  - `diagnostic_settings` (singleton row `id=1`, `retentionDays`, defaults to `30`; allowed values `7`, `30`, `90`, `365`, or `null`).
  - `agent_usage_ledger` (`id` PK, `rootId`, `parentId`, `feature`, `stage`, `role`, `kind`, `mode`, `attemptId`, `model`, `effort`, `startedAt`, `endedAt`, `status`, `inputTokens`, `cachedInputTokens`, `outputTokens`, `reasoningTokens`, `totalTokens`), indexed on `startedAt DESC`.
- **Execution Scoping (`traceScope`, `startTrace`, `traced`, `tracedRoot`, `AgentTrace`)**: Uses `AsyncLocalStorage` (`globalThis.duoTraceScope`) to link child spans automatically via `parent?.id` and `parent?.rootId`, while `tracedRoot()` (and `scheduleBackgroundDebrief()`) call `traceScope.exit()` so background debrief warmups start standalone root workflows under `role: "debrief"`. `await startTrace()` and `traced(meta, fn)` await `store.start()`, catch errors (honoring `err.traceStatus` or matching `/too long|did not respond in time/` as `"timed-out"`), and await `trace.finish()`. `safeAsync()` catches async storage errors into `globalThis.duoTraceWarning` (`traceHealth()`) so diagnostics failures never break agent turns.
- **Credential Redaction & Payload Caps (`redact`, `encode`, `traceHash`)**: Recursively strips `Bearer` tokens, `sk-...` keys, PEM private keys, key/value pairs (`LEETCODE_SESSION`, `csrftoken`, `api_key`, `access_token`, `refresh_token`, `authorization`, `password`, etc.), including JSON strings nested inside tool `inputText` payloads. Truncates encoded payloads exceeding `16 MiB` to `{ truncated: true, bytes, sha256, preview }` (64,000-char preview).
- **Crash Recovery, Pruning & Rollups (`recover`, `prune`, `syncUsage`, `backfillUsage`)**:
  - `recover()` checks `status='running'` rows with dead PIDs (`process.kill(ownerPid, 0)`) or stale `ownerInstance` in the same PID and marks them `"interrupted"` inside `db.transaction()`.
  - `prune()` deletes root families where `SUM(status='running')=0` and `MAX(endedAt) < now - retentionDays * 86400000`.
  - `syncUsage()` excludes container kinds (`"workflow"`, `"question-review"`), classifies `(feature, stage)` via `classifyUsage()` against the root run's `role`/`kind`, and upserts token metrics (`extractTokens()`). `backfillUsage()` inserts missing non-container rows and re-classifies pre-existing ledger rows. `usageSummary(mode, now)` aggregates five windows (`last5h`, `last24h`, `last7d`, `last30d`, `allTime`), emitting `byFeature`, `byStage`, `byModel`, and non-overlapping `byAgentModel` (`agentIdForUsage()` routes `stage === "audit"` exclusively to `"auditor"` so audit calls are never double-counted under `"coach"`, `"evaluator"`, or `"reference"`).
  - `list()` returns up to 50 runs per page alongside `familySummaries`; `export()` runs inside a single read `db.transaction(..., { mode: "read" })` with a single batched `agent_events` query (avoiding per-run N+1 queries) to emit `{ format: "cue2code-agent-diagnostics", version: 1, exportedAt, profile?, retentionDays, runs }`. Similarly, `getActivityFamily()` loads the full run family and events in one read transaction.

### Condensed Event Presentation (`lib/agent-trace-presentation.ts`)
- **`presentTraceDetail(detail)`**: Non-destructively transforms raw `TraceEvent[]` into `view: "condensed"` with `rawEventCount`:
  1. Folds `message.delta` runs into matching `message.completed` events (preserving `stream: { chunks, seqRange, durationMs }` and unwrapping embedded JSON into `output`) or into standalone `message.stream` items when unfinished/interrupted by a tool boundary.
  2. Folds `reasoning.summary.delta` runs (matched by `itemId`) into `reasoning.summary.completed` or `reasoning.summary.stream` (`assembleReasoningSummary`).
  3. Pairs `tool.started` with `tool.completed` / `tool.abandoned` (by `callId`, falling back to `tool` name) into a single `tool.call` event, unwrapping Codex `contentItems` JSON text via `unwrapToolResult()`.
  4. Coalesces adjacent `usage.updated` events (common in ACP runtimes) into a single summary event with `latest` and `updates[]`.
  5. Attaches human-readable `summary` strings for workflow, audit (`audit.hydrator`, `audit.result`), fallback (`model.fallback`, `turn.idle_stall`), and tool batch events (`tool.batch.started`, `tool.stall_breaker`).

### Agent Roster & Workflow Graph Layout (`lib/agent-workflow-graph.ts`)
- `formatDurationMs` delegates to `formatDuration` in `lib/timecode.ts`: `271ms`, `24.7s`, then timecode from a minute up (`01:06`, formerly "1m 6s").
- **`AGENT_ROSTER` & `WORKFLOW_DEFINITIONS`**: Defines the 6 Cue2Code agents matching the 6 `agentFeatures` slots (`"coach"` / Reflection Coach, `"auditor"` / Evidence Auditor, `"focused"` / Focused Coach, `"reference"` / Promptbook, `"evaluator"` / Skill Evaluator, `"planner"` / Problem Planner), their mapped `AgentFeature` IDs, `usageFeatures`/`usageStages`, `workflowRoles`/`recentKind`, Phase 1–5 unified harness `tools`, and static conceptual `AgentBlueprint` node/edge diagrams, plus 9 workflow role definitions (`reflect`, `prepare`, `solving analysis`, `java help`, `problem prescription`, `rating attribution`, `coach`, `evaluate`, `debrief`).
- **Stage Classification & Formatting (`stageMeta`, `workflowMeta`, `extractRunTotalTokens`, `formatCompactTokens`, `formatDurationMs`)**: Maps `TraceRun` `(role, kind)` (including `reference-help` -> `Promptbook reply` and `evaluation-reply` -> `Debrief reply`) into display labels, `StageTone` (`workflow`, `analysis`, `research`, `model`, `audit`, `evaluator`), and `isContainer` flags.
- **DAG & Waterfall Builders (`buildWorkflowGraph`, `buildWorkflowWaterfall`)**:
  - Orders `family` runs chronologically (`orderFamilyRuns`), disambiguates duplicate sibling labels (`#1`, `#2` via `buildSiblingLabels`), and computes peak concurrency (`computeMaxParallelism`, sorting `-1` end events before `+1` start events at equal timestamps so handoffs count as 1).
  - `buildWorkflowGraph()` lays out a tree (`NODE_W=196`, `NODE_H=66`, `COL_GAP=54`, `ROW_GAP=18`), centering parent `y` over child leaves, computing cubic Bezier edges (dashed for `audit` and `research` tones), and calculating `tokenSharePct`.
  - `buildWorkflowWaterfall()` builds depth-indented horizontal timeline bars with `[0, 25, 50, 75, 100]`% ticks and `WaterfallMarker` pins for `tool.call`/`tool.started`/`tool.batch.started` (`tool`), clean `audit.hydrator`/`audit.result`/`question-review.index` (`audit`), `validation.failed`/`audit.failed`/`tool.stall_breaker`/`question-review.sanitized`/failing or downgraded audits (`warn`), `error`/`turn.failed` (`error`), and `message.completed` (`done`).
- **Usage Rollup Helpers (`summarizeAgentUsage`, `tokenComposition`)**: Computes per-agent `uncachedInputTokens` (`inputTokens - clampedCached`), `successRate`, `cacheHitRate`, `avgDurationMs` (preferring non-overlapping `window.byAgentModel` filtered optionally by active `model`, falling back to `window.byStage`/`window.byFeature` only when `byAgentModel` is absent and no model filter is requested), and largest-remainder rounded 4-way token splits (`uncachedInputPct`, `cachedInputPct`, `visibleOutputPct`, `reasoningPct`).

### HTTP Endpoint (`app/api/diagnostics/route.ts`)
- Enforces `localRequest(req)` on both `GET` and `POST` (`runtime = "nodejs"`).
- **`GET`**: Validates query params with Zod (`id`, `raw=1`, `export=1`, `usage=1`, `role`, `roles` comma-separated up to 20, `kind`, `roots=1`, `status`, `mode`, `attemptId`, `offset`). Branches to `db.usageSummary()`, `db.export()` (attaching `activeProfileRecord()`), `db.detail()` (raw or `presentTraceDetail()`), or `db.list()`.
- **`POST`**: Discriminated union on `action`: `"retention"` (`days: 7|30|90|365|null`) or `"clear"` (`confirmed: true`, optional `id` UUID; rejects clearing running families).

`traces(scope)` resolves the explicit Practice or Test diagnostics database for Settings archives and defaults to the current runtime mode for other callers. The artifact reader uses the bound trace store scope rather than the page runtime mode.

## Relationships
- **Part of**: [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **Used by**: [[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]], [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]
- **Depends on**: [[features/storage-and-profiles|Storage and Profiles]], [[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]]
