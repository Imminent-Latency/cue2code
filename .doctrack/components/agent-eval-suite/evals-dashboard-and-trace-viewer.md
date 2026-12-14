---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - components/evals-view.tsx
  - components/evals-charts.tsx
  - components/evals-trace-viewer.tsx
  - components/docs/docs.module.css
  - components/docs/docs-shell.tsx
  - components/docs/model-leaderboards-client.tsx
  - app/docs/layout.tsx
  - app/docs/page.tsx
  - app/docs/leaderboards/page.tsx
  - app/docs/evals/page.tsx
  - app/docs/usage/page.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/agent-eval-suite/eval-api-routes|Eval API Routes]]"
  - "[[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
related:
  - "[[decisions/chose-app-tokens-and-two-views-for-docs-pages|Chose the App's Tokens and Two Views for the Public Docs Pages]]"
  - "[[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]"
  - "[[references/imported/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION|Stage-C SDK Pilot Results and Recommendation]]"
aliases:
  - "Evals Dashboard and Trace Viewer"
summary: "Renders Cue2Code's 5-tab /evals dashboard for browsing cross-run leaderboards, single-run KPI gates, paired Stage-B vs. Stage-C comparisons, interactive results matrices with human spot-labeling, SVG telemetry charts, and SQLite multi-stage trace inspection."
---

# Evals Dashboard and Trace Viewer

> [!abstract] At a glance
> `EvalsView` organizes `/evals` across Catalog, Overview, Results Matrix, Traces, and Docs tabs with bounded tables, measured-width SVG charts, and human spot-labeling (`HumanLabelBar`). `EvalsTraceViewer` and the public `/docs/*` pages inspect SQLite agent traces and published leaderboard snapshots using shared design tokens.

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
  - `PageHeader` keeps title, description, and **Refresh**, while `.eval-run-bar` (`runBar`) holds **Single run** / **Compare (Paired)** switches, grouped run selectors (`MODE_ORDER`), and `.eval-run-meta` on Overview and Matrix tabs.
- **Tab 1 — Catalog & leaderboards** (`catalogPanel`, `.eval-catalog`): a level-3 `SectionSwitch` (`catalogView`) nests two views.
  - **Leaderboards**: Picks from 8 `EvalLeaderboardMode` values and `LEADERBOARD_PRESETS` to render `ModeScorecardTable` (bounded by `SCORECARD_LIMIT` 12) and a `details` disclosure listing merged source runs.
  - **All eval runs (N)**: Filters `.local/evals/` runs by mode, harness, and search (`EmptyState`), showing `RUN_LIST_LIMIT` (15) rows plus `earlier-show-all` with `middleTruncate` IDs (`.eval-runs-id`).
