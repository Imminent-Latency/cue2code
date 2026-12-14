---
type: concept
related_features:
  - "[[features/diagnostics-feedback-and-reports]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/ratings-memory-and-prescription]]"
  - "[[features/agent-eval-suite]]"
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/concept
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Human-in-the-Loop Eval Feedback"
summary: "Cue2Code turns real learner sessions and offline benchmark runs into self-contained, redaction-clean evaluation datasets through three complementary human-in-the-loop mechanisms."
---

# Human-in-the-Loop Eval Feedback

> [!abstract] At a glance
> Learner sentiment ratings, global screenshot bug reports, and `/evals` spot labels all capture self-contained trace snapshots in diagnostics storage. Isolating and scrubbing those bundles ensures eval datasets stay intact even after raw run logs are pruned.

## What it is
Cue2Code turns live learner sessions and offline benchmark runs into **self-contained, redaction-clean evaluation datasets** through three human-in-the-loop mechanisms:
1. **Inline & Session Sentiment Feedback (`AiFeedbackStore` / `AiFeedbackPrompt`)**: Records 4-point ratings (`"great" | "good" | "mixed" | "poor"`) and optional explanations across 9 AI targets alongside an exported trace snapshot in `*.diagnostics.sqlite`.
2. **Global Visual Problem Reporting (`ReportProblemProvider` / `ReviewFlags`)**: Replaces inline flags with the `"Report a problem"` overlay (`components/report-problem.tsx`, `lib/page-inspector.ts`), capturing screenshots, DOM metadata, and scrubbed `review_flags` bundles.
3. **Eval Spot-Labeling & Judge Calibration (`human-labels.json` / `cohensKappa`)**: Lets engineers label `/evals` cells (`"pass" | "fail"`) via `HumanLabelBar` in `components/evals-view.tsx` and computes live Cohen's kappa against `coachOk` and `justifiedReady` verdicts.

> [!info]- Details: feedback payloads and inspector limits
> - Sentiment targets (`scores 1..4`): `coaching-session`, `coaching-message`, `reflection-session`, `reflection-message`, `debrief-evaluation`, `reference-help`, `aoc-reference-help`, `prescription`, `prescription-coach`.
> - Each `ai_feedback` record snapshots hydrated context, `AgentSettings` (`settingsAtCapture`), and `this.log.export(traceId)` so it survives raw trace pruning and exports via `GET /api/feedback?format=jsonl` (NDJSON/JSONL).
> - Problem reporting uses `modern-screenshot` JPEG capture, `inspectElementAtPoint` (`data-report-*` metadata, `computeHighlightPercentBox` coordinates), `useRegisterReportContext` live state, and the last 8 browser errors, storing `0o600` `review-screenshots/` files up to `64 MiB` JSON and `5 MiB` image.
> - Eval spot-labeling persists `human-labels.json` via `lib/eval-suite-store.ts` and `POST`/`DELETE /api/evals/labels`, computing agreement rate and `cohensKappa`.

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

- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]: [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]], [[components/diagnostics-feedback-and-reports/report-problem-page-inspector|Report Problem Page Inspector]], and [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]] store and export feedback and bug bundles.
- [[features/coaching-and-reflection|Coaching and Reflection]]: [[components/coaching-and-reflection/reflection-and-coaching-ui|Reflection and Coaching UI]] embeds `AiFeedbackPrompt` and `SessionFeedbackModal` alongside `data-report-*` DOM attributes.
- [[features/promptbook-reference-help|Promptbook Reference Help]]: [[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]] attaches feedback prompts and scrubs undelivered `javaHelp` answers on report capture.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]: [[components/ratings-memory-and-prescription/prescription-ui-and-coach|Prescription UI and Coach]] captures feedback and hydrates context from `memory_uses` and `agent_runs`.
- [[features/agent-eval-suite|Agent Eval Suite]]: [[components/agent-eval-suite/eval-suite-store-and-hints|Eval Suite Store and Hints]], [[components/agent-eval-suite/eval-api-routes|Eval API Routes]], and [[components/agent-eval-suite/evals-dashboard-and-trace-viewer|Evals Dashboard and Trace Viewer]] manage `human-labels.json` and Cohen's kappa.

> [!info]- Details: feature integration map
> - `lib/ai-feedback.ts`, `lib/ai-feedback-types.ts`, `app/api/feedback/route.ts`, `components/feedback/`: `AiFeedbackProvider`, `SessionFeedbackModal`, `AiFeedbackView` (`/agents/feedback`), JSONL export.
> - `lib/review-flags.ts`, `app/api/review-flags/route.ts`, `components/review-flags.tsx`: visual bug reporting and `/settings/reports[/{flagId}]`.
> - `ReflectionWorkspace`, `FocusedLearning`, `Workspace`'s `Review` view: `reflection-message`, `reflection-session`, `debrief-evaluation`, `coaching-message`, `coaching-session`, `data-report-region`, `data-report-attempt-id`, `data-report-message-id`, `extractSemanticReportContext`.
> - `JavaHelpLog`, `AocHelpChat`: `data-report-region="reference-help"` / `"aoc-reference-help"`, `data-report-trace-id`, `ReviewFlags.create()`.
> - `ProblemPrescription`, `PrescriptionCoachDrawer`: `readPrescriptionRecord` (`memory_uses`, `agent_runs`).
> - `app/api/evals/labels/route.ts`: Results Matrix inspector in `components/evals-view.tsx`.

## Key decisions & contracts
- [[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]]: explains consolidating per-message flags into a global screenshot overlay backed by `useRegisterReportContext` and `data-report-*` hooks.
- [[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]: defines `AiFeedbackInput`/`AiFeedbackRecord` (9 targets, 4 sentiments, JSONL export), `ReviewFlag`/`page-report` schemas, redaction rules, and `64 MiB`/`5 MiB` limits.
