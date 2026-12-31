---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - packages/page-tools/src/index.ts
  - packages/page-tools/src/types.ts
  - packages/page-tools/src/id.ts
  - packages/page-tools/src/inspector.ts
  - packages/page-tools/src/capture.ts
  - packages/page-tools/src/modes.ts
  - packages/page-tools/src/context-registry.ts
  - packages/page-tools/src/transport.ts
  - packages/page-tools/src/source-location.ts
  - packages/page-tools/src/format.ts
  - packages/page-tools/src/controller.ts
  - packages/page-tools/src/agent-types.ts
  - packages/page-tools/src/a2a-client.ts
  - packages/page-tools/src/acp-client.ts
  - packages/page-tools/src/agent-targets.ts
  - packages/page-tools/src/react/index.ts
  - packages/page-tools/src/react/provider.tsx
last_updated: 2026-12-31
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/diagnostics-feedback-and-reports/report-problem-page-inspector|Report Problem Page Inspector]]"
  - "[[components/diagnostics-feedback-and-reports/page-tools-extension|Interactive Agentic UX Tools Extension]]"
related:
  - "[[decisions/chose-global-report-inspector-over-inline-flags|Chose Global Report Inspector Over Inline Flags]]"
aliases:
  - "Page Tools Package"
  - "@cue2code/page-tools"
summary: "Host-agnostic workspace package providing Work Mode toolbar primitives (Interact, hierarchical Component cursor, multi-pin Comment on Page), React component-path and sourcemap file:line resolution, single-pass O(N) capture redaction, modern-screenshot capture, error buffering, mode registry, transports, controller, and React bindings."
---

# Page Tools Package (`@cue2code/page-tools`)

> [!abstract] At a glance
> `@cue2code/page-tools` extracts the generic element-picking, Work Mode annotations, React source-location resolution, clone-redaction, screenshot-capture, and session-controller mechanics into a zero-host-import workspace package with pure TypeScript core modules and optional React bindings (`@cue2code/page-tools/react`).

## Responsibility
Provides reusable browser inspection, Work Mode annotation, and feedback-session primitives with zero imports from host `lib/`, `components/`, `app/`, Mantine, or Next.js (enforced by `tests/package-boundaries.test.ts`).

## Modules

`buildComponentChain()` starts at the clicked element unless a nearby ancestor has an explicit component marker. Size and labels alone do not select an ancestor. Hosts can request the deepest box first.

`a2aRpcChangesOrigin()` compares the agent address and message destination by scheme, host and port. Authenticated discovery refuses a different origin.
`DEFAULT_REDACTION_RULES` covers `[data-page-tool-redact="block"]`, password inputs, and `input`/`textarea` elements with `autocomplete` containing `current-password`, `new-password`, `one-time-code`, `cc-number`, or `cc-csc`. `redactCaptureClone()` clears `value` on both `input` and `textarea` targets.

`a2a-client.ts` strips the configured credential from messages, status updates, history, artifacts (including chunk-split streaming updates and structured `data`), and discovered card metadata without truncating normal replies. Only `errorText()` truncates diagnostic errors to 300 characters.

