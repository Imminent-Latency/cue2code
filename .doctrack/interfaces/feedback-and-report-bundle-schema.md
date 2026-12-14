---
type: interface
implementors:
  - lib/ai-feedback-types.ts
  - lib/review-flag-types.ts
  - lib/page-inspector.ts
  - components/report-problem.tsx
consumers:
  - features/diagnostics-feedback-and-reports
  - features/assessment-and-recording
  - features/coaching-and-reflection
  - features/promptbook-reference-help
  - features/ratings-memory-and-prescription
  - features/agent-eval-suite
  - features/workspace-shell-and-routing
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/interface
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Interface: Feedback and Report Bundle Schema"
summary: "Defines Cue2Code's 4-point human AI feedback contract (AiFeedbackInput, AiFeedbackRecord) for rating agent outputs and the global DOM, screenshot, and trace review-flag contract (ReviewFlagInput, PageReportTarget, AttemptReviewFlag)."
---

# Interface: Feedback and Report Bundle Schema

> [!abstract] At a glance
> This contract pairs a 4-point human rating model for AI responses with a unified review-flag schema that captures DOM elements, code state, traces, and viewport screenshots from anywhere in the app. Attempt timelines consume only lightweight `AttemptReviewFlag` projections so heavy report payloads never pollute UI replay.

Defines the two observability/diagnostics bundle schemas in Cue2Code: (1) the 4-point human AI feedback contract (`AiFeedbackInput`, `AiFeedbackTarget`, `AiFeedbackRecord`) for rating coaching, reflection, Promptbook, and prescription outputs, and (2) the global DOM/screenshot/trace review-flag contract (`ReviewFlagInput`, `ReviewTarget`, `PageReportTarget`, `ReviewFlag`, `AttemptReviewFlag`) driven by `ReportProblemProvider` and `page-inspector.ts`. See [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]] and [[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]].

## Contract

```mermaid
classDiagram
    class AiFeedbackInput {
        +string id
        +FeedbackSentiment sentiment
        +string note
        +AiFeedbackTarget target
    }
    class AiFeedbackRecord {
        +string id
        +string subjectKey
        +FeedbackInteractionKind kind
        +1|2|3|4 score
        +string polarity
        +string traceState
        +number traceCount
        +FeedbackBundle bundle
    }
    class ReviewFlagInput {
        +string id
        +ReviewCategory category
        +string note
        +ReviewTarget target
    }
    class PageReportTarget {
        +string kind
        +string url
        +Viewport viewport
        +number capturedAt
        +InspectedElementPayload selectedElement
        +CodeSnapshot codeSnapshot
        +PageContext pageContext
        +string screenshotDataUrl
        +string screenshotNote
    }
    class ReviewFlag {
        +string id
        +string status
        +string category
        +string traceState
        +number traceCount
        +ReviewFlagBundle bundle
    }
    AiFeedbackInput ..> AiFeedbackRecord : persisted as
    ReviewFlagInput *-- PageReportTarget : union variant
    ReviewFlagInput ..> ReviewFlag : persisted as
```

```mermaid
sequenceDiagram
    participant UI as Workspace / Views
    participant RP as report-problem-page-inspector
    participant INSP as lib/page-inspector.ts
    participant API as review-flags-store-and-ui
    UI->>RP: useRegisterReportContext(id, getter)
    UI->>RP: startReport()
    RP->>RP: collectSnapshotContext() + domToJpeg (3500ms cap)
    RP->>INSP: inspectElementAtPoint(x, y, "[data-report-overlay]")
    INSP-->>RP: InspectedElementPayload + extractSemanticReportContext()
    RP->>API: POST /api/review-flags { action: "create", flag }
    API-->>RP: { id } -> toast with reportRouteHref(id)
```

### 1. Human AI Feedback Schema (`lib/ai-feedback-types.ts`)

- **4-point sentiment scale (`feedbackSentiments`)**:
  - `"great"` (`score: 4`, `polarity: "positive"`, `"Very helpful"`)
  - `"good"` (`score: 3`, `polarity: "positive"`, `"Mostly helpful"`)
  - `"mixed"` (`score: 2`, `polarity: "negative"`, `"Needs work"`)
  - `"poor"` (`score: 1`, `polarity: "negative"`, `"Not helpful"`)
