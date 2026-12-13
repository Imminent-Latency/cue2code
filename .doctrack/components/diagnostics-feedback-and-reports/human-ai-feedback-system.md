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
last_updated: 2026-12-10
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
summary: "Captures structured human sentiment ratings (great, good, mixed, poor) and optional explanations across 11 AI interaction targets, snapshots full redaction-clean eval bundles (context,..."
---

# Human AI Feedback System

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
- **Sentiments (`feedbackSentiments`, `FEEDBACK_SENTIMENT_META`)**: Four-point scale mapped to scores `1..4` and polarity: `"great"` (`4`, `"Very helpful"`, positive), `"good"` (`3`, `"Mostly helpful"`, positive), `"mixed"` (`2`, `"Needs work"`, negative), `"poor"` (`1`, `"Not helpful"`, negative).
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
- **Schema (`AiFeedbackStore`)**: Operates asynchronously over `TraceStore.db` (`SqlDatabase` resolved via `await AiFeedbackStore.open(log?)` -> `await traces()`, with lazy `ready()`), creating `ai_feedback` (`id` PK, `subjectKey` UNIQUE, `createdAt`, `updatedAt`, `kind`, `sentiment`, `score`, `attemptId`, `summary` JSON, `bundle` JSON) with indexes on `createdAt DESC`, `attemptId`, and `(kind, sentiment)`.
- **Idempotent Upsert (`upsert`)**:
  - Validates input with `aiFeedbackInputSchema`, resolves `subjectKey = feedbackSubjectKey(target)`, and preserves existing `id`, `createdAt`, and prior `note` (when `input.note` is omitted) on conflict inside an atomic async transaction/query flow.
  - Hydrates target context from `memory_uses` (`readPrescriptionRecord` + `prescriptionSchema`), `agent_runs` (for `prescription-coach` fallback trace lookup), `await (await aocDatabase()).getHelp()` (`aoc-reference-help`), or `await (await store(attemptId)).get(attemptId)` (supporting `"legacy-feedback"` in `coaching-message`, embedding `questionReview` inside `reflection-message`, and hydrating `question-review` / `question-review-item`).
  - Snapshots independent copies of all linked run families via `await this.log.export(id)` (single trace) or `await this.log.exportMany(ids)` (multi-root capture for `reflection-session` all turns + `question-review`, `reflection-message` + `question-review`, and `question-review-item` analyst/judge/root traces via `rootIdsForAttemptKind()`, surviving future trace pruning/retention expiry; records `traceState: "captured" | "unavailable" | "none"`), plus `readAgentSettings()` as `settingsAtCapture`.
  - Applies `redact()` to both `summary` and `bundle`, enforces a `64 MiB` (`64 * 1024 * 1024` bytes) encoded bundle ceiling, and upserts via `ON CONFLICT(subjectKey) DO UPDATE`.
- **Queries & Dataset Export**: Async `get()`, `getBySubjectKey()`, `forAttempt()`, `forSubjectKeys()` (capped at 200 keys), `list()` (paginated 1–200 items, default 50, returning `countsBySentiment` and `countsByKind` rollups), and `exportJsonl()` (chronological `ORDER BY createdAt ASC, rowid ASC`, one `{ ...summary, bundle }` JSON line per record).

- Feedback detail and JSONL exports resolve optional verified artifact references. A changed inline bundle takes precedence over a stale mirror. The upsert chooses the stable ID and inherited note inside the write transaction after capture. The HTTP JSONL export renders from a single read snapshot in byte-bounded batches, then streams a private unlinked spool file.

### HTTP Endpoint (`app/api/feedback/route.ts`)
- Enforces `localRequest(req)` (`runtime = "nodejs"`).
- **`GET`**: Supports `?id=<uuid>`, `?format=jsonl` (streams `application/x-ndjson; charset=utf-8` with `Content-Disposition: attachment; filename="cue2code-ai-feedback.jsonl"` and `Cache-Control: no-store`), `?subjectKeys=...` (comma-separated bulk hydration), `?attemptId=<uuid>` (when `kind` and `sentiment` are omitted), and paginated `list()` filtering by `kind`, `sentiment`, `attemptId`, `offset`.
- **`POST`**: Requires `body.action === "upsert"` and delegates to `await (await AiFeedbackStore.open()).upsert(body.feedback)`.

### React Provider, Prompts & Browser (`components/feedback/*`)
- **`AiFeedbackProvider` & `useAiFeedbackLookup` (`ai-feedback-prompt.tsx`)**: Deduplicates client fetches (`ensureAttempt`, `ensureSubjectKeys` batching up to 120 keys) and caches `AiFeedbackSummary` by `subjectKey` across messages/cards. Accepts optional `initialItems`, guards in-flight fetches via a monotonic `generationRef`, and exposes `reset()` (called by `Workspace` on profile/sandbox switch to clear cached entries and bump fetch epoch so mounted prompts re-hydrate).
- **`AiFeedbackPrompt` & `SessionFeedbackModal`**:
  - `editing` defaults to `false` (representing user-initiated Edit mode only), `localSaved` is scoped to `subjectKey`, `subjectKey` changes reset local draft/saving state, `persist()` guards concurrent saves with `persistSeqRef`, and saved-state sync avoids overwriting drafts while `editing || noteOpen`. Consequently, async cache hydration on initial mount or page reload immediately collapses inline prompts to the saved summary (`resolveInlineFeedbackMode`).
  - `variant="inline"`: Single-click sentiment buttons (`shortLabel`, text only, borderless `.ai-feedback-pill.compact`, full label in `title`) immediately persist (`persist(s, note, false)`) and open an optional `"Why did you choose that answer?"` `Textarea` (`maxLength=4000`); dispatches window event `"cue2code-ai-feedback-changed"`. `.ai-feedback-inline` is a size container: the prompt and the button group (which never wraps internally) share one row whenever both fit, the whole group drops below the prompt when they do not (prompt lengths vary, so there is no fixed threshold), and the buttons go 2×2 below 300px.
  - `variant="session"` & `SessionFeedbackModal`: Card/modal prompt with radio pills (icon + full label), optional note form, `"Edit"` toggle on saved state, and `"Save & continue"` / `"Skip & continue"` callbacks. `.ai-feedback-card` is a size container: one row of four pills when its content box is over 429px, a 2×2 grid below, icons dropped below 280px; inside a modal body the card loses its own border and padding.
- **`AiFeedbackView` (`ai-feedback-view.tsx`)**: Follows the Workflows layout: one row of 5 compact `StatTile` rollups (`.ai-feedback-stat`, sentence-case label, positive/negative edge tone; 4 sentiments + positive rate `%`, all-time and unfiltered), a `diag-toolbar` with kind/sentiment filters on the left and `"Refresh"` + `"Export JSONL"` download link on the right, list/detail grid (`"N ratings · newest first"`, filtered empty line, row `title`), and an `"About this dataset"` footer disclosure holding the help copy. Live refresh on `"cue2code-ai-feedback-changed"`, `CoachText` output preview (`h4` "AI output"), and raw bundle JSON inspector; errors route through `useManagedToast("ai-feedback-error", ...)`.

## Relationships
- **Part of**: [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **Depends on**: [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]], [[features/storage-and-profiles|Storage and Profiles]], [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-settings-store`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`overlay-toast-system`)
- **Used by**: [[features/coaching-and-reflection|Coaching and Reflection]], [[features/promptbook-reference-help|Promptbook Reference Help]], [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]], [[features/agent-eval-suite|Agent Eval Suite]], [[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]]
- **Concepts & Interfaces**: [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]], [[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]
