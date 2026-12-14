---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - lib/cpp.ts
  - lib/cpp-lsp.ts
  - app/api/cpp/lsp/route.ts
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
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
related:
  - "[[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]"
aliases:
  - "C++ Clangd LSP"
summary: "Bridges the browser Monaco editor to a persistent server-side clangd child process (-std=c++23) over HTTP JSON-RPC, supporting both single-file LeetCode problems (with synthetic preamble + commented support types) and multi-file C++ workspaces (Advent of Code projects)."
---

# C++ Clangd LSP

> [!abstract] At a glance
> Connects Monaco to browser `@algoproclub/clangd-wasm` (`SharedWorker`) with automatic fallback to a persistent `clangd` (`-std=c++23`) child process via `/api/cpp/lsp`. Read this note when changing C++23 preamble headers (`CPP_PREAMBLE`), LeetCode line-offset shifting (`wrapCppForLsp`), or multi-file AoC workspace syncing.

## Responsibility
Bridges the browser Monaco editor to a persistent server-side `clangd` child process (`-std=c++23`) over HTTP JSON-RPC, supporting both single-file LeetCode problems (with synthetic preamble + commented support types) and multi-file C++ workspaces (Advent of Code projects).

## Architecture & Key Symbols

### `lib/cpp.ts`
- **`CppEngine`** (singleton exported via **`cpp()`**):
  - Browser-first coordinator preferring `@algoproclub/clangd-wasm` (`SharedWorker` + JSPI) with automatic fallback to `POST/GET /api/cpp/lsp` (`CppLspServer` for unsupported browsers or multi-file AoC projects).
  - Serializes browser LSP calls through `enqueueBrowser`, stabilizes the helper prelude via `resolveStableBrowserCppPrelude` (avoiding worker restarts on comments or normal edits unless a support struct name is redeclared), strips `#include <...>` completion edits in single-file mode (`sanitizeBrowserCppCompletionResult`), and extracts both `changes` and `documentChanges` in `codeActions` (`extractBrowserCppCodeActionEdits`).
  - Tracks `state`, `detail`, `ready`, `lastVerifiedAt`, `startup`, and `listeners`, plus `CPP_SLEEPING_STATE` (`"C++23 sleeping"`) and `CPP_CHECKING_STATE` (`"Checking C++23…"`).
  - **`prepare()`**: Deduplicates concurrent startup calls (or active `verifying` checks) and sends `{ method: "prepare" }` to `/api/cpp/lsp` via `api()` (`lib/browser.ts`).
  - **`verify({ force?, maxAgeMs? })`**: Returns immediately when within `maxAgeMs`, prepares if not ready, or sends `{ method: "ping" }` to confirm the server `clangd` process is responsive.
  - **`cooldown(minIdleMs?)`**: Sends `{ method: "cooldown", minIdleMs }` to transition idle `clangd` processes into `"C++23 sleeping"`.
  - **`request(method, data)`**: Ensures `prepare()` has completed (except for `"prepare"` / `"restart"`), forwards `{ method, ...data }` to `/api/cpp/lsp`, updates `lastVerifiedAt`, and updates `ready` / `state` on `"restart"`.

### `app/api/cpp/lsp/route.ts`
- **Runtime**: `export const runtime = "nodejs"`.
- **Security & Validation**: Enforces `localRequest(req)` (`lib/http.ts`) on both `GET` and `POST`. Validates POST payloads with Zod discriminated union `bodySchema` across `"prepare"`, `"restart"`, `"ping"`, `"cooldown"`, `"diagnostics"`, `"completion"`, `"codeActions"`, and `"inspect"`, bounding `text` (`200KB`), `workspaceFiles` values (`500KB`), and `diagnostics` arrays (`50` items).
- **Handlers**: `GET` returns `{ status: cppLsp().status() }`; `POST` dispatches `"ping"` to `cppLsp().ping()`, `"cooldown"` to `cppLsp().cooldown(minIdleMs)`, and LSP methods to `cppLsp()` with optional `workspace` (`{ filePath, files: workspaceFiles }`) and `supportContext`.