- `packages/page-tools/src/types.ts` — Core structural contracts (`ElementSourceLocation`, `InspectedElement`, `PageWorkTool`, `PageAnnotation`, `PageRegionSelection`, `PickNavigationState`, `RedactableNode`, `RedactionRule`, `FrameworkInspectorHooks`, `PageInspectorConfig`, `ScreenshotAdapter`, `PageSnapshot`, `PageToolMode`, `PageToolSubmission`, `PageToolsTransport`, `PageToolsState`).
- `packages/page-tools/src/id.ts` has `randomId()`. Browsers offer `crypto.randomUUID` only on `https` and localhost, so code that runs on a page must not use it.
- `packages/page-tools/src/inspector.ts` — `createPageInspector()` (supporting pluggable `frameworkInspector` hooks for cross-world extension probes), `computeHighlightPercentBox()`, `escapeCssIdent()`, `buildElementSelector()`, `describeInspectedElement()`, `detectReactComponentName()`, `buildComponentChain()`, `resolveSourceLocation()`, `isProtectedElement()`, and single-pass root-level `redactCaptureClone()`.
- `packages/page-tools/src/source-location.ts` — `normalizeSourcePath()`, `extractReactComponentPath()`, `extractSyncSourceLocation()`, `parseDebugStackFrames()`, zero-dep VLQ/Indexed/v3 `lookupOriginalPosition()`, and async `resolveElementSourceLocation()` (supports `data-page-tool-source`, React 18 `_debugSource`, and React 19 `_debugStack` + Turbopack/Webpack indexed sourcemaps).
- `packages/page-tools/src/format.ts` — `formatSourceLocation()`, `formatAnnotationsForAgent()` Markdown formatter, and `resolveAnnotationViewportPosition()`, which hides a pin while its element is removed or has no size. `findReplacementElement()` matches a reopened element by tag, text, surrounding text and containers. It skips look-alikes that existed when the pin was placed, and returns nothing when unsure. `SavedAnnotationAnchor` is the storable part of a pin's anchor, and `pageKey()` identifies a page within its site. A hash such as `#tokens` or `#component/Button` is a page of its own, unless an element has that name.
- `packages/page-tools/src/capture.ts` — Optional `modern-screenshot` adapter (`createModernScreenshotAdapter()`) and `createErrorCollector()` ring buffer.
- `packages/page-tools/src/modes.ts` — `PageToolModeRegistry`, `createProblemReportMode()`, `createFeatureSuggestionMode()`, and `createDesignWorkMode()` (`initialStep: "workspace"`).
- `packages/page-tools/src/context-registry.ts` — `ContextRegistry` with `try/catch` getter isolation and pluggable merger.
- `packages/page-tools/src/transport.ts` — `createCallbackTransport()` and `createHttpTransport()`.
- `packages/page-tools/src/agent-types.ts`, `packages/page-tools/src/a2a-client.ts`, `packages/page-tools/src/acp-client.ts`, `packages/page-tools/src/agent-targets.ts` — Protocol-agnostic A2A (v0.3/v1.0 discovery, SSE streaming, direct-to-proxy fallback) and HTTP/NDJSON ACP clients, feedback payload builder, `localStorage`/`sessionStorage` target persistence, and unified dispatcher.
- `source-location.ts` reads the address of a source map from the file itself and never guesses it. Vite compiles a guessed address such as `App.tsx?t=1.map` as code, and shows the failure on top of the user's page.
- Relative sources start from the address of the map. Vite names only the file there, so the folder comes from the address.
- `a2a-client.ts` speaks the protocol version that the agent card names (`protocolVersion` in `A2aAgentTarget`). It never follows redirects, and asks for the task again when a stream ends before the task does.
- Text from the page is escaped in `formatAnnotationsForAgent()`, so a page cannot add instructions of its own to the Markdown.
- `packages/page-tools/src/controller.ts` — `PageToolsController` store (`idle → capturing → picking | workspace → composing → submitting`).
  - Each mode sets its own `tools`. `Cmd/Ctrl+Click` drills in and `Shift+Click` climbs in the picker and Comment. Comment highlights the deepest element on hover and intercepts the page's press and release events, so the target cannot take focus or act before pin placement.
  - `composedPath()` and `overlayRoot.activeElement` protect editable fields in open and closed shadow roots. `restoreAnnotations()` puts stored pins back and finds their elements again. The controller handles `onEscape`, number and letter shortcuts, async source hydration, empty draft removal and retry-safe `draftId` rotation.
- `packages/page-tools/src/react/provider.tsx` & `packages/page-tools/src/react/index.ts` — Optional React bindings (`PageToolsProvider`, `usePageTools`, `useRegisterPageContext`) backed by `useSyncExternalStore`.

## Relationships
- **Used by**: [[components/diagnostics-feedback-and-reports/report-problem-page-inspector|Report Problem Page Inspector]] (Cue2Code's thin `data-report-*` + Mantine + `/api/review-flags` adapter)
