---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - lib/review-flags.ts
  - lib/review-flag-types.ts
  - app/api/review-flags/route.ts
  - components/review-flags.tsx
last_updated: 2026-12-11
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/onboarding-and-settings|Settings → Reports]]"
depends_on:
  - "[[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]]"
  - "[[components/diagnostics-feedback-and-reports/report-problem-page-inspector|Report Problem Page Inspector]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
related:
  - "[[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]]"
  - "[[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]"
aliases:
  - "Review Flags Store and UI"
summary: "Manages durable problem reports and legacy review flags (ReviewFlags) in SQLite (review_flags) with on-disk 0o600 screenshot binary storage, idempotent capture of linked..."
---

# Review Flags Store and UI

## Responsibility
Manages durable problem reports and legacy review flags (`ReviewFlags`) in SQLite (`review_flags`) with on-disk `0o600` screenshot binary storage, idempotent capture of linked attempts/prescriptions/traces/`AgentSettings`, local-only HTTP access via `/api/review-flags`, and the `ReviewFlags` report browser UI.

## Architecture & Bundle Persistence

```mermaid
flowchart TD
    INSP[report-problem-page-inspector] --> API[review-flags API route]
    API --> RF[ReviewFlags store]
    RF --> TS[agent-traces-and-workflow-graph]
    RF --> DISK[review-screenshots directory]
    RF --> ST[storage-and-profiles]
    UI[ReviewFlags browser UI] --> API
    UI --> INSP
    class INSP,TS,ST internal-link;
```

## Internal Logic

### Target Schemas & Categories (`lib/review-flag-types.ts`)
- **Categories (`reviewCategories`)**: `"UI / Layout"`, `"AI / Coach response"`, `"Editor issue"`, `"Judge / Runner"`, `"Incorrect information"`, `"Unnecessary question"`, `"Poor recommendation"`, `"Performance / Freeze"`, `"Other"`.
- **Target Union (`reviewTargetSchema`)**: Supports 6 target kinds:
  - `page-report` (`pageReportTargetSchema`: `url`, `pageTitle`, `viewport`, `capturedAt`, optional `selectedElement` with `InspectedSemanticContext`, optional `codeSnapshot` up to 2 MB source / 50 KB selection, optional `pageContext` with up to 12 `recentErrors`, optional `screenshotDataUrl` / `screenshotNote`).
  - `reflection` / `coaching` / `java-help` (`attemptId`, `messageId`).
  - `evaluation` (`attemptId`, `createdAt`).
  - `prescription` (`prescriptionId`).
  - `agent-run` (`traceId`).
  - `editor` (`attemptId`, `source`, `editorContextSchema`).

### SQLite Persistence, Screenshot Files & Anti-Spoiler Guards (`lib/review-flags.ts`)
- **Storage & Screenshot Isolation (`ReviewFlags`)**: Operates asynchronously via `await ReviewFlags.open(log?, screenshotDir?)` (with lazy `ready()`), creating `review_flags` (`id` PK, `createdAt`, `status` `'open'|'resolved'`, `requestHash`, `summary` JSON, `bundle` JSON) inside `TraceStore.db` (`SqlDatabase`). Resolves `screenshotDir` to `path.join(path.dirname(log.file), "review-screenshots")` (or `os.tmpdir()/cue2code-test-review-screenshots` when `log.file === ":memory:" || log.file === ":custom:"`), enforcing `0o700` dir and `0o600` file permissions and `UUID_RE` + path-containment checks in `getScreenshot(id)`.
- **Idempotency (`create`)**: Hashes `reviewFlagInputSchema.parse(raw)` with `traceHash(input)` (`requestHash`). Re-submitting the same `id` with the same hash returns the existing record; different content throws an error.
- **Screenshot Extraction**: Parses `SCREENSHOT_DATA_URL_RE` (`jpeg`/`jpg`/`png`/`webp`, max `5 MiB` decoded bytes), writes `${id}.${ext}` to disk, and strips `screenshotDataUrl` from `storedTarget` before saving the JSON bundle.
- **Context Hydration & Security**:
  - `page-report`: Links `attemptId`, `aocDay` (`await (await aocDatabase()).getDay()`), or `prescriptionId` (`memory_uses`), falling back to the latest `agent_runs` row for `attemptId` if `traceId` wasn't supplied.
  - `editor`: Validates coordinates via `validateEditorContext()` against `target.source` and verifies `replay(a, target.editor.seq) === target.source` when `seq` is provided.
  - Attempt-scoped targets scrub undelivered `javaHelp` entries (`answer: undefined`, `research: undefined`, `sources: undefined`) so un-delivered Promptbook responses cannot leak into flags.
  - Captures `await this.log.export(traceId)` (independent copy surviving trace pruning) and `readAgentSettings()`, redacts via `redact()`, and enforces a `64 MiB` (`64 * 1024 * 1024` bytes) bundle ceiling.
  - Async `get()`, `list()`, `setStatus()`, and `forAttempt(attemptId)`. The attempt overlay reads `messageId`, `evaluationCreatedAt`, `traceId`, `focus`, and `editor` from a side table for new captures. Legacy rows fall back to the same JSON paths in the bundle. The report summary carries the optional trace ID.

- The report detail reader accepts inline bundles and verified artifact references. The attempt overlay and report list read their projections without fetching objects. See [[guides/diagnostic-artifact-rollback|Diagnostic Artifact Compatibility and Rollback]].

### HTTP Route (`app/api/review-flags/route.ts`)
- Guards all handlers with `localRequest(req)` (`runtime = "nodejs"`).
- **`GET`**: Serves binary screenshots via `?screenshot=<uuid>` (`Cache-Control: private, max-age=3600`), single flag `?id=<uuid>`, attempt flags `?attemptId=<uuid>`, or paginated `list(status, offset)` (`LIMIT 50`).
- **`POST`**: Handles `action: "status"` (`open` | `resolved`) and `action: "create"`.

### Report Browser UI (`components/review-flags.tsx`)
- Follows the Workflows layout: `diag-toolbar` with the status filter (`All reports` / `Open` (`"open"`) / `Reviewed` (`"resolved"`)) on the left and `"Refresh"` on the right, list/detail grid (50 per page, `"N reports · newest first"`, filtered empty line), and an `"About these reports"` footer disclosure holding the retention/snapshot help copy. Auto-refreshes on `"c2c-review-flags-changed"`.
- Detail order: title + status, meta, note, trace note, actions (`"Download review bundle"` → `cue2code-review-${id}.json`, `"Mark reviewed"` / `"Reopen"` toggle), then the screenshot, selected-area selector, `CoachText` "Captured content", and disclosures for `visibleSource`, `{ target, context }`, `settingsAtCapture`, and preserved `traces`.
- The screenshot is scaled to fit inside `.report-screenshot-frame.detail` (max 360px tall, never cropped) within an image-sized `.review-captured-shot` stage, so the `computeHighlightPercentBox()` percentage box always lands on the captured element.

## Relationships
- **Part of**: [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **Depends on**: [[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]], [[components/diagnostics-feedback-and-reports/report-problem-page-inspector|Report Problem Page Inspector]], [[features/storage-and-profiles|Storage and Profiles]], [[features/editor-and-languages|Editor and Languages]] (`editor-context`), [[features/assessment-and-recording|Assessment and Recording]] (`replay`), [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-settings-store`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`overlay-toast-system`)
- **Used by**: [[components/workspace-shell-and-routing/onboarding-and-settings|Settings → Reports]]
- **Decisions & Interfaces**: [[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]], [[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]
