---
feature: editor-and-languages
type: component
files:
  - lib/java.ts
  - lib/java-completions.ts
  - lib/java-imports.ts
  - lib/engine-lifecycle.ts
  - public/java/worker.js
  - spikes/java-browser/tools/prepare.mjs
  - spikes/java-browser/public/worker.js
  - spikes/java-browser/public/lsp-client.js
last_updated: 2026-12-09
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
---

# Java Browser LSP

## Responsibility
Runs a client-side Java 25 language server (`javacs` inside a CheerpJ 5.0 Web Worker) with synthetic LeetCode support-type wrapping/unshifting, auto-import completion synthesis, unresolved-symbol quick fixes, and build/spike tooling for preparing the browser JAR runtime.

## Architecture & Key Symbols

### `lib/java.ts`
- **`DEFAULT_JAVA_DETAIL`**: `"Java 25 preview API profile · runtime downloaded on demand"`.
- **`JavaEngine`** (singleton exported via **`java()`**):
  - Tracks **`state`**, **`detail`** (defaults to `DEFAULT_JAVA_DETAIL`), and **`lastError`** so worker failure causes, stderr tails, and startup stages are preserved for UI surfaces (`ConnectionsView`, Prepare Modal) instead of collapsing into generic `"Java unavailable"` strings.
  - **`prepare()`**: Lazily spawns `new Worker("/java/worker.js")` (CheerpJ 5.0 + `browser-javacs.jar` + `java-language-server.jar` runtime) with a `120000ms` startup timeout; ignores callbacks from stale terminated workers via `this.worker === worker` guards, emits intermediate status strings + details to `listeners`, and preserves `this.stop()` default error (`"Java checks restarted"`) on `worker.onerror`.
  - **`stop(error?)`**: Increments `generation`, clears `verifying` / `lastVerifiedAt`, cancels startup, terminates the Web Worker, resets `ready` / `startup`, and rejects all `pending` requests.
  - **`cooldown()`**: Stops any running/warming worker and transitions non-error states cleanly to `JAVA_SLEEPING_STATE` (`"Java sleeping"`) to reclaim memory while the window is inactive for extended periods.
  - **`verify({ force?, maxAgeMs? })`**: Deduplicates concurrent checks via `verifying`, returns immediately when `ready && worker` and within `maxAgeMs`, or runs a `6500ms` live `pingWorker` check (`JAVA_CHECKING_STATE` `"Checking Java…"`) without flashing `"Java request timed out"`; if unresponsive (and `generation` has not changed due to intentional `cooldown()`), stops the hung worker and restarts via `prepare()`.
  - **`request(method, data)`**:
    - Calls `await this.prepare()`, verifies `this.worker` is still active before queuing, updates `lastVerifiedAt` on completion, and strips `supportContext`, `filePath`, and `workspaceFiles` into the worker payload.
    - When `typeof payload.text === "string"` and `supportContext` is present, calls `wrapJavaForLsp(payload.text, supportContext)` (`lib/leetcode-support.ts`) to inject synthetic LeetCode helper classes (`ListNode`, `TreeNode`, etc.) and shifts outgoing `position`, `range`, and `diagnostics[].range` via `shiftJavaPosition` / `shiftJavaRange`.
    - Tracks `this.lastWrap` on `"completion"` requests so subsequent `"resolve"` requests unshift against the same offset mapping.
    - Uses `50000ms` timeout for `"inspect"`, `30000ms` for `"diagnostics"`, and `20000ms` for all other methods (`"completion"`, `"resolve"`, `"codeActions"`), with `worker.postMessage` error cleanup and stale-worker timeout guards.
  - **`mapJavaResponse` / `unshiftCompletionItem`**: Strips synthetic-line diagnostics/edits (`isSyntheticJavaLine`) and translates `textEdit`, `additionalTextEdits`, `diagnostics`, `codeActions` ("file:///files/project/Solution.java"), `hover.range`, and `definition` ranges back to user buffer coordinates via `unshiftJavaRange`.

### `lib/engine-lifecycle.ts`
- **`EngineLifecycleController`** (`ENGINE_IDLE_COOLDOWN_MS = 300000`, `ENGINE_VERIFY_AWAY_MS = 60000`, `ENGINE_RESUME_MAX_AGE_MS = 10000`):
  - Warms the active coding engine automatically while the page is focused/visible (`shouldAutoWarm` true and `!isError()`), leaving background-opened tabs cold until focused.
  - Starts a 5-minute cooldown timer on `blur`/`visibilitychange` hidden/`freeze` (`onInactive()` / `onFreeze()`), cooling down all managed engines after 5 minutes away and canceling if the user returns sooner.
  - Runs live `verify({ force: true })` upon refocus/unfreeze after `>= 60s` away (or `>= 10s` while an assessment is paused, or immediately after a browser `freeze` event) so suspended/throttled tabs never trust stale `ready` flags.

### `public/java/worker.js`
- **Health check (`method: "ping"`)**: Verifies `jarBridge.status()` and issues a `5000ms` `textDocument/documentSymbol` request against an open document (tolerating JSON-RPC `-32603`) without resetting AoC workspace state.

