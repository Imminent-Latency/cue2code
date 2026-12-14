---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - lib/java.ts
  - lib/java-lsp.ts
  - app/api/java/lsp/route.ts
  - lib/java-completions.ts
  - lib/java-imports.ts
  - lib/engine-lifecycle.ts
  - lib/browser-runtimes/workers/java-lsp-worker.ts
  - packages/languages/src/java/engine.ts
  - toolchains/java-lsp-wasm/src/index.ts
  - toolchains/java-lsp-wasm/scripts/stage-artifacts.mjs
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]"
depends_on:
  - "[[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]"
related:
  - "[[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]]"
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
aliases:
  - "Java Browser LSP"
summary: "Runs an open-source Java 25 language server (@cue2code/java-lsp-wasm) using TeaVM WasmGC OpenJDK 25 javac in a Web Worker, with optional /api/java/lsp fallback, LeetCode support-type wrapping, auto-import completion, and quick fixes."
---

# Java Browser LSP

> [!abstract] At a glance
> Runs an open-source OpenJDK 25 `javac` language server (`@cue2code/java-lsp-wasm`) compiled via TeaVM `0.14.1` WasmGC inside a Web Worker (`/runtimes/java/lsp-worker.js`), with optional local `javacs` fallback. Open this note when working on Java WasmGC builds (`stage-artifacts.mjs`), LeetCode range shifting (`wrapJavaForLsp`), or auto-import completions (`javaCompletions`).

## Responsibility
Runs an open-source, zero-companion Java 25 language server (**`@cue2code/java-lsp-wasm`**) compiling OpenJDK 25 `javac` via TeaVM `0.14.1` WasmGC inside a standard module Web Worker (`/runtimes/java/lsp-worker.js`) against a stripped 7,367-class `jdk25-api-stubs.bin` archive, with optional local JDK `javacs` fallback (`/api/java/lsp`), synthetic LeetCode support-type wrapping/unshifting, auto-import completion synthesis, and unresolved-symbol quick fixes. Proprietary CheerpJ (`cjrtnc.leaningtech.com` and legacy JAR bundles) has been completely removed.

## Architecture & Key Symbols

### `@cue2code/java-lsp-wasm` (`toolchains/java-lsp-wasm/`) & `lib/browser-runtimes/workers/java-lsp-worker.ts`
- **Build & Artifacts (`scripts/stage-artifacts.mjs`)**: Compiles JDK 25 `javac` (extracted from OpenJDK `jdk25u`, patched via `ArchiveReader`, `ArchiveBuilder`, `FileManagerImpl`, and TeaVM `TURLClassLoader`/`TNormalizer` overrides) plus `JavaLspCore` and `JavaLspLib` via TeaVM `0.14.1` WasmGC into `5.2 MB java-lsp.wasm` and its JS runtime module staged under `public/runtimes/java/`.
- **API Stubs (`Jdk25StubsGenerator`)**: Walks `jrt:/modules/java.base` (preserving `module-info.class` and method signatures with code attributes stripped) to produce `1.67 MB jdk25-api-stubs.bin` and `187 KB jdk25-class-index.json`.
- **Distribution**: Local and contributor bootstraps extract `toolchains/java-lsp-wasm/prebuilt.zip` when its source fingerprint matches the Gradle inputs. Changed sources build with JDK 25. Maintainers use `npm run java:lsp:pack` to run host tests and refresh the archive. An explicit `C2C_JAVA_LSP_ARTIFACTS_DIR` selects an extracted build. See [[decisions/version-java-lsp-for-local-setup|Version the Java browser bundle]].
- **`createJavaWorkerHandler` (`lib/browser-runtimes/workers/java-lsp-worker.ts`)**: Loads WasmGC assets through `fetchCachedRuntimeAsset`, handles `diagnostics`, `completion`, `resolve`, `codeActions`, `hover`/`inspect`, `definition`, `documentSymbols`, `format`, `syncWorkspace`/`resetWorkspaceToDefault`, and exports `createJavaWorkerHandler` for direct unit testing (`tests/java-worker.test.ts`).
- **Optional Local JDK Fallback (`lib/java-lsp.ts`, `app/api/java/lsp/route.ts`)**: Exposes local `javacs` RPC endpoints behind `localRequest` validation for `packages/languages/src/java/engine.ts` (`fallbackTransport`) when a native JDK 25+ companion is desired.

### `lib/java.ts` & `packages/languages/src/java/engine.ts`
- **`DEFAULT_JAVA_DETAIL`**: `"Java 25 (OpenJDK 25 WasmGC) · runtime cached on demand"`.
- **`JavaEngine`** (re-exported via **`java()`** in `lib/java.ts` / `lib/cue2code-intellisense.ts`):
  - Spawns `new Worker("/runtimes/java/lsp-worker.js", { type: "module" })` via `@cue2code/intellisense`'s `WorkerLspEngine`, emits status/stderr context cleanly, cools down cleanly when inactive (`JAVA_SLEEPING_STATE`), and wraps/unshifts LeetCode helper definitions (`ListNode`, `TreeNode`, etc.) cleanly via `wrapJavaForLsp` and `unshiftJavaRange`.

