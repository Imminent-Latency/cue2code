---
feature: "[[features/leetcode-bridge-and-catalog]]"
type: component
files:
  - lib/leetcode-bridge.ts
  - lib/connection-alerts.ts
  - lib/browser.ts
last_updated: 2026-12-12
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[components/leetcode-bridge-and-catalog/problem-catalog-ui|Problem Catalog UI]]"
  - "[[components/leetcode-bridge-and-catalog/practice-library-and-history|Practice Library and History]]"
depends_on:
  - "[[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]]"
implements:
  - "[[interfaces/leetcode-and-aoc-bridge-protocol|LeetCode and AoC Bridge Protocol]]"
related:
  - "[[features/advent-of-code-workbench|Advent of Code Workbench]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
aliases:
  - "Bridge Client and Alerts"
summary: "Provides the typed client RPC wrapper (bridge() in lib/browser.ts), LeetCode extension probe and login-popup watcher (lib/leetcode-bridge.ts), sessionStorage connection caching, start-problem..."
---

# Bridge Client and Alerts

## Responsibility
Provides the typed client RPC wrapper (`bridge()` in `lib/browser.ts`), LeetCode extension probe and login-popup watcher (`lib/leetcode-bridge.ts`), sessionStorage connection caching, start-problem gating, and unified connection alert/pending-status derivation (`lib/connection-alerts.ts`).

## Architecture & Key Symbols

### `lib/browser.ts`
- **`DEV_EXTENSION_ID` & `extensionId`**: Pinned dev/sideload Chrome extension ID `"lodbloofininlhaelhppdkahkfiglmbm"` matching the RSA public key in `spikes/leetcode/extension/manifest.json`.
- **Multi-ID Resolution (`parseExtensionIds`, `getCandidateExtensionIds`, `getActiveExtensionId`, `resetActiveExtensionId`)**: Reads optional Chrome Web Store extension ID(s) from `process.env.NEXT_PUBLIC_C2C_EXTENSION_ID`, deduplicates valid 32-char `[a-p]` IDs ahead of `DEV_EXTENSION_ID`, and caches whichever ID responds (`activeExtensionId`) for subsequent `bridge()` calls and `ExtensionAcpClient.connect()`.
- **`getStoreExtensionId(configuredRaw?)`**: The first configured extension ID that is not `DEV_EXTENSION_ID`, or `null`. Extension setup uses it to decide whether to link the Chrome Web Store listing.
- **`bridge<T>(op, args = {})`**: Tries candidate IDs in order using `{ protocol: 1, op, args }` with a `45000`ms timeout. Falls back to the next ID only on missing-extension errors (`isMissingExtensionError`), never masking explicit bridge rejections such as `UNTRUSTED_CALLER`. Propagates `response.errorCode ?? response.error?.code` onto the thrown `Error` object as `err.code`. A browser drops `chrome.runtime` when the extension is removed or turned off with the page open; a callback that finds it gone, and a later candidate that finds no `sendMessage`, both report a missing extension instead of throwing a `TypeError`.
- **`mergeJob(local: JudgeJob, remote: any): JudgeJob`**: Merges extension journal fields (`state`, `remoteId`, `result`, `summary`, `url`, `sourceSha256`, `sourceVerification`, `error`) into a local `JudgeJob`.
- **Co-located Transport & Recovery Helpers**: Also exports `api(url, body?, options?)` and `apiKeepalive(url, body)` (tracking `X-C2C-Data-Generation` header mismatches to enforce reload on profile/library change) and `Recorder` (IndexedDB `"duoleetcode-recovery"` event buffer and `/api/attempts/{id}` batch flusher used by [[features/assessment-and-recording|Assessment and Recording]]). `Recorder.acceptAttempt()` merges server responses via `preserveHydratedProblem` (`lib/client-problem-cache.ts`) so stripped zero-verbatim server payloads on `flush()` / `recover()` (pause, resume, edits) never erase client-hydrated problem descriptions or starters.

### `lib/leetcode-bridge.ts`
- **Constants & Version Comparison**:
  - `LEETCODE_LOGIN_URL` (`https://leetcode.com/accounts/login/`), `LEETCODE_HOME_URL` (`https://leetcode.com/`), `CPP_MIN_BRIDGE_VERSION` (`"0.1.7"`).
  - `isBridgeVersionAtLeast(version, minimum)`: Dot-separated numeric version comparison used to gate C++23 LeetCode execution on extension `>= 0.1.7`.
- **State Model (`BridgeStateKind`, `BridgeConnection`)**:
  - 10 state kinds: `"checking" | "ready" | "signed-out" | "extension-missing" | "unsupported-browser" | "untrusted-origin" | "permissions-missing" | "verification-required" | "rate-limited" | "network-error"`.
  - `initialBridgeState(now?)` returns `"checking"` state.
