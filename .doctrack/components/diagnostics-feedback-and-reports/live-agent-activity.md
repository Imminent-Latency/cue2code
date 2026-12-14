---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - lib/agent-activity.ts
  - lib/agent-activity-types.ts
  - app/api/agent/activity/route.ts
  - components/agent-activity.tsx
last_updated: 2026-12-14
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
summary: "Projects in-progress and completed trace families into human-friendly activity timelines (projectActivity, readActivity), gates detail visibility by assessment/delivery state via /api/agent/activity, and renders the polling disclosure panel (AgentActivity) inside reflection, coaching, and Promptbook chats."
---

# Live Agent Activity

> [!abstract] At a glance
> `projectActivity` and `readActivity` convert live SQLite trace events into readable progress steps while `/api/agent/activity` blocks early answer inspection before delivery or assessment sealing. `AgentActivity` polls updates inside chat panes with server-skew-adjusted timers and expandable payloads.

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
- **Friendly Tool & Stage Mapping (`names`, `toolActivityLabel`)**: Translates internal tool IDs (`read_evidence`, `run_notebook`, etc., plus dynamic `read_<lang>_reference`) into readable labels like `"Inspecting the recording"`.
- **Run & Event Folding (`projectActivity`)**:
  - Maps `run.kind` stages (`solving-analysis`, `question-generation`, `question-analysis`, `question-judgment`) to `"stage"` steps and `audit` runs to `"audit"` steps (joining `audit.result` events by `traceId`).
  - Tracks model turn lifecycles (`turn.started`, `turn.completed`, `turn.idle_stall`, `turn.timeout`, `turn.interrupted`, `model.fallback`, `validation.failed`), distinguishing `"Drafting the response"`, `"Continuing response draft"`, `"Retrying response draft"`, and `"Revising the response"`.
  - Pairs `tool.started` / `tool.completed` / `tool.abandoned` by `callId` (`readableToolResult`), pairs `search.started` / `search.completed`, assembles `reasoning.summary.delta` / `reasoning.summary.completed` chunks by `summaryIndex`, and logs `runtime.error`.
  - Marks remaining `"running"` steps `"complete"` or `"interrupted"` when parent runs finish, computes `liveReasoning` (up to 240 chars), and sets `detailsHidden: true` when `details === false`.
- **Scoped Trace Lookup (`readActivity`)**: Runs `db.recover()`, locates the matching workflow root by `(traceId, attemptId)` or feature role, and loads only activity event kinds.

> [!info]- Details: mapped tool names and role scopes
> - Mapped tool IDs: `read_evidence`, `run_notebook`, `resolve_java_symbol`, `read_java_reference`, `read_cpp_reference`, `read_java_source`, `search_java_reference`, `read_secondary_reference`, `find_skill_evidence`, `suggest_coaching_preference`, `search_problems`, `inspect_problem` (plus `"Reading C++ documentation"` and `read_<lang>_reference`).
> - `projectActivity` unwraps `contentItems` JSON via `readableToolResult`, sorts steps by `at`, and picks `liveReasoning` from active `"reasoning"` or latest `"reasoning"` / `"stage"` previews, hiding `input`, `output`, `text`, `preview`, and `liveReasoning` when unapproved.
> - `readActivity` matches `(attemptId, kind='workflow', role, subjectId, status='running' OR startedAt>=since)` across `"reflection"` -> `["prepare", "reflect", "reflection coach"]`, `"coaching"` -> `["coach"]`, `"java-help"` -> `["java help", "java reference"]`, querying `tool.%`, `search.%`, `reasoning.summary.%`, `validation.failed`, `runtime.error`, `audit.result`, `turn.*`, `model.fallback`, and `result`.

### Anti-Spoiler Visibility Gate (`app/api/agent/activity/route.ts`)
- Validates `attemptId` (UUID), optional `traceId` (UUID), `feature` (`"reflection" | "coaching" | "java-help"`), optional `subjectId` (UUID), optional `since`, and `details` (`"0" | "1"`) under `localRequest(req)` (`runtime = "nodejs"`).
- Reads `store(q.attemptId).get(q.attemptId)`:
  - For `java-help`: allows `details` only when the matching `a.javaHelp` entry has `deliveredAt` set; while in-flight, returns progress labels/timings with `detailsHidden: true` so answers are never leaked early.
  - For `reflection` and `coaching`: rejects with an error unless `a.sealed && ["review", "learn", "complete"].includes(a.phase)`.

### Client Polling & Disclosure UI (`components/agent-activity.tsx`)
- Polls `/api/agent/activity` with `details=1` every `800ms` while `active || activity?.status === "running"` (`3000ms` error backoff) and tracks `clockOffsetRef` (`activity.serverNow - Date.now()`) at `250ms` ticks.
- Renders a `.agent-activity-toggle` button (`role="status"`, elapsed duration, `"Stop"` via `onStop`), `liveReasoning` preview (`aria-live="polite"`), `<details>` JSON `Input`/`Result` steps (`renderSummaryText`), and `"Open full diagnostics"`.

> [!info]- Details: step formatting and narrow-rail CSS
> - Toggle keeps `min-width: 0` so labels ellipsize cleanly beside `"Stop"` in narrow Promptbook docks; `<pre>` blocks use `--type-caption` (12px), bold `**...**` spans use `renderSummaryText`, and `"Open full diagnostics"` links to `traceRouteHref(data.traceId)` once `java-help` delivers.

## Relationships
- **Depends on**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`traceRouteHref`)
