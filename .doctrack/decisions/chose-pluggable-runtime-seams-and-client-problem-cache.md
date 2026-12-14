---
feature: "[[features/platform-runtime-and-blob-seams]]"
type: decision
status: accepted
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
related:
  - "[[decisions/chose-async-sql-database-adapter|Chose Async SqlDatabase Adapter over DocumentDB and ORMs]]"
  - "[[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]"
  - "[[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]]"
aliases:
  - "Decision: Chose Pluggable Runtime Seams and Client Problem Cache Over Monolithic Local Bindings"
summary: "Vendor-Neutral PlatformContext (lib/platform/): Introduce an AsyncLocalStorage-backed PlatformContext covering RuntimeCapabilities, requestAuthorized, scoped settings/provider stores, JobDispatcher, RunCoordinator, LlmGatewayHooks, TracePreprocessor, and withLlmPriority."
---

# Decision: Chose Pluggable Runtime Seams and Client Problem Cache Over Monolithic Local Bindings

> [!abstract] At a glance
> Explains why Cue2Code isolates hosted capabilities behind `PlatformContext` (`lib/platform/`) and `BlobStore` (`lib/blob/`), keeps third-party problem text in client IndexedDB (`lib/client-problem-cache.ts`), and forwards `?assetBase=` from same-origin workers. Read this before touching runtime seams, blob persistence, or problem redaction.

## Context

Cue2Code needed to run cleanly in both its local-first single-user mode and multi-tenant / hosted deployments without embedding cloud vendor SDKs, third-party hosting configuration, or copyrighted problem statements in server persistence. Specifically:
1. Local-only facilities (native C++/Java/Rust LSP servers, local compilers, CLI agent runtimes, multi-profile local directories, snapshot archives, disk AoC workspaces, and unsolicited background warmups) needed clean runtime capability gates.
2. Auth, settings, OpenAI-compatible provider configs, LLM gateway metering/concurrency/failover, background job dispatch, distributed locks/aborts, trace preprocessing, and screenshot binary storage needed AsyncLocalStorage extension seams.
3. Third-party LeetCode statements/starters and Advent of Code puzzle HTML/inputs needed to remain client-side (IndexedDB + transient AI snapshots) rather than persisting verbatim in server databases or traces, while preserving metadata, `supportCode`, user-authored code, and SHA-256 digests for local eval hydration.
4. Browser WASM runtime workers (Java, C++, Python, JS, TS, Rust) needed to keep worker entry scripts same-origin while optionally loading large `.wasm`, `.bundle`, `.data`, and `.mjs` assets from an external asset base URL (`NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL`).

## Decision

1. **Vendor-Neutral `PlatformContext` (`lib/platform/`)**: Introduce an `AsyncLocalStorage`-backed `PlatformContext` covering `RuntimeCapabilities`, `requestAuthorized`, scoped settings/provider stores, `JobDispatcher`, `RunCoordinator`, `LlmGatewayHooks`, `TracePreprocessor`, and `withLlmPriority`. Disabled local capabilities return HTTP `501` at the API boundary.
2. **Zero-Verbatim Server Storage + `lib/client-problem-cache.ts`**: Strip third-party problem descriptions, scraped examples, and raw platform starters in `lib/problem-content.ts` across `AttemptStore`, `AocStore`, `TraceStore`, `AiFeedbackStore`, and `ReviewFlags`, keeping `contentSha256` / `contentLength` / `part1ContentSha256` / `part2ContentSha256` / `puzzleInputSha256`, `supportCode`, user-authored code, and first-party exercises (`demoProblem`, `firstParty: true`). Cache and hydrate full content client-side via IndexedDB (`c2c-problem-cache`) and pass transient snapshots on AI requests.
3. **Pluggable `BlobStore` (`lib/blob/`)**: Abstract screenshot persistence behind an async `BlobStore` interface with `NodeFsBlobStore`, `withBlobStore` context scoping, and `runBlobStoreConformanceSuite()`.
4. **Same-Origin Workers + External Asset Base URL (`packages/runtimes/src/asset-urls.ts`)**: Keep `new Worker()` / `new SharedWorker()` entry URLs same-origin while forwarding `?assetBase=...` whenever `NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL` overrides `/runtimes`.

## Alternatives Rejected

1. **Bundling specific cloud SDKs or hosting integrations in the core repository**: Rejected to keep the open-source codebase vendor-neutral and free of external infrastructure lock-in.
2. **Destructively scrubbing chat/source `.content` fields across traces or removing `contentSha256`**: Rejected because recursive key-blind stripping corrupts conversation/code evidence, and omitting content hashes prevents offline eval pipelines from re-hydrating local problem fixtures.
3. **Serving Worker scripts cross-origin**: Rejected because browser Web Worker and SharedWorker origin policies block cross-origin script instantiation; forwarding `?assetBase=` from same-origin shims solves CORS cleanly while loading heavy binary payloads via anonymous CORS.

## Consequences

- **Positive**:
  - Zero behavior change for local desktop/CLI users (`defaultRuntimeCapabilities()` leaves every local feature enabled, `NodeFsBlobStore` remains default, and `/runtimes` remains default).
  - External runtime hosts inject auth, tenant DB/blob stores, queues, locks, and LLM gateway policies purely through `withPlatformContext()` and `withBlobStore()` without forking domain harnesses.
  - Verbatim third-party problem text and AoC puzzle inputs stay strictly client-side in IndexedDB.
- **Negative / Tradeoffs**:
  - Hosted AI turns rely on client-supplied transient `problemSnapshot` / `aocProblemSnapshot` payloads when full problem statement context is desired.
  - `tools/prepare-app.mjs` post-processes the staged `@algoproclub/clangd-wasm` assets under `public/runtimes/cpp/clangd/` (`browser.mjs` and its shared worker) to propagate `?assetBase=`, adding a structural check against upstream bundle changes.

