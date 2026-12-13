---
type: decision
status: accepted
date: 2026-12-05
related_features:
  - "[[features/diagnostics-feedback-and-reports]]"
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/ratings-memory-and-prescription]]"
  - "[[features/editor-and-languages]]"
last_updated: 2026-12-11
tags:
  - doctrack/type/decision
  - doctrack/status/accepted
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Global Report Inspector Over Inline Flags"
summary: "Cue2Code needed two complementary human feedback loops across a complex, multi-surface workspace: 1."
---

# Decision: Chose Global Report Inspector Over Inline Flags

## Status
**Accepted**

## Context
Cue2Code needed two complementary human feedback loops across a complex, multi-surface workspace:
1. **Rich bug and UI/AI problem reporting**: Issues frequently cross component boundaries—a Monaco editor LSP glitch, an AoC terminal layout bug, a misleading AI response, or a browser exception—requiring visual context (what the user saw and clicked), exact editor cursor/selection state, recent console/promise errors, and linked agent traces. Scattering inline `ReviewFlagButton` controls on individual AI cards added visual noise, failed to cover non-AI surfaces (editor, layout, judge runner, AoC), and captured only narrow record IDs without screenshots or DOM selectors.
2. **Structured human AI quality evaluation**: For AI coaching, reflection, debriefs, Promptbook help, and problem prescriptions, Cue2Code also needed lightweight 4-point sentiment labels (`great`, `good`, `mixed`, `poor`) that build an exportable JSONL evaluation dataset (`cue2code-ai-feedback.jsonl`) with self-contained trace copies.

## Decision
Replace scattered inline `ReviewFlagButton` controls with a **two-part architecture**:

1. **Global Visual Problem Inspector (`components/report-problem.tsx`, `lib/page-inspector.ts`)**:
   - Mount `<ReportProblemProvider>` once at the root (`app/page.tsx`, `app/[...slug]/page.tsx`) and place `<ReportProblemButton>` globally in the shell header and `WorkbenchToolbar` (`compact`).
   - **Live Context Aggregation (`useRegisterReportContext`)**: Mounted views and editors (`CodeEditor`, `AocWorkbench`, etc.) register lightweight getters (`ReportPageContext`), prioritizing active editor cursor/selection snapshots (`cursorLine`), alongside a global `window` `"error"` / `"unhandledrejection"` ring buffer (`recentErrors`, up to 8 sanitized strings).
   - **Frozen JPEG Screenshot + DOM Element Picker**: Clicking `<ReportProblemButton>` captures `document.body` via `modern-screenshot`'s `domToJpeg` (`scale: 1`, `quality: 0.78`, `3500ms` timeout, `5.5M`-char cap, filtering `[data-report-overlay]`) and opens a capturing-phase picking overlay (`inspectElementAtPoint`). Clicking any region (or choosing `"Whole page"`) extracts `buildElementSelector()`, bounding boxes (`computeHighlightPercentBox`), and nearest `data-report-*` semantic attributes (`data-report-region`, `data-report-attempt-id`, `data-report-message-id`, `data-report-trace-id`, `data-report-prescription-id`, `data-report-aoc-day`, `data-report-file`), auto-selecting the matching category (`"AI / Coach response"`, `"Poor recommendation"`, `"Editor issue"`, `"UI / Layout"`).
   - **Durable Self-Contained Storage (`lib/review-flags.ts`)**: `/api/review-flags` (`ReviewFlags` in `diagnostics.sqlite`) extracts binary screenshots to `review-screenshots/{id}.{ext}` (`0o600`, max `5 MiB`), scrubs undelivered `javaHelp` answers to preserve anti-spoiler invariants, snapshots linked `AgentSettings` and independent `TraceStore.export(traceId)` trace copies, and renders them with responsive highlight overlays in `ReviewFlags` (`/settings/reports/{flagId}`). Settings houses reports from the entire platform. Former Agents report links still open the matching report.
