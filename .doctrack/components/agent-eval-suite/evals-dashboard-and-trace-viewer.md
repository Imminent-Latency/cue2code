---
feature: agent-eval-suite
type: component
files:
  - components/evals-view.tsx
  - components/evals-charts.tsx
  - components/evals-trace-viewer.tsx
last_updated: 2026-12-07
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
---

# Evals Dashboard and Trace Viewer

## Responsibility
Renders Cue2Code's 5-tab `/evals` dashboard for browsing cross-run leaderboards, single-run KPI gates, paired Stage-B vs. Stage-C comparisons, interactive results matrices with human spot-labeling, SVG telemetry charts, and SQLite multi-stage trace inspection.

## Component Composition

```mermaid
flowchart TD
    SHELL[workspace-shell-and-routing] --> VIEW[evals-view.tsx]
    VIEW --> CHARTS[evals-charts.tsx]
    VIEW --> TRACE[evals-trace-viewer.tsx]
    TRACE --> WF[workflow-trace-visuals]
    VIEW -->|GET /api/evals & POST/DELETE /api/evals/labels| API[eval-api-routes]
    TRACE -->|GET /api/evals/trace| API
    class VIEW,CHARTS,TRACE,API,SHELL internal-link;
```

## Internal Logic

### Main Dashboard (`components/evals-view.tsx`)
- **Route & Header Controls (`EvalsView`, `EvalsTab`)**:
  - Synchronizes 5 tabs (`"catalog" | "overview" | "matrix" | "traces" | "docs"`) with `onRouteChange` (`syncEvalsRoute`, supporting deep links to `runId` and `traceId`).
  - The `PageHeader` carries only the title, a one-line description and **Refresh**. The run context lives in a `runBar` (`.eval-run-bar`) rendered at the top of the Overview and Results Matrix tabs: **Single run** / **Compare (Paired)** `SectionSwitch`, the grouped run `Select` (by `MODE_ORDER`) plus a one-line run meta (mode + harness badges, auditor, model count, suite; `.eval-run-meta`), or in compare mode the `stage-b-vs-c` preset with `DEFAULT_OUTAGED_EXCLUSIONS` checkbox (`ollama/beam`, `ollama/gpt-oss:20b`) or a custom baseline/candidate `Select` pair.
- **Tab 1 — Catalog & Leaderboards** (`catalogPanel`, `.eval-catalog`): a level-3 `SectionSwitch` (`catalogView`) nests two views.
  - **Leaderboards**: compact `Select`s for the 8 `EvalLeaderboardMode` values (`auditor`, `question-review`, `reference-help`, `debrief`, `rating`, `opening`, `checkpoint`, `rollout`) and the mode's `LEADERBOARD_PRESETS` (`auditor-60`, `qr-all8`, `qr-stock`, `ref-all`, `debrief-all`, `rating-all`, `p1-classic-beam`, `p1-sdk-beam`, `p2-cold-opening`, `stage-b-sol`, `stage-c-sol`, `latest`); shows `ModeScorecardTable` and the merged source-run chips inside a `details` disclosure.
  - **All Eval Runs (N)**: every `.local/evals/` run, filterable by mode and harness (`Select`s) and search text; the table is bounded to `RUN_LIST_LIMIT` (15) rows with an `earlier-show-all` "Show all N (M more)" toggle and an `EmptyState` when filters match nothing.
