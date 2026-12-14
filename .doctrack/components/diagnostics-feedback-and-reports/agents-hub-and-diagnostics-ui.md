---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - components/agents-hub.tsx
  - components/agent-diagnostics.tsx
  - components/usage-diagnostics.tsx
  - components/workflow-trace-visuals.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
depends_on:
  - "[[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]]"
  - "[[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]]"
  - "[[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
aliases:
  - "Agents Hub and Diagnostics UI"
summary: "Provides the /agents/... observability hub (AgentsHub), the workflow/run trace inspector (WorkflowTracesView, legacy AgentDiagnostics), rolling token/cost/latency analytics (UsageDiagnostics), and interactive SVG workflow blueprints, DAGs, and waterfall timelines (AgentBlueprintGraphic, WorkflowTraceVisuals)."
---

# Agents Hub and Diagnostics UI

> [!abstract] At a glance
> `AgentsHub` organizes the `/agents` roster, `/agents/workflows` trace inspector, `/agents/usage` token/latency analytics, and `/agents/feedback` dataset browser under one workspace tab bar. `AgentBlueprintGraphic` and `WorkflowTraceVisuals` render interactive SVG DAGs and bounded waterfall timelines without inflating page height.

## Responsibility
Provides the `/agents/...` observability hub (`AgentsHub`), the workflow/run trace inspector (`WorkflowTracesView`, legacy `AgentDiagnostics`), rolling token/cost/latency analytics (`UsageDiagnostics`), and interactive SVG workflow blueprints, DAGs, and waterfall timelines (`AgentBlueprintGraphic`, `WorkflowTraceVisuals`).

## Architecture & View Hierarchy

```mermaid
flowchart TD
    HUB[AgentsHub] --> ROST[Agents Roster + CoachMemory]
    HUB --> WF[WorkflowTracesView]
    HUB --> USG[UsageDiagnostics]
    HUB --> RF[review-flags-store-and-ui]
    HUB --> FB[human-ai-feedback-system]
    ROST --> BP[AgentBlueprintGraphic]
    WF --> VIS[WorkflowTraceVisuals]
    WF --> QR[coaching-and-reflection]
    VIS --> WFG[agent-traces-and-workflow-graph]
    class RF,FB,QR,WFG internal-link;
```

## Internal Logic

### Agents Hub & `/agents/...` Routing (`components/agents-hub.tsx`)
- **Tab Structure (`AgentsTab`, `AGENTS_TAB_LABELS`)**: Hosts four tabs mapped via `lib/routes.ts` (`formatAppRoute` / `parseAppRoute`):
  - `"agents"` -> `/agents`: Renders a 6-card (`3x2`) `AGENT_ROSTER` radio grid scoped by `"Agent usage scope"` (`"Current model (30d)"` default vs `"All models (30d)"`), showing configured models, 30-day call/token stats, `CoachMemory`, `AgentBlueprintGraphic`, and recent workflows.
  - `"workflows"` -> `/agents/workflows` & `/agents/workflows/{traceId}`: Renders `WorkflowTracesView` with `workflowFilterRoles` and `filterSyncKey` synced when drilling down from an agent card.
  - `"usage"` -> `/agents/usage`: Renders `UsageDiagnostics`.
  - `"feedback"` -> `/agents/feedback`: Renders `AiFeedbackView`.
- **Actions**: Exposes `"Configure models"` (`onConfigureModels`) and `"Inspect workflows"` (`openWorkflowsForAgent`).

> [!info]- Details: agent roster cards and metrics
> - Cards map 1:1 to `agentFeatures`: `coach` / Reflection Coach, `auditor` / Evidence Auditor, `focused` / Focused Coach, `reference` / Promptbook, `evaluator` / Skill Evaluator, and `planner` / Problem Planner.
> - Each card displays configured `AgentSettings` on one ellipsised line (`· effort`, full `provider/model · effort` in `title` and detail strip, or `Baseline`), `uncached in · cache hit · out` breakdown, 30-day metrics (`Calls`, `Tokens`, `uncached in · cached · out`, `Cache hits`, `Avg latency` with `—` when zero), background toggles (`solvingAnalysis`, `preIntakeReview`) for `coach`, `CoachMemory` (`overview`, `preferences`, `evidence`, `used`) on `coach` and `focused`, and top 5 runs from `/api/diagnostics?roots=1&roles=...` (or `/api/diagnostics?kind=audit` for `auditor`).

