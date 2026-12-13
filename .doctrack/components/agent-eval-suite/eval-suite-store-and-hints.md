---
feature: "[[features/agent-eval-suite]]"
type: component
files:
  - lib/eval-suite-store.ts
  - lib/eval-suite-types.ts
  - lib/eval-model-hints.ts
last_updated: 2026-12-06
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-eval-suite/eval-api-routes|Eval API Routes]]"
  - "[[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]"
depends_on:
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
related:
  - "[[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]"
  - "[[references/imported/AGENT_EVALS_DESIGN|Agent Evals Design]]"
  - "[[references/imported/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION|Stage-C SDK Pilot Results and Recommendation]]"
aliases:
  - "Eval Suite Store and Hints"
summary: "Provides the server-side filesystem/SQLite reader, statistical comparison engine, leaderboard aggregator, trace digest builder, human-label persistence, and model-picker performance hint cache for..."
---

# Eval Suite Store and Hints

## Responsibility
Provides the server-side filesystem/SQLite reader, statistical comparison engine, leaderboard aggregator, trace digest builder, human-label persistence, and model-picker performance hint cache for Cue2Code's evaluation suite.

## Architecture & Data Flow

```mermaid
flowchart TD
    DISK[".local/evals/{runId}/report.json & traces.sqlite"] --> STORE[eval-suite-store]
    DOCS["docs/*.md Architecture & Design"] --> STORE
    LABELS[".local/evals/{runId}/human-labels.json"] --> STORE
    STORE --> HINTS[eval-model-hints]
    STORE --> API[eval-api-routes]
    HINTS --> SETTINGS[agent-settings-and-routing]
    PRES[agent-trace-presentation] --> STORE
    class API,SETTINGS internal-link;
```

## Internal Logic

### Type Contracts (`lib/eval-suite-types.ts`)
- **Modes & Harnesses**: `EvalMode` (`"opening" | "checkpoint" | "rollout" | "auditor" | "question-review" | "reference-help" | "debrief" | "rating" | "suite"`), `EvalLeaderboardMode` (all except `"suite"`), and `EvalHarness` (`"sdk" | "classic"`).
- **Per-Mode Metric & Cell Schemas**:
  - `EvalAuditorMetrics` / `EvalAuditorCellDetail`: `blockingRecall`, `falsePositiveRate`, `movingGoalpostRate`, `avgCleanToolRounds`, `hydratorCatches`, confusion counts (`tp/fp/tn/fn`), `stageCaught`, and `EvalAuditorIssueView[]`.
  - `EvalQuestionReviewMetrics` / `EvalQuestionReviewCellDetail`: `coldCompletionRate`, `lateReceiptCrashes`, `sanitizedRuns`, `totalSanitizationNotes`, `avgQuestions`, `topicCoverageRate`, `coverageCompleteRate`, `avgMilestoneRecall`, `avgWorthSharing`, `avgAskUser`.
  - `EvalReferenceHelpMetrics` / `EvalReferenceHelpCellDetail`: `urlReceiptAccuracy`, `languageIsolationRate`, `spoilerRejectionRate`, `cleanAccuracy`, `auditCallCount`, `prefetchHitRate`, `regenerationCount`.
  - `EvalDebriefMetrics` / `EvalDebriefCellDetail`: `groundingAccuracy`, `exerciseQualityRate`, `policyCleanRate`, `auditCallCount`, `avgStrengths`, `avgGaps`, `avgMoments`.
  - `EvalRatingMetrics` / `EvalRatingCellDetail`: `rubricExactRate`, `clampedRubricRate`, `slugValidityRate`, `complexityAccuracy`, `auditCallCount`, `avgRowError`, `expectedRows`, `primaryDomain`, `conceptsApplied`/`conceptsMissed`.
- **Views & Diagnostics**: `EvalRunSummary`, `EvalRunDetail`, `EvalModelAggregate`, `EvalFailureTaxonomy` (14 failure buckets), `EvalComparisonView` (`EvalPairedStratum`, `EvalPairedCell`, `EvalPairedRollout`), `EvalLeaderboardView` / `EvalLeaderboardModelRow`, `EvalHumanLabel` / `EvalHumanLabelSummary`, `EvalTraceListItem`, `EvalTraceStep` (10 discriminated union variants including `python-cell`, `tool-call`, `hydrator`, `audit`, `question-summary`, `reply`), `EvalTraceDigest`, `EvalTraceResponse`, and `EvalRecommendationDoc`.

### Eval Store, Aggregations & Trace Digests (`lib/eval-suite-store.ts`)
- **Path & Safety Guards**: Resolves `.local/evals` (overridable via `C2C_EVALS_DIR`) and `docs/` (`C2C_EVALS_DOCS_DIR`). `assertSafeRunId()` restricts `runId` to `/^[a-zA-Z0-9._-]+$/` without `..` and verifies `path.resolve(root, clean)` remains inside `getEvalsRootDir()`.
- **Run Listing & Detail (`listEvalRuns`, `getEvalRunDetail`)**:
  - Scans subdirectories with `report.json`, detects `mode` (`detectRunMode()`) and `harness` (`detectHarness()` checking `meta.harness === "sdk"` or `"-sdk-"` in dir name), and separates cold cases via `hasPrecomputedReview === false` or `COLD_CASE_IDS` (`best-time-to-buy-and-sell-stock-d877f1-t1`, `isomorphic-strings-1-t1`).
  - Opens `traces.sqlite` read-only via `node:sqlite` `DatabaseSync` (`openTracesDbReadOnly()`). `extractTaxonomyFromTraces()` classifies errors and trace events (`validation.failed`, `tool.stall_breaker`, `audit.result`, and error regexes for `provider5xx`, `timeout`, `sdkNoPython`, `sdkMaxCells`, `invalidJson`, `questionReview`) per mode. For `rollout` failures, matches `agent_runs` roots by `attemptId` + `model` to populate `failedTurnRootId`.
