---
feature: agent-eval-suite
type: feature
doctrack_version: "4.1.0"
files:
  - lib/eval-suite-store.ts
  - lib/eval-suite-types.ts
  - lib/eval-model-hints.ts
  - lib/eval-benchmarks.ts
  - data/eval-benchmarks.json
  - lib/coaching-eval.ts
  - lib/coaching-rollout.ts
  - lib/agy-judge.ts
  - app/api/evals/route.ts
  - app/api/evals/labels/route.ts
  - app/api/evals/trace/route.ts
  - app/docs/layout.tsx
  - app/docs/page.tsx
  - app/docs/leaderboards/page.tsx
  - app/docs/evals/page.tsx
  - app/docs/usage/page.tsx
  - components/docs/docs.module.css
  - components/docs/docs-shell.tsx
  - components/docs/model-leaderboards-client.tsx
  - components/evals-view.tsx
  - components/evals-charts.tsx
  - components/evals-trace-viewer.tsx
  - tools/export-eval-snapshot.ts
  - tools/coaching-model-eval.ts
  - tools/coaching-eval.ts
  - tools/evals/auditor-eval.ts
  - tools/evals/debrief-eval.ts
  - tools/evals/mine-auditor-fixtures.ts
  - tools/evals/question-review-eval.ts
  - tools/evals/rating-eval.ts
  - tools/evals/reference-help-eval.ts
  - tools/acp-smoke.ts
  - tools/acp-workflow-eval.ts
  - tools/agent-smoke.ts
  - tools/java-help-eval.ts
  - tools/memory-eval.ts
  - tools/notebook-benchmark-eval.ts
  - tools/question-review-eval.ts
  - tools/ransom-note-acceptance.ts
  - tools/reflection-calibration-eval.ts
  - tools/reflection-development-eval.ts
  - tools/reflection-eval.ts
  - tools/reflection-fixture.ts
  - tools/reflection-intake-eval.ts
  - tools/replay-focus-eval.ts
  - tools/research-live-eval.ts
  - tools/research-regression-eval.ts
  - tools/solving-chunks-eval.ts
  - tools/stock-retrospective-eval.ts
  - tools/trace-smoke.ts
  - tools/prepare-pages-history.ts
  - tools/validate-pages-history.ts
last_updated: 2026-12-13
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Agent Eval Suite"
summary: "Provides Cue2Code's optional isolated offline/live benchmarking infrastructure (evalSuite capability, off by default; opt in locally via C2C_ENABLE_EVAL_SUITE=1 or npm run dev:evals), multi-turn simulated learner rollouts, agy CLI structured LLM-as-judge scoring, Phase 1-5 unified harness quality gates, /evals analytics dashboard, human spot-labeling with Cohen's kappa calibration, published data/eval-benchmarks.json snapshots (npm run eval:publish-snapshot), public /docs documentation & BYOK Model Leaderboards (/docs, /docs/leaderboards, /docs/evals, /docs/usage), and model-picker performance hints."
---

# Agent Eval Suite

## Purpose
Provides Cue2Code's optional isolated offline/live benchmarking infrastructure (`evalSuite` capability, off by default; opt in locally via `C2C_ENABLE_EVAL_SUITE=1` or `npm run dev:evals`), multi-turn simulated learner rollouts, `agy` CLI structured LLM-as-judge scoring, Phase 1-5 unified harness quality gates, `/evals` analytics dashboard, human spot-labeling with Cohen's kappa calibration, published `data/eval-benchmarks.json` snapshots (`npm run eval:publish-snapshot`), public `/docs` documentation & BYOK Model Leaderboards (`/docs`, `/docs/leaderboards`, `/docs/evals`, `/docs/usage`), and model-picker performance hints.

## Architecture

