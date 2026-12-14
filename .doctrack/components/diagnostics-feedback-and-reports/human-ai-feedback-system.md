---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - lib/ai-feedback.ts
  - lib/ai-feedback-types.ts
  - app/api/feedback/route.ts
  - components/feedback/index.ts
  - components/feedback/ai-feedback-prompt.tsx
  - components/feedback/ai-feedback-view.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/coaching-and-reflection|Coaching and Reflection]]"
  - "[[features/promptbook-reference-help|Promptbook Reference Help]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
  - "[[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]]"
depends_on:
  - "[[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
related:
  - "[[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]"
  - "[[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]"
aliases:
  - "Human AI Feedback System"
summary: "Captures four-point human sentiment ratings across 11 AI targets with isolated context and trace snapshots in SQLite (ai_feedback), streaming JSONL eval datasets via /api/feedback and rendering inline, modal, and browser UIs."
---

# Human AI Feedback System

> [!abstract] At a glance
> `AiFeedbackStore` persists structured sentiment ratings alongside hydrated target context, `AgentSettings`, and independent trace-family exports inside `ai_feedback` so feedback bundles survive log pruning. `AiFeedbackProvider`, `AiFeedbackPrompt`, and `AiFeedbackView` capture inline ratings and browse or stream NDJSON/JSONL datasets.

## Responsibility
Captures structured human sentiment ratings (`great`, `good`, `mixed`, `poor`) and optional explanations across 11 AI interaction targets, snapshots full redaction-clean eval bundles (context, `AgentSettings`, and independent multi-root trace-family copies) into SQLite (`ai_feedback`), exports JSONL datasets via `/api/feedback`, and renders inline, modal, and dataset-browser UIs.

## Architecture & Capture Flow

```mermaid
flowchart TD
    PROMPT[AiFeedbackPrompt and SessionFeedbackModal] --> PROV[AiFeedbackProvider]
    PROV --> API[feedback API route]
    API --> STORE[AiFeedbackStore]
    STORE --> TS[agent-traces-and-workflow-graph]
    STORE --> ST[storage-and-profiles]
    STORE --> SET[agent-runtime-and-harness]
    VIEW[AiFeedbackView] --> API
    class TS,ST,SET internal-link;
```

## Internal Logic

### Target Schemas & Subject Keying (`lib/ai-feedback-types.ts`)
- **Sentiments (`feedbackSentiments`, `FEEDBACK_SENTIMENT_META`)**: Maps `"great"` (`4`, `"Very helpful"`), `"good"` (`3`, `"Mostly helpful"`), `"mixed"` (`2`, `"Needs work"`), and `"poor"` (`1`, `"Not helpful"`) to scores `1..4` and polarity.
- **Interaction Targets (`aiFeedbackTargetSchema`, `feedbackInteractionKinds`)**: Discriminated union across 11 kinds:
  - `coaching-session` (`attemptId`) → `coaching-session:{attemptId}`
  - `coaching-message` (`attemptId`, `messageId`) → `coaching-message:{attemptId}:{messageId}`
  - `reflection-session` (`attemptId`) → `reflection-session:{attemptId}`
  - `reflection-message` (`attemptId`, `messageId`) → `reflection-message:{attemptId}:{messageId}`
  - `question-review` (`attemptId`) → `question-review:{attemptId}`
  - `question-review-item` (`attemptId`, `questionId`) → `question-review-item:{attemptId}:{questionId}`
  - `debrief-evaluation` (`attemptId`, `createdAt`) → `debrief-evaluation:{attemptId}:{createdAt}`
  - `reference-help` (`attemptId`, `messageId`) → `reference-help:{attemptId}:{messageId}`
  - `aoc-reference-help` (`day`, optional `year`, `messageId`, optional `language`) → `aoc-reference-help:{year ?? AOC_YEAR}:{day}:{messageId}`
  - `prescription` (`prescriptionId`) → `prescription:{prescriptionId}`
  - `prescription-coach` (`interactionId`, `message`, `reply`, optional `slug`, `language`) → `prescription-coach:{interactionId}`
- **Bundle Shape (`AiFeedbackRecord`)**: `{ format: "cue2code-ai-feedback", version: 1, capturedAt, updatedAt, target, context, settingsAtCapture, traces, traceNote }`.

### SQLite Store, Snapshot Capture & JSONL Export (`lib/ai-feedback.ts`)
- **Schema (`AiFeedbackStore`)**: Opens `ai_feedback` asynchronously over `TraceStore.db` (`SqlDatabase` via `await AiFeedbackStore.open(log?)` -> `await traces()`, lazy `ready()`), keyed by `id` and `subjectKey`.
- **Idempotent Upsert (`upsert`)**:
  - Validates `aiFeedbackInputSchema`, derives `subjectKey = feedbackSubjectKey(target)`, and preserves `id`, `createdAt`, and prior `note` (when `input.note` is omitted) on `ON CONFLICT(subjectKey) DO UPDATE`.
  - Hydrates context from `memory_uses`, `agent_runs`, `aocDatabase().getHelp()`, or `store(attemptId).get(attemptId)` depending on target kind.
  - Exports linked run families via `this.log.export(id)` or `this.log.exportMany(ids)` (`rootIdsForAttemptKind()`, `traceState: "captured" | "unavailable" | "none"`) alongside `readAgentSettings()` (`settingsAtCapture`).
  - Applies `redact()` to `summary` and `bundle` within a `64 MiB` (`64 * 1024 * 1024` bytes) ceiling before upsert.