2. **Unified `AiFeedbackPrompt` Across All AI Surfaces (`components/feedback/ai-feedback-prompt.tsx`, `lib/ai-feedback.ts`)**:
   - Standardize lightweight inline/modal sentiment capture (`great | good | mixed | poor` + optional explanation) across all 9 `AiFeedbackTarget` kinds (`coaching-session`, `coaching-message`, `reflection-session`, `reflection-message`, `debrief-evaluation`, `reference-help`, `aoc-reference-help`, `prescription`, `prescription-coach`).
   - Store idempotent `ai_feedback` bundles (with independent trace snapshots and `AgentSettings`) in `diagnostics.sqlite` and expose paginated inspection + NDJSON/JSONL dataset export (`/api/feedback?format=jsonl`).

```mermaid
flowchart TD
    BTN[Global ReportProblemButton] --> SNAP[domToJpeg + collectSnapshotContext]
    SNAP --> PICK[inspectElementAtPoint + data-report-*]
    PICK --> RFAPI["/api/review-flags"]
    RFAPI --> RFDB[review_flags + 0600 review-screenshots]
    AI[All 9 AI Surfaces] --> AFP[AiFeedbackPrompt]
    AFP --> FBAPI["/api/feedback"]
    FBAPI --> FBDB[ai_feedback + JSONL Export]
    RFDB --> HUB[agents-hub-and-diagnostics-ui]
    FBDB --> HUB
    class HUB internal-link;
```

## Alternatives considered

| Alternative | Pros | Cons | Why rejected |
|-------------|------|------|--------------|
| Inline `ReviewFlagButton` controls on every AI message and card | One click directly adjacent to a message | Clutters conversation UI alongside `AiFeedbackPrompt`; ignores UI/Layout, Editor, Judge/Runner, and AoC issues; lacks visual screenshots, DOM selectors, and `recentErrors` | Mixing bug-report flags into every card competed with `AiFeedbackPrompt` and left non-AI bugs unreportable |
| Plain text feedback modal without `modern-screenshot` or DOM picking | Zero screenshot library dependency; smaller payload size | Forces users to manually describe layout glitches, cursor lines, or which element/message misbehaved; much harder to diagnose visual or multi-pane bugs | Frozen `domToJpeg` + `inspectElementAtPoint` + `data-report-*` attributes capture exact visual and semantic state automatically |
| Storing screenshots inline as base64 data URLs inside `review_flags` JSON | Fewer disk file operations | Bloats SQLite `review_flags` rows and list payloads up to 5 MiB per report | Extracting screenshots to `0o600` `review-screenshots/{id}.{ext}` files served via `/api/review-flags?screenshot=<uuid>` keeps SQLite queries fast while preserving `64 MiB` bundle limits |

## Consequences
- **Clean separation of concerns**: `AiFeedbackPrompt` handles fast 4-point AI quality labeling for eval datasets (`cue2code-ai-feedback.jsonl`), while `<ReportProblemButton>` handles arbitrary bug, UI, editor, and AI defect triage with visual pinpoint context.
- **Declarative surface instrumentation**: Components only need lightweight `data-report-region` / `data-report-*` attributes (already placed across `reflection-workspace.tsx`, `focused-learning.tsx`, `java-help.tsx`, `aoc-help.tsx`, `components/code-editor.tsx`, `problem-prescription.tsx`, `prescription-coach.tsx`, `agent-diagnostics.tsx`, and `workspace.tsx`) and optional `useRegisterReportContext` hooks rather than bespoke flag buttons.
- **Best-effort screenshot tolerance**: Because DOM-to-JPEG rendering (`modern-screenshot`) can fail or exceed the `3500ms` / `5.5M`-char budget on heavy pages, `captureScreenshot()` degrades gracefully with `screenshotNote` so bug submission never blocks on screenshot generation.

## Related Documentation
- [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- [[concepts/human-in-the-loop-eval-feedback|Human-in-the-Loop Eval Feedback]]
- [[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]
- [[components/diagnostics-feedback-and-reports/report-problem-page-inspector|Report Problem Page Inspector]]
- [[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]]
- [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]]
- [[components/diagnostics-feedback-and-reports/agents-hub-and-diagnostics-ui|Agents Hub and Diagnostics UI]]
- [[features/workspace-shell-and-routing|Workspace Shell and Routing]]
