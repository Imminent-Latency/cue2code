---
type: interface
implementors:
  - spikes/leetcode/extension/bridge.mjs
  - spikes/leetcode/extension/acp-relay.mjs
  - spikes/leetcode/extension/origins.mjs
  - spikes/leetcode/extension/background.mjs
  - spikes/leetcode/extension/chromium-background.mjs
  - spikes/leetcode/extension/firefox-content.js
  - lib/browser.ts
  - lib/extension-acp-client.ts
  - lib/leetcode-bridge.ts
  - lib/aoc-bridge.ts
  - lib/systemscheck-bridge.ts
  - lib/local-ollama-bridge.ts
  - spikes/leetcode/systemscheck-client.mjs
consumers:
  - features/leetcode-bridge-and-catalog
  - features/advent-of-code-workbench
  - features/assessment-and-recording
  - features/workspace-shell-and-routing
  - features/agent-runtime-and-harness
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/interface
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Interface: LeetCode and AoC Bridge Protocol"
summary: "Defines the external Chrome MV3 messaging contract (protocol: 1) between the local Cue2Code Next.js app (http://127.0.0.1:4318 / http://localhost:4318) and the Cue2Code Local Bridge extension (lodbloofininlhaelhppdkahkfiglmbm), plus the typed connection-probing and login-popup watcher state machines in lib/leetcode-bridge.ts and lib/aoc-bridge.ts."
---

# Interface: LeetCode and AoC Bridge Protocol

> [!abstract] At a glance
> Cue2Code communicates with LeetCode and Advent of Code through a `protocol: 1` external messaging envelope (or Firefox `postMessage` content script relay) plus the `cue2code-acp-v1` native companion port. Strict origin, frame, and non-incognito checks protect credentials inside browser-managed requests.

Defines the external Chrome MV3 messaging contract (`protocol: 1`) between the local Cue2Code Next.js app (`http://127.0.0.1:4318` / `http://localhost:4318`) and the `Cue2Code Local Bridge` extension (`lodbloofininlhaelhppdkahkfiglmbm`), plus the typed connection-probing and login-popup watcher state machines in `lib/leetcode-bridge.ts` and `lib/aoc-bridge.ts`. See [[decisions/chose-browser-extension-bridge|Chose Browser Extension Bridge]] for the security rationale behind keeping cookies strictly inside the browser.

## Contract

Chromium sends protocol-1 RPCs directly to the extension’s public ID. Firefox sends the same envelope over a same-window `postMessage` with a one-use message port. Its top-frame content script forwards through the runtime. The background validates the browser-supplied extension ID, exact page origin (including port), top-level frame, and non-private tab before dispatch. Only the originating page receives the response on its port. Firefox permissions must be approved in the add-on’s options page.

`extensionInfo` returns the installed version and browser-reported install type. A user-triggered `checkStoreUpdate` asks Chromium’s own updater. `openOptions` opens the extension settings. These operations reuse the same sender validation as the practice RPCs.

```mermaid
sequenceDiagram
    participant App as bridge-client-and-alerts
    participant SW as chrome-extension-bridge
    participant LC as LeetCode or AoC
    App->>SW: chrome.runtime.sendMessage(extensionId, protocol=1, op, args)
    SW->>SW: checkSender(origin, frameId=0, non-incognito)
    SW->>SW: Serialize onto Promise queue
    SW->>LC: Credentialed browser fetch
    LC-->>SW: GraphQL / Judge / HTML response
    SW-->>App: ok=true with data OR ok=false with error, errorCode
```

```mermaid
flowchart LR
    B[chrome-extension-bridge] --> C1[bridge-client-and-alerts]
    B --> C2[aoc-calendar-and-bridge]
    C1 --> F1[leetcode-bridge-and-catalog]
    C1 --> F2[assessment-and-recording]
    C2 --> F3[advent-of-code-workbench]
    C1 --> F4[workspace-shell-and-routing]
    class B,C1,C2,F1,F2,F3,F4 internal-link;
```

### Wire Envelope & Constants

- **Extension ID**: `"lodbloofininlhaelhppdkahkfiglmbm"` (`extensionId` in `lib/browser.ts`)
- **Transport timeout**: `45000` ms per `chrome.runtime.sendMessage` call
- **Request envelope**:
  ```json
  {
    "protocol": 1,
    "op": "ping | diagnostics | judgeDiagnostics | openAuthWindow | closeAuthWindow | status | list | problem | start | job | verify | recent | aocStatus | aocCalendar | aocDay | aocInput | aocSubmit | scStatus | scMissions | scMission | scInput | scSubmit | localLlmRequest",
    "args": {}
  }
  ```
