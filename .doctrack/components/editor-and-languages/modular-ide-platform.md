---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - packages/vfs/src/index.ts
  - packages/runtimes/src/index.ts
  - packages/intellisense/src/index.ts
  - packages/languages/src/index.ts
  - packages/agents/src/index.ts
  - packages/ide/src/index.ts
  - packages/languages/src/python/symbols.ts
  - packages/languages/src/jsts/stdlib-dts.ts
  - lib/rust-lsp.ts
  - app/api/rust/lsp/route.ts
  - packages/vfs/src/pwa.ts
  - packages/companion/src/server.mjs
  - packages/companion/src/security.mjs
  - packages/companion/src/protocol.mjs
  - packages/companion/src/cli.mjs
last_updated: 2026-12-13
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
implements:
  - "[[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]"
used_by:
  - "[[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench]]"
  - "[[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]"
related:
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[components/workspace-shell-and-routing/modular-workbench-shell|Modular Workbench Shell]]"
  - "[[components/editor-and-languages/browser-lsp-engines|Browser LSP Engines]]"
  - "[[components/editor-and-languages/browser-wasm-runners|Browser WASM Runners]]"
  - "[[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]]"
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
aliases:
  - "Modular IDE Platform"
summary: "Splits the browser IDE into host-free workspace packages for file systems, runtimes, IntelliSense, language packs, agents and a default preset, plus a local companion bridge and a server rust-analyzer fallback."
---

# Modular IDE Platform

## Responsibility

This component owns the package entry points of the `@cue2code/*` npm workspaces under `packages/`. It also owns two local helpers that sit beside them. The standalone `@cue2code/companion` server gives a browser IDE file, runner and ACP access on the user's machine. `lib/rust-lsp.ts` with `/api/rust/lsp` runs a local rust-analyzer when the browser Rust engine needs a fallback.

The root `package.json` lists `packages/*` and `toolchains/*` as workspaces. Each package has version `0.1.0`, `"private": true` and `"type": "module"`, and points `main` at its TypeScript source.

## Package boundaries

```mermaid
flowchart TD
    IDE["@cue2code/ide"] --> AG["@cue2code/agents"]
    IDE --> LANG["@cue2code/languages"]
    IDE --> WB["@cue2code/workbench"]
    IDE --> CE["@cue2code/code-editor"]
    AG --> WB
    AG --> IS["@cue2code/intellisense"]
    AG --> RT["@cue2code/runtimes"]
    AG --> VFS["@cue2code/vfs"]
    LANG --> IS
    LANG --> RT
    WB --> CE
    WB --> VFS
    CE --> IS
    VFS -. "pwa.ts import" .-> RT
```

The edges come from each `package.json` `dependencies` block. `packages/vfs/src/pwa.ts` imports `RUNTIME_CACHE_NAME` and `selectRuntimeAssets` from `@cue2code/runtimes`, but `packages/vfs/package.json` lists only `idb`.

`tests/package-boundaries.test.ts` enforces two rules. No file under `packages/` or `toolchains/` may import from `@/` or from a relative `../lib/`, `../components/` or `../app/` path. No file in one of the `java`, `cpp`, `python`, `jsts` or `rust` folders of `packages/languages/src` may import from a sibling language folder. The same test checks that `registerAllLanguages` puts 6 entries in each registry.

## File systems and offline cache (`@cue2code/vfs`)

`packages/vfs/src/index.ts` re-exports the `FileSystemProvider` interface and its implementations: `MemoryFileSystem`, `OpfsFileSystem`, `LocalDiskFileSystem`, `RestFileSystem`, `CloudFileSystem` and `OfflineSyncFileSystem`. It also exports `buildFileTree`, `normalizeProjectPath` and the `StorageAdapter` classes. `OfflineSyncFileSystem` queues writes while offline and replays them through `syncNow()`.

The `./pwa` subpath (`packages/vfs/src/pwa.ts`) holds the offline helpers:

- `OfflineAssetManager` caches each language's `offlinePrecacheUrls` in the `cue2code-runtimes-v1` cache. Its methods are `cacheLanguageAssets`, `getCacheStatus` and `clearLanguageCache`.
- `registerIdeServiceWorker` registers the ide-sw.js script at the site root with scope /ide. It returns `null` when `enabled` is `false` or the browser has no service worker.
- `usePwaStatus` is a React hook that returns `online`, `installable`, `installed` and `promptInstall`.

## Runtimes and IntelliSense cores

`@cue2code/runtimes` has no dependencies. Its index exports `RuntimeRegistry`, the `LanguageRuntimePlugin` and `RunRequest` types, `WorkerPoolRunner`, asset URL helpers such as `runtimeAssetUrl`, and `DEFAULT_RUNTIME_ASSETS` with `selectRuntimeAssets`.

`@cue2code/intellisense` exports `IntelliSenseRegistry`, `LanguageIntelligencePlugin`, `LanguageHostHooks`, the `Lsp*` result types, `RequestQueue`, coordinate maps such as `createLineOffsetMap`, `WorkerLspEngine`, comment spelling helpers and `maskSourceWithOptions`. The `./monaco` subpath exports `attachIntelliSensePlugin`, and `monaco-editor` is an optional peer dependency.

