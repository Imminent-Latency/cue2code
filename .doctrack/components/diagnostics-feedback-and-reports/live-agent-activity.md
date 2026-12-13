---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - lib/agent-activity.ts
  - lib/agent-activity-types.ts
  - app/api/agent/activity/route.ts
  - components/agent-activity.tsx
last_updated: 2026-12-07
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
depends_on:
  - "[[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
aliases:
  - "Live Agent Activity"
summary: "Projects in-progress and completed trace families into human-friendly activity timelines (projectActivity, readActivity), gates detail visibility by assessment/delivery state via..."
---

# Live Agent Activity

## Responsibility
Projects in-progress and completed trace families into human-friendly activity timelines (`projectActivity`, `readActivity`), gates detail visibility by assessment/delivery state via `/api/agent/activity`, and renders the polling disclosure panel (`AgentActivity`) inside reflection, coaching, and Promptbook chats.

## Architecture & Polling Flow

```mermaid
sequenceDiagram
    participant UI as AgentActivity
    participant API as agent activity route
    participant Store as storage-and-profiles
    participant Proj as projectActivity
    participant TS as agent-traces-and-workflow-graph
    UI->>API: GET /api/agent/activity (every 800ms while running)
    API->>Store: store(attemptId).get(attemptId)
    API->>API: Check deliveredAt or sealed phase
    API->>TS: readActivity(traces(), query, allowed)
    TS-->>Proj: agent_runs + filtered agent_events
    Proj-->>UI: AgentActivityData (steps, liveReasoning, serverNow)
```

## Internal Logic

### Activity Projection (`lib/agent-activity.ts`, `lib/agent-activity-types.ts`)
- **Friendly Tool & Stage Mapping (`names`, `toolActivityLabel`)**: Maps internal tool IDs (`read_evidence`, `run_notebook`, `resolve_java_symbol`, `read_java_reference`, `read_cpp_reference`, `read_java_source`, `search_java_reference`, `read_secondary_reference`, `find_skill_evidence`, `suggest_coaching_preference`, `search_problems`, `inspect_problem`, plus dynamic `read_<lang>_reference`) to user-facing labels (e.g., `"Inspecting the recording"`, `"Reading C++ documentation"`).
- **Run & Event Folding (`projectActivity`)**:
  - Maps `run.kind` stages (`solving-analysis`, `question-generation`, `question-analysis`, `question-judgment`) to `"stage"` steps and `audit` runs to `"audit"` steps (joining `audit.result` events by `traceId`).
  - Tracks model turn lifecycles (`turn.started`, `turn.completed`, `turn.idle_stall`, `turn.timeout`, `turn.interrupted`, `model.fallback`, `validation.failed`), distinguishing `"Drafting the response"`, `"Continuing response draft"`, `"Retrying response draft"`, and `"Revising the response"`.
  - Pairs `tool.started` / `tool.completed` / `tool.abandoned` by `callId` (unwrapping `contentItems` via `readableToolResult`), pairs `search.started` / `search.completed`, assembles `reasoning.summary.delta` / `reasoning.summary.completed` chunks by `summaryIndex`, and records `runtime.error` steps.
  - Marks remaining `"running"` steps `"complete"` or `"interrupted"` once their parent run finishes, sorts steps by `at`, computes `liveReasoning` (preferring active `"reasoning"` steps, falling back to latest `"reasoning"` or `"stage"` preview, truncated to 240 chars), and hides `input`, `output`, `text`, `preview`, and `liveReasoning` when `details === false` (`detailsHidden: true`).
- **Scoped Trace Lookup (`readActivity`)**: Calls `db.recover()`, finds the latest matching run by `(traceId, attemptId)` or `(attemptId, kind='workflow', role, subjectId, status='running' OR startedAt>=since)`, verifies the root run's `role` and `subjectId` match the requested `feature` (`"reflection"` → `["prepare", "reflect", "reflection coach"]`; `"coaching"` → `["coach"]`; `"java-help"` → `["java help", "java reference"]`), and loads only activity-relevant event kinds (`tool.%`, `search.%`, `reasoning.summary.%`, `validation.failed`, `runtime.error`, `audit.result`, `turn.*`, `model.fallback`, `result`).

### Anti-Spoiler Visibility Gate (`app/api/agent/activity/route.ts`)
- Validates `attemptId` (UUID), optional `traceId` (UUID), `feature` (`"reflection" | "coaching" | "java-help"`), optional `subjectId` (UUID), optional `since`, and `details` (`"0" | "1"`) under `localRequest(req)` (`runtime = "nodejs"`).
- Reads `store(q.attemptId).get(q.attemptId)`:
  - For `java-help`: allows `details` only when the matching `a.javaHelp` entry has `deliveredAt` set; while in-flight, returns progress labels/timings with `detailsHidden: true` so answers are never leaked early.
  - For `reflection` and `coaching`: rejects with an error unless `a.sealed && ["review", "learn", "complete"].includes(a.phase)`.

### Client Polling & Disclosure UI (`components/agent-activity.tsx`)
- Polls `/api/agent/activity` with `details=1` every `800ms` while `active || activity?.status === "running"` (backing off to `3000ms` on transient errors) and tracks `clockOffsetRef` (`activity.serverNow - Date.now()`) for accurate client-side elapsed timers (`250ms` tick interval).
- Renders a collapsible toggle button (`role="status"` label, elapsed duration, step count, optional `"Stop"` button when running via `onStop`), a collapsed `liveReasoning` preview banner (`aria-live="polite"`), expandable step `<details>` blocks with JSON `Input`/`Result` inspection, bold `**...**` summary rendering (`renderSummaryText`), and an `"Open full diagnostics"` link to `traceRouteHref(data.traceId)` (hidden until `java-help` delivery). The `.agent-activity-toggle` has `min-width: 0` so its label ellipsizes and the `"Stop"` button stays inside narrow panes (Promptbook rail); step `<pre>` blocks use `--type-caption` (12px).

## Relationships
- **Part of**: [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **Depends on**: [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]], [[features/storage-and-profiles|Storage and Profiles]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`traceRouteHref`)
- **Used by**: [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]]