- **Paired Comparisons (`compareEvalRuns`, `compareStageBVsStageC`, `computeExactMcNemarPValue`)**:
  - Computes exact two-sided binomial McNemar p-values across paired strata (`warm`, `cold`, `all`, `rollout`) for shared models, or aggregates the 3-part Stage-B classic vs. Stage-C Python SDK suite (`stage-b-{opening,checkpoint,rollout}` vs. `stage-c-sdk-{opening,checkpoint,rollout}`).
- **Multi-Run Leaderboards (`getEvalLeaderboard`)**:
  - Merges split batch runs per `harness::modelSpec` (newest run per `itemId` wins) using mode presets (`auditor-60`, `qr-all8`, `qr-stock`, `ref-all`, `debrief-all`, `rating-all`, `p1-classic-beam`, `p1-sdk-beam`, `p2-cold-opening`, `stage-b-sol`, `stage-c-sol`, `latest`).
  - Evaluates pass gates per mode: **Auditor** (5 gates: recall `>=95%`, FPR `<=5%`, moving goalpost `<=2%`, clean tool rounds `<=0.5`, p50 `<=6000ms`), **Question Review** (2 gates: cold completion `>=95%`, 0 late-receipt crashes), **Reference Help** (5 gates: 100% URL receipt, 100% language isolation, spoiler rejection `>=98%`, 0 audit calls, p95 `<5000ms`), **Debrief** (5 gates: 100% grounding, 100% exercise quality, policy clean `>=95%`, 0 audit calls, p95 `<15000ms`), **Rating** (5 gates: rubric exact `>=85%`, 100% slug validity, complexity accuracy `>=85%`, 0 audit calls, p95 `<10000ms`).
- **Human-in-the-Loop Labels (`readHumanLabels`, `saveHumanLabel`, `deleteHumanLabel`, `computeHumanLabelSummary`)**:
  - Stores `{ key, verdict: "pass" | "fail", note?, updatedAt }` in `human-labels.json` per run and computes agreement rate and Cohen's kappa (`cohensKappa`) against automated `coachOk` / `justifiedReady` verdicts.
- **Trace Inspection (`listEvalTraces`, `getEvalTraceDetail`)**:
  - Lists root runs from `traces.sqlite` enriched with `report.json` case labels, canonical `extractTraceUsageTokens()` token sums (excluding `workflow` and `question-review` wrapper rows), and audit pass counts.
  - `buildTraceDigest()` runs `presentTraceDetail()` and synthesizes `stageUsage` (using `extractTraceUsageTokens()` across Codex, Anthropic/Claude ACP cache breakdowns, and Agy `thoughtTokens`) and ordered `EvalTraceStep[]` (parsing SDK `run_notebook` cell feedback via `parseCellFeedback()`, recovering Phase-2 SDK drafts from `message.completed` on audit failure, expanding multi-stage `question-review` pipelines, and listing `audit.hydrator` + `audit` child runs).
- **Design Docs (`listRecommendations`, `getRecommendation`)**: Serves an allowlisted set of 4 markdown docs (`UNIFIED_AGENT_HARNESS_ARCHITECTURE.md`, `STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md`, `AGENT_EVALS_DESIGN.md`, `PYTHON_COACH_SDK_DESIGN.md`).

### Model Picker Hints (`lib/eval-model-hints.ts`)
- **`aggregateEvalModelHints()`**: Scans up to 30 most recent `opening`/`checkpoint` runs (combining newest per `modelSpec::mode`) for warm approval rate, judge scores (`judgeScore` mean including newest `rollout` judge scores), p50 duration, and tokens per approved turn, then overlays metrics from up to 16 recent full `auditor` runs (`totalItems >= 20`) plus up to 12 specialized `reference-help` (`totalItems >= 10`), `debrief` (`totalItems >= 6`), and `rating` (`totalItems >= 6`) runs (persisting numeric `*PassRate` and `*P50Ms` fields alongside `referenceSummaryText`, `debriefSummaryText`, `ratingSummaryText`, and `evaluationSummaryText`).
- **`addAliasKeys()`**: Strips optional `@effort` suffixes (`@low|medium|high|minimal|xhigh|max|ultra`) and registers normalized alias keys across `ollama/<id>`, `openai-compat/ollama/<id>`, `openai-compat/ollama-cloud/<id>`, `agy-acp/<id>`, `claude-acp/<id>`, and unprefixed IDs so `AgentSettings` catalog lookups match regardless of provider prefix or effort suffix.
- **`collectEvalModelHints()`**: Caches results in memory keyed by `${getEvalsRootDir()}::${id:mtimeMs...}` and invokes `getEvalRunDetail(id, undefined, { skipTraces: true })` to avoid opening SQLite trace DBs during settings requests.

## Relationships
- **Part of**: [[features/agent-eval-suite|Agent Eval Suite]]
- **Depends on**: [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`agent-trace-presentation`, `agent-trace-types`), [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`EvalModelHint` in `agent-settings`)
- **Used by**: [[components/agent-eval-suite/eval-api-routes|Eval API Routes]], [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]
- **Concepts & References**: [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]], [[references/imported/AGENT_EVALS_DESIGN|Agent Evals Design]], [[references/imported/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION|Stage-C SDK Pilot Results and Recommendation]]