### `lib/engine-lifecycle.ts`
- **`EngineLifecycleController`** (`ENGINE_IDLE_COOLDOWN_MS = 300000`, `ENGINE_VERIFY_AWAY_MS = 60000`, `ENGINE_RESUME_MAX_AGE_MS = 10000`):
  - Warms the active coding engine automatically while the page is focused/visible (`shouldAutoWarm` true and `!isError()`), leaving background-opened tabs cold until focused.
  - Starts a 5-minute cooldown timer on `blur`/`visibilitychange` hidden/`freeze` (`onInactive()` / `onFreeze()`), cooling down all managed engines after 5 minutes away and canceling if the user returns sooner.
  - Runs live `verify({ force: true })` upon refocus/unfreeze after `>= 60s` away (or `>= 10s` while an assessment is paused, or immediately after a browser `freeze` event) so suspended/throttled tabs never trust stale `ready` flags.

- **Health check & Workspace switching (`ping` / `syncWorkspace` / `resetWorkspaceToDefault`)**: Verifies initialized TeaVM WasmGC `JavaLspCore` readiness without resetting AoC workspace state, supports multi-file AoC workspaces under `file:///files/project/...`, and resets cleanly back to `"Solution.java"` when returning to single-file LeetCode buffers.

### `lib/java-completions.ts`
- **`javaCompletions(request, text, position, cancelled)`**:
  - **Import line completion**: When the masked line prefix matches `/^\s*import\s+([A-Z][\w$]*)$/`, queries `javacs` with a synthetic `class Solution { void completion() { <Name> } }` snippet and returns `java.*`/`javax.*` class items (`kind` `7` or `8`) with `insertText` set to the qualified class name (`isIncomplete: true`).
  - **Unimported class member completion**: When `request("completion", { text, position })` returns empty after `<UpperIdent>.<partial>`, blanks the receiver suffix to look up class candidates (`kind` `7` or `8`), computes `importForCompletion` for a single unambiguous match, re-queries `javacs`, remaps offsets via `originalRange`, and attaches `_autoImport`.

> [!info]- Details: unimported member completion edge cases
> - Drops any synthetic-import edits overlapping the generated `import` span when computing `textEdit` and `additionalTextEdits` coordinates, so Monaco applies `_autoImport` cleanly on completion acceptance.

### `lib/java-imports.ts`
- **`maskJavaNonCode(source)`**: Replaces Java text blocks (`"""..."""`), block/line comments, strings, and char literals with spaces while preserving `\r`/`\n`.
- **`importForCompletion(source, qualified, line)`**: Validates `java.*` / `javax.*` (excluding `java.lang.*`), skips if cursor is on an `import`/`package` line, avoids duplicate exact, wildcard (`pkg.*`), or conflicting simple-name imports, skips same-package declarations, and computes `{ offset, text }` immediately after the last `import` (or `package`) preserving CRLF vs LF.
- **`resolveJavaDocumentUri(targetFileOrUri?)`**: Resolves active relative workspace paths ("src/utils/Grid.java") to `"file:///files/project/..."` URIs matching `/runtimes/java/lsp-worker.js` ("file:///files/project/Solution.java" when omitted).
- **`resolveJavaAutoImport(language, source, item, line)`**: Gates class completion auto-import strictly on `language === "java"`, preventing accidental Java `import ...;` insertions into Python, Rust, C++, or JS/TS buffers.
- **`importQuickFixes(source, actions, line, targetFileOrUri?)`**: Filters `javacs` `codeActions` strictly to `Import 'java.../javax...'` actions matching `resolveJavaDocumentUri(targetFileOrUri)` and regenerates safe insertion edits via `importForCompletion`.

## Internal Logic

```mermaid
sequenceDiagram
    participant Mon as monaco-code-editor
    participant Eng as JavaEngine
    participant Comp as java-completions
    participant Imp as java-imports
    participant W as java-lsp-worker (TeaVM WasmGC)
    Mon->>Comp: provideCompletionItems
    Comp->>Eng: completion request
    Eng->>W: postMessage(wrapped text)
    W-->>Eng: javac CompletionList
    Eng-->>Comp: unshifted items
    Comp->>Imp: importForCompletion (if unresolved receiver)
    Comp-->>Mon: items + _autoImport
```

## Relationships
- **Depends on**: [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] (`lib/leetcode-support.ts` for `wrapJavaForLsp` and position shifting)