- **Tab 2 — Overview** (`overviewPanel`): one 4-column `.eval-kpi-strip` of `EvalKpi` tiles (a `StatTile` wrapper; gated metrics show their threshold as an `.eval-kpi-gate` pill coloured pass/fail). Row 1 is pass rate / latency / tokens / judge; gated modes add a second row (`auditor` recall/FPR/goalpost/clean-rounds, `question-review` cold completion/crashes/milestone recall/coverage, `reference-help` URL receipt/lang isolation/spoiler/p95, `debrief` grounding/exercise/policy/p95, `rating` rubric exact/Track B slugs/complexity/p95). Compare mode shows paired McNemar stratum tiles (`is-sig` when `p < 0.05`). Below: `ModeScorecardTable`, then two chart columns (`.eval-charts-col`): `ModelPassRateChart` + `FailureTaxonomyChart` | `LatencyVsTokensScatter` + `RolloutOutcomeChart`.
- **Tab 3 — Results Matrix & Inspector** (`matrixPanel`): every mode uses **Case/Fixture/Scenario Rows × Model Columns** (`.eval-matrix-case-col` / `.eval-auditor-case-col`). Matrix and inspector share one bounded height (`.eval-matrix-split`), each scrolling internally (sticky matrix header).
  - **Auditor Mode**: bucket filtering (`true-positive-semantic`, `true-negative-clean`, `true-negative-fp-trap`, `moving-goalpost-pass2`, `misses`) and `TP/TN/FP/FN` + `·H` (Stage-A hydrator catch) cells.
  - **Other Single-Turn & Rollout Modes**: `PASS/FAIL` or `READY/PREMATURE` cells with human-label `★` markers.
  - **Paired Compare Mode**: `Candidate Win` / `SDK Win`, `Both Pass`, `Baseline Win` / `Classic Win`, `Both Fail` cells and side-by-side baseline vs. candidate inspector columns with direct trace jump buttons.
  - **Inspector Components**: `JudgeBars` (subscore bars + strength/failure/rationale), mode-specific breakdown grids (reference-help sources render as a wrapping link list, `.eval-source-list`), `CoachText` rendering, and `HumanLabelBar` (`POST` / `DELETE /api/evals/labels` with live Cohen's kappa badge in the matrix toolbar).
- **Tab 4**: `tracesPanel` wraps `EvalsTraceViewer` with the inline **Trace DB Run** `Select` (trace-enabled runs) in a `.eval-run-bar`.
- **Tab 5 — Docs & Architecture** (`docsPanel`): a rail (`.eval-doc-rail`) with the document list and an "On this page" outline built from the active doc's `##` headings (`docOutline`, `scrollDocTo`), beside a bounded, internally scrolling `.eval-doc-article` (wide tables and code scroll inside it). The historical Stage-C pilot verdict banner shows above the article for `STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md`.

### SVG Charts & Scorecard (`components/evals-charts.tsx`)
- **Sizing (`useChartWidth`)**: every chart measures its `.eval-svg-scroll` container with a `ResizeObserver` and draws at 1 SVG unit = 1 CSS px (explicit `width`/`height`, min 420px with horizontal scroll below that), so SVG text renders at its CSS size (12px) instead of being scaled by a viewBox.
- **`ModelPassRateChart`**: Interactive horizontal SVG bar chart (single-arm or paired baseline/candidate bars) with click-to-filter model selection (`onSelectModel`) and mode-specific inline metrics (`R:/FP:`, `M:`, `U:/Sp:`, `G:/Ex:`, `R:/C:`).
- **`LatencyVsTokensScatter`**: Interactive SVG scatter plot (median approved seconds vs. tokens/approved) with a fixed hover readout line under the plot, baseline-to-candidate movement vectors, and SLA budget lines labelled `<N>s gate` (`5s` reference-help, `6s` auditor, `10s` rating, `15s` debrief) or `180s budget` (coaching).
- **`FailureTaxonomyChart`**: Visualizes 11 categorized failure/audit counters (`audit` / `schema` / `sdk` / `infra` tones) across single runs or paired baseline → candidate deltas.
- **`RolloutOutcomeChart`**: Stacked horizontal bars for `justifiedReady` (mint), `prematureReady` (amber), `learnerExitWithOpenChecks` (blue), and `deliveryErrorCount` (red).
- **`ModeScorecardTable`**: Mode-aware Mantine/HTML scorecard computing and color-coding (`is-mint` / `is-red`) pass/fail gate badges (`audGates/5`, `qrGates/2`, `refGates/5`, `debGates/5`, `ratGates/5`).

### Trace Inspector (`components/evals-trace-viewer.tsx`)
- **`EvalsTraceViewer`**: Fetches root trace list (`?run=...&list=1`) and selected trace details (`?run=...&id=...&raw=1`) from `/api/evals/trace`.
  - **Bounded layout**: sidebar and detail panel (`.eval-trace-layout`) each grow with content up to a shared viewport cap (`--eval-trace-max-h`, `clamp(520px, 100vh - 140px, 960px)`) and scroll independently (`.eval-trace-list`, `.eval-trace-scroll`); stacked with fixed-height scroll regions below 960px.
  - Sidebar filters traces by status (`succeeded`, `failed`, `timed-out`) and substring search (an "N of M traces" count appears while filtering), showing duration, token count, and `A:<passes>✓/✗`; truncated case labels carry a `title`.
  - Header (`.eval-trace-header` grid): row 1 is the model title (ellipsis + `title`) beside the 3-way `SectionSwitch` and Export JSON; row 2 (`.eval-trace-sub`) is the status and harness (`Python SDK` vs `Classic`) badges followed by role · kind · duration · family tokens · stage runs (controls drop to a third row at ≤1180px); below it the family token breakdown bar (`stageUsage`). A sub-bar (`.eval-trace-subbar`) above the scroll region holds the step count + **Expand all / Collapse all** (Story) or the condensed/raw toggle (Event log).
  - Sub-views: **Story** (`StepCard` per step: `python-cell`, `tool-call`, `hydrator`, `audit`, `validation-error`, `stall`, `question-summary`, `stage-header`, `reply`, `error`), **Workflow map** (`WorkflowTraceVisuals` + stage switcher buttons), and **Event log** (`RawEventAccordion`).
  - **Condensed story**: each card head (`StepHead`, a `<button aria-expanded>` when collapsible) shows title, badges, seq/duration and, while folded, a one-line monospace preview (`stepPreview`: first code line, compact JSON arguments, first issue, or the error / last traceback line in red). `defaultExpanded` opens failed Python cells, rejected audits/hydrator checks and replies; tool calls and passing cells start folded. Open state lives in the viewer (`stepOpen` overrides, reset per loaded trace). Code/JSON blocks are capped at 280px with internal scroll.

## Relationships
- **Part of**: [[features/agent-eval-suite|Agent Eval Suite]]
- **Depends on**: [[components/agent-eval-suite/eval-api-routes|Eval API Routes]], [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`workflow-trace-visuals`, `agent-workflow-graph`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`ui`, `overlay-toast`, `coach-text`)
- **Concepts & References**: [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]], [[references/imported/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION|Stage-C SDK Pilot Results and Recommendation]]
