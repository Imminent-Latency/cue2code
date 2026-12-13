---
type: concept
related_features:
  - "[[features/diagnostics-feedback-and-reports]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/ratings-memory-and-prescription]]"
  - "[[features/agent-eval-suite]]"
last_updated: 2026-12-11
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Human-in-the-Loop Eval Feedback"
summary: "Cue2Code turns real learner sessions and offline benchmark runs into self-contained, redaction-clean evaluation datasets through three complementary human-in-the-loop mechanisms: 1."
---

# Human-in-the-Loop Eval Feedback

## What it is
Cue2Code turns real learner sessions and offline benchmark runs into **self-contained, redaction-clean evaluation datasets** through three complementary human-in-the-loop mechanisms:
1. **Inline & Session Sentiment Feedback (`AiFeedbackStore` / `AiFeedbackPrompt`)**: Captures 4-point sentiment ratings (`"great" | "good" | "mixed" | "poor"`, scores `1..4`) and optional explanations across 9 AI interaction targets (`coaching-session`, `coaching-message`, `reflection-session`, `reflection-message`, `debrief-evaluation`, `reference-help`, `aoc-reference-help`, `prescription`, `prescription-coach`). Each record snapshots the hydrated context, `AgentSettings` (`settingsAtCapture`), and an independent copy of the linked trace family (`this.log.export(traceId)`) into `ai_feedback` (`*.diagnostics.sqlite`) so it survives raw trace pruning and exports cleanly as NDJSON/JSONL via `GET /api/feedback?format=jsonl`.
2. **Global Visual Problem Reporting (`ReportProblemProvider` / `ReviewFlags`)**: Replaces scattered inline flag widgets with a global `"Report a problem"` toolbar/overlay (`components/report-problem.tsx`, `lib/page-inspector.ts`) that freezes a `modern-screenshot` JPEG viewport capture, lets the user pick any DOM element (`inspectElementAtPoint`, extracting `data-report-*` semantic metadata and responsive `computeHighlightPercentBox` coordinates), merges live mounted editor/view state (`useRegisterReportContext`) plus the last 8 browser errors, scrubs undelivered `javaHelp` answers, and persists `review_flags` + `0o600` `review-screenshots/` bundles (up to `64 MiB` JSON / `5 MiB` image).
3. **Eval Spot-Labeling & Judge Calibration (`human-labels.json` / `cohensKappa`)**: Inside `/evals` (`components/evals-view.tsx`, `lib/eval-suite-store.ts`), `HumanLabelBar` lets engineers spot-label automated LLM-as-judge cells (`"pass" | "fail"`) via `POST`/`DELETE /api/evals/labels` and computes live agreement rate and Cohen's kappa (`cohensKappa`) against automated `coachOk` / `justifiedReady` verdicts.

## Where it appears

```mermaid
graph LR
    CON[human-in-the-loop-eval-feedback] --> DIAG[diagnostics-feedback-and-reports]
    CON --> COACH[coaching-and-reflection]
    CON --> PRH[promptbook-reference-help]
    CON --> RAT[ratings-memory-and-prescription]
    CON --> EVAL[agent-eval-suite]
    CON --> DEC[chose-global-report-inspector-over-inline-flags]
    CON --> INT[feedback-and-report-bundle-schema]
    DIAG --> HAF[human-ai-feedback-system]
    DIAG --> RPI[report-problem-page-inspector]
    DIAG --> RF[review-flags-store-and-ui]
    EVAL --> EVUI[evals-dashboard-and-trace-viewer]
    EVAL --> EVST[eval-suite-store-and-hints]
    class CON,DIAG,COACH,PRH,RAT,EVAL,DEC,INT,HAF,RPI,RF,EVUI,EVST internal-link;
```

- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] — [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]] (`lib/ai-feedback.ts`, `lib/ai-feedback-types.ts`, `app/api/feedback/route.ts`, `components/feedback/`) powers `AiFeedbackProvider`, `AiFeedbackPrompt`, `SessionFeedbackModal`, `AiFeedbackView` (`/agents/feedback`), and JSONL export; [[components/diagnostics-feedback-and-reports/report-problem-page-inspector|Report Problem Page Inspector]] and [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]] (`lib/page-inspector.ts`, `components/report-problem.tsx`, `lib/review-flags.ts`, `app/api/review-flags/route.ts`, `components/review-flags.tsx`) drive visual bug reporting and `/settings/reports[/{flagId}]`.
- [[features/coaching-and-reflection|Coaching and Reflection]] — [[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]] (`ReflectionWorkspace`, `FocusedLearning`) and `Workspace`'s `Review` view embed `AiFeedbackPrompt` and `SessionFeedbackModal` for `reflection-message`, `reflection-session`, `debrief-evaluation`, `coaching-message`, and `coaching-session`, while attaching `data-report-region` / `data-report-attempt-id` / `data-report-message-id` attributes for `extractSemanticReportContext`.
- [[features/promptbook-reference-help|Promptbook Reference Help]] — [[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]] (`JavaHelpLog`, `AocHelpChat`) attaches `AiFeedbackPrompt` to `reference-help` and `aoc-reference-help` answers and exposes `data-report-region="reference-help"` / `"aoc-reference-help"` and `data-report-trace-id` for visual reports, while `ReviewFlags.create()` strips undelivered `javaHelp` entries before saving.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — [[components/ratings-memory-and-prescription/prescription-ui-and-coach|Prescription UI and Coach]] (`ProblemPrescription`, `PrescriptionCoachDrawer`) embeds `AiFeedbackPrompt` for `prescription` and `prescription-coach` targets, hydrating context from `memory_uses` (`readPrescriptionRecord`) and `agent_runs` traces on capture.
- [[features/agent-eval-suite|Agent Eval Suite]] — [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]] (`lib/eval-suite-store.ts`), [[components/agent-eval-suite/eval-api-routes|Eval API Routes]] (`app/api/evals/labels/route.ts`), and [[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]] (`components/evals-view.tsx`) persist `human-labels.json` spot-labels per eval run and surface live Cohen's kappa calibration in the Results Matrix inspector.

## Key decisions & contracts
- [[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]] — Why Cue2Code consolidated inline per-message flag buttons into a global screenshot + DOM picker overlay backed by `useRegisterReportContext` and `data-report-*` hooks.
- [[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]] — Defines the `AiFeedbackInput`/`AiFeedbackRecord` (9 targets, 4 sentiments, JSONL export) and `ReviewFlag`/`page-report` bundle contracts, redaction rules, and `64 MiB`/`5 MiB` limits.
