---
feature: agent-eval-suite
type: component
files:
  - components/evals-view.tsx
  - components/evals-charts.tsx
  - components/evals-trace-viewer.tsx
last_updated: 2026-12-05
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
  - Header toggles between **Single run** (grouped `Select` by `MODE_ORDER`) and **Compare (Paired)** (`stage-b-vs-c` suite preset with `DEFAULT_OUTAGED_EXCLUSIONS` checkbox for `ollama/beam` and `ollama/gpt-oss:20b`, or custom baseline/candidate `Select` pair).
- **Tab 1 — Catalog & Leaderboards**:
  - Switches across all 8 `EvalLeaderboardMode` values (`auditor`, `question-review`, `reference-help`, `debrief`, `rating`, `opening`, `checkpoint`, `rollout`) and mode-specific `LEADERBOARD_PRESETS` (`auditor-60`, `qr-all8`, `qr-stock`, `ref-all`, `debrief-all`, `rating-all`, `p1-classic-beam`, `p1-sdk-beam`, `p2-cold-opening`, `stage-b-sol`, `stage-c-sol`, `latest`), displaying `ModeScorecardTable` and merged source-run chips.
  - Lists all `.local/evals/` runs filterable by mode, harness (`classic | sdk`), and search text.
- **Tab 2 — Overview**:
  - Renders mode-specific gate KPI strips (`auditor` recall/FPR/goalpost/clean-rounds, `question-review` cold completion/crashes/milestone recall, `reference-help` URL receipt/lang isolation/spoiler/p95, `debrief` grounding/exercise/policy/p95, `rating` rubric exact/Track B slugs/complexity/p95) or paired McNemar stratum cards (`is-sig` when `p < 0.05`), plus `ModeScorecardTable`, `ModelPassRateChart`, `LatencyVsTokensScatter`, `FailureTaxonomyChart`, and `RolloutOutcomeChart`.
- **Tab 3 — Results Matrix & Inspector Drawer**:
  - **Auditor Mode**: Transposes the matrix to Fixture Rows × Model Columns with bucket filtering (`true-positive-semantic`, `true-negative-clean`, `true-negative-fp-trap`, `moving-goalpost-pass2`, `misses`) and `TP/TN/FP/FN` + `·H` (Stage-A hydrator catch) badges.
  - **Other Single-Turn & Rollout Modes**: Model × Case/Scenario cells with `PASS/FAIL` or `READY/PREMATURE` badges and human-label `★` markers.
  - **Paired Compare Mode**: Shows `Candidate Win` / `SDK Win`, `Both Pass`, `Baseline Win` / `Classic Win`, `Both Fail` cells and side-by-side baseline vs. candidate inspector columns with direct trace jump buttons.
  - **Inspector Components**: `JudgeBars` (subscore bars + strength/failure/rationale), mode-specific breakdown grids, `CoachText` rendering, and `HumanLabelBar` (`POST` / `DELETE /api/evals/labels` with live Cohen's kappa badge in the matrix toolbar).
- **Tab 4 & Tab 5**: Embeds `EvalsTraceViewer` (with trace-enabled run selector) and `Docs & Architecture` Markdown viewer (displaying a historical Stage-C pilot verdict banner on `STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md`).

### SVG Charts & Scorecard (`components/evals-charts.tsx`)
- **`ModelPassRateChart`**: Interactive horizontal SVG bar chart (single-arm or paired baseline/candidate bars) with click-to-filter model selection (`onSelectModel`) and mode-specific inline metrics (`R:/FP:`, `M:`, `U:/Sp:`, `G:/Ex:`, `R:/C:`).
- **`LatencyVsTokensScatter`**: Interactive SVG scatter plot (median approved seconds vs. tokens/approved) with hover readout pill, baseline-to-candidate movement vectors, and SLA budget lines (`5s` reference-help, `6s` auditor, `10s` rating, `15s` debrief, `180s` coaching budget).
- **`FailureTaxonomyChart`**: Visualizes 11 categorized failure/audit counters (`audit` / `schema` / `sdk` / `infra` tones) across single runs or paired baseline → candidate deltas.
- **`RolloutOutcomeChart`**: Stacked horizontal bars for `justifiedReady` (mint), `prematureReady` (amber), `learnerExitWithOpenChecks` (blue), and `deliveryErrorCount` (red).
- **`ModeScorecardTable`**: Mode-aware Mantine/HTML scorecard computing and color-coding (`is-mint` / `is-red`) pass/fail gate badges (`audGates/5`, `qrGates/2`, `refGates/5`, `debGates/5`, `ratGates/5`).

### Trace Inspector (`components/evals-trace-viewer.tsx`)
- **`EvalsTraceViewer`**: Fetches root trace list (`?run=...&list=1`) and selected trace details (`?run=...&id=...&raw=1`) from `/api/evals/trace`.
  - Sidebar filters traces by status (`succeeded`, `failed`, `timed-out`) and substring search, showing duration, token count, and `A:<passes>✓/✗`.
  - Header displays harness badge (`Python SDK` vs `Classic`), family token breakdown bar (`stageUsage`), JSON export download, and 3 sub-views: **Story** (`StepCard` rendering `python-cell` with collapsible stdout/result & traceback, `tool-call`, `hydrator`, `audit`, `validation-error`, `stall`, `question-summary`, `stage-header`, `reply`, and `error`), **Workflow map** (`WorkflowTraceVisuals` + stage switcher buttons), and **Event log** (`RawEventAccordion` with condensed/raw toggle).

## Relationships
- **Part of**: [[features/agent-eval-suite|Agent Eval Suite]]
- **Depends on**: [[components/agent-eval-suite/eval-api-routes|Eval API Routes]], [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`workflow-trace-visuals`, `agent-workflow-graph`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`ui`, `overlay-toast`, `coach-text`)
- **Concepts & References**: [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]], [[references/imported/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION|Stage-C SDK Pilot Results and Recommendation]]
