---
feature: "[[features/platform-runtime-and-blob-seams]]"
type: component
aliases:
  - "Platform Context and Capabilities"
summary: "Binds a host's PlatformContext hooks to each request through AsyncLocalStorage, resolves runtime capabilities against local defaults, and reads, validates and displays the AI allowance a host reports."
depends_on:
  - "[[components/storage-and-profiles/http-and-validation|HTTP and Validation]]"
used_by:
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
  - "[[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]"
  - "[[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]"
  - "[[components/agent-runtime-and-harness/openai-compat-runtime|OpenAI-Compat Runtime]]"
  - "[[components/storage-and-profiles/profile-registry|Profile Registry]]"
  - "[[components/advent-of-code-workbench/aoc-api-routes|AoC API Routes]]"
related:
  - "[[components/platform-runtime-and-blob-seams/blob-store-abstraction|Blob Store Abstraction]]"
  - "[[components/platform-runtime-and-blob-seams/zero-verbatim-problem-policy|Zero-Verbatim Problem Policy]]"
  - "[[decisions/chose-pluggable-runtime-seams-and-client-problem-cache|Chose Pluggable Runtime Seams and Client Problem Cache]]"
  - "[[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]]"
  - "[[decisions/chose-host-managed-practice-profiles|Chose a Host-Managed Practice Profile Seam]]"
files:
  - lib/platform/types.ts
  - lib/ai-allowance.ts
  - app/api/agent/allowance/route.ts
  - components/ai-allowance.tsx
  - lib/platform/context.ts
  - lib/platform/capabilities.ts
  - lib/platform/index.ts
last_updated: 2026-12-13
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
---

# Platform Context and Capabilities

## Responsibility
Holds the optional hooks a host runtime supplies, binds them to each request, decides which local features a runtime allows, and shows the account's AI allowance when the host reports one.

## Platform context contract
`PlatformContext` in `lib/platform/types.ts` is an object of optional fields. A local install supplies none of them and keeps its built-in behavior. The fields fall into five groups:

- Request and tenant: `requestAuthorized`, `tenantId`. `localRequest` in `lib/http.ts` calls `requestAuthorized` when it is set and skips its localhost and origin checks.
- AI setup: `aiConfiguration`, `saveAiPreferences`, `readAiAllowance`, `defaultAgentModel`, `resolveAgentModel`, `resolveInternalProvider`.
- Settings stores: `readAgentSettings`, `saveAgentSettings`, `readOpenAiCompatProviders`, `upsertOpenAiCompatProvider`, `deleteOpenAiCompatProvider`.
- Profiles: `practiceProfileId` and `practiceProfiles`, a `PracticeProfileHost` described in the profile decision.
- Work coordination: `jobDispatcher`, `runCoordinator`, `llmGateway`, `practiceSessionUsage`, `tracePreprocessor`, and `capabilities`.

`JobDispatcher` has one method, `dispatch`, which takes a `JobKind`, a payload and a `fallback` and reports whether the host took the job. `JobKind` names `"rating-drain"`, `"debrief-warmup"` and `"solving-chunk"` and accepts any other string. `RunCoordinator` has `acquireLock` with an optional `ttlMs`, `registerAbort`, `requestAbort` and `isAbortRequested`.

`LlmGatewayHooks` has three optional hooks that receive an `LlmRequestContext`. `beforeRequest` may return a `release` callback, a provider or model override and `extraHeaders`. `onUpstreamError` receives `LlmUpstreamErrorInfo` and returns an `LlmUpstreamErrorDecision`: retry with a named provider and model, abort, or nothing. `afterResponse` receives input, cached input and output token counts and `durationMs`.

## Binding the context
`lib/platform/context.ts` keeps four `AsyncLocalStorage` instances on `globalThis` (`__c2cPlatformContextStorage`, `__c2cLlmPriorityStorage`, `__c2cLlmInteractionStorage`, `__c2cPracticeSearchStorage`). Each is created once per process.

- `withPlatformContext` runs `fn` with the context stored in a box object with a `value` field. Passing `undefined` clears an inherited context.
- `getPlatformContext()` returns the boxed value inside a run. Outside one it returns the default set by `setDefaultPlatformContext`.
- `withLlmPriority` tags model calls as `"interactive"` or `"background"`. `getLlmPriority` defaults to `"interactive"`.
- `withLlmInteraction` creates a `randomUUID()` only when no interaction ID is active, so nested calls share one. `getLlmInteractionId` reads it.
- `withPracticeSearch` and `getPracticeSearchId` carry the planner's search ID.

`lib/platform/index.ts` re-exports these functions, the capability helpers and the public types.

## Runtime capabilities
`RuntimeCapabilities` has eight booleans (`localLsp`, `localRunners`, `localCliAgents`, `localProfiles`, `localSnapshots`, `aocWorkspaces`, `backgroundWarmups`, `evalSuite`) and `questionReviewConcurrency`. `DEFAULT_CAPABILITIES` turns every boolean on except `evalSuite` and sets concurrency to 3.

`getCapabilities()` spreads `getPlatformContext()?.capabilities` over the defaults. It floors `questionReviewConcurrency` and replaces a non-finite value or one below 1 with 1. An explicit `evalSuite` override wins. Otherwise `isEvalSuiteEnvEnabled()` reads `C2C_ENABLE_EVAL_SUITE` and accepts `1`, `true`, `yes` or `on` in any case.

`hasCapability` checks one `PlatformCapability`, which is any boolean key. `isEvalSuiteEnabled` checks `evalSuite`. `assertCapability` throws `httpError` with status 501, so API routes return 501 through `failure`. The LSP, run, AoC, data and eval routes call it. `lib/question-review-runner.ts` reads the concurrency value.

## AI allowance
`GET /api/agent/allowance` runs `localRequest`, awaits `readAiAllowance` if the host set it, and returns an `allowance` field after `normalizeAiAllowance`. Without the hook the value is `null`.

`normalizeAiAllowance` in `lib/ai-allowance.ts` keeps a meter only when `id` and `unit` are non-empty strings, `used` is a finite non-negative number and `limit` is positive. It clamps `fractionDigits` to at most 3. With no decimal places it floors both figures and drops a limit below 1. It truncates `id` and `unit` to 40 characters and `description` to 160. It keeps at most 6 meters, a positive `resetsAt`, and `preview` only when it is exactly `true`.

`summarizeAiAllowance` reports the highest meter percent. `allowanceTone` returns `warn` from `WARN_PERCENT` (80) and `full` at 100, and a preview report always reads `ok`. `resetLabel` renders the reset time in minutes or hours. `meterFigures` truncates to the meter's precision, shows a `<` prefix for values below the smallest step, and caps use at the limit unless the report is a preview.

`components/ai-allowance.tsx` exports `useAiAllowance`, which takes `enabled` and an optional `signal`. It fetches the route with `cache: "no-store"` on enable, on a `signal` change and on tab focus, never within `MIN_GAP_MS` (5000 ms) of the last read. A `TICK_MS` (60000 ms) interval refreshes the reset label while the tab is visible and reads once after `resetsAt` passes. A failed read keeps the last value. `AiAllowanceMeter` is the sidebar link in `components/workspace.tsx`. `AiAllowanceDetails` lists each meter with a `role="meter"` bar in `components/agent-settings.tsx`.