- **Queries & Dataset Export**: Provides async `get()`, `getBySubjectKey()`, `forAttempt()`, `forSubjectKeys()` (<=200 keys), `list()` (1–200 items, `countsBySentiment`, `countsByKind`), and chronological `exportJsonl()`.

> [!info]- Details: table columns, target hydration, and export streaming
> - `ai_feedback` columns: `id` PK, `subjectKey` UNIQUE, `createdAt`, `updatedAt`, `kind`, `sentiment`, `score`, `attemptId`, `summary` JSON, `bundle` JSON, indexed on `createdAt DESC`, `attemptId`, and `(kind, sentiment)`.
> - Hydration paths: `readPrescriptionRecord` + `prescriptionSchema` (`memory_uses`), `agent_runs` (`prescription-coach`), `await (await aocDatabase()).getHelp()` (`aoc-reference-help`), and `await (await store(attemptId)).get(attemptId)` (supporting `"legacy-feedback"` in `coaching-message`, embedding `questionReview` in `reflection-message`, and `question-review` / `question-review-item`). Multi-root capture covers `reflection-session`, `reflection-message` + `question-review`, and `question-review-item` analyst/judge/root traces via `await this.log.export(id)` and `await this.log.exportMany(ids)`.
> - `list()` defaults to 50 items; `exportJsonl()` orders `ORDER BY createdAt ASC, rowid ASC` emitting `{ ...summary, bundle }` JSON lines from a single read snapshot in byte-bounded batches via a private unlinked spool file. Changed inline bundles supersede stale mirrors, and upserts resolve stable IDs and inherited notes inside the write transaction after capture.

### HTTP Endpoint (`app/api/feedback/route.ts`)
- Enforces `localRequest(req)` (`runtime = "nodejs"`).
- **`GET`**: Supports `?id=<uuid>`, `?format=jsonl` (`application/x-ndjson; charset=utf-8` download `cue2code-ai-feedback.jsonl`), `?subjectKeys=...`, `?attemptId=<uuid>`, and paginated `list()` (`kind`, `sentiment`, `attemptId`, `offset`).
- **`POST`**: Requires `body.action === "upsert"` and delegates to `await (await AiFeedbackStore.open()).upsert(body.feedback)`.

### React Provider, Prompts & Browser (`components/feedback/*`)
- **`AiFeedbackProvider` & `useAiFeedbackLookup` (`ai-feedback-prompt.tsx`)**: Batches lookups (`ensureAttempt`, `ensureSubjectKeys` <= 120 keys), caches `AiFeedbackSummary` by `subjectKey` (`initialItems`, `generationRef`), and exposes `reset()` on profile/sandbox switch.
- **`AiFeedbackPrompt` & `SessionFeedbackModal`**:
  - Tracks `editing` (`false` default), `localSaved` per `subjectKey`, and concurrent `persist()` via `persistSeqRef`, preserving drafts while `editing || noteOpen` and collapsing hydrated items (`resolveInlineFeedbackMode`).
  - `variant="inline"`: Renders borderless `.ai-feedback-pill.compact` (`shortLabel` + `title`) buttons saving immediately (`persist(s, note, false)`) with `"Why did you choose that answer?"` (`maxLength=4000`) and `.ai-feedback-inline` container wrapping.
  - `variant="session"` & `SessionFeedbackModal`: Card/modal radio pills with `"Edit"`, `"Save & continue"`, and `"Skip & continue"`, switching `.ai-feedback-card` between 1-row, 2x2 grid (`<=429px`), and text-only (`<280px`) layouts.
- **`AiFeedbackView` (`ai-feedback-view.tsx`)**: Renders 5 `StatTile` rollups (`.ai-feedback-stat`), filter toolbar (`diag-toolbar`, `"Refresh"`, `"Export JSONL"`), list/detail inspector (`CoachText` `"AI output"`, JSON bundle), `"About this dataset"` disclosure, and `useManagedToast("ai-feedback-error", ...)`.

> [!info]- Details: prompt responsive sizing and dataset inspector
> - `variant="inline"` dispatches `"cue2code-ai-feedback-changed"`; `.ai-feedback-inline` keeps prompt + non-wrapping buttons on one row when both fit, drops the button group below when narrow, and folds buttons `2×2` under `300px`. Inside modals, `.ai-feedback-card` drops its border and padding.
> - `GET /api/feedback?format=jsonl` sets `Content-Disposition: attachment; filename="cue2code-ai-feedback.jsonl"` and `Cache-Control: no-store`.
> - `AiFeedbackView` displays positive rate `%`, `"N ratings · newest first"`, filtered empty text, row `title`, and `h4` `"AI output"`.

## Relationships
- **Depends on**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-settings-store`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`overlay-toast-system`)
