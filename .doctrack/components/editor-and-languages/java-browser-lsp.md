---
feature: editor-and-languages
type: component
files:
  - lib/java.ts
  - lib/java-completions.ts
  - lib/java-imports.ts
  - spikes/java-browser/tools/prepare.mjs
  - spikes/java-browser/public/worker.js
  - spikes/java-browser/public/lsp-client.js
last_updated: 2026-12-05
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
- **`JavaEngine`** (singleton exported via **`java()`**):
  - **`prepare()`**: Lazily spawns `new Worker("/java/worker.js")` (CheerpJ 5.0 + `browser-javacs.jar` + `java-language-server.jar` runtime) with a `90000ms` startup timeout; emits status strings (`"Warming Java…"`, `"Java ready"`, `"Java unavailable"`, etc.) to `listeners`.
  - **`stop(error?)`**: Cancels startup, terminates the Web Worker, resets `ready` / `startup`, and rejects all `pending` requests.
  - **`request(method, data)`**:
    - Calls `await this.prepare()` and strips `supportContext`, `filePath`, and `workspaceFiles` into the worker payload.
    - When `typeof payload.text === "string"` and `supportContext` is present, calls `wrapJavaForLsp(payload.text, supportContext)` (`lib/leetcode-support.ts`) to inject synthetic LeetCode helper classes (`ListNode`, `TreeNode`, etc.) and shifts outgoing `position`, `range`, and `diagnostics[].range` via `shiftJavaPosition` / `shiftJavaRange`.
    - Tracks `this.lastWrap` on `"completion"` requests so subsequent `"resolve"` requests unshift against the same offset mapping.
    - Uses `50000ms` timeout for `"inspect"` and `20000ms` for all other methods (`"diagnostics"`, `"completion"`, `"resolve"`, `"codeActions"`).
  - **`mapJavaResponse` / `unshiftCompletionItem`**: Strips synthetic-line diagnostics/edits (`isSyntheticJavaLine`) and translates `textEdit`, `additionalTextEdits`, `diagnostics`, `codeActions` ("file:///files/project/Solution.java"), `hover.range`, and `definition` ranges back to user buffer coordinates via `unshiftJavaRange`.

### `lib/java-completions.ts`
- **`javaCompletions(request, text, position, cancelled)`**:
  - **Import line completion**: When the masked line prefix matches `/^\s*import\s+([A-Z][\w$]*)$/`, queries `javacs` with a synthetic `class Solution { void completion() { <Name> } }` snippet and returns `java.*`/`javax.*` class items (`kind` `7` or `8`) with `insertText` set to the qualified class name (`isIncomplete: true`).
  - **Unimported class member completion**: First runs `request("completion", { text, position })`. If empty and the masked prefix ends with `<UpperIdent>.<partial>`, blanks the dot+partial to query `javacs` for matching class candidates (`kind` `7` or `8`). Only proceeds when there is an unambiguous single qualified candidate whose simple name matches, computes an `importForCompletion` edit, queries `javacs` against a temporary imported snapshot, remaps all `textEdit` / `additionalTextEdits` coordinates back to original offsets (`originalRange`), drops edits overlapping the synthetic import, and attaches `_autoImport` so Monaco applies the `import` cleanly on acceptance.

### `lib/java-imports.ts`
- **`maskJavaNonCode(source)`**: Replaces Java text blocks (`"""..."""`), block/line comments, strings, and char literals with spaces while preserving `\r`/`\n`.
- **`importForCompletion(source, qualified, line)`**: Validates `java.*` / `javax.*` (excluding `java.lang.*`), skips if cursor is on an `import`/`package` line, avoids duplicate exact, wildcard (`pkg.*`), or conflicting simple-name imports, skips same-package declarations, and computes `{ offset, text }` immediately after the last `import` (or `package`) preserving CRLF vs LF.
- **`importQuickFixes(source, actions, line)`**: Filters `javacs` `codeActions` strictly to `Import 'java.../javax...'` actions with single-file "file:///files/project/Solution.java" edits and regenerates safe insertion edits via `importForCompletion`.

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