## Language packs (`@cue2code/languages`)

`packages/languages/src/index.ts` defines `BuiltinLanguageId` as `java`, `cpp`, `python`, `javascript`, `typescript` and `rust`. `createAllLanguagePacks(hooksByLang)` builds one pack per language. The TypeScript pack gets its own intelligence plugin when `hooksByLang.typescript` differs from `hooksByLang.javascript`. `registerAllLanguages` registers each pack's `intelligence` and `runtime` into an `IntelliSenseRegistry` and a `RuntimeRegistry`. Each language also has a subpath export, and the WASM engines (`pyodide`, `ty_wasm`, `@yowasp/clang` and others) are optional peer dependencies.

`extractPythonDocumentSymbols(source, lineOffset)` in `packages/languages/src/python/symbols.ts` builds an outline without a parser. It blanks strings and comments, counts a tab as 4 spaces and nests `class` and `def` lines by indentation. It returns kind `5` for classes, `6` for functions inside a class and `12` for other functions. `PythonLspEngine` answers `documentSymbols` with it.

`DEFAULT_JSTS_STDLIB_DTS` in `packages/languages/src/jsts/stdlib-dts.ts` is one string of TypeScript declarations. It declares `@datastructures-js/priority-queue` (`PriorityQueue`, `MinPriorityQueue`, `MaxPriorityQueue`), `@datastructures-js/queue`, `@datastructures-js/deque` and a subset of `lodash`. The JS/TS pack adds it to both Monaco TypeScript and JavaScript defaults through `addExtraLib`, under the name cue2code-stdlib.d.ts with a ts: or js: prefix.

## Agents and default preset

`@cue2code/agents` re-exports three modules. `bridge.ts` has `LocalBridgeTransport` with `HttpWsBridgeTransport` and `ChromeExtensionBridgeTransport`. `providers.ts` has `AgentProvider` with `AcpBridgeAgentProvider`, `HostProxyAgentProvider` and `DirectBrowserByokProvider`. `editor-tools.ts` has `createPolicyGatedEditorTools`, which denies `apply_edits` under the `assessment` policy.

`@cue2code/ide` re-exports all seven other packages and `default-workbench.tsx`, which provides `DefaultWorkbench`, `createDefaultWorkbenchConfig`, `STARTER_BY_LANGUAGE` and `inferLangFromPath`.

## Local companion (`@cue2code/companion`)

`cli.mjs` is the `cue2code-companion` binary. It reads `--port` (default `4319`) and `--config` (default companion.json in a .cue2code folder under the home directory), then prints the bridge URL and pairing token.

`createCompanionServer` in `server.mjs` listens on `127.0.0.1`. Every HTTP request and WebSocket upgrade must pass `isOriginAllowed`, which accepts `localhost` and `127.0.0.1` origins plus `allowedOrigins` and rejects `null`. The upgrade also needs the token as a `token` query parameter or a `Bearer` header. `verifyPairingToken` compares it with `timingSafeEqual`. `generatePairingToken` makes 32 random bytes as hex.

`dispatchRpc` handles these JSON-RPC methods: `bridge/ping`, `bridge/capabilities`, `acp/providers`, `fs/list`, `fs/read`, `fs/write`, `lsp/request` and `runner/exec`.

- File methods resolve paths through `assertPathInAllowedRoots`, which follows real paths and rejects null bytes and paths outside `allowedWorkspaces`.
- `fs/list` skips `node_modules`, `.git` and files over 1 MiB.
- `runner/exec` runs only a runner pinned in the config, with a default `timeoutMs` of 10000 and a 256 KiB output buffer.
- `lsp/request` checks that the server is pinned and returns its `command`. It does not forward LSP messages.

`protocol.mjs` encodes and decodes RFC 6455 frames by hand. `MAX_WS_PAYLOAD_BYTES` is 2 MiB, and a larger frame closes the socket with code `1009`.

## Local Rust LSP fallback

`RustLspServer` in `lib/rust-lsp.ts` uses `rust-analyzer` only when `findRustAnalyzerBinary` finds it on `PATH`. `prepare()` creates a temp Cargo project (`edition = "2024"`) and sends `initialize` with a 20000 ms timeout. `query()` writes the document and `workspaceFiles`, skipping paths with `..`. It sends `didOpen` or `didChange` and maps methods such as `completion` and `rename` to LSP requests. Requests run one at a time and time out after 15000 ms. `diagnostics` waits 80 ms and returns the cached `publishDiagnostics`.

`rustLsp()` keeps one instance on `globalThis.duoRustLsp`. `app/api/rust/lsp/route.ts` serves it on the Node.js runtime. Both handlers call `localRequest` and `assertCapability("localLsp", ...)`. `GET` returns `status()`. `POST` validates the body with zod, capping `text` at 200000 characters and `filePath` at 180. The host adapter `lib/cue2code-intellisense.ts` posts to this route from the Rust `fallbackTransport`.
