---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - components/agents-hub.tsx
  - components/agent-diagnostics.tsx
  - components/usage-diagnostics.tsx
  - components/workflow-trace-visuals.tsx
last_updated: 2026-12-11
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
summary: "Provides the /agents/... observability hub, the workflow/run trace inspector, rolling token/cost/latency analytics, and interactive SVG workflow blueprints, DAGs, and waterfall timelines."
---

# Agents Hub and Diagnostics UI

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
  - `"agents"` → `/agents`: Interactive 6-card (3×2) `AGENT_ROSTER` radio grid (`coach` / Reflection Coach, `auditor` / Evidence Auditor, `focused` / Focused Coach, `reference` / Promptbook, `evaluator` / Skill Evaluator, `planner` / Problem Planner) mapped 1:1 to `agentFeatures`, with an `"Agent usage scope"` selector (`"Current model (30d)"` default vs `"All models (30d)"`) above the grid so cards/stats reflect only the currently configured model by default without audit double-counting. Cards show configured `AgentSettings` on one ellipsised line (model name without provider path `· effort`, full `provider/model · effort` in the `title` and in the detail panel's per-feature configuration line; or `Baseline`), 30-day call/token totals + `uncached in · cache hit · out` breakdown (or earlier-model note when empty for the current model), 30-day detail strip (`Calls`, `Tokens` with `uncached in · cached · out`, `Cache hits`, `Avg latency`, with `—` and empty notes when zero), background toggles (`solvingAnalysis`, `preIntakeReview`) for `coach`, embedded `CoachMemory` (`overview`, `preferences`, `evidence`, `used` sections) on both `coach` and `focused`, `AgentBlueprintGraphic`, and top 5 recent workflow roots (`/api/diagnostics?roots=1&roles=...`) or stage runs (`/api/diagnostics?kind=audit` for `auditor`).
  - `"workflows"` → `/agents/workflows` & `/agents/workflows/{traceId}`: Renders `WorkflowTracesView` with `workflowFilterRoles` and `filterSyncKey` synced when drilling down from an agent card.
  - `"usage"` → `/agents/usage`: Renders `UsageDiagnostics`.
  - `"feedback"` → `/agents/feedback`: Renders `AiFeedbackView`.
- **Actions**: Exposes `"Configure models"` (`onConfigureModels`) and `"Inspect workflows"` (`openWorkflowsForAgent`).

### Workflow & Trace Inspector (`components/agent-diagnostics.tsx`)
- **`WorkflowTracesView` & Legacy `AgentDiagnostics`**:
  - Switches between `"workflows"` (`roots=1`, multi-role or single-role filter via `WORKFLOW_DEFINITIONS` + `__agent-group` sentinel, displaying multi-model badges like `modelA + modelB` across hybrid families) and `"all"` (flat run list by `role`), plus `status`, `mode` (`practice` / `test`), and 50-row pagination.
  - Polls run listings every `5000ms` and polls active selected trace families (`detail.family.some(r => r.status === "running")`) every `2500ms`.
  - Toggles between condensed (`presentTraceDetail`) and raw (`&raw=1`) event streams, paginating events in batches of `EVENT_BATCH = 10` (`"Show all"`).
  - Embeds `WorkflowTraceVisuals`, `QuestionReviewDetails` (parsing `questions.review` events via `questionReviewSchema`), `"Related calls"` family switcher with `stageMeta()` + per-call model labels (one call per line in the run detail, since child calls carry `↳`), structured `DiagnosticEventBody` formatters (`audit.hydrator`, `audit.result`, `tool.batch.started`, `question-review.index`, `question-review.sanitized`, `tool.call`, `message.completed`/`message.stream` with `CoachText` for plain replies, `reasoning.summary.completed`/`.stream` as an `.agent-thinking-summary`, `request` instructions disclosure, `thread.configuration` baseInstructions disclosure), and `data-report-region="agent-run"` attributes for `ReportProblemProvider`.
  - **Event-detail layout**: `.diagnostic-event-sections` is a stack of flush bands. Inside it, error blocks (`pre.diagnostic-error`), reply prose (`.coach-prose`) and thinking summaries take the 14px section padding instead of floating as cards, use 12px text, and every code, JSON, prose or thinking block in the run detail stops at 280px and scrolls inside (the Eval Suite convention).
  - **Layout**: list and detail share `--diag-pane-height` and scroll independently. Below a 700px container width they stack (list first, capped at 300px; detail below it) and the detail keeps the same bounded height, so expanding events never lengthens the page.
  - Supports profile-slugged JSON exports (`cue2code-agent-traces{-slug}-{id|date}.json`), retention configuration (`7`, `30`, `90`, `365`, `forever` -> `null`), and confirmed family/all clearing via `Modal` dialogs. Errors and `listing.warning` surface via `useManagedToast("agent-diag-error", ...)`.

### Token & Latency Analytics (`components/usage-diagnostics.tsx`)
- Toolbar follows the Workflows pattern: window and mode `Select`s on the left, Refresh on the right; the explanatory copy is in an "About these totals" footer disclosure (noting that `Uncached in` excludes cache-hit input tokens and `reasoning` is included in `output`).
- Queries `/api/diagnostics?usage=1&mode=${mode}` across `"practice"`, `"test"`, or `"all"`, switching across the 5 rolling windows (`last5h`, `last24h`, `last7d`, `last30d`, `allTime`).
- Displays 4 summary `Stat` tiles (calls/success/failure, total tokens with `uncached in · cached · out`, avg calls & tokens per session, cumulative runtime with cache hit % and reasoning), `TokenMix` stacked bar (`tokenComposition()`: uncached input, cached input, visible output, reasoning + cache hit/success/avg latency strip), and `BucketTable` switched across `"feature"`, `"stage"`, and `"model"` dimensions with separate `Uncached in`, `Cache hit` (% of input), and `Output (reasoning)` columns for BYOK cost inspection.

### Visual Blueprints, DAG & Waterfall (`components/workflow-trace-visuals.tsx`)
- **`AgentBlueprintGraphic`**: Renders each `AgentDefinition`'s conceptual SVG node/edge pipeline with tone-coded accent bars (`--wf-tone-*`), capability pills, and curved forward/self/backward Bezier arrows.
- **`WorkflowTraceVisuals`**:
  - Switches between `"split"` (`Graph + timeline`), `"graph"`, and `"timeline"` (`VisualMode`), refreshing a `500ms` live clock while any family run is `"running"`.
  - Computes `buildWorkflowGraph(detail.family, now)` and `buildWorkflowWaterfall(detail.family, { [detail.run.id]: detail.events }, now)`.
  - Renders summary metrics (wall time, family tokens, stage/model counts, peak parallelism, audit count, running/failed badges), interactive clickable/keyboard-focusable SVG nodes (`role="button"`, token-share progress bars, hover/focus detail bar), and a depth-indented waterfall timeline with `WaterfallMarker` pins (`tool`, `audit`, `done`, `warn`, `error`) and matching legend (the audit pin is a hollow amber diamond so it is distinct from the filled amber `warn` pin). The graph scrolls sideways in `.workflow-graph-scroll` with a styled thin scrollbar.

## Relationships
- **Depends on**: [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]], [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]], [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-settings`), [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] (`coach-memory`), [[features/coaching-and-reflection|Coaching and Reflection]] (`question-review-details`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`overlay-toast-system`, `interfaces/workspace-route-contract`)
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`workspace-controller`)