### Workflow & Trace Inspector (`components/agent-diagnostics.tsx`)
- **`WorkflowTracesView` & Legacy `AgentDiagnostics`**:
  - Switches between `"workflows"` (`roots=1`, `WORKFLOW_DEFINITIONS` + `__agent-group`, multi-model badges like `modelA + modelB`) and `"all"` (`role`, `status`, `mode` `practice`/`test`, 50-row pages).
  - Polls run listings every `5000ms` and polls active selected trace families (`detail.family.some(r => r.status === "running")`) every `2500ms`.
  - Toggles between condensed (`presentTraceDetail`) and raw (`&raw=1`) event streams, paginating events in batches of `EVENT_BATCH = 10` (`"Show all"`).
  - Embeds `WorkflowTraceVisuals`, `QuestionReviewDetails`, `"Related calls"` family switcher (`stageMeta()`), structured `DiagnosticEventBody` formatters, and `data-report-region="agent-run"` hooks for `ReportProblemProvider`.
  - **Event-detail layout**: `.diagnostic-event-sections` stacks flush bands (14px padding, 12px text) where error blocks (`pre.diagnostic-error`), replies (`.coach-prose`), and thinking summaries cap height at 280px.
  - **Layout**: Master list and detail panes share `--diag-pane-height` and scroll independently, stacking below `700px` with the list capped at `300px`.
  - Supports profile-slugged JSON exports (`cue2code-agent-traces{-slug}-{id|date}.json`), retention configuration (`7`, `30`, `90`, `365`, `forever` -> `null`), and confirmed family/all clearing via `Modal` dialogs. Errors and `listing.warning` surface via `useManagedToast("agent-diag-error", ...)`.

> [!info]- Details: structured event body formatters
> - `QuestionReviewDetails` parses `questions.review` via `questionReviewSchema`.
> - Related calls show one line per call (`↳` on child spans). Formatted events cover `audit.hydrator`, `audit.result`, `tool.batch.started`, `question-review.index`, `question-review.sanitized`, `tool.call`, `message.completed`/`message.stream` (`CoachText`), `reasoning.summary.completed`/`.stream` (`.agent-thinking-summary`), `request`, and `thread.configuration`.

### Token & Latency Analytics (`components/usage-diagnostics.tsx`)
- Toolbar places window and mode `Select`s left and Refresh right, moving explanations (`Uncached in`, `reasoning` inside `output`) to an `"About these totals"` footer disclosure.
- Queries `/api/diagnostics?usage=1&mode=${mode}` across `"practice"`, `"test"`, or `"all"`, switching across the 5 rolling windows (`last5h`, `last24h`, `last7d`, `last30d`, `allTime`).
- Displays 4 `Stat` tiles, a `TokenMix` stacked bar (`tokenComposition()`), and a `BucketTable` over `"feature"`, `"stage"`, and `"model"` with `Uncached in`, `Cache hit`, and `Output (reasoning)` columns.

> [!info]- Details: summary tiles and bar breakdown
> - `Stat` tiles summarize calls/success/failure, total tokens (`uncached in · cached · out`), avg calls/tokens per session, and cumulative runtime with cache hit % and reasoning. `TokenMix` splits uncached input, cached input, visible output, and reasoning with cache hit/success/latency metrics.

### Visual Blueprints, DAG & Waterfall (`components/workflow-trace-visuals.tsx`)
- **`AgentBlueprintGraphic`**: Renders each `AgentDefinition`'s conceptual SVG node/edge pipeline with tone-coded accent bars (`--wf-tone-*`), capability pills, and curved forward/self/backward Bezier arrows.
- **`WorkflowTraceVisuals`**:
  - Switches between `"split"` (`Graph + timeline`), `"graph"`, and `"timeline"` (`VisualMode`), refreshing a `500ms` live clock while any family run is `"running"`.
  - Computes `buildWorkflowGraph(detail.family, now)` and `buildWorkflowWaterfall(detail.family, { [detail.run.id]: detail.events }, now)`.
  - Renders summary metrics, focusable SVG DAG nodes (`role="button"` inside `.workflow-graph-scroll`), and an indented waterfall timeline with `WaterfallMarker` pins (`tool`, `audit`, `done`, `warn`, `error`).

> [!info]- Details: visual metrics and pin styling
> - Summary strip tracks wall time, family tokens, stage/model counts, peak parallelism, audit count, and running/failed badges alongside token-share bars and hover/focus detail bars.
> - `audit` uses a hollow amber diamond marker to distinguish it from filled amber `warn` pins.

## Relationships
- **Depends on**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-settings`), [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] (`coach-memory`), [[features/coaching-and-reflection|Coaching and Reflection]] (`question-review-details`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`overlay-toast-system`, `interfaces/workspace-route-contract`)
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`workspace-controller`)