- **Response envelope**:
  ```json
  { "ok": true, "data": {} }
  ```
  or on failure:
  ```json
  {
    "ok": false,
    "error": "Human-readable message",
    "errorCode": "UNTRUSTED_CALLER | SIGNED_OUT | CSRF_MISSING | VERIFICATION_REQUIRED | RATE_LIMITED | DIAGNOSTICS_ERROR | BRIDGE_ERROR"
  }
  ```
- **Minimum version constants**:
  - `CPP_MIN_BRIDGE_VERSION = "0.1.7"` (`lib/leetcode-bridge.ts`)
  - `AOC_MIN_BRIDGE_VERSION = "0.1.10"` (`lib/aoc-bridge.ts`)
  - `SC_MIN_BRIDGE_VERSION = "0.5.0"` (`lib/systemscheck-bridge.ts`)
  - `LOCAL_OLLAMA_MIN_BRIDGE_VERSION = "0.5.0"` (`lib/local-ollama-bridge.ts`)
  - `ACP_COMPANION_MIN_BRIDGE_VERSION = "0.2.0"` (`lib/extension-acp-client.ts`, with `ping.acpRelay === true` and `ping.nativeMessagingPermission !== false`)
  - `LEETCODE_LOGIN_URL = "https://leetcode.com/accounts/login/"`, `LEETCODE_HOME_URL = "https://leetcode.com/"`, `AOC_LOGIN_URL = "https://adventofcode.com/2026/auth/login"`, `SC_LOGIN_URL = "https://systemscheck.dev/login"`

### Extension ACP Native Messaging Relay (`cue2code-acp-v1`)
- **Port & Native Host**: External port `name: "cue2code-acp-v1"` connects Chrome Native Messaging host `"com.cue2code.acp"` (`tools/cue2code-acp-host.mjs` installed via `tools/setup-acp-companion.mjs`) with zero local webservers or open TCP ports.
- **Browser → Host envelopes (`<= 512 * 1024` bytes)**: `select_provider` (`{ provider, apiKey? }`), `acp` (allowlisted `initialize`, `session/new`, `session/prompt`, `session/cancel`, `session/close`, `session/set_config_option`, `session/set_model`), and `browser_tool_result` (`{ id, ok, data, error }`).
- **Host → Browser envelopes**: `bridge_ready`, `provider_ready`, `permission_decision` (`allowed` | `denied`), `browser_tool` (`{ id, sessionId, name, arguments }`), `acp`, and `bridge_error`. Host enforces tool allowlists, `agy-acp` `cue2code-sandbox` isolation, `codex-acp` `read-only` mode, and `claude-acp` BYOK `ANTHROPIC_API_KEY` mode independently of page input.

### Supported Bridge Operations (`spikes/leetcode/extension/bridge.mjs` & `background.mjs`)

