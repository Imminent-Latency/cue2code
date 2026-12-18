---
feature: platform-runtime-and-blob-seams
type: feature
doctrack_version: "4.1.0"
files:
  - lib/platform/types.ts
  - lib/platform/context.ts
  - lib/platform/capabilities.ts
  - lib/platform/index.ts
  - lib/ai-allowance.ts
  - app/api/agent/allowance/route.ts
  - components/ai-allowance.tsx
  - lib/blob/types.ts
  - lib/blob/json-artifact.ts
  - lib/blob/node-fs.ts
  - lib/blob/context.ts
  - lib/blob/conformance.ts
  - lib/blob/index.ts
  - lib/problem-content.ts
  - lib/client-problem-cache.ts
  - packages/runtimes/src/asset-urls.ts
last_updated: 2026-12-18
status: active
tags:
  - doctrack/type/feature
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Platform Runtime and Blob Seams"
summary: "Provides vendor-neutral extension seams for request authorization, runtime capability gating, LLM gateway concurrency/failover/metering, background job dispatching, distributed abort/lock coordination, trace preprocessing, pluggable binary object storage (BlobStore), zero-verbatim third-party problem persistence with client-side IndexedDB caching, and external WASM runtime asset hosting."
---

# Platform Runtime and Blob Seams

> [!abstract] At a glance
> AsyncLocalStorage seams decouple Cue2Code's local SQLite, filesystem, and runtime defaults from pluggable host capabilities, metered LLM gateways, multi-profile hosting, and object storage. Client problem caching and zero-verbatim storage policies ensure copyrighted LeetCode and AoC text remains local to the browser while third-party WASM binaries load cleanly via CORS.

## Purpose
Provides vendor-neutral extension seams for request authorization, runtime capability gating, LLM gateway concurrency/failover/metering, background job dispatching, distributed abort/lock coordination, trace preprocessing, pluggable binary object storage (`BlobStore`), zero-verbatim third-party problem persistence with client-side IndexedDB caching, and external WASM runtime asset hosting.

## Key Modules
- **`lib/platform/`**: `AsyncLocalStorage` context (`withPlatformContext`, `getPlatformContext`, `setDefaultPlatformContext`, `withLlmPriority`, `getLlmPriority`), runtime capabilities (`getCapabilities`, `hasCapability`, `assertCapability`, `isEvalSuiteEnabled`, `isEvalSuiteEnvEnabled` — with `evalSuite` defaulting to `false` unless opted in via `C2C_ENABLE_EVAL_SUITE=1` and never overridden past explicit `capabilities.evalSuite`), and hook contracts (`JobDispatcher`, `RunCoordinator`, `LlmGatewayHooks`, `PracticeSessionUsage`, `TracePreprocessor`, `TraceStoragePolicy`, `observeSanitizationMetric`).
- **`lib/blob/`**: Async binary storage contract (`BlobStore`), local `NodeFsBlobStore`, `withBlobStore` tenant isolation, and `runBlobStoreConformanceSuite()`. Consumed by `ReviewFlags` (`lib/review-flags.ts`) and `/api/review-flags`.
- **`lib/problem-content.ts`**: Central policy helpers (`sha256Hex`, `DEMO_CONTENT_SHA256`, `canonicalDemoProblem`, `isFirstPartyProblem`, `stripLeetCodeProblemForStorage`, `hydrateTransientProblem`, `stripAocDayForStorage`, `stripVerbatimProblemContentDeep`) enforced across `AttemptStore`, `AocStore`, `TraceStore`, `AiFeedbackStore`, and `ReviewFlags` with server-verified first-party digest validation and fail-closed bounded traversal.
- **`lib/client-problem-cache.ts`**: Browser IndexedDB (`c2c-problem-cache`) storage and in-memory preservation helpers (`preserveHydratedProblem`, `preserveHydratedAocDay`) for LeetCode statements/starters and AoC puzzle HTML/examples/inputs, integrated into `lib/browser.ts` (`Recorder.acceptAttempt`), `components/workspace.tsx`, `components/practice-library.tsx`, `components/java-help.tsx`, `components/aoc-view.tsx`, `components/aoc-workbench.tsx`, and `components/aoc-help.tsx`.
- **`packages/runtimes/src/asset-urls.ts`**: `resolveRuntimeAssetBaseUrl`, `runtimeAssetUrl`, `runtimeWorkerUrl`, `workerRuntimeAssetUrl`, and `runtimeFetchInit` keeping worker scripts same-origin while allowing `NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL` to serve binary WASM assets via anonymous CORS.