- **Tab 2 — Overview** (`overviewPanel`): Renders 4-column `EvalKpi` tiles (`.eval-kpi-strip`, `.eval-kpi-gate` pass/fail pills, paired `is-sig` McNemar tiles), `ModeScorecardTable`, and `chartGrid` (`.eval-charts-panel` `SectionSwitch` over single full-width charts).
- **Tab 3 — Results matrix & inspector** (`matrixPanel`): Renders Case × Model grids (`.eval-matrix-case-col` / `.eval-auditor-case-col`) inside bounded split height (`.eval-matrix-split`) with sticky headers:
  - **Auditor Mode**: bucket filtering (`true-positive-semantic`, `true-negative-clean`, `true-negative-fp-trap`, `moving-goalpost-pass2`, `misses`) and `TP/TN/FP/FN` + `·H` (Stage-A hydrator catch) cells.
  - **Other Single-Turn & Rollout Modes**: `PASS/FAIL` or `READY/PREMATURE` cells with human-label `★` markers.
  - **Paired Compare Mode**: `Candidate Win` / `SDK Win`, `Both Pass`, `Baseline Win` / `Classic Win`, `Both Fail` cells and side-by-side baseline vs. candidate inspector columns with direct trace jump buttons.
  - **Inspector Components**: Combines `JudgeBars` (`.eval-judge-rationale`), mode breakdown grids (`.eval-source-list`), `CoachText`, and `HumanLabelBar` (`POST` / `DELETE /api/evals/labels` with live Cohen's kappa badge).
- **Tab 4**: `tracesPanel` wraps `EvalsTraceViewer` with the inline **Trace DB Run** `Select` (trace-enabled runs) in a `.eval-run-bar`.
- **Tab 5 — Docs & architecture** (`docsPanel`): Pairs `.eval-doc-rail` (`"On this page"` `##` headings via `docOutline`, `scrollDocTo`) beside scrolling `.eval-doc-article`, displaying the Stage-C pilot banner on `STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md`.

> [!info]- Details: dashboard selectors, chart modes, and presets
> - `runBar` dropdown spans 420px with 12px sentence-case `.eval-select-group-label` headings, showing `stage-b-vs-c` (`DEFAULT_OUTAGED_EXCLUSIONS`: `ollama/beam`, `ollama/gpt-oss:20b`) or baseline/candidate pairs in Compare mode (`mode + harness`, auditor, model count, suite).
> - Modes & presets: `auditor`, `question-review`, `reference-help`, `debrief`, `rating`, `opening`, `checkpoint`, `rollout`; `LEADERBOARD_PRESETS` (`auditor-60`, `qr-all8`, `qr-stock`, `ref-all`, `debrief-all`, `rating-all`, `p1-classic-beam`, `p1-sdk-beam`, `p2-cold-opening`, `stage-b-sol`, `stage-c-sol`, `latest`); scorecards include any selected row beyond 12 via `"Show all N (M more)"`. `middleTruncate` preserves suffixes like `-ollama-new-2-retry` (29 chars, full id in `title`).
> - `EvalKpi` (`StatTile` wrapper) adds a second gated row for `auditor` (recall/FPR/goalpost/clean-rounds), `question-review` (cold completion/crashes/milestone recall/coverage), `reference-help` (URL receipt/lang isolation/spoiler/p95), `debrief` (grounding/exercise/policy/p95), and `rating` (rubric exact/Track B slugs/complexity/p95); McNemar triggers `p < 0.05`. `chartView` (`Pass rate`, `Failures`, `Latency vs tokens`, `Rollout outcomes`) drives `ModelPassRateChart`, `FailureTaxonomyChart`, `LatencyVsTokensScatter`, and `RolloutOutcomeChart`.
> - `JudgeBars` shows 12px `"Strength:"` (mint) / `"Failure:"` (red) notes and `"Full rationale"` `details`.

### SVG Charts & Scorecard (`components/evals-charts.tsx`)
- **Sizing (`useChartWidth`)**: Measures `.eval-svg-scroll` via `ResizeObserver` at 1 SVG unit = 1 CSS px (min 420px) so 12px SVG labels never scale down inside `viewBox`.
- **`ModelPassRateChart`**: Interactive horizontal SVG bar chart (single-arm or paired baseline/candidate bars) with click-to-filter model selection (`onSelectModel`) and mode-specific inline metrics (`R:/FP:`, `M:`, `U:/Sp:`, `G:/Ex:`, `R:/C:`).
- **`LatencyVsTokensScatter`**: Interactive SVG scatter plot (median approved seconds vs. tokens/approved) with a fixed hover readout line under the plot, baseline-to-candidate movement vectors, and SLA budget lines labelled `<N>s gate` (`5s` reference-help, `6s` auditor, `10s` rating, `15s` debrief) or `180s budget` (coaching).
- **`FailureTaxonomyChart`**: Visualizes 11 categorized failure/audit counters (`audit` / `schema` / `sdk` / `infra` tones) across single runs or paired baseline → candidate deltas.
- **`RolloutOutcomeChart`**: Stacked horizontal bars for `justifiedReady` (mint), `prematureReady` (amber), `learnerExitWithOpenChecks` (blue), and `deliveryErrorCount` (red).
- **`ModeScorecardTable`**: Renders gate badges (`is-mint`/`is-red`, `audGates/5`, `qrGates/2`, `refGates/5`, `debrief` `debGates/5`, `ratGates/5`) bounded by `SCORECARD_LIMIT` (`earlier-show-all`), with wrapping threshold headers and truncated Source IDs.
- **Figure columns**: `ModeScorecardTable` (`is-metrics`) aligns metric cells right (`is-text` left for Model, Harness, Source) and run lists align numeric columns (`is-num` Models, p50, Tok/OK) right in seconds.
- **Labels and marks**: Tabs, headings, and leaderboard titles in `lib/eval-suite-store.ts` use sentence case, rendering pass/fail/label via `Mark` / `LabelStar` icons (`.eval-mark.is-ok | .is-bad | .is-label`) ([[decisions/chose-near-neutral-ramp-and-single-accent|Chose a Near-Neutral Ramp and a Single Accent]]).

> [!info]- Details: scorecard headers and icon mappings
> - `ModeScorecardTable` wraps column headers before thresholds (`"Recall / (≥95%)"`) when narrow and truncates `.eval-scorecard-source-id` at 160px (`title` shows full id and merged-run count). Feature names (Question Review, Reference Help, Debrief Synthesizer, Rating Attribution) keep capitals, and `Mark`/`LabelStar` carry `aria-label` instead of `✓ ✗ ★`.

### Trace inspector (`components/evals-trace-viewer.tsx`)
- **`EvalsTraceViewer`**: Fetches root trace list (`?run=...&list=1`) and selected trace details (`?run=...&id=...&raw=1`) from `/api/evals/trace`.
  - **Bounded layout**: sidebar and detail panel (`.eval-trace-layout`) each grow with content up to a shared viewport cap (`--eval-trace-max-h`, `clamp(520px, 100vh - 140px, 960px)`) and scroll independently (`.eval-trace-list`, `.eval-trace-scroll`); stacked with fixed-height scroll regions below 960px.
  - Sidebar filters traces by status (`succeeded`, `failed`, `timed-out`) and substring search (an "N of M traces" count appears while filtering), showing duration, token count, and `A:<passes>✓/✗`; truncated case labels carry a `title`.
  - Header (`.eval-trace-header`): displays model title, `SectionSwitch`, Export JSON, `.eval-trace-sub` (`Python SDK` vs `Classic`, role, tokens), `stageUsage` bar, and `.eval-trace-subbar` (**Expand all / Collapse all** or Event log toggle).
  - Sub-views: **Story** (`StepCard` per step: `python-cell`, `tool-call`, `hydrator`, `audit`, `validation-error`, `stall`, `question-summary`, `stage-header`, `reply`, `error`), **Workflow map** (`WorkflowTraceVisuals` + stage switcher buttons), and **Event log** (`RawEventAccordion`).
  - **Condensed story**: Collapsible `StepHead` (`<button aria-expanded>`) renders a single-line monospace `stepPreview` (`defaultExpanded` opens failures, rejections, and replies), keeping viewer `stepOpen` state and 280px code/JSON scroll caps.

### Public docs pages (`app/docs/*`, `components/docs/*`)
- **Shell (`DocsShell`, `components/docs/docs-shell.tsx`)**: Wordmark + `"Docs"` + `"Open workspace"` over a 240px sidebar (row links `<=900px`) serving server components from `lib/eval-benchmarks.ts` and `data/eval-benchmarks.json` (`"Cue2Code · Docs · Model leaderboards"`).
- **Styles (`components/docs/docs.module.css`)**: Uses only `:root` tokens (`app/globals.css`), no text `<12px`, weights `400`/`500` (`600` on wordmark), global `.pill`, and `.earlier-show-all`.
- **Leaderboards (`ModelLeaderboardsClient`, `components/docs/model-leaderboards-client.tsx`)**: Switches (`section`) between *Recommended picks* (`snapshot.recommendedByRole` cards linking `selectMode(role.mode)`) and *Benchmark explorer* (`Select`, `TextInput`, gate `.pill`/`Checkbox`, `SpeedAccuracyChart`, table).
- **Chart (`SpeedAccuracyChart`)**: Plots pass rate vs. median latency (`useMeasuredWidth` from `components/rating-trajectory.tsx`, 12px labels, `role="img"`, hover-only points, 45% opacity on missed gates, highlighted point halo).
- **Table**: `ROW_LIMIT = 12` rows (`"Show all N (M more)"`), right-aligned `styles.num` columns, mint/amber `5/5` gate counts, neutral pass bars, wrapping `Metrics`, and sideways-scrolling model specs.
- **Provider family (`Family`)**: a dot in the series colour (`FAMILY_COLORS`: `--mint`, `--blue`, `--amber`, `--wf-tone-analysis`, `--muted`) and the label from `PROVIDER_FAMILY_LABELS`, the same in the chart legend, the table and the role cards.
- **Copy**: `/docs/usage` quotes Settings labels exactly as the app shows them ("Problem library", "Evidence verification", "Background & usage controls"); check them when a Settings label changes.

> [!info]- Details: trace sub-bar breakpoints and docs explorer filters
> - `.eval-trace-header` wraps controls onto a third row at `<=1180px` alongside `status`, `harness`, `role · kind · duration · family tokens · stage runs`. `.eval-trace-list` / `.eval-trace-scroll` isolate Story (`defaultExpanded` passes cells & folded tool calls via `stepOpen`).
> - In *Benchmark explorer*, benchmark `Select` embeds case counts, `Checkbox` (`"Only models passing all N gates"`) renders for gated benchmarks, and `selectMode` resets gates and unsupported sorts. `/docs` pages render cleanly without `/api/state`.

## Relationships
- **Depends on**: [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`workflow-trace-visuals`, `agent-workflow-graph`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`ui`, `overlay-toast`, `coach-text`)