| Operation | Args | Response `data` |
|---|---|---|
| `ping` | `{}` | `{ protocol: 1, transport: "extension-service-worker", requiresLeetCodeTab: false, version, hasCsrfCookie, hasAocSessionCookie, leetcodePermission, aocPermission, judgeHeaderPermission }` |
| `diagnostics` / `judgeDiagnostics` | `{}` | `{ version, hasCsrfCookie, hasAocSessionCookie, leetcodePermission, aocPermission, judgeHeaderPermission, requests, headerCleanupFailed }` (bypasses serialized queue, still runs `checkSender`) |
| `openAuthWindow` | `{ mode: "verify" \| "login" \| "aoc-login", width?, height?, left?, top? }` | `{ opened: true, reused: boolean }` (reuses matching `ui:authWindow` if open) |
| `closeAuthWindow` | `{}` | `{ closed: boolean }` (also triggered automatically by `chrome.cookies.onChanged` for `LEETCODE_SESSION` / AoC `session`) |
| `status` | `{}` | `{ isSignedIn: boolean, username?: string, isPremium?: boolean, state: "ready" \| "signed-out", loginUrl: string }` |
| `list` | `{ skip?: number, limit?: number, search?: string, difficulty?: "" \| "EASY" \| "MEDIUM" \| "HARD", tag?: string, orderBy?: "" \| "AC_RATE_DESC" \| "AC_RATE_ASC" }` | `LeetCodeClient.list()` catalog page |
| `problem` | `{ slug: string }` | `LeetCodeClient.problem()` payload |
| `start` | `{ kind: "run" \| "submit", slug: string, code: string, input?: string, idempotencyKey: string, lang?: "java" \| "cpp" }` | Journal `JobRecord` (`state: "sending" \| "judging" \| "unknown"`) |
| `job` | `{ id: string }` | Journal `JobRecord` (plus transient `judgeState` while non-terminal, or `completedAt`, `result`, `summary.verdict` when `SUCCESS`/`FAILURE`) |
| `verify` | `{ id: string }` | `JobRecord` updated with `sourceVerification: { matches, questionMatches, remoteSha256, language, statusCode }` |
| `recent` | `{}` | Up to `20` most recent `job:*` records for signed-in `account.username`, sorted descending by `createdAt` |
| `aocStatus` | `{}` | `AocClient.status()` (`{ isSignedIn, username?, stars?, loginUrl? }`) |
| `aocCalendar` | `{ year?: 2026 }` | `AocClient.calendar(2026)` |
| `aocDay` | `{ year?: 2026, day: number }` | `AocClient.day(2026, day)` |
| `aocInput` | `{ year?: 2026, day: number }` | `{ year: 2026, day, input: string }` (requires `aocAuth()`) |
| `aocSubmit` | `{ year?: 2026, day: number, level: 1 \| 2, answer: string }` | `AocClient.submit(2026, day, level, answer)` (requires `aocAuth()`) |
| `scStatus` | `{}` | `SystemsCheckClient.status()` (`{ isSignedIn, username?, loginUrl? }`) |
| `scMissions` | `{}` | `SystemsCheckClient.missions()` paginated catalog |
| `scMission` | `{ mission: number }` | `SystemsCheckClient.mission(mission)` dynamic `1..N` part record (never leaks CSRF tokens) |
| `scInput` | `{ mission: number }` | `{ mission, input: string }` (requires `scAuth()`) |
| `scSubmit` | `{ mission: number, part: number, answer: string }` | `SystemsCheckClient.submit(mission, part, answer)` (requires `scAuth()`) |
| `localLlmRequest` | `{ url, method, headers?, body?, timeoutMs? }` | Runs outside serialized `Bridge.queue`, strips `Origin` on loopback hosts, requires `'ollama'` host permission, returns `{ status, ok, text, retryAfter? }` up to 4 MB |

### Client State & Helper Contracts (`lib/leetcode-bridge.ts`, `lib/aoc-bridge.ts`)

```ts
export type BridgeSender = (op: string, args?: Record<string, unknown>) => Promise<any>;

export type BridgeStateKind =
  | "checking" | "ready" | "signed-out" | "extension-missing"
  | "unsupported-browser" | "untrusted-origin" | "permissions-missing"
  | "verification-required" | "rate-limited" | "network-error";

export type BridgeConnection = {
  kind: BridgeStateKind;
  bridgeReachable: boolean;
  isSignedIn: boolean;
  username?: string;
  isPremium?: boolean;
  version?: string;
  hasCsrfCookie?: boolean;
  label: string;
  detail: string;
  actionLabel: string;
  externalUrl?: string;
  checkedAt: number;
};

export type AocBridgeStateKind =
  | "checking" | "ready" | "signed-out" | "extension-missing"
  | "extension-outdated" | "unsupported-browser" | "untrusted-origin"
  | "permissions-missing" | "rate-limited" | "network-error";

export type AocConnection = {
  kind: AocBridgeStateKind;
  bridgeReachable: boolean;
  isSignedIn: boolean;
  username?: string;
  stars?: number;
  version?: string;
  hasSessionCookie?: boolean;
  label: string;
  detail: string;
  actionLabel: string;
  externalUrl?: string;
  checkedAt: number;
};

export type PopupHandle = { closed: boolean; close: () => void; focus?: () => void };
```

