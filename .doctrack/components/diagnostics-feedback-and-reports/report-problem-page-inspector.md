---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - lib/page-inspector.ts
  - components/report-problem.tsx
last_updated: 2026-12-31
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
depends_on:
  - "[[components/diagnostics-feedback-and-reports/page-tools-package|Page Tools Package]]"
  - "[[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
related:
  - "[[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]]"
  - "[[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]"
aliases:
  - "Report Problem Page Inspector"
summary: "Implements the global Report a problem flow (ReportProblemProvider, ReportProblemButton, useRegisterReportContext) combining modern-screenshot JPEG capture, live editor context, DOM element picking (inspectElementAtPoint), and /api/review-flags submission."
---

# Report Problem Page Inspector

> [!abstract] At a glance
> `ReportProblemProvider` freezes a JPEG viewport snapshot and merges live page/editor context from mounted views before letting users select a target DOM element via `inspectElementAtPoint`. Submitting packages DOM selectors, recent console errors, and coordinates into a `page-report` bundle posted to `/api/review-flags`.

## Responsibility
Implements the global "Report a problem" capture flow (`ReportProblemProvider`, `ReportProblemButton`, `useRegisterReportContext`) that freezes a viewport JPEG screenshot via `modern-screenshot`, aggregates live page/editor context from mounted views, lets the user visually pick a DOM element (`inspectElementAtPoint`), and submits a `page-report` bundle to `/api/review-flags`.

## Architecture & Capture State Machine

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> capturing : startReport() + collectSnapshotContext()
    capturing --> picking : domToJpeg() resolves or times out (3.5s)
    picking --> composing : click target (inspectElementAtPoint) or Whole page
    picking --> idle : Escape or Cancel
    composing --> picking : Re-pick area
    composing --> idle : submitReport() -> POST /api/review-flags
```

## Internal Logic

The picker starts at the innermost box. `extractSemanticReportContext()` finds the nearest `data-report-region` even on an SVG element. `defaultCategoryForElement()` uses that region without changing which element the report names.

### DOM Element & Semantic Context Inspector (`lib/page-inspector.ts`)
- Thin Cue2Code adapter over `@cue2code/page-tools`'s `createPageInspector()`, preserving all exported helpers (`computeHighlightPercentBox`, `describeInspectedElement`, `buildElementSelector`, `isProtectedReportContent`, `redactCaptureClone`, `inspectElementAtPoint`) alongside `cue2codePageInspector`, `CUE2CODE_OVERLAY_SELECTOR`, `CUE2CODE_REDACTED_ATTRIBUTE`, and `CUE2CODE_REDACTION_RULES`.
- **`extractSemanticReportContext(element)`**: Walks `element` up through `parentElement`, collecting the nearest `data-report-*` attributes (`data-report-region`, `data-report-label`, `data-report-attempt-id`, `data-report-message-id`, `data-report-trace-id`, `data-report-prescription-id`, `data-report-aoc-day` clamped to `1..25`, `data-report-file`).
- **Cue2Code Redaction Rules**: Protects `.problem-description`, `[data-report-file="input.txt"]`, `[data-report-redact="block"]`, and `/(?:^|\/)(?:input\.txt|\.aoc-input)$/i` via `data-report-file` while delegating single-pass root-level masking to `@cue2code/page-tools` with `redactedAttribute: "data-report-redacted"`.

### Global Capture Provider & Picker UI (`components/report-problem.tsx`)
- Instantiates a `PageToolsController` (from `@cue2code/page-tools`) wrapped in `<PageToolsProvider>` with `cue2codePageInspector` (`componentAttributes: ["data-page-tool-component", "data-report-region"]`), `createModernScreenshotAdapter()`, `createProblemReportMode()`, `createFeatureSuggestionMode()`, `mergeReportContexts()` (preserving `cursorLine` precedence and skipping `input.txt`), `pickingBodyClass: "report-picking-active"`, and a `createCallbackTransport()` posting `selectedElement` + `annotations` (with `componentName`, `componentPath`, `sourceLocation`) to `/api/review-flags`.
- **Report a problem picker**: Captures a redacted screenshot and opens the hierarchical element picker (`.report-picker-scope` `Inside: {label}`, `.report-picker-tooltip` breadcrumb, `⌘/Ctrl+Click` drill-in, `Shift+Click` ascend, `Level up`) before the modal.
- **Suggest a feature & dev tooling split**: "Suggest a feature" opens the modal directly with `"Feature suggestion"` and optional area attachment. Developer Work Mode and AI Agent dispatch live in [[components/diagnostics-feedback-and-reports/page-tools-extension|Interactive Agentic UX Tools Extension]].
- **Picker & Preview Layout (`app/globals.css`)**: `.report-picker-bar` is fixed bottom-center (wraps within `100vw − 32px`) so the breadcrumb bar, Report button and session toolbars stay pickable; the hover tooltip and `.report-chip`s are 12px. `.report-screenshot-frame` shrinks to the image (`width: fit-content`, image `max-height` 280px, 360px for `.detail`) instead of cropping it, so the percentage `.report-screenshot-box` lands on the picked element.

- Screenshot capture excludes problem descriptions and the personal input editor. Protected selections retain their bounds and omit visible text. Portable diagnostic archives carry validated JSON and leave legacy screenshot bytes in the local store.

## Relationships
- **Depends on**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`overlay-toast-system`, `reportRouteHref` opens Settings → Reports)
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (global shell header/provider), [[features/editor-and-languages|Editor and Languages]] (`useRegisterReportContext`)