- **11 `AiFeedbackTarget` discriminated union variants (`kind`)**:
  - `"coaching-session"` (`attemptId`), `"coaching-message"` (`attemptId`, `messageId`)
  - `"reflection-session"` (`attemptId`), `"reflection-message"` (`attemptId`, `messageId`)
  - `"question-review"` (`attemptId`), `"question-review-item"` (`attemptId`, `questionId`)
  - `"debrief-evaluation"` (`attemptId`, `createdAt`)
  - `"reference-help"` (`attemptId`, `messageId`)
  - `"aoc-reference-help"` (`day: 1..25`, `year?`, `messageId`, `language?: "java" | "cpp"`)
  - `"prescription"` (`prescriptionId`)
  - `"prescription-coach"` (`interactionId`, `message`, `reply`, `slug?`, `language?`)
- **Deduplication key (`feedbackSubjectKey`)**: Formats stable keys per target (e.g. `coaching-message:${attemptId}:${messageId}`, `aoc-reference-help:${year ?? AOC_YEAR}:${day}:${messageId}`) for upsert semantics.
- **`AiFeedbackInput` (Zod)**: `{ id?: uuid, sentiment, note?: string (trimmed <= 4000), target: aiFeedbackTargetSchema }`.
- **`AiFeedbackRecord` bundle**: `{ format: "cue2code-ai-feedback", version: 1, capturedAt, updatedAt, target, context, settingsAtCapture, traces, traceNote }` plus summary fields (`subjectKey`, `score`, `polarity`, `mode: "practice" | "test"`, `traceState: "captured" | "unavailable" | "none"`, `traceCount`).

### 2. Review Flag & Page Report Bundle Schema (`lib/review-flag-types.ts`)

- **Categories (`reviewCategories`)**: `"UI / Layout"`, `"AI / Coach response"`, `"Editor issue"`, `"Judge / Runner"`, `"Incorrect information"`, `"Unnecessary question"`, `"Poor recommendation"`, `"Performance / Freeze"`, `"Other"`.
- **`ReviewTarget` discriminated union (`kind`)**:
  - `"reflection" | "coaching" | "java-help"`: `{ attemptId: uuid, messageId }`
  - `"evaluation"`: `{ attemptId: uuid, createdAt: int >= 0 }`
  - `"prescription"`: `{ prescriptionId: uuid }`
  - `"agent-run"`: `{ traceId: uuid }`
  - `"editor"`: `{ attemptId: uuid, source: string <= 2_000_000, editor: editorContextSchema }`
  - `"page-report"` (`pageReportTargetSchema`): `{ url, pageTitle?, viewport: { width, height }, capturedAt, selectedElement?, codeSnapshot?, pageContext?, screenshotDataUrl?, screenshotNote? }`
- **`ReviewFlagInput` (Zod)**: `{ id: uuid, category, note (trimmed <= 4000), target: reviewTargetSchema }`.
- **Persistence projections**:
  - `AttemptReviewFlag` — Lightweight projection attached to attempts (`messageId?`, `evaluationCreatedAt?`, `traceId?`, `focus?`, `editor?`) for timeline rendering without loading screenshots/traces.
  - `ReviewFlag` — Full persisted bundle `{ format: "cue2code-review-flag" | "duoleetcode-review-flag", version: 1, capturedAt, target, context, settingsAtCapture, traces, traceNote }`.

### 3. Page Inspector & Report Context Registration (`lib/page-inspector.ts`, `components/report-problem.tsx`)

- **Context registration hook**: `useRegisterReportContext(id, () => ReportPageContext)` allows views (`Workspace`, editors, modals) to supply `{ view?, attemptId?, messageId?, traceId?, prescriptionId?, aocDay?, problemTitle?, codeSnapshot?: ReportCodeSnapshot }` on demand.
- **DOM inspection (`inspectElementAtPoint(x, y, skipSelector = "[data-report-overlay]")`)**:
  - Walks `document.elementsFromPoint(x, y)` skipping overlays and `<html>`/`<body>` until `rect.width >= 2 && rect.height >= 2`.
  - Extracts `label` (`describeInspectedElement`), `selector` (`buildElementSelector`, up to `5` ancestors / `300` chars, filtering Mantine `m_` classes), `rect`, `textSnippet` (`<= 280` chars), and `semantic` (`extractSemanticReportContext` reading `data-report-region`, `data-report-label`, `data-report-attempt-id`, `data-report-message-id`, `data-report-trace-id`, `data-report-prescription-id`, `data-report-aoc-day`, `data-report-file`).
