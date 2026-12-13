---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - lib/browser-runtimes/asset-cache.ts
  - lib/browser-runtimes/runner.ts
  - lib/browser-runtimes/workers/python-lsp-worker.ts
  - lib/browser-runtimes/workers/python-exec-worker.ts
  - lib/browser-runtimes/workers/js-exec-worker.ts
  - lib/browser-runtimes/workers/ts-check-worker.ts
  - lib/browser-runtimes/workers/cpp-exec-worker.ts
  - lib/browser-runtimes/workers/java-exec-worker.ts
  - lib/browser-runtimes/workers/rust-lsp-worker.ts
  - lib/browser-runtimes/workers/rust-exec-worker.ts
  - toolchains/rustc-wasm/src/index.ts
  - toolchains/rustc-wasm/scripts/stage-artifacts.mjs
  - toolchains/rustc-wasm/tests/conformance.mjs
  - app/api/rust/run/route.ts
  - .github/workflows/build-rustc-wasm.yml
  - packages/runtimes/src/asset-urls.ts
last_updated: 2026-12-13
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/editor-and-languages/language-registry-and-runnables|Language Registry and Snippets]]"
used_by:
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
related:
  - "[[components/editor-and-languages/browser-lsp-engines|Browser LSP Engines]]"
  - "[[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]]"
  - "[[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]"
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
aliases:
  - "Browser WASM Runners"
summary: "Runs user code for six languages in per-language module Web Workers through runInBrowser, hosts the Python, TypeScript and Rust analysis workers, stages the patched rustc.wasm toolchain, and offers a local rustc fallback route."
---

# Browser WASM Runners

## Responsibility
Runs user code for six languages in per-language module Web Workers through `runInBrowser`, hosts the Python, TypeScript and Rust analysis workers, stages the patched `rustc.wasm` toolchain, and offers a local `rustc` fallback route.

## Run flow

```mermaid
flowchart TD
    CALL[aoc-workbench / workspace / standalone-ide] --> RIB[runInBrowser]
    RIB --> URL[workerUrlFor + runtimeWorkerUrl]
    URL --> PY[python/exec-worker.js]
    URL --> JS[js/exec-worker.js]
    URL --> CPP[cpp/exec-worker.js]
    URL --> JAVA[java/exec-worker.js]
    URL --> RS[rust/exec-worker.js]
    RS --> FB{shouldFallbackToLocalRust}
    FB -->|standalone-ide| API[POST /api/rust/run]
```

## The runner
`runInBrowser` in `lib/browser-runtimes/runner.ts` takes a `BrowserRunRequest` and resolves a `BrowserRunResponse`. The response `status` is `"ok"`, `"compile-error"`, `"runtime-error"` or `"timeout"`. `engineLabelFor` sets the `engine` string, for example `"pyodide@314.0.8 (CPython 3.14.2)"`.

The runner keeps one worker per language in the `hosts` map. TypeScript shares the `"javascript"` host. `getOrSpawnHost` reuses an idle worker and terminates a busy one before it spawns a replacement with `{ type: "module" }`.

The default timeout is 15,000 ms with a floor of 1,000 ms. JavaScript and TypeScript get 1,500 ms of slack, because QuickJS-NG interrupts itself at `timeoutMs`. A cold Rust host waits at least 90,000 ms for the compiler download. When a worker posts `stage: "loaded"`, the runner adds the host to `warmedHosts` and resets the timer to `timeoutMs + 500`.

A timeout, an abort through `signal`, a worker error or an `ok: false` reply terminates the worker. The next run then spawns a fresh one.

## Exec workers
Every worker answers `init` and `ping` and replies with `{ id, ok, result }` or `{ id, ok: false, error }`. `tools/prepare-app.mjs` bundles each worker with esbuild into `public/runtimes/`.

- `python-exec-worker.ts` loads Pyodide from `/runtimes/python/pyodide/pyodide.mjs`. It writes `sortedcontainers-files.json` into `/site-packages`, places workspace files under `/work` and runs the entry with `exec(compile(...))`.
- `js-exec-worker.ts` loads `quickjs-ng.mjs`, `sucrase.mjs` and a generated global bundle of `@datastructures-js` and lodash. It strips TypeScript with Sucrase, sets a 64 MiB memory limit and an interrupt handler, and resolves imports from the workspace files. It installs `readFileText` and `readStdin` as globals.
- `cpp-exec-worker.ts` compiles with `@yowasp/clang` using `-std=c++23`, `-O2` or `-O0`, and `-fno-exceptions`. It runs `app.wasm` on `@bjorn3/browser_wasi_shim` with `buildWasiDirectoryMap` preopened as `.`. `hasCppExceptionSyntax` rejects `throw`, `try` and `catch`, because the bundled libc++abi omits `__cxa_throw`.
- `java-exec-worker.ts` drives the TeaVM compiler under `/runtimes/java/dist/teavm/`. It adds sources by file name, picks the main class with `inferJavaMainClass` and calls `generateWebAssembly` with `optimizationLevel: "SIMPLE"`. `encodeTeavmFs` packs non-Java files into a `TEAVMFS1` payload, and a polling loop enforces the time limit.
- `rust-exec-worker.ts` fetches `rustc.wasm` and `sysroot-wasip1.bundle` through `fetchCachedRuntimeAsset`. It decodes the sysroot with `parseRiwb1Bundle` and calls `compileAndRunRustWasm` or `checkRustWasm` from `@cue2code/rustc-wasm`.