### `lib/cpp-lsp.ts`
- **`CPP_PREAMBLE`**: Written to "leetcode_preamble.hpp" and injected via `-include`. Includes standard C++ headers plus `__has_include`-guarded C++20/23 headers (`<expected>`, `<flat_map>`, `<flat_set>`, `<format>`, `<generator>`, `<mdspan>`, `<print>`, `<spanstream>`, `<stacktrace>`) and `using namespace std;`.
- **`findClangdBinary()`**: Resolves `C2C_CLANGD_BIN`, `/opt/homebrew/opt/llvm/bin/clangd`, `/usr/local/opt/llvm/bin/clangd`, `/usr/bin/clangd`, or `"clangd"` on `PATH`.
- **`CppLspServer`** (singleton on `globalThis.duoCppLsp` via **`cppLsp()`**, re-applying `Object.setPrototypeOf` across Next.js HMR reloads):
  - **`ensureTempWorkspace()`**: Creates `os.tmpdir()/cue2code-clangd-*` with `project/`, `project/src/`, "leetcode_preamble.hpp", `compile_flags.txt` (`-std=c++23 -Wall -Wextra -Wno-unused-parameter -I ... -include ...`), "solution.cpp", and "inspect.cpp"; registers `process.once("exit")` cleanup.
  - **`prepare()`**: Verifies `clangd --version`, spawns `clangd --background-index=false --clang-tidy=false --pch-storage=memory --header-insertion=iwyu --log=error`, performs LSP `initialize`/`initialized`, opens "solution.cpp" with a warm-up `vector<int>` snippet, and issues a warm-up `textDocument/hover` (`20000ms` timeout) to prime the in-memory PCH.
  - **Transport & Framing**: `handleStdout` parses `Content-Length` frames; `writeFrame` / `requestRpc` (`15000ms` default timeout) manage JSON-RPC 2.0 calls; `enqueue()` serializes all LSP methods through `this.queue`.
  - **Dual Workspace Modes**:
    - *Single-file LeetCode* (`!workspace?.filePath`): Calls `wrapCppForLsp` (`lib/leetcode-support.ts`, also exposed via `extractLeetCodeCommentedTypes`) to prepend support types (`ListNode`, `TreeNode`, etc.) and offsets incoming/outgoing ranges by `lineOffset`. `completion()` strips `#include <...>` `additionalTextEdits` since `CPP_PREAMBLE` provides stdlib headers. `inspect()` uses a separate "inspect.cpp" document (`inspectUri`) to query `hover`, `signatureHelp`, and `definition` without disturbing "solution.cpp" diagnostics.
    - *Multi-file Project* (`workspace?.filePath`): Normalizes paths via `normalizeProjectPath` (`lib/aoc-project.ts`), enforces `projectDir` containment, syncs ".cpp/.cc/.cxx/.hpp/.hh/.hxx/.h" files on disk (`syncProjectFiles`, `ensureProjectDoc`), and manages per-file `didOpen`/`didChange`/`didClose` and `projectDiagnostics`.
  - **`ping()` / `cooldown(minIdleMs?)`**: `ping()` verifies the running `clangd` process via `textDocument/documentSymbol` (`5000ms` timeout) inside `queue`, restarting via `prepare()` if exited or unresponsive; `cooldown(minIdleMs)` stops `clangd` into `"C++23 sleeping"` when no tab recorded activity within `minIdleMs`.
  - **`diagnostics()`**: Awaits `textDocument/publishDiagnostics` via `diagWaiter` (`12000ms` timeout, superseding stale waiters) or returns cached diagnostics if unchanged at `version >= targetVersion`.
  - **`completion()`**: Retries once after `250ms` when empty within `5000ms` of `readyAt`.

## Internal Logic

```mermaid
sequenceDiagram
    participant Mon as monaco-code-editor
    participant Cpp as CppEngine
    participant Route as /api/cpp/lsp
    participant Srv as CppLspServer
    participant Bin as clangd (-std=c++23)
    Mon->>Cpp: request(method, data)
    Cpp->>Route: POST /api/cpp/lsp
    Route->>Srv: cppLsp().diagnostics/completion/...
    Srv->>Bin: Content-Length JSON-RPC 2.0
    Bin-->>Srv: publishDiagnostics / response
    Srv-->>Route: unshifted LSP result
    Route-->>Cpp: JSON { result }
    Cpp-->>Mon: diagnostics / CompletionList / hover
```

## Relationships
- **Depends on**: [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] (`lib/leetcode-support.ts`), [[features/advent-of-code-workbench|Advent of Code Workbench]] (`lib/aoc-project.ts` `normalizeProjectPath`), [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`lib/browser.ts`, `lib/http.ts`)