- `isBridgeVersionAtLeast(version, minimum)` — Semver-style numeric dotted tuple comparison (`^\d+(?:\.\d+)*$`).
- `probeLeetCodeBridge(send = bridge, now = Date.now())` — Sends `"ping"`, falls back to `"diagnostics"` on older `0.1.4` extensions lacking permission flags on `ping`, then sends `"status"` and maps errors into `BridgeStateKind`.
- `probeAocBridge(send = bridge, now = Date.now())` — Sends `"ping"`, enforces `AOC_MIN_BRIDGE_VERSION` (`"0.1.10"`, yielding `"extension-outdated"` if below), checks `meta.aocPermission !== false`, then sends `"aocStatus"`.
- `watchLeetCodeLogin` / `watchAocLogin` — Poll `check()` starting at `firstDelayMs = 1800`, every `intervalMs = 2500`, up to `maxDurationMs = 180_000`; auto-close `popup` and stop once `kind === "ready"`.
- `popupWindowBounds(win, width = 520, height = 700)` / `popupWindowFeatures(...)` — Centers auth popups (`left >= 0`, `top >= 0`).

## Implementors
- [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]] (`spikes/leetcode/extension/bridge.mjs`, `spikes/leetcode/extension/background.mjs`) — Implements `Bridge.dispatch()`, serialized queue execution, `chrome.storage.local` idempotent judge journal (`job:*`), and cookie-driven auth window cleanup.
- [[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]] (`lib/browser.ts`, `lib/leetcode-bridge.ts`) — Implements `bridge()`, `probeLeetCodeBridge()`, `watchLeetCodeLogin()`, and `isBridgeVersionAtLeast()`.
- [[components/advent-of-code-workbench/aoc-calendar-and-bridge|AoC Calendar and Bridge]] (`lib/aoc-bridge.ts`) — Implements `probeAocBridge()` and `watchAocLogin()`.

## Consumers
- [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]] — Catalog search/fetch, problem loading, and connection alerts.
- [[features/advent-of-code-workbench|Advent of Code Workbench]] — AoC 2026 calendar, puzzle day fetching, input downloads, and answer submission.
- [[features/assessment-and-recording|Assessment and Recording]] — Remote judge `start`, `job` polling, and `verify` source-hash verification.
- [[features/workspace-shell-and-routing|Workspace Shell and Routing]] — Connections status UI and login popup flows.

## Validation rules
1. **Caller origin & context (`checkSender`)**: Rejects with `"Untrusted caller"` (`errorCode: "UNTRUSTED_CALLER"`) unless `url.origin` is `http://127.0.0.1:4318` or `http://localhost:4318`, `sender.frameId === 0`, `Number.isInteger(sender.tab?.id)`, and `!sender.tab?.incognito`.
2. **Message envelope**: Requires `message?.protocol === 1`, `typeof message.op === "string"`, and `JSON.stringify(message).length <= 250000`; otherwise rejects with `"Invalid extension message"`.
3. **Serialized queue & idempotent judging (`start`)**:
   - `kind` must be `"run"` or `"submit"`; `lang` must be `"java"` or `"cpp"`.
   - `slug` matches `/^[a-z0-9-]+$/` (max 160 bytes); `idempotencyKey` matches `/^[\w-]{16,100}$/`.
   - `code` and `input` (when `kind === "run"`) must be non-empty trimmed strings `<= 100000` UTF-8 bytes.
   - Journal key `job:${idempotencyKey}` must match the current `account.username` and SHA-256 `fingerprint` (`{ kind, slug, code, input }`, plus `lang` when `lang !== "java"`). Interrupted `"sending"` jobs transition to `"unknown"` and are **never** auto-retried.
   - Blocks concurrent `"judging"` jobs for the same account and caps total `job:*` entries at `100`.
   - Journal write precedes the remote `execute()` POST; `poll()` restricts persisted `result` fields to the 24 whitelisted `resultKeys`.
4. **Catalog & AoC bounds**:
   - `list`: `skip >= 0` integer, `1 <= limit <= 100`, `search.length <= 100`, `difficulty` in `["", "EASY", "MEDIUM", "HARD"]`, `tag` matches `/^[a-z0-9-]{1,80}$/`, `orderBy` in `["", "AC_RATE_DESC", "AC_RATE_ASC"]`.
   - `aocCalendar` / `aocDay` / `aocInput` / `aocSubmit`: `year === 2026`, `day` integer `1..25`; `aocSubmit` requires `level` `1` or `2` and trimmed single-line `answer` (`1..500` chars, no `[\r\n]`).
5. **Auth window clamping**: `openAuthWindow` accepts only `"verify" | "login" | "aoc-login"`, clamping `width` (`360..900`), `height` (`420..1000`), `left` (`0..10000`), and `top` (`0..10000`).
