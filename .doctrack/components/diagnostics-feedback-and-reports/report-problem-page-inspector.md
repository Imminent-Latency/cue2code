---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - lib/page-inspector.ts
  - components/report-problem.tsx
last_updated: 2026-12-11
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
depends_on:
  - "[[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
related:
  - "[[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]]"
  - "[[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]"
aliases:
  - "Report Problem Page Inspector"
summary: "Implements the global \"Report a problem\" capture flow (ReportProblemProvider, ReportProblemButton, useRegisterReportContext) that freezes a viewport JPEG screenshot via modern-screenshot,..."
---

# Report Problem Page Inspector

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

### DOM Element & Semantic Context Inspector (`lib/page-inspector.ts`)
- **`inspectElementAtPoint(x, y, skipSelector = "[data-report-overlay]")`**: Walks `document.elementsFromPoint(x, y)` skipping `[data-report-overlay]`, `<html>`, `<body>`, and sub-2px elements. Extracts rounded bounding rect, trimmed `innerText`/`textContent` snippet (up to 280 chars), CSS selector, human label, and ancestor semantic metadata.
- **`extractSemanticReportContext(element)`**: Walks `element` up through `parentElement`, collecting the nearest `data-report-*` attributes (`data-report-region`, `data-report-label`, `data-report-attempt-id`, `data-report-message-id`, `data-report-trace-id`, `data-report-prescription-id`, `data-report-aoc-day` clamped to `1..25`, `data-report-file`).
- **`describeInspectedElement` & `buildElementSelector`**: Prefers `data-report-label`, then `aria-label`, then short child heading (`h1, h2, h3, strong`), then non-Mantine (`!c.startsWith("m_")`) CSS classes, then quoted text. `buildElementSelector` climbs up to 5 ancestors stopping at `#id` or building `tag.class1.class2:nth-of-type(n)` chains capped at 300 chars.
- **`computeHighlightPercentBox(rect, viewport)`**: Converts pixel `InspectedRect` into viewport-clamped `{ leftPct, topPct, widthPct, heightPct }` percentages (2 decimal places) so the highlight box scales responsively over the captured screenshot in both `ReportProblemProvider` and `ReviewFlags`.

### Global Capture Provider & Picker UI (`components/report-problem.tsx`)
- **Live Context Registry (`useRegisterReportContext`, `collectSnapshotContext`)**: Mounted views and editors register getters (`ReportPageContext`: `view`, `attemptId`, `messageId`, `traceId`, `prescriptionId`, `aocDay`, `problemTitle`, and `codeSnapshot` with `source`, `language`, `filePath`, `cursorLine`, `cursorColumn`, `selectionText`). During merge, getters with `cursorLine` take precedence over those without so editor cursor metadata is preserved.
- **Browser Error Ring Buffer**: Listens globally to `window` `"error"` and `"unhandledrejection"` events, keeping the last 8 sanitized error strings (`recentErrors`, 300 chars max each) for automatic attachment to `pageContext`.
- **Screenshot Capture (`captureScreenshot`)**: Dynamically imports `modern-screenshot`'s `domToJpeg`, captures `document.body` at `scale: 1`, `quality: 0.78`, `backgroundColor: "#0e1518"`, translating by `(-scrollX, -scrollY)`, filtering out `[data-report-overlay]`, with `credentials: "same-origin"` and a `3500ms` race timeout (over `3000ms` library timeout) and a `5,500,000`-char data-URL budget. Falls back cleanly with `screenshotNote` if capture fails or exceeds budget.
- **Picking Overlay & Auto-Categorization**: Installs capturing-phase `pointermove`, `mouseover`, `click`, and `keydown` (`Escape`) listeners on `window` plus `document.body.classList.add("report-picking-active")`. `defaultCategoryForElement()` maps `semantic.region` (`coaching-message`, `reflection-message`, `evaluation`, `reference-help`, `aoc-reference-help` → `"AI / Coach response"`; `prescription` → `"Poor recommendation"`; `editor` → `"Editor issue"`; default `"UI / Layout"`).
- **Picker & Preview Layout (`app/globals.css`)**: `.report-picker-bar` is fixed bottom-center (wraps within `100vw − 32px`) so the breadcrumb bar, Report button and session toolbars stay pickable; the hover tooltip and `.report-chip`s are 12px. `.report-screenshot-frame` shrinks to the image (`width: fit-content`, image `max-height` 280px, 360px for `.detail`) instead of cropping it, so the percentage `.report-screenshot-box` lands on the picked element.
- **Submission & Toast Notification**: Submits `{ action: "create", flag }` with `target.kind: "page-report"` to `/api/review-flags`, dispatches `"c2c-review-flags-changed"`, and shows a `useManagedToast("report-problem-saved", ...)` link via `reportRouteHref(savedId)` with `priority: 450`, so the confirmation sits on top of standing connection errors.

- Screenshot capture excludes problem descriptions and the personal input editor. Protected selections retain their bounds and omit visible text. Portable diagnostic archives carry validated JSON and leave legacy screenshot bytes in the local store.

## Relationships
- **Part of**: [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]
- **Depends on**: [[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`overlay-toast-system`, `reportRouteHref` opens Settings → Reports)
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (global shell header/provider), [[features/editor-and-languages|Editor and Languages]] (`useRegisterReportContext`)
- **Decisions & Interfaces**: [[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]], [[interfaces/feedback-and-report-bundle-schema|Feedback and Report Bundle Schema]]