- **Screenshot & error capture (`ReportProblemProvider`)**:
  - Records up to `8` recent `window` `error` / `unhandledrejection` summaries (`<= 300` chars each).
  - Captures viewport JPEG via `modern-screenshot` (`domToJpeg`, `quality: 0.78`, `backgroundColor: "#0e1518"`, `3500` ms race timeout, ignoring `[data-report-overlay]`) and drops screenshots exceeding `5_500_000` chars with a fallback `screenshotNote`.
  - Auto-selects default category from `selectedElement.semantic.region` (`"AI / Coach response"`, `"Poor recommendation"`, `"Editor issue"`, or `"UI / Layout"`), posts `{ action: "create", flag }` to `/api/review-flags`, and emits `"c2c-review-flags-changed"`.

## Implementors
- [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]] (`lib/ai-feedback-types.ts`) — Defines `aiFeedbackTargetSchema`, `aiFeedbackInputSchema`, `feedbackSubjectKey()`, and `AiFeedbackRecord`.
- [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]] (`lib/review-flag-types.ts`) — Defines `pageReportTargetSchema`, `reviewTargetSchema`, `reviewFlagInputSchema`, `AttemptReviewFlag`, and `ReviewFlag`.
- [[components/diagnostics-feedback-and-reports/report-problem-page-inspector|Report Problem Page Inspector]] (`lib/page-inspector.ts`, `components/report-problem.tsx`) — Implements `ReportProblemProvider`, `useRegisterReportContext`, `inspectElementAtPoint`, `extractSemanticReportContext`, and `computeHighlightPercentBox`.

## Report attempt projections

New report summaries can include a linked `traceId`. Attempt overlays retain their existing message ID, evaluation timestamp, focus, and editor coordinates without requiring report detail hydration. Both legacy and projected records return the same overlay contract.

## Consumers
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] — Settings → Reports displays captured issue reports at `/settings/reports`. The Agents feedback tab displays AI feedback at `/agents/feedback` and offers its JSONL export.
- [[features/assessment-and-recording|Assessment and Recording]] — Projects `AttemptReviewFlag` pins onto `TimelineProjection` (isolated from coach memory/skill evidence).
- [[features/coaching-and-reflection|Coaching and Reflection]] — Hosts 4-point feedback thumbs/ratings on reflection/coaching/debrief messages.
- [[features/promptbook-reference-help|Promptbook Reference Help]] — Hosts feedback controls on `reference-help` and `aoc-reference-help` answers.
- [[features/ratings-memory-and-prescription|Ratings, Memory, and Prescription]] — Hosts feedback controls on prescriptions and prescription-coach chats.
- [[features/agent-eval-suite|Agent Eval Suite]] — Consumes exported human feedback bundles for eval calibration.
- [[features/workspace-shell-and-routing|Workspace Shell and Routing]] — Mounts `ReportProblemProvider` and `AiFeedbackProvider` globally and registers live workspace context.

## Validation rules
1. **Strict target & size limits (`aiFeedbackInputSchema`, `reviewFlagInputSchema`)**:
   - Feedback and flag `note` fields are trimmed and capped at `4000` chars; `prescription-coach` `message` <= `4000`, `reply` <= `8000`.
   - `pageReportTargetSchema` bounds: `url <= 2000`, `viewport` `1..20000`, `selectedElement.selector <= 500`, `textSnippet <= 1000`, `codeSnapshot.source <= 2_000_000`, `selectionText <= 50_000`, `pageContext.recentErrors <= 12` items (`<= 1000` chars each), `screenshotDataUrl <= 6_000_000` chars (client pre-drops at `5_500_000`).
2. **Domain bounds**: `aocDay` / `day` must be an integer `1..25`; `year` (when present on `aoc-reference-help`) `2015..2100`; UUID fields (`id`, `attemptId`, `prescriptionId`, `traceId`) must validate as RFC UUIDs.
3. **Isolation invariant**: Review flags and AI feedback bundles live strictly in profile-scoped observability tables/bundles and **never** mutate learner memory, FSRS retention, or Glicko skill ratings.
