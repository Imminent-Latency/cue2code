---
feature: "[[features/promptbook-reference-help]]"
type: component
files:
  - lib/promptbook.ts
  - lib/java-help.ts
  - lib/java-help-service.ts
  - app/api/java-help/route.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/promptbook-reference-help/promptbook-panel-and-composer|Promptbook Panel and Composer]]"
depends_on:
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
implements:
  - "[[interfaces/promptbook-editor-context-contract|Promptbook Editor Context Contract]]"
  - "[[interfaces/agent-harness-and-audit-contract|Agent Harness and Audit Contract]]"
related:
  - "[[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
aliases:
  - "Promptbook Threads and Service"
summary: "Manages Promptbook multi-thread derivation (lib/promptbook.ts), redacted evidence projections and recording moments (lib/java-help.ts), recording-anchored two-phase request/deliver/stop persistence (lib/java-help-service.ts), and the local-only /api/java-help HTTP route handler (app/api/java-help/route.ts) with per-attempt concurrency locking, tracing, and cooperative cancellation."
---

# Promptbook Threads and Service

> [!abstract] At a glance
> `/api/java-help` and `java-help-service.ts` separate Promptbook generation (`askJavaHelp`) from UI acknowledgment (`deliverJavaHelp`) so replies stay redacted until rendered during an active attempt. Multi-thread helpers group messages by `threadId` with fallback titles derived from the learner's first question.

## Responsibility
Manages Promptbook multi-thread derivation (`lib/promptbook.ts`), redacted evidence projections and recording moments (`lib/java-help.ts`), recording-anchored two-phase request/deliver/stop persistence (`lib/java-help-service.ts`), and the local-only `/api/java-help` HTTP route handler (`app/api/java-help/route.ts`) with per-attempt concurrency locking, tracing, and cooperative cancellation.

## Lifecycle & State Machine

```mermaid
stateDiagram-v2
    [*] --> Pending: askJavaHelp (request event seq)
    Pending --> Ready: run() returns ReferenceAnswer + db.save
    Pending --> Failed: error or stop / markPendingJavaHelpStopped
    Ready --> Delivered: deliverJavaHelp (response event seq)
    Failed --> Pending: askJavaHelp retry (same id & payload)
```

## Internal Logic

### Multi-Thread Derivation (`lib/promptbook.ts`)
- Exports `PROMPTBOOK_NAME = "Promptbook"` and `DEFAULT_PROMPTBOOK_THREAD_ID = "default"`.
- `normalizePromptbookThreadId(threadId?)` trims and falls back to `"default"`.
- `derivePromptbookThreads(entries, draftThreadIds = [])` groups `JavaHelp`-like records by normalized `threadId`, tracking `count`, earliest `createdAt`, latest `updatedAt`, and resolving the thread title from the latest sanitized `chatTitle` (`normalizePromptbookChatTitle`) or falling back to `autoTitleFromQuestion(firstQuestion)` (stripping conversational lead-ins while preserving code identifiers), sorted ascending by `createdAt`.
- Appends any unseen `draftThreadIds` as `isDraft: true` (`label: "New chat"`, `count: 0`), or synthesizes a single `"default"` draft thread when empty.
- `promptbookThreadLabel(thread)` formats `"New chat"` for drafts and `"{label} ({count})"` for populated threads.

### Evidence Projections & Moments (`lib/java-help.ts`)
- Defines `ReferenceAnswer` as `Pick<JavaHelp, "answer" | "chatTitle" | "kind" | "topics" | "sources" | "model" | "effort" | "research">`.
- `publicJavaHelp(attempt)` strips `answer`, `chatTitle`, `sources`, and `research` from any `JavaHelp` entry lacking `deliveredAt`, preventing unrendered/unacknowledged answers from leaking to clients before delivery confirmation.
- `referenceEvidence(attempt)` constructs auditor-safe evidence objects annotating delivered entries (`"Reference answer made available during the timed attempt. This does not prove it was read or applied."`) vs. undelivered entries (`"Question recorded; no answer was delivered during the assessment..."`).
- `javaHelpMoments(attempt)` maps each `JavaHelp` entry to a `Moment` (`seq: requestSeq`, `endSeq: responseSeq ?? null`, `label: languageConfig(a.language).helpLabel`, `confidence: "high"`) noting explicitly that API lookups alone do not establish a learning gap or solution hint.