```mermaid
flowchart TD
    CLI[cli-eval-runners] --> ROLL[coaching-rollout-and-judge]
    CLI --> CORE[agent-runtime-and-harness]
    CLI --> COACH[coaching-and-reflection]
    CLI -->|writes report.json & traces.sqlite| STORE[eval-suite-store-and-hints]
    STORE --> API[eval-api-routes]
    API --> UI[evals-dashboard-and-trace-viewer]
    STORE --> SET[agent-runtime-and-harness]
    DIAG[diagnostics-feedback-and-reports] --> STORE
    DIAG --> UI
    SHELL[workspace-shell-and-routing] --> UI
    class CLI,ROLL,STORE,API,UI,CORE,COACH,DIAG,SHELL internal-link;
```

### Components
- [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]]: `.local/evals/` `report.json` & read-only `traces.sqlite` reader, exact McNemar paired comparisons, 8-mode pass-gate leaderboards, `human-labels.json` Cohen's kappa calculator, multi-stage `EvalTraceDigest` builder, allowlisted design-doc loader, and `collectEvalModelHints()` cache for Settings model pickers.
- [[components/agent-eval-suite/coaching-rollout-and-judge|Coaching Rollout and Judge]]: Read-only SQLite attempt discovery, anti-leakage `selectCleanPrefixQuestionReview()` slicing, deterministic coaching checks, distilled `LearnerPersona` multi-turn rollout loop (`runCoachingRollout`), and sandboxed `agy` CLI structured prompt/judge runner (`runAgyStructuredPrompt`).
- [[components/agent-eval-suite/eval-api-routes|Eval API Routes]]: Local-only Node.js Next.js App Router handlers (`GET /api/evals`, `POST`/`DELETE /api/evals/labels`, `GET /api/evals/trace`) with Zod validation and path-traversal guards.
- [[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]]: Five-tab `/evals` UI (`EvalsView`), interactive SVG charts and mode scorecards (`ModelPassRateChart`, `LatencyVsTokensScatter`, `FailureTaxonomyChart`, `RolloutOutcomeChart`, `ModeScorecardTable`), human spot-labeling bar, and `EvalsTraceViewer` (Story / Workflow map / Event log).
- [[components/agent-eval-suite/cli-eval-runners|CLI Eval Runners]]: Unified 8-mode `tools/coaching-model-eval.ts` CLI, Phase 1-5 benchmark harnesses in `tools/evals/*` (`auditor`, `question-review`, `reference-help`, `debrief`, `rating`, `mine-auditor-fixtures`), standalone runtime/ACP/trace smoke and regression scripts, and offline Pages history import/validation tools.

```base
filters:
  and:
    - file.inFolder("components")
    - file.hasLink(this.file)
views:
  - type: table
    name: Components
    order:
      - file.name
      - summary
      - status
      - last_updated
```

## Key Files
- `lib/eval-suite-store.ts`, `lib/eval-suite-types.ts`, `lib/eval-model-hints.ts`: Eval store, aggregations, trace digests, and model hints
- `lib/coaching-eval.ts`, `lib/coaching-rollout.ts`, `lib/agy-judge.ts`: Single-turn extraction, multi-turn rollouts, and `agy` CLI judge/simulator
- `app/api/evals/route.ts`, `app/api/evals/labels/route.ts`, `app/api/evals/trace/route.ts`: Local-only HTTP endpoints
- `components/evals-view.tsx`, `components/evals-charts.tsx`, `components/evals-trace-viewer.tsx`: `/evals` UI, SVG charts, and trace viewer
- `tools/coaching-model-eval.ts`, `tools/evals/auditor-eval.ts`, `tools/evals/debrief-eval.ts`, `tools/evals/mine-auditor-fixtures.ts`, `tools/evals/question-review-eval.ts`, `tools/evals/rating-eval.ts`, `tools/evals/reference-help-eval.ts`, standalone `tools/` eval and smoke scripts (`tools/acp-smoke.ts`, `tools/agent-smoke.ts`, `tools/trace-smoke.ts`, `tools/coaching-eval.ts`, `tools/question-review-eval.ts`, etc.), and `tools/prepare-pages-history.ts`, `tools/validate-pages-history.ts`: CLI benchmarks, smoke checks, regression fixtures, and history migration scripts