See [[guides/storage-baseline|Storage Inventory and Baseline]] for artifact families, existing export paths, and the checks required before moving payloads outside SQLite.

The versioned JSON artifact helper publishes scoped, content-addressed payloads through the existing BlobStore contract. See [[guides/diagnostic-artifact-rollback|Diagnostic Artifact Compatibility and Rollback]] for diagnostic migration and portable restore.

## Decisions
- [[decisions/chose-pluggable-runtime-seams-and-client-problem-cache|Chose Pluggable Runtime Seams and Client Problem Cache Over Monolithic Local Bindings]]
- [[decisions/chose-host-reported-ai-allowance-meter|Chose a Host-Reported AI Allowance Meter]]
- [[decisions/chose-host-managed-practice-profiles|Chose a Host-Managed Practice Profile Seam]]

An optional AI configuration policy selects managed or custom setup and records the user's fallback preference. The adapter supplies the display label, availability, effective model and any internal provider lookup. Connector discovery and tests enumerate user-configurable providers. The local default retains full configuration. Storage providers may implement a non-creating database existence check for sandbox listings.

A host that meters the AI it provides can implement `PlatformContext.readAiAllowance`, returning `AiAllowance` (`meters[]` of `{ id, unit, used, limit }` and an optional `resetsAt` in epoch milliseconds) or `null` when no allowance applies. `GET /api/agent/allowance` returns `{ allowance }` after `normalizeAiAllowance` (`lib/ai-allowance.ts`) drops meters without a positive limit or with invalid figures; the local default has no hook and returns `null`. `summarizeAiAllowance` gives the fullest meter as a whole percentage (100 only at a limit, at least 1 once anything is used) and a tone: `warn` from 80, `full` at 100. Hosts may supply a short description and display precision for each meter. A report with `preview: true` uses neutral styling and shows actual figures above the suggested limit. The runtime owns enforcement.

A runtime can bind an opaque `practiceProfileId` alongside its storage provider. That ID scopes browser resume state and identifies the profile in workspace summaries. The storage provider selects the learning records for the request.

A runtime without local profiles can still offer several by setting `PlatformContext.practiceProfiles` to a `PracticeProfileHost`: `list()` returns `HostedPracticeProfile` records (`id`, `name`, `createdAt`, `lastUsedAt`, `isDefault`), `create(name)` adds an empty profile without selecting it, `select(id)` sets what a new page opens, `rename` and `remove` change the list, and `withProfile(id, fn)` runs `fn` with that profile's storage bound. The host owns the list, the ownership check and the storage; `lib/profiles.ts` owns the summaries and the catalog seeding. Without the field the runtime has one profile.

## Practice session usage

A runtime can implement `PlatformContext.practiceSessionUsage` alongside its gateway. A prescription job announces `beginSearch` with a server-generated ID and the previous recommendation ID on a reroll or adjustment. `endSearch` communicates whether a recommendation was saved or generation failed. The planner carries the same search ID on its gateway requests. The rating work drained before the planner keeps its own attempt context.

`AttemptStore.create` reports an assessment only after its save transaction commits. The launch event includes the saved attempt ID, optional `rootAttemptId` for linked revisits, and its validated prescription ID where applicable. Test assessments skip the launch event. Once created, the attempt carries its ID, optional `rootAttemptId`, prescription ID and demonstration status into coaching and `LlmRequestContext`, including model calls from background work. A failed launch report leaves the assessment usable and gives the runtime another chance to match the IDs during a model call.

The OpenAI-compatible runtime shares an interaction ID across model rounds and nested agent calls. Each provider call has its own request ID, which survives retries and failover. The effective provider and model describe actual usage and the original pair describes the routing choice at the start of the call. No hook changes the local workflow.

The collapsed rail labels the percentage AI. Settings identifies the shared allowance and explains when the displayed limits are in preview.

The AI usage meter and settings rows reserve space during the first allowance read. A successful null response removes the placeholders. A failed first read offers Retry in AI settings through the existing throttled refresh. Later reads retain a valid previous reading during refresh or failure.