### Recording-Anchored Persistence Service (`lib/java-help-service.ts`)
- **`askJavaHelp(db, id, input, run, now)`**:
  1. Loads attempt via `db.get(id, now)` and verifies `input.editor` against recording state at `input.seq` using `validateEditorContext(a, input.editor, input.seq)`.
  2. Enforces idempotency & immutability: if an entry with `input.id` already exists with different `question`, `requestSeq`, normalized `threadId`, or `editor` (`!sameEditorContext`), throws `"A saved help request cannot be replaced."`; if `existing.state === "ready"`, returns early.
  3. Requires the attempt to be active (`active()`: `phase === "active" && !sealed && now < deadline`), verifies a matching `"assistance"` recording event at `input.seq` with `assistanceStage === "request"` not inside any pause window (`event()`), and blocks concurrent pending or ready-undelivered entries (`"Wait for the previous reference reply first."`).
  4. Saves the entry with `state: "pending"`, invokes `run(question, threadFilteredDeliveredHistory, editor)` under `throwIfAborted()`, and on success merges the `ReferenceAnswer` with `state: "ready"` and `generatedAt`. On error (including `isAgentInterruptedError`), transitions `state` to `"failed"` (`"Stopped by user."` on interrupt) and rethrows.
- **`deliverJavaHelp(db, id, helpId, seq, now)`**: Inside `db.transaction()`, verifies `help.state === "ready"`, checks `active(a, now)`, validates the `"response"` assistance event at `seq` (`seq > help.requestSeq` and `anchor.at + 5000 >= help.generatedAt`), and stamps `deliveredAt = now` and `responseSeq = seq`.
- **`markPendingJavaHelpStopped(db, id)`**: Transactional fallback marking all `"pending"` entries `"failed"` with `"Stopped by user."`.

### HTTP Route (`app/api/java-help/route.ts`)
- `runtime = "nodejs"`, `maxDuration = 300`. Uses `globalThis.duoReferenceLocks` (`Set<string>`) to enforce at most one active `ask` generation per `attemptId`.
- **`GET /api/java-help?id=<uuid>`**: Guarded by `localRequest(req)`; returns `{ help: publicJavaHelp(store(id).get(id)) }`.
- **`POST /api/java-help`**: Guarded by `localRequest(req)` and a discriminated union on `action`:
  - `"stop"`: Calls `cancelAndWait(javaHelpRunKey(attemptId), 5000)`; if no lock is held, invokes `markPendingJavaHelpStopped`; returns `{ ok: true, stopped, help }`.
  - `"deliver"`: Calls `deliverJavaHelp(store(attemptId), attemptId, id, seq)` and returns `{ help }`.
  - `"ask"`: Requires `question` (1..5000 chars), acquires `duoReferenceLocks`, registers `registerActiveRun(javaHelpRunKey(attemptId))`, enters `withAbortSignal(...)` and `traced({ role: "java help", kind: "workflow", mode: sandbox || demonstration ? "test" : "practice" })`, resolves `attemptLanguage(attempt)`, and delegates to `askJavaHelp(..., answerJavaReference(..., lang))`, releasing lock and active run in `finally`.

## Relationships
- **Delegates Execution to**: [[components/promptbook-reference-help/reference-help-harness|Reference Help Harness]] (via `answerJavaReference` in [[features/agent-runtime-and-harness|Agent Runtime and Harness]])
- **Depends on**: [[features/storage-and-profiles|Storage and Profiles]] (`store`, `http`), [[features/assessment-and-recording|Assessment and Recording]] (`Attempt`, `events`, `pauses`), [[features/editor-and-languages|Editor and Languages]] (`editor-context`, `languages`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`agent-traces`)