## Dependencies
- **Internal**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
- **Concepts**: [[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]], [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]
- **Decisions**: [[decisions/chose-unified-harness-over-sdk-rollout|Chose Unified Harness Over SDK Rollout]], [[decisions/chose-one-control-per-action-and-merged-row-cards|Chose One Control per Action and Merged Row Cards]], [[decisions/chose-app-tokens-and-two-views-for-docs-pages|Chose the App's Tokens and Two Views for the Public Docs Pages]]
- **References**: [[references/imported/AGENT_EVALS_DESIGN|Agent Evals Design]], [[references/imported/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION|Stage-C SDK Pilot Results and Recommendation]], [[references/imported/UNIFIED_AGENT_HARNESS_ARCHITECTURE|Unified Agent Harness Architecture]]
- **External**: `node:sqlite` (`DatabaseSync`), `zod`, `agy` CLI, `react-markdown`, `remark-gfm`, `@mantine/core`, `lucide-react`

## API Surface & Guarantees
- **Strict Live-Data Isolation**: All CLI runners under `tools/coaching-model-eval.ts` and `tools/evals/*` set `C2C_DATABASE=":memory:"` and `C2C_TRACE_DATABASE="<runDir>/traces.sqlite"` prior to runtime imports, preventing mutations to user `practice.sqlite` or `diagnostics.sqlite` files; API routes enforce `localRequest()` and `assertSafeRunId()`.
- **Anti-Leakage Prefix Evaluation**: `extractEvalCasesFromAttempt()` and `selectCleanPrefixQuestionReview()` strictly verify `throughMessageIds ⊆ priorMessages` before reusing historical `QuestionReview` banks, while `stripAttemptForColdQuestionReview()` creates true cold-start snapshots.
- **8-Mode Unified Harness Gates**: Leaderboards and `/evals` overview cards track production readiness gates across `auditor` (5 gates), `question-review` (2 gates), `reference-help` (5 gates), `debrief` (5 gates), `rating` (5 gates), plus `opening`, `checkpoint`, and `rollout` comparisons (`compareStageBVsStageC` with exact two-sided McNemar p-values).

## Notes
- **Optional Eval Suite Gating (`evalSuite`)**: Disabled by default (`DEFAULT_CAPABILITIES.evalSuite = false`), enabled locally via `C2C_ENABLE_EVAL_SUITE=1` (`npm run dev:evals`), and hard-disabled when `capabilities.evalSuite = false`. When disabled, `/evals` returns `404`, `/api/evals/*` returns `501`, the sidebar omits the Eval suite tab (while keeping a public **Docs** link to `/docs`), and `collectEvalModelHints()` returns `data/eval-benchmarks.json` without reading `.local/evals/`.
- `tools/coaching-eval.ts` and `tools/question-review-eval.ts` are standalone legacy/targeted live checks under `tools/`, distinct from `lib/coaching-eval.ts` and `tools/evals/question-review-eval.ts`.
- `.doctrack/` design doc serving in `lib/eval-suite-store.ts` exposes an allowlisted 4-document set (`ALLOWED_DOCS`) from `docs/` (or `C2C_EVALS_DOCS_DIR`).
- **Public docs pages**: `/docs`, `/docs/leaderboards`, `/docs/evals` and `/docs/usage` use the workspace's tokens and controls and follow [[concepts/ui-density-and-navigation-conventions|UI Density and Navigation Conventions]]; `/docs/leaderboards` is two views (Recommended picks, Benchmark explorer) behind a `SectionSwitch`. Gate labels and provider family names are printed as `tools/export-eval-snapshot.ts` writes them (sentence case, ≤ and ≥), so wording changes belong in the exporter and the published `data/eval-benchmarks.json`, not in the page.