- **`probeLeetCodeBridge(send = bridge, now = Date.now())`**:
  1. Calls `send("ping")`; on rejection, `classifyBridgeTransportFailure()` distinguishes `"unsupported-browser"`, `"untrusted-origin"` (`UNTRUSTED_CALLER`), and `"extension-missing"`.
  2. Checks `meta.leetcodePermission === false || meta.judgeHeaderPermission === false` → `"permissions-missing"`.
  3. Calls `send("status")`; if `status.isSignedIn`, returns `"ready"` with `username`, `isPremium`, `version`, `hasCsrfCookie`; otherwise `"signed-out"` with `externalUrl`.
  4. On `status` error, falls back to `send("diagnostics")` only if `ping` omitted permission flags (back-compat for `0.1.4` extensions), then classifies `VERIFICATION_REQUIRED` / `403` → `"verification-required"`, `RATE_LIMITED` / `429` → `"rate-limited"`, `SIGNED_OUT` / `CSRF_MISSING` → `"signed-out"`, and fallback → `"network-error"`.
- **Auth Popup Helpers**:
  - `popupWindowBounds(win, width = 520, height = 700)` and `popupWindowFeatures(...)` center the popup on the caller window.
  - `watchLeetCodeLogin({ popup, check, shouldStop, firstDelayMs = 1800, intervalMs = 2500, maxDurationMs = 180_000 })`: Polls `check()` until `kind === "ready"`, timeout, or `shouldStop()`, automatically closing `popup` (tolerating COOP errors after OAuth redirects) and returning a `stop()` disposer.

### `lib/connection-alerts.ts`
- **Session Storage Caching** (`SESSION_CACHE_TTL_MS = 15 * 60 * 1000`):
  - `readCachedBridgeConnection` / `writeCachedBridgeConnection` (`key: "cue2code-session-bridge"`, ignores `"checking"`).
  - `readCachedAgentStatus` / `writeCachedAgentStatus` (`key: "cue2code-session-agent"`).
- **Start Gating (`getStartProblemBlocker`)**:
  - Evaluates `busy`, `hasValidMinutes` (1–90), non-demo `connection.kind === "checking" || agentStatus === undefined`, non-demo `!connection.isSignedIn`, Java engine state (`JAVA_ERROR_RE`: `/unavailable|took too long|could not load|timed out/i`, vs `"Java ready"`), and C++23 state (`CPP_ERROR_RE`: `/unavailable/i`, vs `"C++23 ready"`). Note: when `cppStatus` matches `CPP_ERROR_RE`, starting is not blocked because local clangd is optional/degraded, whereas `JAVA_ERROR_RE` blocks with `canRetryEngine: true`.
- **Alert & Pending Builders**:
  - `getConnectionAlert({ connection, agentStatus, language, javaStatus, cppStatus })`: Aggregates `ConnectionIssue` items (`bridge:{kind}`, `bridge:cpp-version`, `agent:signed-out`, `toolchain:java`, `toolchain:cpp`) targeting `"connections"`.
  - `getConnectionPendingStatus(...)`: Returns transient pending status (`bridge:checking`, `agent:checking`, `toolchain:java-starting`, `toolchain:cpp-starting`).
  - `getAocConnectionAlert(aocConnection)` & `getAocConnectionPendingStatus(aocConnection)`: Mirrors alert/pending status formatting for [[features/advent-of-code-workbench|Advent of Code Workbench]] (`AocConnection`).

## Internal Logic

```mermaid
flowchart TD
    PROBE[probeLeetCodeBridge] -->|send ping| PING{Ping OK?}
    PING -->|No| TF[classifyBridgeTransportFailure]
    TF --> UB[unsupported-browser / untrusted-origin / extension-missing]
    PING -->|Missing perms| PM[permissions-missing]
    PING -->|OK| STAT[send status]
    STAT -->|isSignedIn| RDY[ready]
    STAT -->|Signed out| SO[signed-out]
    STAT -->|Error| DIAG[Optional 0.1.4 diagnostics fallback]
    DIAG --> ERR[verification-required / rate-limited / signed-out / network-error]
```

## Relationships
- **Part of**: [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]]
- **Calls**: [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]]
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]], [[features/assessment-and-recording|Assessment and Recording]], [[components/leetcode-bridge-and-catalog/problem-catalog-ui|Problem Catalog UI]], [[components/leetcode-bridge-and-catalog/practice-library-and-history|Practice Library and History]]
- **Implements**: [[interfaces/leetcode-and-aoc-bridge-protocol|LeetCode and AoC Bridge Protocol]]
- **Cross-cuts**: [[features/advent-of-code-workbench|Advent of Code Workbench]] (`lib/aoc-bridge.ts` parallels `lib/leetcode-bridge.ts`), [[features/editor-and-languages|Editor and Languages]]

The demo omits the bridge when requesting connection alerts. AI availability and editor warnings still reach the workspace.

LeetCode and Advent of Code share transport error classification. Without a callable messaging API, desktop Chromium (including Dia) and unknown browsers report an undetected bridge. Recognizable Safari and Firefox clients get desktop browser guidance. When messaging is available, the extension’s response determines connection and permission status. The undetected-bridge message asks the user to install or turn on the extension and check again; no reload is needed, because an open page reaches a newly installed extension. Both probes feed the three-stage extension setup ([[decisions/chose-state-derived-extension-setup|Chose a State-Derived Extension Setup with Its Own Screen and an Onboarding Step]]).
