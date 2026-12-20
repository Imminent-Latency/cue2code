---
feature: diagnostics-feedback-and-reports
type: feature
doctrack_version: "4.1.0"
files:
  - lib/agent-traces.ts
  - lib/secret-redaction.ts
  - lib/agent-trace-types.ts
  - lib/agent-trace-presentation.ts
  - lib/agent-workflow-graph.ts
  - app/api/diagnostics/route.ts
  - lib/agent-activity.ts
  - lib/agent-activity-types.ts
  - app/api/agent/activity/route.ts
  - components/agent-activity.tsx
  - lib/ai-feedback.ts
  - lib/ai-feedback-types.ts
  - app/api/feedback/route.ts
  - components/feedback/index.ts
  - components/feedback/ai-feedback-prompt.tsx
  - components/feedback/ai-feedback-view.tsx
  - lib/page-inspector.ts
  - components/report-problem.tsx
  - lib/review-flags.ts
  - lib/boundary-pii.ts
  - lib/review-flag-types.ts
  - app/api/review-flags/route.ts
  - components/review-flags.tsx
  - components/agents-hub.tsx
  - components/agent-diagnostics.tsx
  - components/usage-diagnostics.tsx
  - components/workflow-trace-visuals.tsx
last_updated: 2026-12-19
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Diagnostics, Feedback, and Reports"
summary: "Provides Cue2Code's local-first AI observability, token/usage accounting, live in-chat agent activity projection, structured human-AI feedback dataset capture, and global visual problem reporting with DOM element picking and JPEG screenshots, isolated from practice history in a dedicated per-profile SQLite diagnostics database."
---

# Diagnostics, Feedback, and Reports

> [!abstract] At a glance
> Per-profile diagnostics SQLite databases isolate AI run traces, token usage rollups, live activity feeds, human sentiment bundles, and global screenshot bug reports from practice snapshots. Strict credential redaction and delivery gates scrub secrets and hide undelivered answers across all routes.

## Purpose
Provides Cue2Code's local-first AI observability, token/usage accounting, live in-chat agent activity projection, structured human-AI feedback dataset capture, and global visual problem reporting with DOM element picking and JPEG screenshots—isolated from practice history in a dedicated per-profile SQLite diagnostics database.

## Architecture

```mermaid
flowchart TD
    AR[agent-runtime-and-harness] --> AT[agent-traces-and-workflow-graph]
    AT --> ST[storage-and-profiles]
    AT --> ACT[live-agent-activity]
    AT --> FB[human-ai-feedback-system]
    AT --> RF[review-flags-store-and-ui]
    INSP[report-problem-page-inspector] --> RF
    AT --> HUB[agents-hub-and-diagnostics-ui]
    RF --> HUB
    FB --> HUB
    WS[workspace-shell-and-routing] --> HUB
    WS --> INSP
    COACH[coaching-and-reflection] --> ACT
    COACH --> FB
    PB[promptbook-reference-help] --> ACT
    PB --> FB
    RAT[ratings-memory-and-prescription] --> FB
    class AR,AT,ST,ACT,FB,RF,INSP,HUB,WS,COACH,PB,RAT internal-link;
```

### Components
- [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]] — Profile-isolated SQLite `TraceStore` (`agent_runs`, `agent_events`, `diagnostic_settings`, `agent_usage_ledger`), `AsyncLocalStorage` `traced()` scoping, credential `redact()`, crash recovery, stream-folding `presentTraceDetail()`, DAG/waterfall layout (`buildWorkflowGraph`, `buildWorkflowWaterfall`), and `/api/diagnostics`.
- [[components/diagnostics-feedback-and-reports/live-agent-activity|Live Agent Activity]] — `projectActivity()` and `readActivity()` event-to-step projection, anti-spoiler visibility gating in `/api/agent/activity`, and `AgentActivity` polling disclosure UI with clock-skew compensation.
- [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]] — 4-point sentiment capture across 12 `AiFeedbackTarget` types in `AiFeedbackStore` (`ai_feedback` table with independent trace snapshots and `deleteBySubjectKey()` cleanup), `/api/feedback` JSON (`upsert` / `delete`) + NDJSON/JSONL export, `AiFeedbackProvider`, deferred-save `AiFeedbackPrompt` (`Cancel` / `Save` / `Remove`), `SessionFeedbackModal`, and `AiFeedbackView`.
- [[components/diagnostics-feedback-and-reports/report-problem-page-inspector|Report Problem Page Inspector]] — Global `ReportProblemProvider` and topbar `Feedback` menu (`ReportProblemButton`: "Report a problem" + "Suggest a feature" with `"Feature suggestion"` category), fast `modern-screenshot` JPEG capture (`font: false`, `copyScrollbar: false`, filtering hidden/ARIA Monaco chrome), single-pass `O(N)` `redactCaptureClone()`, live editor/view context aggregation (`useRegisterReportContext`), browser error ring buffer, and `lib/page-inspector.ts` DOM/semantic element picker.
- [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]] — Idempotent `ReviewFlags` persistence (`review_flags` table + `0o600` `review-screenshots/` files), `/api/review-flags` JSON & binary screenshot routes, anti-spoiler `javaHelp` scrubbing, and `ReviewFlags` UI with highlight overlays and JSON bundle downloads.
- [[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]] — `/agents/...` `AgentsHub` (Agents roster + `CoachMemory`, Workflows, Usage, AI Feedback), `WorkflowTracesView`, `UsageDiagnostics`, `AgentBlueprintGraphic`, and `WorkflowTraceVisuals`.