> [!note]
> `rust-exec-worker.ts` returns a failed `run` as a result with `compileError`, not as `ok: false`. That lets `shouldFallbackToLocalRust` match messages such as `not staged (HTTP 404)` and `Failed to fetch`.

## Analysis workers
The [[components/editor-and-languages/browser-lsp-engines|Browser LSP Engines]] reach three of these workers through the worker URLs in `@cue2code/languages`.

- `python-lsp-worker.ts` runs `ty_wasm` for diagnostics, completion, hover, signature help, definitions, references, inlay hints and rename. It adds `ruff_wasm` for `F` lint codes, quick fixes and `format`.
- `ts-check-worker.ts` runs `tsc` from `@tsrs/wasm` with `--noEmit`, `--target ES2024` and `--strict false`. It adds the LeetCode helper declarations when the request carries them and keeps only diagnostics for the entry file.
- `rust-lsp-worker.ts` answers from a static index (`RUST_PRELUDE_TYPES`, `RUST_TOP_LEVEL`) and regex parsing (`parseRustDeclarations`). For `diagnostics`, `handleRustWorkerMessageAsync` runs `checkRustSyntax` first. When that finds nothing, it queues `checkRustWasm` through `enqueueMetadataCheck`. `prepareRustCheckSource` appends `pub struct Solution;` at the end of LeetCode snippets so line numbers stay put.

## Asset URLs and caching
`packages/runtimes/src/asset-urls.ts` resolves asset paths against `NEXT_PUBLIC_C2C_RUNTIMES_BASE_URL`, or `/runtimes` when it is unset. `runtimeWorkerUrl` keeps worker scripts same-origin and forwards an external base as `?assetBase=`. Inside a worker, `workerRuntimeAssetUrl` reads that parameter back. `runtimeFetchInit` returns `{ mode: "cors", credentials: "omit" }` for cross-origin URLs.

`lib/browser-runtimes/asset-cache.ts` re-exports these helpers with `fetchCachedRuntimeAsset` and `clearRuntimeAssetCache` from `@cue2code/runtimes`. Those two use the Cache API bucket `RUNTIME_CACHE_NAME`. This seam belongs to [[features/platform-runtime-and-blob-seams|Platform Runtime and Blob Seams]].

## Rust toolchain build and staging
`.github/workflows/build-rustc-wasm.yml` runs on `rustc-wasm-v*` tags or by hand. It clones `AngelOnFira/rust` at `riw-wasm20` and applies `toolchains/rustc-wasm/patches/*.patch`. It builds `rustc.wasm` and a stage 1 `wasm32-wasip1` std library. A Node step packs the library into `sysroot-wasip1.bundle` with a `RIWB1` header. The last job runs `conformance.mjs --require-patched` and publishes both tarballs with `SHA256SUMS`.

`runRustConformanceSuite` checks collections, nested modules, WASI stdin and files, integer widths, E0382 and E0308 diagnostics, and a LeetCode snippet without `main`.

`stageRustWasmArtifacts` reads `toolchains/rustc-wasm/artifacts.lock` and copies both files into `public/runtimes/rust/`. It reuses `.local/runtime-cache/rust/<tag>/` when `artifacts-meta.json` matches the lock. Otherwise it downloads the release, verifies SHA-256 and decompresses zstd. `C2C_SKIP_RUST_WASM=1` skips staging, and `C2C_RUST_ARTIFACTS_DIR` points at prebuilt files.

## Local Rust fallback
`app/api/rust/run/route.ts` requires `localRequest` and the `localRunners` capability. `GET` returns `findRustToolchain()`. `POST` writes the files to a temp directory and compiles with `--edition 2024 -O` under a 30,000 ms limit. It runs the binary with the request timeout, caps each stream at 256 KiB and reports `engine: "local rustc"`. `components/standalone-ide.tsx` calls it when `shouldFallbackToLocalRust` returns true. `components/aoc-workbench.tsx` uses the same check but retries through its own `/api/aoc/run` route.