### `public/java/worker.js`
- **Startup stages & diagnostics**: Tracks `lastStage` (`"runtime"` → `"jvm"` → `"javacs"` → `"warmup"` → `"ready"`), emits status updates on `cheerpjInit` and `java-ready`, captures the last 8 `stderr`/`engine-log` lines (`recentStderr`) via `BrowserLanguageClient`, and includes stage + stderr context in emitted `{ type: "error", message }` events (`emitFatal`). Uses explicit `90000ms` timeout for `initialize` and `60000ms` for warmup completion.
- **Workspace switching (`syncWorkspace` / `resetWorkspaceToDefault`)**: Supports multi-file AoC projects and cleanly resets back to `"Solution.java"` (`defaultUri`) when returning to single-file LeetCode document requests (`resetWorkspaceToDefault`), deleting lingering AoC workspace files, closing open AoC docs, re-creating virtual `"file:///files/project/Solution.java"`, and allowing `ensureDocSynced` to re-send `textDocument/didOpen` whenever `!openDocs.has(targetUri)`.

### `lib/java-completions.ts`
- **`javaCompletions(request, text, position, cancelled)`**:
  - **Import line completion**: When the masked line prefix matches `/^\s*import\s+([A-Z][\w$]*)$/`, queries `javacs` with a synthetic `class Solution { void completion() { <Name> } }` snippet and returns `java.*`/`javax.*` class items (`kind` `7` or `8`) with `insertText` set to the qualified class name (`isIncomplete: true`).
  - **Unimported class member completion**: First runs `request("completion", { text, position })`. If empty and the masked prefix ends with `<UpperIdent>.<partial>`, blanks the dot+partial to query `javacs` for matching class candidates (`kind` `7` or `8`). Only proceeds when there is an unambiguous single qualified candidate whose simple name matches, computes an `importForCompletion` edit, queries `javacs` against a temporary imported snapshot, remaps all `textEdit` / `additionalTextEdits` coordinates back to original offsets (`originalRange`), drops edits overlapping the synthetic import, and attaches `_autoImport` so Monaco applies the `import` cleanly on acceptance.

### `lib/java-imports.ts`
- **`maskJavaNonCode(source)`**: Replaces Java text blocks (`"""..."""`), block/line comments, strings, and char literals with spaces while preserving `\r`/`\n`.
- **`importForCompletion(source, qualified, line)`**: Validates `java.*` / `javax.*` (excluding `java.lang.*`), skips if cursor is on an `import`/`package` line, avoids duplicate exact, wildcard (`pkg.*`), or conflicting simple-name imports, skips same-package declarations, and computes `{ offset, text }` immediately after the last `import` (or `package`) preserving CRLF vs LF.
- **`resolveJavaDocumentUri(targetFileOrUri?)`**: Resolves active relative workspace paths ("src/utils/Grid.java") to `"file:///files/project/..."` URIs matching `/java/worker.js` ("file:///files/project/Solution.java" when omitted).
- **`resolveJavaAutoImport(language, source, item, line)`**: Gates class completion auto-import strictly on `language === "java"`, preventing accidental Java `import ...;` insertions into Python, Rust, C++, or JS/TS buffers.
- **`importQuickFixes(source, actions, line, targetFileOrUri?)`**: Filters `javacs` `codeActions` strictly to `Import 'java.../javax...'` actions matching `resolveJavaDocumentUri(targetFileOrUri)` and regenerates safe insertion edits via `importForCompletion`.

### `spikes/java-browser/` (Build Tooling & Spike Runtime)
- **`spikes/java-browser/tools/prepare.mjs`**: Requires a local JDK 25 (`JAVA_HOME` or SDKMAN `25.0.4.1+1-tem`) at build time only. Downloads & SHA256-verifies Eclipse JDT LS `1.64.0-202610301801`, compiles `BrowserJdtBridge.java` (`--release 8`), `ModuleOpensProbe.java` and `BrowserJarLauncher.java` (`--release 17`), clones & detaches `georgewfraser/java-language-server` at pinned commit `58daaa29...`, applies `patchJavacs` (`patch-javacs.mjs`), builds with Maven `3.9.11`, and copies `java-language-server.jar`, `gson-2.8.9.jar`, and `protobuf-java-3.25.5.jar` into `spikes/java-browser/public/`.
- **`spikes/java-browser/public/worker.js`**: Spike Web Worker loading CheerpJ 5.0 (`https://cjrtnc.leaningtech.com/5.0/loader.js`), supporting `javacs-jar`, `javacs`, `jdt`, `manifest`, and `smoke` modes; uses `createJarTransport` (`spikes/java-browser/public/jar-transport.js`) or `BrowserJdtBridge` serialized via `javaQueue`, runs `initialize` / `didOpen` / `didChange` / `textDocument/completion` against `completionFixtures`.
- **`spikes/java-browser/public/lsp-client.js`**: `BrowserLanguageClient` implementing JSON-RPC 2.0 `Content-Length` framing over `bridge.send()` / `bridge.drainOutputBase64()` (`20ms` poll interval), answering `workspace/configuration` requests and timing out pending calls after `60000ms`.

## Internal Logic

```mermaid
sequenceDiagram
    participant Mon as monaco-code-editor
    participant Eng as JavaEngine
    participant Comp as java-completions
    participant Imp as java-imports
    participant W as CheerpJ Worker
    Mon->>Comp: provideCompletionItems
    Comp->>Eng: completion request
    Eng->>W: postMessage(wrapped text)
    W-->>Eng: LSP CompletionList
    Eng-->>Comp: unshifted items
    Comp->>Imp: importForCompletion (if unresolved receiver)
    Comp-->>Mon: items + _autoImport
```

## Relationships
- **Part of**: [[features/editor-and-languages|Editor and Languages]]
- **Used by**: [[components/editor-and-languages/monaco-code-editor|Monaco Code Editor]]
- **Depends on**: [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] (`lib/leetcode-support.ts` for `wrapJavaForLsp` and position shifting)
- **References**: [[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]]
- **Related Concepts**: [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