## Key Files
- `lib/agent-traces.ts`, `lib/agent-trace-types.ts`, `lib/agent-trace-presentation.ts`, `lib/agent-workflow-graph.ts`, `app/api/diagnostics/route.ts` — Core trace/usage SQLite store, event condensing, workflow graph/waterfall engine, and `/api/diagnostics`
- `lib/agent-activity.ts`, `lib/agent-activity-types.ts`, `app/api/agent/activity/route.ts`, `components/agent-activity.tsx` — Live activity projection, delivery/phase gating, and polling UI
- `lib/ai-feedback.ts`, `lib/ai-feedback-types.ts`, `app/api/feedback/route.ts`, `components/feedback/{index.ts,ai-feedback-prompt.tsx,ai-feedback-view.tsx}` — Human feedback ratings, JSONL eval export, and feedback UI
- `lib/page-inspector.ts`, `components/report-problem.tsx` — Global page snapshot, DOM picker, and `page-report` submission
- `lib/review-flags.ts`, `lib/review-flag-types.ts`, `app/api/review-flags/route.ts`, `components/review-flags.tsx` — Problem report & review flag store, screenshot file serving, and browser UI
- `components/agents-hub.tsx`, `components/agent-diagnostics.tsx`, `components/usage-diagnostics.tsx`, `components/workflow-trace-visuals.tsx` — `/agents/...` hub, trace viewer, usage analytics, and SVG visualizations

## Dependencies
- **Internal**: [[features/storage-and-profiles|Storage and Profiles]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]], [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]], [[features/agent-eval-suite|Agent Eval Suite]]
- **Concepts**: [[concepts/local-first-sqlite-isolation|Local-First SQLite Isolation]], [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]
- **Decisions**: [[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]]
- **Interfaces**: [[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]], [[interfaces/workspace-route-contract|Workspace Route Contract]]
- **External**: `node:sqlite` (`DatabaseSync`), `modern-screenshot`, `zod`, `@mantine/core`, `lucide-react`

## API Surface & Guarantees
- **Profile & Storage Isolation**: All diagnostics (`agent_runs`, `agent_events`, `diagnostic_settings`, `agent_usage_ledger`, `ai_feedback`, `review_flags`) reside in a separate `*.diagnostics.sqlite` file (`0o600` file, `0o700` dir, WAL mode), never inside practice history or snapshots. Clearing raw logs deletes completed root families while keeping `agent_usage_ledger` rollups and independent trace copies embedded inside `ai_feedback` and `review_flags` intact.
- **Security & Redaction**: All routes enforce `localRequest(req)` alongside `redact()`, `redactStringPatterns()`, `withSecretRedactionScope()`, `ReviewFlags` (`review_flag_screenshot_attachments`) attachment checks, and `scrubIncidentalPii()` (`lib/boundary-pii.ts`, `sanitizationVersion >= 2`) to strip secrets and incidental PII before persistence.
- **Anti-Spoiler Boundaries**: `/api/agent/activity` hides step payloads (`detailsHidden: true`) for `java-help` until `deliveredAt` and blocks `reflection`/`coaching` inspection prior to assessment sealing (`review`/`learn`/`complete`). `ReviewFlags.create()` strips undelivered `javaHelp` answers before storing attempt context.

> [!info]- Details: redaction, blob compaction, and screenshot retention
> - `lib/secret-redaction.ts` scrubs URL-encoded and 3-alignment base64 literals and normalizes durable errors via `normalizeSafeError()`, stripping third-party problem fields while keeping user code and judge inputs via `scrubPortableArchivePii()`.
> - `TraceStore` (`harnessVersion: "agent-trace-v2"`) isolates hook degradation via `TraceStore.health()` and compacts payloads using `trace_static_blobs` and committed same-run `turn.input` refs with transactional reachability GC.
> - `ReviewFlags` validates image magic bytes, stores screenshots under scoped immutable keys with SQL-`pending` retry recovery, enforces an earlier of 30d-post-resolution or 90d-post-capture TTL via `sweepExpiredScreenshots()`, and masks `[data-report-redact="block"]` DOM blocks via `redactCaptureClone()`.

## Notes
- `AgentHub` canonical routes are `/agents`, `/agents/workflows`, `/agents/workflows/{traceId}`, `/agents/usage`, and `/agents/feedback`. Platform reports live at `/settings/reports[/{flagId}]`. Former `/agents/reports` and `/agents/flags` links open the corresponding Settings report view.
- `ReviewFlags` and `AiFeedbackStore` share `TraceStore.db` (`traces()`) and both enforce a `64 MiB` cap on serialized JSON bundles, while `page-report` screenshots are decoded out-of-line to `review-screenshots/{id}.{ext}` (`<= 5 MiB`).
